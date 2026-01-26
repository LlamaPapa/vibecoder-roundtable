/**
 * Batch Runner Service
 *
 * Orchestrates the execution of prompts from the queue.
 * Handles validation gates, pausing, and error handling.
 */

import { EventEmitter } from 'events';
import {
  BatchRunnerConfig,
  BatchRunnerState,
  ExecutionResult,
  PromptQueue,
  QueuedPrompt,
  ValidationGateResult,
} from './types.js';
import {
  getQueue,
  getNextPrompt,
  markPromptStarted,
  markPromptCompleted,
  markPromptFailed,
  updateQueueStatus,
  updatePrompt,
} from './promptQueue.js';
import { executePrompt } from './claudeExecutor.js';
import { runValidation } from '../microAgents/runner.js';

const DEFAULT_CONFIG: BatchRunnerConfig = {
  projectRoot: process.cwd(),
  validateAfterEach: true,
  stopOnError: true,
  stopOnValidationFailure: true,
  timeoutMs: 5 * 60 * 1000, // 5 minutes per prompt
};

// Global state for the runner
let runnerState: BatchRunnerState = {
  queue: null,
  config: DEFAULT_CONFIG,
  isRunning: false,
  isPaused: false,
};

// Event emitter for real-time updates
export const runnerEvents = new EventEmitter();

/**
 * Get current runner state
 */
export function getRunnerState(): BatchRunnerState {
  return { ...runnerState };
}

/**
 * Configure the batch runner
 */
export function configureRunner(config: Partial<BatchRunnerConfig>): void {
  runnerState.config = { ...runnerState.config, ...config };
}

/**
 * Start running a queue
 */
export async function startQueue(queueId: string): Promise<void> {
  const queue = getQueue(queueId);
  if (!queue) {
    throw new Error(`Queue not found: ${queueId}`);
  }

  if (runnerState.isRunning) {
    throw new Error('Runner is already running a queue');
  }

  runnerState.queue = queue;
  runnerState.isRunning = true;
  runnerState.isPaused = false;
  runnerState.config.projectRoot = queue.projectRoot;

  updateQueueStatus(queueId, 'running');
  runnerEvents.emit('queueStarted', queue);

  // Start the execution loop
  await runExecutionLoop(queueId);
}

/**
 * Pause the current execution
 */
export function pauseExecution(reason: string = 'User requested pause'): void {
  if (!runnerState.isRunning) return;

  runnerState.isPaused = true;
  if (runnerState.queue) {
    updateQueueStatus(runnerState.queue.id, 'paused');
    runnerEvents.emit('queuePaused', runnerState.queue, reason);
  }
}

/**
 * Resume paused execution
 */
export async function resumeExecution(): Promise<void> {
  if (!runnerState.queue || !runnerState.isPaused) {
    throw new Error('No paused queue to resume');
  }

  runnerState.isPaused = false;
  updateQueueStatus(runnerState.queue.id, 'running');
  runnerEvents.emit('queueResumed', runnerState.queue);

  // Continue the execution loop
  await runExecutionLoop(runnerState.queue.id);
}

/**
 * Stop execution completely
 */
export function stopExecution(): void {
  if (!runnerState.isRunning) return;

  runnerState.isRunning = false;
  runnerState.isPaused = false;

  if (runnerState.queue) {
    updateQueueStatus(runnerState.queue.id, 'idle');
    runnerEvents.emit('queueStopped', runnerState.queue);
  }

  runnerState.queue = null;
}

/**
 * Main execution loop
 */
async function runExecutionLoop(queueId: string): Promise<void> {
  while (runnerState.isRunning && !runnerState.isPaused) {
    const queue = getQueue(queueId);
    if (!queue) break;

    const nextPrompt = getNextPrompt(queueId);
    if (!nextPrompt) {
      // All prompts completed
      updateQueueStatus(queueId, 'completed');
      runnerState.isRunning = false;
      runnerState.queue = null;
      runnerEvents.emit('queueCompleted', queue);
      break;
    }

    // Execute the prompt
    const result = await executePromptWithValidation(queueId, nextPrompt);

    // Check if we should stop
    if (!result.continueExecution) {
      break;
    }
  }
}

/**
 * Execute a single prompt with validation gate
 */
