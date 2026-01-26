/**
 * Test Scenario Generator
 *
 * Uses AI to generate UI test scenarios based on:
 * - What module was just built
 * - What files were created
 * - What the UI should do
 */

import { v4 as uuidv4 } from 'uuid';
import { messageCompletionWithUsage } from '../../providers/anthropic.js';
import { trackApiCall } from '../costTracker.js';
import { TestScenario, TestStep, GenerateScenarioInput } from './types.js';

const MODEL = 'opus-4.5';

/**
 * Generate a test scenario for a completed module
 */
export async function generateTestScenario(
  input: GenerateScenarioInput
): Promise<TestScenario> {
  const { moduleName, moduleDescription, filesCreated, codebaseContext, baseUrl } = input;

  const systemPrompt = `You are a QA engineer who creates UI test scenarios.

Given a module that was just built, generate a test scenario with specific steps to verify it works.

Each step should be one of:
- navigate: Go to a URL
- click: Click an element (provide CSS selector)
- type: Type text into an input (provide selector and text)
- wait: Wait for an element or time (provide selector or ms)
- assert: Verify something is visible/correct (provide selector and expected text)
- screenshot: Take a screenshot

Respond in JSON format:
{
  "name": "Test scenario name",
  "description": "What this test verifies",
  "steps": [
    {
      "action": "navigate",
      "target": "/login",
      "description": "Go to login page"
    },
    {
      "action": "type",
      "target": "input[name='email']",
      "value": "test@example.com",
      "description": "Enter email"
    },
    {
      "action": "click",
      "target": "button[type='submit']",
      "description": "Click submit button"
    },
    {
      "action": "assert",
      "target": ".dashboard-title",
      "value": "Dashboard",
      "description": "Verify redirected to dashboard"
    },
    {
      "action": "screenshot",
      "description": "Capture final state"
    }
  ]
}

Use realistic selectors based on common patterns. Keep tests focused on the core functionality.`;

  const userPrompt = `MODULE: ${moduleName}
DESCRIPTION: ${moduleDescription}

FILES CREATED:
${filesCreated.join('\n')}

CODEBASE CONTEXT:
${codebaseContext}

BASE URL: ${baseUrl}

Generate a test scenario to verify this module works correctly in the UI.`;

  try {
    const response = await messageCompletionWithUsage(systemPrompt, userPrompt, MODEL);
    trackApiCall(response, 'auto-test/generate-scenario');

    const content = response.content;
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw new Error('Failed to parse test scenario from AI response');
    }

    const parsed = JSON.parse(jsonMatch[0]);

    // Build the scenario with proper IDs
    const steps: TestStep[] = (parsed.steps || []).map((step: Partial<TestStep>, index: number) => ({
      id: uuidv4(),
      order: index,
      action: step.action || 'wait',
      target: step.target,
      value: step.value,
      description: step.description || `Step ${index + 1}`,
    }));

    const scenario: TestScenario = {
      id: uuidv4(),
      name: parsed.name || `Test ${moduleName}`,
      description: parsed.description || moduleDescription,
      moduleId: undefined, // Will be set by caller
      steps,
      generatedAt: new Date().toISOString(),
      baseUrl,
    };

    return scenario;
  } catch (error) {
    console.error('Failed to generate test scenario:', error);
    // Return a minimal scenario
    return {
      id: uuidv4(),
      name: `Test ${moduleName}`,
      description: `Verify ${moduleName} works`,
      steps: [
        {
          id: uuidv4(),
          order: 0,
          action: 'navigate',
          target: '/',
          description: 'Go to home page',
        },
        {
          id: uuidv4(),
          order: 1,
          action: 'screenshot',
          description: 'Capture home page',
        },
      ],
      generatedAt: new Date().toISOString(),
      baseUrl,
    };
  }
}

/**
 * Generate a focused test for a specific feature
 */
export async function generateFeatureTest(
  featureName: string,
  featureDescription: string,
  baseUrl: string
): Promise<TestScenario> {
  return generateTestScenario({
    moduleName: featureName,
    moduleDescription: featureDescription,
    filesCreated: [],
    codebaseContext: '',
    baseUrl,
  });
}

/**
 * Generate a smoke test for the whole app
 */
export async function generateSmokeTest(
  appDescription: string,
  pages: string[],
  baseUrl: string
): Promise<TestScenario> {
  const steps: TestStep[] = [];

  // Add navigation to each page
  pages.forEach((page, index) => {
    steps.push({
      id: uuidv4(),
      order: index * 2,
      action: 'navigate',
      target: page,
      description: `Navigate to ${page}`,
    });
    steps.push({
      id: uuidv4(),
      order: index * 2 + 1,
      action: 'screenshot',
      description: `Capture ${page}`,
    });
  });

  return {
    id: uuidv4(),
    name: 'Smoke Test',
    description: `Verify all pages load: ${appDescription}`,
    steps,
    generatedAt: new Date().toISOString(),
    baseUrl,
  };
}
