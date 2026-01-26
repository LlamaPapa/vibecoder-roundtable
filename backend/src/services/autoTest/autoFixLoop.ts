/**
 * Auto-Fix Loop
 *
 * When a test fails, this service:
 * 1. Analyzes the failure and hypotheses
 * 2. Generates a fix prompt
 * 3. Executes the fix via Claude Code
 * 4. Re-runs the test
 * 5. Loops until pass or max retries
 */

import { EventEmitter } from 'events';
import { v4 as uuidv4 } from 'uuid';
import { messageCompletionWithUsage } from '../../providers/anthropic.js';
import { trackApiCall } from '../costTracker.js';
import { executePrompt } from '../batchRunner/claudeExecutor.js';
import { DebugHypothesis } from './types.js';
import { FlowRunResult, runFlow } from './uiDebuggerRunner.js';
import { UiDebuggerAnalysis, analyzeUiDebuggerResult } from './debugFeeder.js';

const MODEL = 'opus-4.5';

export interface FixAttempt {
  id: string;
  attemptNumber: number;
  hypothesis: DebugHypothesis;
  fixPrompt: string;
  executionOutput: string;
  executionSuccess: boolean;
  testPassed: boolean;
  timestamp: string;
}

export interface AutoFixResult {
  id: string;
  flowName: string;
  initialAnalysis: UiDebuggerAnalysis;
  attempts: FixAttempt[];
  finalSuccess: boolean;
  totalAttempts: number;
  startedAt: string;
  completedAt: string;
}

export interface AutoFixConfig {
  maxAttempts: number;
  retryDelay: number; // ms between attempts
  projectRoot: string;
  codebaseContext?: string;
}

const DEFAULT_CONFIG: AutoFixConfig = {
  maxAttempts: 3,
  retryDelay: 2000,
  projectRoot: '.',
};

// Event emitter for real-time updates
export const autoFixEvents = new EventEmitter();

/**
 * Run the auto-fix loop for a failed test
 */
export async function runAutoFixLoop(
  flowName: string,
  initialResult: FlowRunResult,
  config: Partial<AutoFixConfig> = {}
): Promise<AutoFixResult> {
  const fullConfig = { ...DEFAULT_CONFIG, ...config };
  const { maxAttempts, retryDelay, projectRoot, codebaseContext } = fullConfig;

  const resultId = uuidv4();
  const startedAt = new Date().toISOString();
  const attempts: FixAttempt[] = [];

  // Get initial analysis
  const initialAnalysis = await analyzeUiDebuggerResult(initialResult, codebaseContext);
  if (!initialAnalysis) {
    return {
      id: resultId,
      flowName,
      initialAnalysis: {
        flowName,
        passed: false,
        summary: initialResult.summary!,
        hypotheses: [],
        screenshots: initialResult.screenshots,
        tracePath: initialResult.tracePath,
        analysisMarkdown: 'Could not analyze initial result',
      },
      attempts: [],
      finalSuccess: false,
      totalAttempts: 0,
      startedAt,
      completedAt: new Date().toISOString(),
    };
  }

  autoFixEvents.emit('loopStarted', {
    id: resultId,
    flowName,
    hypotheses: initialAnalysis.hypotheses,
    maxAttempts,
  });

  let currentAnalysis = initialAnalysis;
  let attemptNumber = 0;

  // Try each hypothesis in order of probability
  const sortedHypotheses = [...currentAnalysis.hypotheses].sort((a, b) => {
    const probOrder = { high: 0, medium: 1, low: 2 };
    return probOrder[a.probability] - probOrder[b.probability];
  });

  for (const hypothesis of sortedHypotheses) {
    if (attemptNumber >= maxAttempts) break;

    attemptNumber++;
    autoFixEvents.emit('attemptStarted', {
      attemptNumber,
      hypothesis,
      totalHypotheses: sortedHypotheses.length,
    });

    // Generate fix prompt
    const fixPrompt = await generateFixPrompt(
      flowName,
      hypothesis,
      currentAnalysis,
      codebaseContext
    );

    autoFixEvents.emit('fixPromptGenerated', {
      attemptNumber,
      prompt: fixPrompt,
    });

    // Execute the fix
    let executionOutput = '';
    let executionSuccess = false;

    try {
      const result = await executePrompt(fixPrompt, projectRoot, 3 * 60 * 1000); // 3 min timeout
      executionOutput = result.output;
      executionSuccess = result.success;
    } catch (error) {
      executionOutput = error instanceof Error ? error.message : String(error);
      executionSuccess = false;
    }

    autoFixEvents.emit('fixExecuted', {
      attemptNumber,
      success: executionSuccess,
      output: executionOutput.slice(0, 500), // Truncate for event
    });

    // Wait before re-testing
    await new Promise(resolve => setTimeout(resolve, retryDelay));

    // Re-run the test
    const retestResult = await runFlow(projectRoot, flowName, { skipServers: true });
    const retestAnalysis = await analyzeUiDebuggerResult(retestResult, codebaseContext);

    const testPassed = retestResult.success;

    const attempt: FixAttempt = {
      id: uuidv4(),
      attemptNumber,
      hypothesis,
      fixPrompt,
      executionOutput,
      executionSuccess,
      testPassed,
      timestamp: new Date().toISOString(),
    };

    attempts.push(attempt);

    autoFixEvents.emit('attemptCompleted', {
      attempt,
      testPassed,
      remainingAttempts: maxAttempts - attemptNumber,
    });

    if (testPassed) {
      // Success! We fixed it
      autoFixEvents.emit('loopSucceeded', {
        id: resultId,
        attempts: attemptNumber,
        winningHypothesis: hypothesis,
      });

      return {
        id: resultId,
        flowName,
        initialAnalysis,
        attempts,
        finalSuccess: true,
        totalAttempts: attemptNumber,
        startedAt,
        completedAt: new Date().toISOString(),
      };
    }

    // Update current analysis for next iteration
    if (retestAnalysis) {
      currentAnalysis = retestAnalysis;
    }
  }

  // All attempts exhausted
  autoFixEvents.emit('loopFailed', {
    id: resultId,
    attempts: attemptNumber,
    reason: 'Max attempts reached without success',
  });

  return {
    id: resultId,
    flowName,
    initialAnalysis,
    attempts,
    finalSuccess: false,
    totalAttempts: attemptNumber,
    startedAt,
    completedAt: new Date().toISOString(),
  };
}

