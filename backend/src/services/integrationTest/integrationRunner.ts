/**
 * Integration Test Runner
 *
 * Runs comprehensive E2E tests after all modules complete.
 * Tests complete user journeys across the entire application.
 */

import { EventEmitter } from 'events';
import { v4 as uuidv4 } from 'uuid';
import * as fs from 'fs/promises';
import * as path from 'path';
import { messageCompletionWithUsage } from '../../providers/anthropic.js';
import { trackApiCall } from '../costTracker.js';
import {
  UserJourney,
  JourneyStep,
  IntegrationTestSuite,
  IntegrationTestResult,
  JourneyResult,
  StepResult,
  TestSummary,
  IntegrationTestConfig,
  IntegrationTestStatus,
} from './types.js';

const MODEL = 'opus-4.5';

// Default configuration
const DEFAULT_CONFIG: IntegrationTestConfig = {
  baseUrl: 'http://localhost:5173',
  timeout: 60000,
  retries: 1,
  parallel: false,
  screenshotOnFailure: true,
  screenshotOnSuccess: false,
  headless: true,
  slowMo: 0,
};

// Event emitter
export const integrationTestEvents = new EventEmitter();

// In-memory storage
const suites: Map<string, IntegrationTestSuite> = new Map();
const results: Map<string, IntegrationTestResult> = new Map();

/**
 * Generate user journeys for a project based on its modules
 */
export async function generateJourneys(
  projectId: string,
  projectDescription: string,
  modules: Array<{ name: string; description: string }>,
  pages: string[]
): Promise<UserJourney[]> {
  const systemPrompt = `You are a QA engineer creating comprehensive E2E test journeys.

Given a project and its modules, generate user journeys that test the complete application.
Each journey should test a realistic user flow through multiple features.

Respond in JSON:
{
  "journeys": [
    {
      "name": "Journey name",
      "description": "What this journey tests",
      "criticalPath": true/false,
      "steps": [
        {
          "action": "navigate|click|type|wait|assert|screenshot",
          "target": "CSS selector or URL",
          "value": "value for type/assert",
          "assertion": "optional assertion description",
          "screenshot": true/false
        }
      ]
    }
  ]
}

Create 3-5 journeys covering:
1. Happy path (critical)
2. Error handling
3. Edge cases
4. Cross-feature interactions`;

  const userPrompt = `PROJECT: ${projectDescription}

MODULES:
${modules.map(m => `- ${m.name}: ${m.description}`).join('\n')}

PAGES:
${pages.join(', ')}

Generate comprehensive E2E test journeys.`;

  try {
    const response = await messageCompletionWithUsage(systemPrompt, userPrompt, MODEL);
    trackApiCall(response, 'integration-test/generate-journeys');

    const jsonMatch = response.content.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return createDefaultJourneys(pages);
    }

    const parsed = JSON.parse(jsonMatch[0]);
    return (parsed.journeys || []).map((j: any, index: number) => ({
      id: uuidv4(),
      name: j.name || `Journey ${index + 1}`,
      description: j.description || '',
      steps: (j.steps || []).map((s: any, stepIndex: number) => ({
        id: uuidv4(),
        order: stepIndex,
        action: s.action || 'wait',
        target: s.target,
        value: s.value,
        assertion: s.assertion,
        screenshot: s.screenshot || false,
      })),
      criticalPath: j.criticalPath ?? index === 0,
      timeout: 60000,
    }));
  } catch (error) {
    console.error('Failed to generate journeys:', error);
    return createDefaultJourneys(pages);
  }
}

/**
 * Create an integration test suite
 */
export async function createSuite(
  projectId: string,
  journeys: UserJourney[]
): Promise<IntegrationTestSuite> {
  const suite: IntegrationTestSuite = {
    id: uuidv4(),
    projectId,
    journeys,
    status: 'pending',
    createdAt: new Date().toISOString(),
  };

  suites.set(suite.id, suite);
  integrationTestEvents.emit('suiteCreated', suite);

  return suite;
}

/**
 * Run an integration test suite
 */
