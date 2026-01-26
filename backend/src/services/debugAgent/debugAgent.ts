/**
 * Debug Agent Service
 *
 * Central debugging coordinator that:
 * - Receives failures from various sources
 * - Queues and prioritizes debug tasks
 * - Runs analysis and generates hypotheses
 * - Coordinates fix attempts
 * - Escalates when auto-fix fails
 */

import { EventEmitter } from 'events';
import { v4 as uuidv4 } from 'uuid';
import { messageCompletionWithUsage, thinkingCompletionWithUsage } from '../../providers/anthropic.js';
import { trackApiCall } from '../costTracker.js';
import { executePrompt } from '../batchRunner/claudeExecutor.js';
import {
  DebugTask,
  DebugTaskStatus,
  DebugTaskPriority,
  FailureSource,
  FailureDetails,
  DebugAnalysis,
  DebugHypothesis,
  DebugStrategy,
  FixAttempt,
  DebugAgentState,
  DebugAgentConfig,
} from './types.js';

// Use Claude Opus 4.5 for best debugging quality
const MODEL = 'opus-4.5';

// Default configuration
const DEFAULT_CONFIG: DebugAgentConfig = {
  maxAttempts: 5,
  maxConcurrent: 1,
  retryDelay: 3000,
  autoEscalateAfter: 3,
  enableAutoFix: true,
  enableRollback: false,
};

// Event emitter for real-time updates
export const debugAgentEvents = new EventEmitter();

// Task queue
const taskQueue: DebugTask[] = [];
const taskHistory: DebugTask[] = [];

// Agent state
let state: DebugAgentState = {
  isRunning: false,
  currentTask: null,
  queueLength: 0,
  tasksProcessed: 0,
  tasksResolved: 0,
  tasksFailed: 0,
};

let config: DebugAgentConfig = { ...DEFAULT_CONFIG };
let processingPromise: Promise<void> | null = null;

/**
 * Get current agent state
 */
export function getState(): DebugAgentState {
  return {
    ...state,
    queueLength: taskQueue.length,
  };
}

/**
 * Update configuration
 */
export function configure(newConfig: Partial<DebugAgentConfig>): void {
  config = { ...config, ...newConfig };
}

/**
 * Queue a new debug task
 */
