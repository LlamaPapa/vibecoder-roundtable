/**
 * Verify Loop - Auto-wire for UI Testing
 *
 * Single endpoint that:
 * 1. Generates UITestSpec from implementation plan
 * 2. Runs tests via ui-debugger (or built-in Playwright)
 * 3. Reports results back
 * 4. Returns blocking decision
 *
 * This is the "one webhook" that closes the loop.
 */

import { EventEmitter } from 'events';
import { exec } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as path from 'path';
import { generateTestSpec, generateSpecFromPlan, UITestSpec } from './testSpecGenerator.js';
import { generateHypotheses } from './debugFeeder.js';

const execAsync = promisify(exec);

export const verifyLoopEvents = new EventEmitter();

export interface VerifyInput {
  // What was built
  moduleName: string;
  moduleDescription?: string;
  filesCreated?: string[];
  filesModified?: string[];

  // The plan (optional - will use intent session if not provided)
  plan?: {
    brief?: string;
    mustHave?: string[];
    mustNot?: string[];
    doneLooksLike?: string;
  };

  // Where to test
  projectRoot: string;
  baseUrl: string;

  // Options
  options?: {
    headless?: boolean;
    timeout?: number;
    maxRetries?: number;
    blockOnFailure?: boolean;
  };
}

export interface VerifyResult {
  // Did the tests pass?
  success: boolean;
  blocked: boolean;

  // What happened
  summary: string;
  scenarios: ScenarioResult[];

  // If failed, what to do
  hypotheses?: DebugHypothesis[];
  suggestedActions?: string[];

  // Artifacts
  specPath?: string;
  reportPath?: string;
  screenshotPaths?: string[];
}

export interface ScenarioResult {
  name: string;
  success: boolean;
  steps: number;
  passed: number;
  failed: number;
  errors: string[];
  screenshotPath?: string;
}

export interface DebugHypothesis {
  probability: 'high' | 'medium' | 'low';
  category: 'ui' | 'api' | 'state' | 'timing' | 'data';
  description: string;
  suggestedFix: string;
}

// State tracking
let isRunning = false;
let currentModule: string | null = null;

/**
 * Main verify loop - the one webhook to rule them all
 */
export async function verify(input: VerifyInput): Promise<VerifyResult> {
  if (isRunning) {
    return {
      success: false,
      blocked: true,
      summary: `Already running verification for ${currentModule}`,
      scenarios: [],
    };
  }

  isRunning = true;
  currentModule = input.moduleName;
  verifyLoopEvents.emit('started', { module: input.moduleName });

  try {
    // 1. Generate the test spec
    verifyLoopEvents.emit('phase', 'generating-spec');
    const spec = await generateSpec(input);

    if (!spec || spec.scenarios.length === 0) {
      return {
        success: false,
        blocked: false,
        summary: 'Could not generate test scenarios',
        scenarios: [],
        suggestedActions: ['Add more context to the plan', 'Manually create a test spec'],
      };
    }

    // Save spec for debugging
    const specPath = saveSpec(spec, input.projectRoot);
    verifyLoopEvents.emit('spec-generated', { spec, path: specPath });

    // 2. Run the tests
    verifyLoopEvents.emit('phase', 'running-tests');
    const results = await runSpec(spec, input.projectRoot, input.options);

    // 3. Analyze results
    verifyLoopEvents.emit('phase', 'analyzing');
    const analysis = analyzeResults(results, input);

    // 4. Generate hypotheses if failed
    let hypotheses: DebugHypothesis[] | undefined;
    if (!analysis.success) {
      verifyLoopEvents.emit('phase', 'debugging');
      hypotheses = await generateDebugHypotheses(results, spec, input);
    }

    // 5. Determine if we should block
    const shouldBlock = input.options?.blockOnFailure !== false && !analysis.success;

    const result: VerifyResult = {
      success: analysis.success,
      blocked: shouldBlock,
      summary: analysis.summary,
      scenarios: results,
      hypotheses,
      suggestedActions: hypotheses?.map(h => h.suggestedFix),
      specPath,
      screenshotPaths: results.flatMap(r => r.screenshotPath ? [r.screenshotPath] : []),
    };

    verifyLoopEvents.emit('completed', result);
    return result;

  } finally {
    isRunning = false;
    currentModule = null;
  }
}