/**
 * Generate a fix prompt from a hypothesis
 */
async function generateFixPrompt(
  flowName: string,
  hypothesis: DebugHypothesis,
  analysis: UiDebuggerAnalysis,
  codebaseContext?: string
): Promise<string> {
  const systemPrompt = `You are an expert at generating prompts for Claude Code to fix UI test failures.

Given a failing test and a hypothesis about what's wrong, generate a focused prompt that will fix the issue.

The prompt should:
1. Be specific about what file(s) to change
2. Explain the problem clearly
3. Give concrete instructions for the fix
4. Be concise - Claude Code works best with focused prompts

Return ONLY the prompt text, no explanations.`;

  const failedChecks = analysis.summary.result.checks
    .filter(c => !c.passed)
    .map(c => `- ${c.name}${c.details ? `: ${c.details}` : ''}`)
    .join('\n');

  const userPrompt = `TEST: ${flowName}

FAILED CHECKS:
${failedChecks}

HYPOTHESIS (${hypothesis.probability} probability, category: ${hypothesis.category}):
${hypothesis.description}

SUGGESTED FIX:
${hypothesis.suggestedFix}

${codebaseContext ? `CODEBASE CONTEXT:\n${codebaseContext}\n` : ''}
Generate a Claude Code prompt to fix this issue.`;

  try {
    const response = await messageCompletionWithUsage(systemPrompt, userPrompt, MODEL);
    trackApiCall(response, 'auto-fix/generate-prompt');
    return response.content.trim();
  } catch (error) {
    // Fallback to a basic prompt
    return `Fix the UI test "${flowName}" failure.

Problem: ${hypothesis.description}

Suggested fix: ${hypothesis.suggestedFix}

Please investigate and fix this issue so the test passes.`;
  }
}

/**
 * Generate a summary report of the auto-fix attempt
 */
export function generateAutoFixReport(result: AutoFixResult): string {
  const lines: string[] = [
    `# Auto-Fix Report: ${result.flowName}`,
    '',
    `**Status:** ${result.finalSuccess ? '✅ FIXED' : '❌ NOT FIXED'}`,
    `**Total Attempts:** ${result.totalAttempts}`,
    `**Duration:** ${calculateDuration(result.startedAt, result.completedAt)}`,
    '',
    '## Initial Failure',
    '',
    `${result.initialAnalysis.summary.result.checks.filter(c => !c.passed).map(c => `- ❌ ${c.name}`).join('\n')}`,
    '',
    '## Fix Attempts',
    '',
  ];

  for (const attempt of result.attempts) {
    const icon = attempt.testPassed ? '✅' : '❌';
    lines.push(`### Attempt ${attempt.attemptNumber} ${icon}`);
    lines.push('');
    lines.push(`**Hypothesis:** [${attempt.hypothesis.probability}] ${attempt.hypothesis.description}`);
    lines.push('');
    lines.push(`**Fix Applied:** ${attempt.executionSuccess ? 'Yes' : 'No'}`);
    lines.push('');
    lines.push(`**Test Result:** ${attempt.testPassed ? 'PASSED' : 'FAILED'}`);
    lines.push('');
    if (attempt.testPassed) {
      lines.push('🎉 **This fix worked!**');
      lines.push('');
    }
  }

  if (!result.finalSuccess) {
    lines.push('## Recommendations');
    lines.push('');
    lines.push('The auto-fix loop was unable to resolve this issue. Consider:');
    lines.push('- Reviewing the Playwright trace manually');
    lines.push('- Checking if the test expectations are correct');
    lines.push('- Looking for timing/race condition issues');
    lines.push('- Verifying the dev servers are running correctly');
  }

  return lines.join('\n');
}

function calculateDuration(start: string, end: string): string {
  const ms = new Date(end).getTime() - new Date(start).getTime();
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);

  if (minutes > 0) {
    return `${minutes}m ${seconds % 60}s`;
  }
  return `${seconds}s`;
}
