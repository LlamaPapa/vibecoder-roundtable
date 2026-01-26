/**
 * Debug Feeder Service
 *
 * When tests fail, generates multiple hypotheses about what went wrong.
 * Uses AI to analyze the failure and suggest fixes.
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { messageCompletionWithUsage } from '../../providers/anthropic.js';
import { trackApiCall } from '../costTracker.js';
import { TestResult, TestScenario, DebugHypothesis, ProofReport } from './types.js';
import { RunSummary, FlowRunResult } from './uiDebuggerRunner.js';

const MODEL = 'opus-4.5';

/**
 * Generate debug hypotheses for a failed test
 */
export async function generateHypotheses(
  scenario: TestScenario,
  result: TestResult,
  codebaseContext?: string
): Promise<DebugHypothesis[]> {
  if (result.success) {
    return []; // No hypotheses needed for passing tests
  }

  // Find the failed step
  const failedStepIndex = result.stepResults.findIndex(s => !s.success);
  const failedStepResult = result.stepResults[failedStepIndex];
  const failedStep = scenario.steps[failedStepIndex];

  if (!failedStep || !failedStepResult) {
    return [];
  }

  const systemPrompt = `You are a debugging expert who analyzes UI test failures.

Given a failed test step, generate multiple hypotheses about what went wrong.
Each hypothesis should have:
- probability: "high", "medium", or "low"
- category: "ui" (element not found, wrong selector), "api" (backend error), "state" (wrong app state), "timing" (race condition), or "data" (wrong test data)
- description: What might have gone wrong
- suggestedFix: How to fix it

Respond in JSON format:
{
  "hypotheses": [
    {
      "probability": "high",
      "category": "ui",
      "description": "The CSS selector may be incorrect...",
      "suggestedFix": "Try using a more specific selector like..."
    }
  ]
}

Generate 3-5 hypotheses, ordered by probability.`;

  const userPrompt = `TEST SCENARIO: ${scenario.name}
DESCRIPTION: ${scenario.description}

FAILED STEP (${failedStepIndex + 1}/${scenario.steps.length}):
- Action: ${failedStep.action}
- Target: ${failedStep.target || 'N/A'}
- Value: ${failedStep.value || 'N/A'}
- Description: ${failedStep.description}

ERROR: ${failedStepResult.error}

PREVIOUS STEPS (all passed):
${scenario.steps.slice(0, failedStepIndex).map((s, i) =>
  `${i + 1}. ${s.action}: ${s.description}`
).join('\n') || 'None'}

${codebaseContext ? `CODEBASE CONTEXT:\n${codebaseContext}` : ''}

Generate hypotheses about why this step failed.`;

  try {
    const response = await messageCompletionWithUsage(systemPrompt, userPrompt, MODEL);
    trackApiCall(response, 'auto-test/generate-hypotheses');

    const content = response.content;
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return getDefaultHypotheses(failedStep, failedStepResult.error);
    }

    const parsed = JSON.parse(jsonMatch[0]);
    const hypotheses: DebugHypothesis[] = (parsed.hypotheses || []).map((h: Partial<DebugHypothesis>) => ({
      id: uuidv4(),
      probability: h.probability || 'medium',
      category: h.category || 'ui',
      description: h.description || 'Unknown issue',
      suggestedFix: h.suggestedFix || 'Investigate further',
      relatedStep: failedStep.id,
    }));

    return hypotheses;
  } catch (error) {
    console.error('Failed to generate hypotheses:', error);
    return getDefaultHypotheses(failedStep, failedStepResult.error);
  }
}

/**
 * Generate default hypotheses when AI fails
 */
