/**
 * Test Spec Generator
 *
 * Generates UITestSpec format for ui-debugger.
 * Called after code generation to create a structured test file.
 */

import { messageCompletionWithUsage } from '../../providers/anthropic.js';
import { getProjectInsights, formatInsightsForTestSpec, AgentInsights } from './agentLogReader.js';

// UITestSpec format (must match ui-debugger/src/testSpec.ts)
export interface UITestSpec {
  name: string;
  description?: string;
  baseUrl: string;
  scenarios: TestScenario[];
  testData?: TestDataRequirement;
  setup?: TestStep[];
  teardown?: TestStep[];
}

export interface TestScenario {
  name: string;
  description?: string;
  steps: TestStep[];
  verify: VerifyCondition[];
}

export type TestStep =
  | { action: 'navigate'; path: string }
  | { action: 'click'; target: string }
  | { action: 'fill'; target: string; value: string }
  | { action: 'select'; target: string; value: string }
  | { action: 'upload'; target: string; file: string | { generate: 'csv' | 'json' | 'image'; schema?: Record<string, string>; count?: number } }
  | { action: 'wait'; ms?: number; for?: string }
  | { action: 'hover'; target: string }
  | { action: 'scroll'; target?: string; to?: 'top' | 'bottom' }
  | { action: 'press'; key: string }
  | { action: 'screenshot'; name?: string };

export type VerifyCondition =
  | { check: 'url'; contains?: string; equals?: string }
  | { check: 'visible'; target: string }
  | { check: 'hidden'; target: string }
  | { check: 'text'; target: string; contains?: string; equals?: string }
  | { check: 'value'; target: string; equals: string }
  | { check: 'count'; target: string; equals: number }
  | { check: 'title'; contains?: string; equals?: string }
  | { check: 'noErrors' };

export interface TestDataRequirement {
  users?: number;
  products?: number;
  csv?: { filename: string; schema: Record<string, string>; count: number };
  images?: number;
}

export interface GenerateSpecInput {
  // What was the plan?
  brief: string;
  mustHave: string[];
  mustNot: string[];
  doneLooksLike: string;

  // What was built?
  filesCreated: string[];
  filesModified: string[];

  // Where to test?
  baseUrl: string;

  // Optional context
  codeSnippets?: Record<string, string>;

  // Optional: project root for reading agent insights
  projectRoot?: string;

  // Optional: pre-loaded agent insights
  agentInsights?: AgentInsights;
}

/**
 * Generate a UITestSpec from the implementation plan
 */
export async function generateTestSpec(input: GenerateSpecInput): Promise<UITestSpec> {
  // Get agent insights if available
  let insights: AgentInsights | null = input.agentInsights || null;
  if (!insights && input.projectRoot) {
    try {
      insights = await getProjectInsights(input.projectRoot);
    } catch {
      // Continue without insights
    }
  }

  // Format agent insights for the prompt
  const agentInsightsSection = insights
    ? `\nAGENT CONCERNS (from architect/skeptic review - MUST be tested):\n${formatInsightsForTestSpec(insights)}\n`
    : '';

  // Merge agent insights into mustHave/mustNot
  const mustHave = [...input.mustHave];
  const mustNot = [...input.mustNot];
  if (insights) {
    mustHave.push(...insights.mustHave.filter(m => !mustHave.includes(m)));
    mustNot.push(...insights.mustNot.filter(m => !mustNot.includes(m)));
  }

  const prompt = `You are a QA engineer. Generate a UI test spec for the feature that was just built.

FEATURE BRIEF:
${input.brief}

MUST HAVE (requirements that must be tested):
${mustHave.map((m, i) => `${i + 1}. ${m}`).join('\n') || '(none specified)'}

MUST NOT (things that should NOT happen):
${mustNot.map((m, i) => `${i + 1}. ${m}`).join('\n') || '(none specified)'}

DONE LOOKS LIKE:
${input.doneLooksLike}

FILES CREATED:
${input.filesCreated.join('\n') || '(none)'}

FILES MODIFIED:
${input.filesModified.join('\n') || '(none)'}
${agentInsightsSection}
BASE URL: ${input.baseUrl}

Generate a JSON test spec with this exact format:
{
  "name": "Feature name test",
  "description": "What this test validates",
  "baseUrl": "${input.baseUrl}",
  "scenarios": [
    {
      "name": "Scenario name",
      "description": "What this scenario tests",
      "steps": [
        { "action": "navigate", "path": "/some-path" },
        { "action": "fill", "target": "input[name='email']", "value": "test@example.com" },
        { "action": "click", "target": "button:text('Submit')" },
        { "action": "wait", "for": ".success-message" }
      ],
      "verify": [
        { "check": "visible", "target": ".success-message" },
        { "check": "url", "contains": "/dashboard" },
        { "check": "noErrors" }
      ]
    }
  ],
  "testData": {
    "users": 1
  }
}

RULES:
1. Create 2-4 scenarios covering the main flows
2. First scenario should be the happy path
3. Include edge cases from mustNot
4. Use realistic selectors (prefer data-testid, text=, button:text)
5. Always verify with noErrors check
6. If forms need data, specify testData requirements
7. Use @shorthand for data-testid (e.g., @login-button)

For selectors:
- @name → [data-testid="name"]
- text=Login → element containing "Login"
- button:text('Submit') → button with text Submit
- input[name='email'] → input by name
- .class-name → by class
- #id → by id

Return ONLY valid JSON, no explanation.`;

  try {
    // Use Sonnet for fast structured output
    const response = await messageCompletionWithUsage(
      'You are a QA engineer. Generate test specs in valid JSON only.',
      prompt,
      'sonnet-4'
    );

    const text = response.content;
    const jsonMatch = text.match(/\{[\s\S]*\}/);

    if (jsonMatch) {
      const spec = JSON.parse(jsonMatch[0]) as UITestSpec;

      // Ensure baseUrl is set
      spec.baseUrl = spec.baseUrl || input.baseUrl;

      return spec;
    }
  } catch (error) {
    console.error('Failed to generate test spec:', error);
  }

  // Fallback: generate a basic smoke test spec
  return {
    name: `${input.brief.slice(0, 50)} Test`,
    description: 'Auto-generated smoke test',
    baseUrl: input.baseUrl,
    scenarios: [
      {
        name: 'Basic Smoke Test',
        description: 'Verify the feature loads without errors',
        steps: [
          { action: 'navigate', path: '/' },
          { action: 'wait', ms: 2000 },
        ],
        verify: [
          { check: 'noErrors' },
        ],
      },
    ],
  };
}

/**
 * Generate spec from a plan object (as stored in vibecoder)
 */
export async function generateSpecFromPlan(plan: {
  brief?: string;
  intentText?: string;
  mustHave?: string[];
  mustNot?: string[];
  doneLooksLike?: string;
  filesCreated?: string[];
  filesModified?: string[];
}, baseUrl: string): Promise<UITestSpec> {
  return generateTestSpec({
    brief: plan.brief || plan.intentText || 'Feature implementation',
    mustHave: plan.mustHave || [],
    mustNot: plan.mustNot || [],
    doneLooksLike: plan.doneLooksLike || 'Feature works correctly',
    filesCreated: plan.filesCreated || [],
    filesModified: plan.filesModified || [],
    baseUrl,
  });
}

/**
 * Save spec to a file
 */
export function saveSpec(spec: UITestSpec, outputPath: string): void {
  const fs = require('fs');
  const path = require('path');

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, JSON.stringify(spec, null, 2));
}
