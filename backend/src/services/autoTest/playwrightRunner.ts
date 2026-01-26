/**
 * Playwright Runner
 *
 * Executes test scenarios using Playwright in headless mode.
 * Captures screenshots and optional video.
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { TestScenario, TestResult, StepResult, UITestConfig } from './types.js';

// Dynamic import for Playwright (may not be installed)
// Using 'any' type since Playwright is an optional dependency
let playwright: any = null;

async function getPlaywright() {
  if (playwright) return playwright;
  try {
    // @ts-ignore - Playwright is an optional dependency
    playwright = await import('playwright');
    return playwright;
  } catch {
    return null;
  }
}

const DEFAULT_CONFIG: UITestConfig = {
  baseUrl: 'http://localhost:5173',
  headless: true,
  timeout: 30000,
  screenshotOnEachStep: true,
  recordVideo: false,
  viewport: { width: 1280, height: 720 },
};

/**
 * Check if Playwright is available
 */
export async function isPlaywrightAvailable(): Promise<boolean> {
  const pw = await getPlaywright();
  return pw !== null;
}

/**
 * Run a test scenario
 */
export async function runScenario(
  scenario: TestScenario,
  projectRoot: string,
  config: Partial<UITestConfig> = {}
): Promise<TestResult> {
  const fullConfig = { ...DEFAULT_CONFIG, ...config, baseUrl: scenario.baseUrl || config.baseUrl || DEFAULT_CONFIG.baseUrl };
  const startedAt = new Date().toISOString();
  const stepResults: StepResult[] = [];
  const screenshotPaths: string[] = [];
  let videoPath: string | undefined;

  const pw = await getPlaywright();
  if (!pw) {
    // Playwright not available - return mock result
    return {
      scenarioId: scenario.id,
      scenarioName: scenario.name,
      success: false,
      stepResults: [{
        stepId: 'error',
        success: false,
        error: 'Playwright not installed. Run: npm install playwright && npx playwright install',
        duration: 0,
      }],
      totalDuration: 0,
      screenshotPaths: [],
      startedAt,
      completedAt: new Date().toISOString(),
    };
  }

  // Create output directory
  const outputDir = path.join(projectRoot, '.auto-test', 'runs', uuidv4());
  await fs.mkdir(outputDir, { recursive: true });

  let browser;
  let context;
  let page;

  try {
    // Launch browser
    browser = await pw.chromium.launch({ headless: fullConfig.headless });

    // Create context with video if enabled
    const contextOptions: Record<string, unknown> = {
      viewport: fullConfig.viewport,
    };

    if (fullConfig.recordVideo) {
      contextOptions.recordVideo = { dir: outputDir };
    }

    context = await browser.newContext(contextOptions);
    page = await context.newPage();

    // Set default timeout
    page.setDefaultTimeout(fullConfig.timeout);

    // Run each step
    for (const step of scenario.steps) {
      const stepStart = Date.now();
      let success = true;
      let error: string | undefined;
      let screenshotPath: string | undefined;

      try {
        switch (step.action) {
          case 'navigate':
            const url = step.target?.startsWith('http')
              ? step.target
              : `${fullConfig.baseUrl}${step.target}`;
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
            } else if (step.value) {
              await page.waitForTimeout(parseInt(step.value));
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
            // Always take screenshot for this action
            break;
        }

        // Take screenshot if configured or if this is a screenshot step
        if (fullConfig.screenshotOnEachStep || step.action === 'screenshot') {
          const screenshotFile = `step-${step.order}-${step.action}.png`;
          screenshotPath = path.join(outputDir, screenshotFile);
          await page.screenshot({ path: screenshotPath, fullPage: false });
          screenshotPaths.push(screenshotPath);
        }

      } catch (err) {
        success = false;
        error = err instanceof Error ? err.message : String(err);

        // Take error screenshot
        try {
          const errorScreenshotFile = `step-${step.order}-ERROR.png`;
          screenshotPath = path.join(outputDir, errorScreenshotFile);
          await page.screenshot({ path: screenshotPath, fullPage: true });
          screenshotPaths.push(screenshotPath);
        } catch {
          // Ignore screenshot errors
        }
      }

      stepResults.push({
        stepId: step.id,
        success,
        error,
        screenshotPath,
        duration: Date.now() - stepStart,
      });

      // Stop on first failure
      if (!success) {
        break;
      }
    }

    // Get video path if recorded
    if (fullConfig.recordVideo) {
      await page.close();
      const video = page.video();
      if (video) {
        videoPath = await video.path();
      }
    }

  } catch (err) {
    stepResults.push({
      stepId: 'browser-error',
      success: false,
      error: err instanceof Error ? err.message : String(err),
      duration: 0,
    });
  } finally {
    if (browser) {
      await browser.close();
    }
  }

  const completedAt = new Date().toISOString();
  const success = stepResults.every(r => r.success);

  return {
    scenarioId: scenario.id,
    scenarioName: scenario.name,
    success,
    stepResults,
    totalDuration: stepResults.reduce((sum, r) => sum + r.duration, 0),
    screenshotPaths,
    videoPath,
    startedAt,
    completedAt,
  };
}

/**
 * Run multiple scenarios
 */
export async function runScenarios(
  scenarios: TestScenario[],
  projectRoot: string,
  config: Partial<UITestConfig> = {}
): Promise<TestResult[]> {
  const results: TestResult[] = [];

  for (const scenario of scenarios) {
    const result = await runScenario(scenario, projectRoot, config);
    results.push(result);
  }

  return results;
}

/**
 * Quick check - just navigate to base URL and screenshot
 */
export async function quickVisualCheck(
  baseUrl: string,
  projectRoot: string
): Promise<{ success: boolean; screenshotPath?: string; error?: string }> {
  const pw = await getPlaywright();
  if (!pw) {
    return { success: false, error: 'Playwright not installed' };
  }

  const outputDir = path.join(projectRoot, '.auto-test', 'quick-checks');
  await fs.mkdir(outputDir, { recursive: true });

  let browser;
  try {
    browser = await pw.chromium.launch({ headless: true });
    const page = await browser.newPage();
    await page.goto(baseUrl, { waitUntil: 'networkidle', timeout: 30000 });

    const screenshotPath = path.join(outputDir, `check-${Date.now()}.png`);
    await page.screenshot({ path: screenshotPath, fullPage: true });

    return { success: true, screenshotPath };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    if (browser) {
      await browser.close();
    }
  }
}
