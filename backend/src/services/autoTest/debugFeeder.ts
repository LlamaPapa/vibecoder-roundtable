/**
 * Debug Feeder Service
 *
 * When tests fail, generates multiple hypotheses about what went wrong.
 * Uses AI to analyze the failure and suggest fixes.
 */

import { v4 as uuidv4 } from 'uuid';
import { chatCompletionWithUsage } from '../../providers/openai.js';
import { trackApiCall } from '../costTracker.js';
import { TestResult, TestScenario, DebugHypothesis, ProofReport } from './types.js';

const MODEL = 'gpt-5-mini';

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
    const response = await chatCompletionWithUsage(systemPrompt, userPrompt, MODEL);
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