function getDefaultHypotheses(
  step: { action: string; target?: string; description: string },
  error?: string
): DebugHypothesis[] {
  const hypotheses: DebugHypothesis[] = [];

  // Add action-specific hypotheses
  switch (step.action) {
    case 'click':
    case 'type':
      hypotheses.push({
        id: uuidv4(),
        probability: 'high',
        category: 'ui',
        description: `Element "${step.target}" may not exist or has a different selector`,
        suggestedFix: 'Use browser DevTools to find the correct CSS selector',
      });
      hypotheses.push({
        id: uuidv4(),
        probability: 'medium',
        category: 'timing',
        description: 'Element may not be loaded yet when the action runs',
        suggestedFix: 'Add a wait step before this action',
      });
      break;

    case 'navigate':
      hypotheses.push({
        id: uuidv4(),
        probability: 'high',
        category: 'api',
        description: 'The page may not be running or the URL is incorrect',
        suggestedFix: 'Verify the dev server is running and the URL is correct',
      });
      break;

    case 'assert':
      hypotheses.push({
        id: uuidv4(),
        probability: 'high',
        category: 'state',
        description: 'The app may be in a different state than expected',
        suggestedFix: 'Check if previous steps set up the correct state',
      });
      hypotheses.push({
        id: uuidv4(),
        probability: 'medium',
        category: 'data',
        description: 'The expected text/content may have changed',
        suggestedFix: 'Update the expected value in the test',
      });
      break;
  }

  // Add error-specific hypothesis if we have an error message
  if (error) {
    if (error.includes('timeout')) {
      hypotheses.unshift({
        id: uuidv4(),
        probability: 'high',
        category: 'timing',
        description: 'The operation timed out - page or element took too long to load',
        suggestedFix: 'Increase timeout or check if there are blocking network requests',
      });
    }
    if (error.includes('not found') || error.includes('no element')) {
      hypotheses.unshift({
        id: uuidv4(),
        probability: 'high',
        category: 'ui',
        description: 'Element not found - selector may be incorrect or element was removed',
        suggestedFix: 'Use browser DevTools to verify the element exists and get correct selector',
      });
    }
  }

  return hypotheses;
}

/**
 * Attach hypotheses to a proof report
 */
export async function enrichReportWithHypotheses(
  report: ProofReport,
  scenario: TestScenario,
  codebaseContext?: string
): Promise<ProofReport> {
  if (report.testResult.success) {
    return report; // No hypotheses needed
  }

  const hypotheses = await generateHypotheses(
    scenario,
    report.testResult,
    codebaseContext
  );

  return {
    ...report,
    hypothesis: hypotheses,
  };
}

/**
 * Format hypotheses for display
 */
export function formatHypotheses(hypotheses: DebugHypothesis[]): string {
  if (hypotheses.length === 0) {
    return 'No hypotheses generated.';
  }

  const lines: string[] = ['## Debug Hypotheses', ''];

  hypotheses.forEach((h, index) => {
    const probIcon = h.probability === 'high' ? '🔴' :
                     h.probability === 'medium' ? '🟡' : '🟢';

    lines.push(`### ${index + 1}. ${probIcon} [${h.probability.toUpperCase()}] ${h.category}`);
    lines.push('');
    lines.push(`**Problem:** ${h.description}`);
    lines.push('');
    lines.push(`**Fix:** ${h.suggestedFix}`);
    lines.push('');
  });

  return lines.join('\n');
}

// ============================================================================
// UI Debugger Integration
// ============================================================================

/**
 * Generate hypotheses from a ui-debugger run result
 */
export async function generateHypothesesFromBundle(
  runResult: FlowRunResult,
  codebaseContext?: string
): Promise<DebugHypothesis[]> {
  if (runResult.success || !runResult.summary) {
    return [];
  }

  const { summary, screenshots, tracePath } = runResult;

  // Find failed checks
  const failedChecks = summary.result.checks.filter(c => !c.passed);
  if (failedChecks.length === 0) {
    return [];
  }

  const systemPrompt = `You are a debugging expert who analyzes UI test failures from ui-debugger bundles.

Given failed test checks, generate multiple hypotheses about what went wrong.
Each hypothesis should have:
- probability: "high", "medium", or "low"
- category: "ui" (element not found, wrong selector), "api" (backend error), "state" (wrong app state), "timing" (race condition), or "data" (wrong test data)
- description: What might have gone wrong
- suggestedFix: How to fix it

Respond in JSON format:
{
  "hypotheses": [
    {
      "probability": "high",
      "category": "ui",
      "description": "The CSS selector may be incorrect...",
      "suggestedFix": "Try using a more specific selector like..."
    }
  ]
}

Generate 3-5 hypotheses, ordered by probability.`;

  const userPrompt = `FLOW: ${summary.flow.name}
DESCRIPTION: ${summary.flow.description}
DURATION: ${summary.durationMs}ms

FAILED CHECKS:
${failedChecks.map((c, i) => `${i + 1}. ${c.name}${c.details ? `\n   Details: ${c.details}` : ''}`).join('\n')}

PASSED CHECKS:
${summary.result.checks.filter(c => c.passed).map(c => `- ${c.name}`).join('\n') || 'None'}

SCREENSHOTS CAPTURED: ${screenshots.length} (${screenshots.map(s => path.basename(s)).join(', ')})
TRACE AVAILABLE: ${tracePath ? 'Yes' : 'No'}

TARGET PROJECT: ${summary.target.name}
GIT BRANCH: ${summary.target.gitBranch || 'unknown'}
GIT DIRTY: ${summary.target.gitDirty ? 'Yes (uncommitted changes)' : 'No'}

${codebaseContext ? `CODEBASE CONTEXT:\n${codebaseContext}` : ''}

Generate hypotheses about why these checks failed.`;

  try {
    const response = await messageCompletionWithUsage(systemPrompt, userPrompt, MODEL);
    trackApiCall(response, 'auto-test/generate-hypotheses-bundle');

    const content = response.content;
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return getDefaultBundleHypotheses(failedChecks);
    }

    const parsed = JSON.parse(jsonMatch[0]);
    const hypotheses: DebugHypothesis[] = (parsed.hypotheses || []).map((h: Partial<DebugHypothesis>) => ({
      id: uuidv4(),
      probability: h.probability || 'medium',
      category: h.category || 'ui',
      description: h.description || 'Unknown issue',
      suggestedFix: h.suggestedFix || 'Investigate further',
    }));

    return hypotheses;
  } catch (error) {
    console.error('Failed to generate hypotheses from bundle:', error);
    return getDefaultBundleHypotheses(failedChecks);
  }
}