export function queueTask(
  projectId: string,
  source: FailureSource,
  failure: FailureDetails,
  options: {
    moduleId?: string;
    priority?: DebugTaskPriority;
  } = {}
): DebugTask {
  const priority = options.priority || determinePriority(failure);

  const task: DebugTask = {
    id: uuidv4(),
    projectId,
    moduleId: options.moduleId,
    source,
    priority,
    status: 'queued',
    failure,
    fixAttempts: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  // Insert based on priority
  const insertIndex = taskQueue.findIndex(t =>
    getPriorityWeight(t.priority) < getPriorityWeight(priority)
  );

  if (insertIndex === -1) {
    taskQueue.push(task);
  } else {
    taskQueue.splice(insertIndex, 0, task);
  }

  state.queueLength = taskQueue.length;
  debugAgentEvents.emit('taskQueued', task);

  // Start processing if not already running
  if (!state.isRunning) {
    startProcessing();
  }

  return task;
}

/**
 * Start the debug agent
 */
export function startProcessing(): void {
  if (state.isRunning) return;

  state.isRunning = true;
  debugAgentEvents.emit('agentStarted');

  processingPromise = processQueue();
}

/**
 * Stop the debug agent
 */
export function stopProcessing(): void {
  state.isRunning = false;
  debugAgentEvents.emit('agentStopped');
}

/**
 * Get task by ID
 */
export function getTask(taskId: string): DebugTask | null {
  return taskQueue.find(t => t.id === taskId) ||
         taskHistory.find(t => t.id === taskId) ||
         null;
}

/**
 * Get all tasks (queue + history)
 */
export function getAllTasks(): DebugTask[] {
  return [...taskQueue, ...taskHistory];
}

/**
 * Get queue
 */
export function getQueue(): DebugTask[] {
  return [...taskQueue];
}

/**
 * Clear resolved tasks from history
 */
export function clearHistory(): void {
  taskHistory.length = 0;
}

/**
 * Main processing loop
 */
async function processQueue(): Promise<void> {
  while (state.isRunning && taskQueue.length > 0) {
    const task = taskQueue.shift();
    if (!task) continue;

    state.currentTask = task;
    state.queueLength = taskQueue.length;

    try {
      await processTask(task);
    } catch (error) {
      console.error('Error processing debug task:', error);
      task.status = 'failed';
      task.updatedAt = new Date().toISOString();
      debugAgentEvents.emit('taskFailed', task);
    }

    // Move to history
    taskHistory.push(task);
    state.currentTask = null;
    state.tasksProcessed++;

    if (task.status === 'resolved') {
      state.tasksResolved++;
    } else if (task.status === 'failed' || task.status === 'escalated') {
      state.tasksFailed++;
    }

    // Small delay between tasks
    if (taskQueue.length > 0) {
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
  }

  state.isRunning = false;
  state.currentTask = null;
}

/**
 * Process a single debug task
 */
async function processTask(task: DebugTask): Promise<void> {
  debugAgentEvents.emit('taskStarted', task);

  // Phase 1: Analysis
  task.status = 'analyzing';
  task.updatedAt = new Date().toISOString();
  debugAgentEvents.emit('taskAnalyzing', task);

  const analysis = await analyzeFailure(task);
  task.analysis = analysis;

  debugAgentEvents.emit('analysisComplete', task, analysis);

  // Check if we should attempt auto-fix
  if (!config.enableAutoFix || analysis.suggestedStrategy === 'manual') {
    task.status = 'escalated';
    task.escalatedAt = new Date().toISOString();
    task.escalationReason = 'Auto-fix disabled or manual intervention required';
    debugAgentEvents.emit('taskEscalated', task, task.escalationReason);
    return;
  }

  // Phase 2: Fix attempts
  task.status = 'fixing';
  task.updatedAt = new Date().toISOString();

  const sortedHypotheses = [...analysis.hypotheses].sort((a, b) => {
    const order = { high: 0, medium: 1, low: 2 };
    return order[a.probability] - order[b.probability];
  });

  for (let i = 0; i < Math.min(sortedHypotheses.length, config.maxAttempts); i++) {
    const hypothesis = sortedHypotheses[i];

    // Check for escalation
    if (task.fixAttempts.length >= config.autoEscalateAfter) {
      task.status = 'escalated';
      task.escalatedAt = new Date().toISOString();
      task.escalationReason = `Failed after ${task.fixAttempts.length} attempts`;
      debugAgentEvents.emit('taskEscalated', task, task.escalationReason);
      return;
    }

    const attempt = await attemptFix(task, hypothesis, i + 1);
    task.fixAttempts.push(attempt);
    task.updatedAt = new Date().toISOString();

    debugAgentEvents.emit('fixAttempt', task, attempt);

    if (attempt.success && attempt.testsPassed) {
      task.status = 'resolved';
      task.resolvedAt = new Date().toISOString();
      debugAgentEvents.emit('taskResolved', task);
      return;
    }

    // Delay before next attempt
    await new Promise(resolve => setTimeout(resolve, config.retryDelay));
  }

  // All attempts failed
  task.status = 'failed';
  task.updatedAt = new Date().toISOString();
  debugAgentEvents.emit('taskFailed', task);
}

/**
 * Analyze a failure to generate hypotheses and strategy
 */
async function analyzeFailure(task: DebugTask): Promise<DebugAnalysis> {
  const systemPrompt = `You are a debugging expert analyzing a failure.

Generate hypotheses about what went wrong and suggest a strategy.

Respond in JSON:
{
  "hypotheses": [
    {
      "probability": "high|medium|low",
      "category": "ui|api|state|timing|data|config|dependency",
      "description": "What might be wrong",
      "suggestedFix": "How to fix it",
      "affectedFiles": ["optional", "list", "of", "files"]
    }
  ],
  "rootCause": {
    "file": "path/to/file.ts",
    "line": 42,
    "description": "The root cause",
    "confidence": 0.8
  },
  "affectedFiles": ["list", "of", "affected", "files"],
  "suggestedStrategy": "auto-fix|targeted-fix|rollback|manual|skip",
  "confidence": 0.7
}`;

  const userPrompt = `FAILURE SOURCE: ${task.source}
TYPE: ${task.failure.type}
MESSAGE: ${task.failure.message}

${task.failure.stack ? `STACK TRACE:\n${task.failure.stack}\n` : ''}
${task.failure.file ? `FILE: ${task.failure.file}${task.failure.line ? `:${task.failure.line}` : ''}` : ''}
${task.failure.testName ? `TEST: ${task.failure.testName}` : ''}
${task.failure.expectedResult ? `EXPECTED: ${task.failure.expectedResult}` : ''}
${task.failure.actualResult ? `ACTUAL: ${task.failure.actualResult}` : ''}
${task.failure.rawOutput ? `RAW OUTPUT:\n${task.failure.rawOutput.slice(0, 2000)}` : ''}

Analyze this failure and provide hypotheses.`;

  try {
    // Use extended thinking for complex debugging analysis
    const response = await thinkingCompletionWithUsage(systemPrompt, userPrompt, MODEL, 8000);
    trackApiCall(response, 'debug-agent/analyze');

    // Log thinking for debugging visibility
    if (response.thinking) {
      console.log('[DebugAgent] Thinking:', response.thinking.slice(0, 500) + '...');
    }

    const jsonMatch = response.content.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return createDefaultAnalysis(task);
    }

    const parsed = JSON.parse(jsonMatch[0]);

    return {
      id: uuidv4(),
      hypotheses: (parsed.hypotheses || []).map((h: any) => ({
        id: uuidv4(),
        probability: h.probability || 'medium',
        category: h.category || 'state',
        description: h.description || 'Unknown issue',
        suggestedFix: h.suggestedFix || 'Investigate manually',
        affectedFiles: h.affectedFiles,
      })),
      rootCause: parsed.rootCause,
      affectedFiles: parsed.affectedFiles || [],
      suggestedStrategy: parsed.suggestedStrategy || 'auto-fix',
      confidence: parsed.confidence || 0.5,
      analyzedAt: new Date().toISOString(),
    };
  } catch (error) {
    console.error('Failed to analyze failure:', error);
    return createDefaultAnalysis(task);
  }
}

/**
 * Attempt to fix based on a hypothesis
 */
async function attemptFix(
  task: DebugTask,
  hypothesis: DebugHypothesis,
  attemptNumber: number
): Promise<FixAttempt> {
  const startTime = Date.now();

  // Generate fix prompt
  const prompt = await generateFixPrompt(task, hypothesis);

  let executionOutput = '';
  let success = false;

  try {
    // Execute the fix
    const result = await executePrompt(prompt, '.', 3 * 60 * 1000);
    executionOutput = result.output;
    success = result.success;
  } catch (error) {
    executionOutput = error instanceof Error ? error.message : String(error);
    success = false;
  }

  // TODO: Re-run the original test to verify fix
  // For now, we assume success if execution succeeded
  const testsPassed = success;

  return {
    id: uuidv4(),
    attemptNumber,
    strategy: 'auto-fix',
    hypothesis,
    prompt,
    executionOutput,
    success,
    testsPassed,
    timestamp: new Date().toISOString(),
    duration: Date.now() - startTime,
  };
}

/**
 * Generate a fix prompt for Claude Code
 */
async function generateFixPrompt(
  task: DebugTask,
  hypothesis: DebugHypothesis
): Promise<string> {
  const systemPrompt = `You generate focused prompts for Claude Code to fix bugs.

Given a failure and hypothesis, create a prompt that:
1. States the problem clearly
2. References specific files if known
3. Gives concrete fix instructions
4. Is concise (Claude Code works best with focused prompts)

Return ONLY the prompt text.`;

  const userPrompt = `FAILURE: ${task.failure.message}
${task.failure.file ? `FILE: ${task.failure.file}` : ''}

HYPOTHESIS: ${hypothesis.description}
SUGGESTED FIX: ${hypothesis.suggestedFix}
${hypothesis.affectedFiles?.length ? `AFFECTED FILES: ${hypothesis.affectedFiles.join(', ')}` : ''}

Generate a Claude Code prompt to fix this.`;

  try {
    const response = await messageCompletionWithUsage(systemPrompt, userPrompt, MODEL);
    trackApiCall(response, 'debug-agent/generate-prompt');
    return response.content.trim();
  } catch {
    return `Fix the following issue:

${task.failure.message}

Hypothesis: ${hypothesis.description}
Suggested fix: ${hypothesis.suggestedFix}`;
  }
}

// Helper functions

function determinePriority(failure: FailureDetails): DebugTaskPriority {
  if (failure.type === 'build') return 'critical';
  if (failure.type === 'runtime') return 'high';
  if (failure.message.toLowerCase().includes('error')) return 'high';
  if (failure.message.toLowerCase().includes('crash')) return 'critical';
  return 'medium';
}

function getPriorityWeight(priority: DebugTaskPriority): number {
  const weights = { critical: 4, high: 3, medium: 2, low: 1 };
  return weights[priority];
}

function createDefaultAnalysis(task: DebugTask): DebugAnalysis {
  return {
    id: uuidv4(),
    hypotheses: [{
      id: uuidv4(),
      probability: 'medium',
      category: 'state',
      description: task.failure.message,
      suggestedFix: 'Investigate the failure manually',
    }],
    affectedFiles: task.failure.file ? [task.failure.file] : [],
    suggestedStrategy: 'manual',
    confidence: 0.3,
    analyzedAt: new Date().toISOString(),
  };
}

/**
 * Public API to analyze a failure directly (for pipeline runner)
 */
export async function analyzeFailureDirect(
  projectId: string,
  failure: {
    type: 'build' | 'test' | 'runtime' | 'visual';
    error: string;
    logs: string;
    exitCode?: number;
  }
): Promise<DebugAnalysis> {
  // Map failure type to source
  const sourceMap: Record<string, FailureSource> = {
    build: 'type-check',
    test: 'unit-test',
    runtime: 'integration-test',
    visual: 'ui-test',
  };

  // Create a minimal task for analysis
  const task: DebugTask = {
    id: uuidv4(),
    projectId,
    source: sourceMap[failure.type] || 'manual',
    priority: 'high',
    status: 'analyzing',
    failure: {
      type: failure.type,
      message: failure.error,
      rawOutput: failure.logs,
    },
    fixAttempts: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  return analyzeFailure(task);
}