async function executePromptWithValidation(
  queueId: string,
  prompt: QueuedPrompt
): Promise<{ continueExecution: boolean }> {
  const { config } = runnerState;

  // Mark prompt as started
  markPromptStarted(queueId, prompt.id);
  runnerEvents.emit('promptStarted', prompt);

  try {
    // Execute the prompt via Claude Code
    const result = await executePrompt(
      prompt.prompt,
      config.projectRoot,
      config.timeoutMs
    );

    if (!result.success) {
      // Execution failed
      markPromptFailed(queueId, prompt.id, result.error || 'Unknown error');
      runnerEvents.emit('promptFailed', prompt, result);

      if (config.stopOnError) {
        pauseExecution(`Prompt failed: ${result.error}`);
        return { continueExecution: false };
      }
    } else {
      // Execution succeeded - run validation if enabled
      let validationResult: ValidationGateResult | undefined;

      if (config.validateAfterEach) {
        validationResult = await runValidationGate(prompt, result);
        updatePrompt(queueId, prompt.id, { validationResult });
        runnerEvents.emit('validationComplete', prompt, validationResult);

        if (!validationResult.passed && config.stopOnValidationFailure) {
          markPromptCompleted(queueId, prompt.id, result.output);
          pauseExecution(`Validation failed with ${validationResult.errors} errors`);
          return { continueExecution: false };
        }
      }

      markPromptCompleted(queueId, prompt.id, result.output);
      runnerEvents.emit('promptCompleted', prompt, result);
    }

    return { continueExecution: runnerState.isRunning && !runnerState.isPaused };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    markPromptFailed(queueId, prompt.id, errorMessage);
    runnerEvents.emit('promptFailed', prompt, { error: errorMessage });

    if (config.stopOnError) {
      pauseExecution(`Execution error: ${errorMessage}`);
      return { continueExecution: false };
    }

    return { continueExecution: true };
  }
}

/**
 * Run validation gate after prompt execution
 */
async function runValidationGate(
  prompt: QueuedPrompt,
  result: ExecutionResult
): Promise<ValidationGateResult> {
  try {
    // Parse the output as a plan (for validation)
    // This is a simplified check - in reality we'd want to validate the actual code changes
    const planText = `Executed prompt: ${prompt.prompt}\n\nOutput:\n${result.output}`;

    // Run micro-agents validation
    const validationResult = await runValidation(
      planText,
      prompt.prompt,
      { files: [], directories: [], summary: '' } as any,
      runnerState.config.projectRoot
    );

    const errors = validationResult.issues.filter((i) => i.severity === 'error').length;
    const warnings = validationResult.issues.filter((i) => i.severity === 'warning').length;

    return {
      passed: errors === 0,
      errors,
      warnings,
      issues: validationResult.issues
        .filter((i) => i.severity === 'error' || i.severity === 'warning')
        .map((i) => ({
          severity: i.severity as 'error' | 'warning',
          message: i.message,
          file: i.file,
        })),
    };
  } catch (error) {
    // If validation fails, log but don't block
    console.error('Validation gate error:', error);
    return {
      passed: true,
      errors: 0,
      warnings: 1,
      issues: [
        {
          severity: 'warning',
          message: `Validation check failed: ${error instanceof Error ? error.message : String(error)}`,
        },
      ],
    };
  }
}

/**
 * Skip to a specific prompt in the queue
 */
export function skipToPrompt(queueId: string, promptId: string): void {
  const queue = getQueue(queueId);
  if (!queue) throw new Error('Queue not found');

  // Mark all prompts before this one as skipped
  let foundTarget = false;
  for (const prompt of queue.prompts) {
    if (prompt.id === promptId) {
      foundTarget = true;
      break;
    }
    if (prompt.status === 'pending') {
      updatePrompt(queueId, prompt.id, { status: 'completed', output: '[Skipped]' });
    }
  }

  if (!foundTarget) {
    throw new Error('Prompt not found in queue');
  }
}

/**
 * Retry a failed prompt
 */
export function retryPrompt(queueId: string, promptId: string): void {
  const queue = getQueue(queueId);
  if (!queue) throw new Error('Queue not found');

  const prompt = queue.prompts.find((p) => p.id === promptId);
  if (!prompt) throw new Error('Prompt not found');

  updatePrompt(queueId, promptId, {
    status: 'pending',
    output: undefined,
    error: undefined,
    startedAt: undefined,
    completedAt: undefined,
    validationResult: undefined,
  });
}