export async function runSuite(
  suiteId: string,
  projectRoot: string,
  config: Partial<IntegrationTestConfig> = {}
): Promise<IntegrationTestResult> {
  const suite = suites.get(suiteId);
  if (!suite) {
    throw new Error(`Suite not found: ${suiteId}`);
  }

  const fullConfig = { ...DEFAULT_CONFIG, ...config };
  const startedAt = new Date().toISOString();
  const journeyResults: JourneyResult[] = [];

  suite.status = 'running';
  integrationTestEvents.emit('suiteStarted', suite);

  // Run each journey
  for (const journey of suite.journeys) {
    integrationTestEvents.emit('journeyStarted', journey);

    const result = await runJourney(journey, projectRoot, fullConfig);
    journeyResults.push(result);

    integrationTestEvents.emit('journeyCompleted', journey, result);

    // Stop on critical failure if not parallel
    if (!fullConfig.parallel && journey.criticalPath && result.status === 'failed') {
      break;
    }
  }

  const completedAt = new Date().toISOString();
  const summary = calculateSummary(journeyResults, suite.journeys);

  const testResult: IntegrationTestResult = {
    id: uuidv4(),
    suiteId,
    projectId: suite.projectId,
    status: summary.criticalFailures > 0 ? 'failed' : summary.failed > 0 ? 'failed' : 'passed',
    journeyResults,
    summary,
    startedAt,
    completedAt,
    duration: new Date(completedAt).getTime() - new Date(startedAt).getTime(),
  };

  suite.status = testResult.status;
  results.set(testResult.id, testResult);

  integrationTestEvents.emit('suiteCompleted', suite, testResult);

  return testResult;
}

/**
 * Run a single journey
 */
async function runJourney(
  journey: UserJourney,
  projectRoot: string,
  config: IntegrationTestConfig
): Promise<JourneyResult> {
  const stepResults: StepResult[] = [];
  const screenshots: string[] = [];
  const startTime = Date.now();
  let lastError: string | undefined;

  // Dynamic import for Playwright
  let playwright: any;
  try {
    // @ts-ignore
    playwright = await import('playwright');
  } catch {
    return {
      journeyId: journey.id,
      journeyName: journey.name,
      status: 'skipped',
      stepResults: [],
      screenshots: [],
      duration: 0,
      error: 'Playwright not installed',
    };
  }

  let browser;
  try {
    browser = await playwright.chromium.launch({
      headless: config.headless,
      slowMo: config.slowMo,
    });

    const context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
    });
    const page = await context.newPage();
    page.setDefaultTimeout(config.timeout);

    // Create screenshots directory
    const screenshotDir = path.join(projectRoot, '.integration-tests', journey.id);
    await fs.mkdir(screenshotDir, { recursive: true });

    // Run each step
    for (const step of journey.steps) {
      const stepStart = Date.now();
      let passed = true;
      let error: string | undefined;
      let screenshotPath: string | undefined;

      try {
        await executeStep(page, step, config);

        // Take screenshot if configured
        if (step.screenshot || config.screenshotOnSuccess) {
          screenshotPath = path.join(screenshotDir, `step-${step.order}-success.png`);
          await page.screenshot({ path: screenshotPath });
          screenshots.push(screenshotPath);
        }
      } catch (err) {
        passed = false;
        error = err instanceof Error ? err.message : String(err);
        lastError = error;

        // Take failure screenshot
        if (config.screenshotOnFailure) {
          try {
            screenshotPath = path.join(screenshotDir, `step-${step.order}-failed.png`);
            await page.screenshot({ path: screenshotPath, fullPage: true });
            screenshots.push(screenshotPath);
          } catch {
            // Ignore screenshot errors
          }
        }
      }

      stepResults.push({
        stepId: step.id,
        passed,
        duration: Date.now() - stepStart,
        error,
        screenshot: screenshotPath,
      });

      // Stop journey on failure
      if (!passed) {
        break;
      }
    }
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
  } finally {
    if (browser) {
      await browser.close();
    }
  }

  const allPassed = stepResults.every(r => r.passed);

  return {
    journeyId: journey.id,
    journeyName: journey.name,
    status: allPassed ? 'passed' : 'failed',
    stepResults,
    screenshots,
    duration: Date.now() - startTime,
    error: lastError,
  };
}

/**
 * Execute a single step
 */