/**
 * Generate a UITestSpec from the input
 */
async function generateSpec(input: VerifyInput): Promise<UITestSpec> {
  if (input.plan) {
    return generateSpecFromPlan({
      brief: input.plan.brief || input.moduleDescription,
      mustHave: input.plan.mustHave,
      mustNot: input.plan.mustNot,
      doneLooksLike: input.plan.doneLooksLike,
      filesCreated: input.filesCreated,
      filesModified: input.filesModified,
    }, input.baseUrl);
  }

  return generateTestSpec({
    brief: input.moduleDescription || input.moduleName,
    mustHave: [],
    mustNot: [],
    doneLooksLike: `${input.moduleName} works correctly`,
    filesCreated: input.filesCreated || [],
    filesModified: input.filesModified || [],
    baseUrl: input.baseUrl,
  });
}

/**
 * Save spec to project's test directory
 */
function saveSpec(spec: UITestSpec, projectRoot: string): string {
  const testDir = path.join(projectRoot, '.ui-tests');
  if (!fs.existsSync(testDir)) {
    fs.mkdirSync(testDir, { recursive: true });
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `spec-${timestamp}.json`;
  const specPath = path.join(testDir, filename);

  fs.writeFileSync(specPath, JSON.stringify(spec, null, 2));
  return specPath;
}

/**
 * Run the test spec
 *
 * Tries ui-debugger first, falls back to built-in runner
 */
async function runSpec(
  spec: UITestSpec,
  projectRoot: string,
  options?: VerifyInput['options']
): Promise<ScenarioResult[]> {
  // Check if ui-debugger is available
  const uiDebuggerPath = findUiDebugger();

  if (uiDebuggerPath) {
    return runWithUiDebugger(spec, projectRoot, uiDebuggerPath, options);
  }

  // Fall back to built-in Playwright runner
  return runWithBuiltIn(spec, projectRoot, options);
}

/**
 * Find ui-debugger installation
 */
function findUiDebugger(): string | null {
  const possiblePaths = [
    // Sibling directory
    path.resolve(__dirname, '../../../../ui-debugger'),
    // Aida-Advisors location
    '/home/user/Aida-Advisors/ui-debugger',
    // Global npm
    'ui-debugger',
  ];

  for (const p of possiblePaths) {
    if (p.startsWith('/') && fs.existsSync(path.join(p, 'package.json'))) {
      return p;
    }
  }

  return null;
}

/**
 * Run tests using ui-debugger CLI
 */
async function runWithUiDebugger(
  spec: UITestSpec,
  projectRoot: string,
  uiDebuggerPath: string,
  options?: VerifyInput['options']
): Promise<ScenarioResult[]> {
  // Save spec to temp file
  const specPath = path.join(projectRoot, '.ui-tests', 'current-spec.json');
  fs.writeFileSync(specPath, JSON.stringify(spec, null, 2));

  try {
    const headless = options?.headless !== false ? '--headless' : '';
    const cmd = `cd "${uiDebuggerPath}" && npm run cli -- spec "${specPath}" ${headless} --output "${projectRoot}/.ui-tests/screenshots"`;

    const { stdout, stderr } = await execAsync(cmd, {
      timeout: (options?.timeout || 60) * 1000,
    });

    // Parse the output to get results
    return parseUiDebuggerOutput(stdout, spec);

  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : 'Unknown error';

    // Return failed results for all scenarios
    return spec.scenarios.map(scenario => ({
      name: scenario.name,
      success: false,
      steps: scenario.steps.length,
      passed: 0,
      failed: scenario.steps.length,
      errors: [`ui-debugger execution failed: ${errorMsg}`],
    }));
  }
}

/**
 * Parse ui-debugger CLI output
 */
function parseUiDebuggerOutput(output: string, spec: UITestSpec): ScenarioResult[] {
  const results: ScenarioResult[] = [];

  // Look for result markers in output
  for (const scenario of spec.scenarios) {
    // Try to find scenario result in output
    const passMatch = output.includes(`✓ ${scenario.name}`) || output.includes(`PASS: ${scenario.name}`);
    const failMatch = output.includes(`✗ ${scenario.name}`) || output.includes(`FAIL: ${scenario.name}`);

    if (passMatch && !failMatch) {
      results.push({
        name: scenario.name,
        success: true,
        steps: scenario.steps.length,
        passed: scenario.steps.length,
        failed: 0,
        errors: [],
      });
    } else {
      // Extract errors from output
      const errorLines = output.split('\n').filter(line =>
        line.toLowerCase().includes('error') ||
        line.toLowerCase().includes('failed') ||
        line.toLowerCase().includes('timeout')
      );

      results.push({
        name: scenario.name,
        success: false,
        steps: scenario.steps.length,
        passed: 0,
        failed: scenario.steps.length,
        errors: errorLines.slice(0, 5),
      });
    }
  }

  return results;
}

/**
 * Run tests using built-in Playwright
 */
async function runWithBuiltIn(
  spec: UITestSpec,
  projectRoot: string,
  options?: VerifyInput['options']
): Promise<ScenarioResult[]> {
  const results: ScenarioResult[] = [];

  // Dynamic import to avoid requiring Playwright when not needed
  let playwright;
  try {
    playwright = await import('playwright');
  } catch {
    return spec.scenarios.map(scenario => ({
      name: scenario.name,
      success: false,
      steps: scenario.steps.length,
      passed: 0,
      failed: scenario.steps.length,
      errors: ['Playwright not installed. Run: npm install playwright'],
    }));
  }

  const browser = await playwright.chromium.launch({
    headless: options?.headless !== false,
  });

  try {
    for (const scenario of spec.scenarios) {
      const result = await runScenarioWithPlaywright(
        browser,
        scenario,
        spec.baseUrl,
        projectRoot,
        options
      );
      results.push(result);
    }
  } finally {
    await browser.close();
  }

  return results;
}

/**
 * Run a single scenario with Playwright
 */
async function runScenarioWithPlaywright(
  browser: any,
  scenario: { name: string; steps: any[]; verify?: any[] },
  baseUrl: string,
  projectRoot: string,
  options?: VerifyInput['options']
): Promise<ScenarioResult> {
  const page = await browser.newPage();
  const errors: string[] = [];
  let passed = 0;
  let failed = 0;
  let screenshotPath: string | undefined;

  try {
    // Collect console errors
    page.on('console', (msg: any) => {
      if (msg.type() === 'error') {
        errors.push(`Console error: ${msg.text()}`);
      }
    });

    // Run steps
    for (const step of scenario.steps) {
      try {
        await runStep(page, step, baseUrl, options?.timeout || 10000);
        passed++;
      } catch (error) {
        failed++;
        errors.push(`Step "${step.action}" failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
      }
    }

    // Run verifications
    if (scenario.verify) {
      for (const check of scenario.verify) {
        try {
          await runVerification(page, check, options?.timeout || 5000);
          passed++;
        } catch (error) {
          failed++;
          errors.push(`Verify "${check.check}" failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
        }
      }
    }

    // Take final screenshot
    const screenshotDir = path.join(projectRoot, '.ui-tests', 'screenshots');
    if (!fs.existsSync(screenshotDir)) {
      fs.mkdirSync(screenshotDir, { recursive: true });
    }
    screenshotPath = path.join(screenshotDir, `${scenario.name.replace(/\s+/g, '-')}.png`);
    await page.screenshot({ path: screenshotPath, fullPage: true });

  } catch (error) {
    errors.push(`Scenario failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
    failed = scenario.steps.length;
    passed = 0;
  } finally {
    await page.close();
  }

  return {
    name: scenario.name,
    success: failed === 0,
    steps: scenario.steps.length + (scenario.verify?.length || 0),
    passed,
    failed,
    errors,
    screenshotPath,
  };
}

/**
 * Execute a test step
 */
async function runStep(page: any, step: any, baseUrl: string, timeout: number): Promise<void> {
  switch (step.action) {
    case 'navigate':
      await page.goto(step.path.startsWith('http') ? step.path : `${baseUrl}${step.path}`, {
        waitUntil: 'networkidle',
        timeout,
      });
      break;

    case 'click':
      await page.click(expandSelector(step.target), { timeout });
      break;

    case 'fill':
      await page.fill(expandSelector(step.target), step.value, { timeout });
      break;

    case 'select':
      await page.selectOption(expandSelector(step.target), step.value, { timeout });
      break;

    case 'wait':
      if (step.ms) {
        await page.waitForTimeout(step.ms);
      } else if (step.for) {
        await page.waitForSelector(expandSelector(step.for), { timeout });
      }
      break;

    case 'hover':
      await page.hover(expandSelector(step.target), { timeout });
      break;

    case 'scroll':
      if (step.target) {
        await page.locator(expandSelector(step.target)).scrollIntoViewIfNeeded({ timeout });
      } else if (step.to === 'bottom') {
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      } else if (step.to === 'top') {
        await page.evaluate(() => window.scrollTo(0, 0));
      }
      break;

    case 'press':
      await page.keyboard.press(step.key);
      break;

    case 'screenshot':
      // Handled separately
      break;

    default:
      throw new Error(`Unknown action: ${step.action}`);
  }
}

/**
 * Execute a verification
 */
async function runVerification(page: any, check: any, timeout: number): Promise<void> {
  switch (check.check) {
    case 'visible':
      await page.waitForSelector(expandSelector(check.target), { state: 'visible', timeout });
      break;

    case 'hidden':
      await page.waitForSelector(expandSelector(check.target), { state: 'hidden', timeout });
      break;

    case 'url':
      const url = page.url();
      if (check.contains && !url.includes(check.contains)) {
        throw new Error(`URL "${url}" does not contain "${check.contains}"`);
      }
      if (check.equals && url !== check.equals) {
        throw new Error(`URL "${url}" does not equal "${check.equals}"`);
      }
      break;

    case 'text':
      const element = await page.waitForSelector(expandSelector(check.target), { timeout });
      const text = await element.textContent();
      if (check.contains && !text?.includes(check.contains)) {
        throw new Error(`Text "${text}" does not contain "${check.contains}"`);
      }
      if (check.equals && text !== check.equals) {
        throw new Error(`Text "${text}" does not equal "${check.equals}"`);
      }
      break;

    case 'value':
      const input = await page.waitForSelector(expandSelector(check.target), { timeout });
      const value = await input.inputValue();
      if (value !== check.equals) {
        throw new Error(`Value "${value}" does not equal "${check.equals}"`);
      }
      break;

    case 'count':
      const count = await page.locator(expandSelector(check.target)).count();
      if (count !== check.equals) {
        throw new Error(`Count ${count} does not equal ${check.equals}`);
      }
      break;

    case 'title':
      const title = await page.title();
      if (check.contains && !title.includes(check.contains)) {
        throw new Error(`Title "${title}" does not contain "${check.contains}"`);
      }
      if (check.equals && title !== check.equals) {
        throw new Error(`Title "${title}" does not equal "${check.equals}"`);
      }
      break;

    case 'noErrors':
      // Already collected via console listener
      break;

    default:
      throw new Error(`Unknown check: ${check.check}`);
  }
}

/**
 * Expand selector shortcuts
 */
function expandSelector(selector: string): string {
  // @name → [data-testid="name"]
  if (selector.startsWith('@')) {
    return `[data-testid="${selector.slice(1)}"]`;
  }

  // text=Login → text content locator
  if (selector.startsWith('text=')) {
    return `text=${selector.slice(5)}`;
  }

  return selector;
}

/**
 * Analyze test results
 */
function analyzeResults(
  results: ScenarioResult[],
  input: VerifyInput
): { success: boolean; summary: string } {
  const total = results.length;
  const passed = results.filter(r => r.success).length;
  const failed = total - passed;

  if (failed === 0) {
    return {
      success: true,
      summary: `All ${total} scenarios passed for ${input.moduleName}`,
    };
  }

  const failedNames = results.filter(r => !r.success).map(r => r.name).join(', ');
  return {
    success: false,
    summary: `${failed}/${total} scenarios failed for ${input.moduleName}: ${failedNames}`,
  };
}

/**
 * Generate debug hypotheses for failures
 */
async function generateDebugHypotheses(
  results: ScenarioResult[],
  spec: UITestSpec,
  input: VerifyInput
): Promise<DebugHypothesis[]> {
  const failures = results.filter(r => !r.success);

  if (failures.length === 0) {
    return [];
  }

  // Build context for hypothesis generation
  const errorContext = failures.map(f => ({
    scenario: f.name,
    errors: f.errors,
  }));

  try {
    // Use the existing hypothesis generator
    // First arg: TestScenario, Second arg: TestResult
    const scenario = {
      id: spec.name,
      name: spec.name,
      description: spec.description || '',
      steps: [],
      generatedAt: new Date().toISOString(),
      baseUrl: spec.baseUrl,
    };
    const testResult = {
      success: false,
      scenarioId: spec.name,
      scenarioName: spec.name,
      stepResults: [],
      totalDuration: 0,
      screenshotPaths: [],
      startedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
    };
    const hypotheses = await generateHypotheses(scenario, testResult);

    return hypotheses.map(h => ({
      probability: h.probability,
      category: h.category,
      description: h.description,
      suggestedFix: h.suggestedFix,
    }));

  } catch {
    // Fallback: generate basic hypotheses from errors
    return failures.flatMap(f => f.errors.map(error => ({
      probability: 'medium' as const,
      category: categorizeError(error),
      description: error,
      suggestedFix: suggestFix(error),
    }))).slice(0, 5);
  }
}

/**
 * Categorize an error message
 */
function categorizeError(error: string): DebugHypothesis['category'] {
  const lower = error.toLowerCase();

  if (lower.includes('timeout')) return 'timing';
  if (lower.includes('api') || lower.includes('fetch') || lower.includes('network')) return 'api';
  if (lower.includes('state') || lower.includes('undefined')) return 'state';
  if (lower.includes('selector') || lower.includes('element') || lower.includes('visible')) return 'ui';

  return 'ui';
}

/**
 * Suggest a fix based on error
 */
function suggestFix(error: string): string {
  const lower = error.toLowerCase();

  if (lower.includes('timeout')) {
    return 'Increase timeout or check if element exists';
  }
  if (lower.includes('selector') || lower.includes('element not found')) {
    return 'Check selector - element may have different class/id';
  }
  if (lower.includes('network') || lower.includes('fetch')) {
    return 'Check API endpoint and server status';
  }
  if (lower.includes('console error')) {
    return 'Fix JavaScript error shown in console';
  }

  return 'Review the error and fix the underlying issue';
}

/**
 * Check if verify loop is currently running
 */
export function isVerifyRunning(): boolean {
  return isRunning;
}

/**
 * Get current module being verified
 */
export function getCurrentModule(): string | null {
  return currentModule;
}