/**
 * Default hypotheses for ui-debugger bundle failures
 */
function getDefaultBundleHypotheses(
  failedChecks: Array<{ name: string; passed: boolean; details?: string }>
): DebugHypothesis[] {
  const hypotheses: DebugHypothesis[] = [];

  for (const check of failedChecks) {
    const lowerName = check.name.toLowerCase();
    const details = check.details?.toLowerCase() || '';

    if (lowerName.includes('load') || lowerName.includes('navigate')) {
      hypotheses.push({
        id: uuidv4(),
        probability: 'high',
        category: 'api',
        description: `Page failed to load: ${check.name}`,
        suggestedFix: 'Verify the dev server is running and the URL is correct',
      });
    } else if (lowerName.includes('click') || lowerName.includes('button')) {
      hypotheses.push({
        id: uuidv4(),
        probability: 'high',
        category: 'ui',
        description: `Interactive element issue: ${check.name}`,
        suggestedFix: 'Check if the element exists and is clickable (not disabled or hidden)',
      });
    } else if (details.includes('timeout')) {
      hypotheses.push({
        id: uuidv4(),
        probability: 'high',
        category: 'timing',
        description: `Operation timed out: ${check.name}`,
        suggestedFix: 'Increase timeout or check for slow network/rendering',
      });
    } else {
      hypotheses.push({
        id: uuidv4(),
        probability: 'medium',
        category: 'state',
        description: `Check failed: ${check.name}`,
        suggestedFix: check.details || 'Review the Playwright trace for details',
      });
    }
  }

  return hypotheses;
}

/**
 * Create a full debug report from ui-debugger results
 */
export interface UiDebuggerAnalysis {
  flowName: string;
  passed: boolean;
  summary: RunSummary;
  hypotheses: DebugHypothesis[];
  screenshots: string[];
  tracePath: string | null;
  analysisMarkdown: string;
}

export async function analyzeUiDebuggerResult(
  runResult: FlowRunResult,
  codebaseContext?: string
): Promise<UiDebuggerAnalysis | null> {
  if (!runResult.summary) {
    return null;
  }

  const hypotheses = runResult.success
    ? []
    : await generateHypothesesFromBundle(runResult, codebaseContext);

  // Generate markdown analysis
  const lines: string[] = [
    `# UI Test Analysis: ${runResult.flowName}`,
    '',
    `**Status:** ${runResult.success ? '✅ PASSED' : '❌ FAILED'}`,
    `**Duration:** ${runResult.summary.durationMs}ms`,
    `**Timestamp:** ${runResult.summary.timestamp}`,
    '',
    '## Checks',
    '',
  ];

  for (const check of runResult.summary.result.checks) {
    lines.push(`- ${check.passed ? '✅' : '❌'} ${check.name}`);
    if (check.details) {
      lines.push(`  - ${check.details}`);
    }
  }

  if (runResult.screenshots.length > 0) {
    lines.push('');
    lines.push('## Screenshots');
    lines.push('');
    for (const screenshot of runResult.screenshots) {
      lines.push(`- ${path.basename(screenshot)}`);
    }
  }

  if (runResult.tracePath) {
    lines.push('');
    lines.push('## Trace');
    lines.push('');
    lines.push(`Playwright trace available at: ${runResult.tracePath}`);
    lines.push('View with: `npx playwright show-trace trace.zip`');
  }

  if (hypotheses.length > 0) {
    lines.push('');
    lines.push(formatHypotheses(hypotheses));
  }

  return {
    flowName: runResult.flowName,
    passed: runResult.success,
    summary: runResult.summary,
    hypotheses,
    screenshots: runResult.screenshots,
    tracePath: runResult.tracePath,
    analysisMarkdown: lines.join('\n'),
  };
}