async function executeStep(
  page: any,
  step: JourneyStep,
  config: IntegrationTestConfig
): Promise<void> {
  switch (step.action) {
    case 'navigate':
      const url = step.target?.startsWith('http')
        ? step.target
        : `${config.baseUrl}${step.target}`;
      await page.goto(url, { waitUntil: 'networkidle' });
      break;

    case 'click':
      if (step.target) {
        await page.click(step.target);
      }
      break;

    case 'type':
      if (step.target && step.value) {
        await page.fill(step.target, step.value);
      }
      break;

    case 'wait':
      if (step.target) {
        if (step.target.match(/^\d+$/)) {
          await page.waitForTimeout(parseInt(step.target));
        } else {
          await page.waitForSelector(step.target);
        }
      }
      break;

    case 'assert':
      if (step.target) {
        const element = await page.$(step.target);
        if (!element) {
          throw new Error(`Element not found: ${step.target}`);
        }
        if (step.value) {
          const text = await element.textContent();
          if (!text?.includes(step.value)) {
            throw new Error(`Expected "${step.value}" but got "${text}"`);
          }
        }
      }
      break;

    case 'screenshot':
      // Handled in the caller
      break;
  }
}

/**
 * Calculate test summary
 */
function calculateSummary(
  journeyResults: JourneyResult[],
  journeys: UserJourney[]
): TestSummary {
  const total = journeyResults.length;
  const passed = journeyResults.filter(r => r.status === 'passed').length;
  const failed = journeyResults.filter(r => r.status === 'failed').length;
  const skipped = journeyResults.filter(r => r.status === 'skipped').length;

  const criticalFailures = journeyResults.filter((r, i) => {
    const journey = journeys.find(j => j.id === r.journeyId);
    return journey?.criticalPath && r.status === 'failed';
  }).length;

  return {
    totalJourneys: total,
    passed,
    failed,
    skipped,
    criticalFailures,
    passRate: total > 0 ? (passed / total) * 100 : 0,
  };
}

/**
 * Create default journeys (smoke test)
 */
function createDefaultJourneys(pages: string[]): UserJourney[] {
  const steps: JourneyStep[] = [];

  pages.forEach((page, i) => {
    steps.push({
      id: uuidv4(),
      order: i * 2,
      action: 'navigate',
      target: page,
      screenshot: true,
    });
    steps.push({
      id: uuidv4(),
      order: i * 2 + 1,
      action: 'wait',
      target: '1000',
    });
  });

  return [{
    id: uuidv4(),
    name: 'Smoke Test',
    description: 'Verify all pages load without errors',
    steps,
    criticalPath: true,
    timeout: 60000,
  }];
}

/**
 * Get all test results for a project
 */
export function getResults(projectId: string): IntegrationTestResult[] {
  return Array.from(results.values()).filter(r => r.projectId === projectId);
}

/**
 * Get a specific result
 */
export function getResult(resultId: string): IntegrationTestResult | null {
  return results.get(resultId) || null;
}

/**
 * Format result as markdown
 */
export function formatResultMarkdown(result: IntegrationTestResult): string {
  const lines: string[] = [
    '# Integration Test Results',
    '',
    `**Status:** ${result.status === 'passed' ? '✅ PASSED' : '❌ FAILED'}`,
    `**Duration:** ${(result.duration / 1000).toFixed(1)}s`,
    `**Pass Rate:** ${result.summary.passRate.toFixed(0)}%`,
    '',
    '## Summary',
    '',
    `- Total Journeys: ${result.summary.totalJourneys}`,
    `- Passed: ${result.summary.passed}`,
    `- Failed: ${result.summary.failed}`,
    `- Skipped: ${result.summary.skipped}`,
    `- Critical Failures: ${result.summary.criticalFailures}`,
    '',
    '## Journey Results',
    '',
  ];

  for (const jr of result.journeyResults) {
    const icon = jr.status === 'passed' ? '✅' : jr.status === 'failed' ? '❌' : '⏭️';
    lines.push(`### ${icon} ${jr.journeyName}`);
    lines.push('');
    lines.push(`Duration: ${(jr.duration / 1000).toFixed(1)}s`);

    if (jr.error) {
      lines.push(`Error: ${jr.error}`);
    }

    if (jr.stepResults.length > 0) {
      lines.push('');
      lines.push('Steps:');
      for (const sr of jr.stepResults) {
        const stepIcon = sr.passed ? '✓' : '✗';
        lines.push(`- ${stepIcon} Step ${sr.stepId.slice(0, 8)}: ${sr.duration}ms`);
      }
    }

    lines.push('');
  }

  return lines.join('\n');
}
