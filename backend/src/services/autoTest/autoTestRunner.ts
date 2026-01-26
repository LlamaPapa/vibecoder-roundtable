/**
 * Auto Test Runner
 *
 * Main orchestrator for automated UI testing:
 * 1. Generate test scenario for a module
 * 2. Run the scenario with Playwright
 * 3. Capture proof (screenshots, video)
 * 4. Generate hypotheses if failed
 * 5. Return complete proof report
 */

import { EventEmitter } from 'events';
import {
  TestScenario,
  TestResult,
  ProofReport,
  UITestConfig,
  GenerateScenarioInput,
  AutoTestState,
} from './types.js';
import { generateTestScenario, generateSmokeTest } from './scenarioGenerator.js';
import { runScenario, isPlaywrightAvailable, quickVisualCheck } from './playwrightRunner.js';
import { generateProofReport, getProofReports } from './proofCapture.js';
import { generateHypotheses, enrichReportWithHypotheses } from './debugFeeder.js';

// State
let state: AutoTestState = {
  isRunning: false,
  currentScenario: null,
  currentStep: 0,
  results: [],
};

// Events
export const autoTestEvents = new EventEmitter();

/**
 * Get current state
 */
export function getAutoTestState(): AutoTestState {
  return { ...state };
}

/**
 * Check system readiness
 */
export async function checkReadiness(): Promise<{
  ready: boolean;
  playwrightInstalled: boolean;
  message: string;
}> {
  const playwrightInstalled = await isPlaywrightAvailable();

  if (!playwrightInstalled) {
    return {
      ready: false,
      playwrightInstalled: false,
      message: 'Playwright not installed. Run: npm install playwright && npx playwright install chromium',
    };
  }

  return {
    ready: true,
    playwrightInstalled: true,
    message: 'Ready to run UI tests',
  };
}

/**
 * Run a full test cycle for a module
 */
export async function testModule(
  moduleId: string,
  moduleName: string,
  moduleDescription: string,
  filesCreated: string[],
  projectRoot: string,
  baseUrl: string,
  codebaseContext?: string
): Promise<ProofReport> {
  state.isRunning = true;
  autoTestEvents.emit('testStarted', { moduleId, moduleName });

  try {
    // 1. Generate test scenario
    autoTestEvents.emit('phaseChanged', 'generating');
    const scenario = await generateTestScenario({
      moduleName,
      moduleDescription,
      filesCreated,
      codebaseContext: codebaseContext || '',
      baseUrl,
    });
    scenario.moduleId = moduleId;
    state.currentScenario = scenario;
    autoTestEvents.emit('scenarioGenerated', scenario);

    // 2. Run the scenario
    autoTestEvents.emit('phaseChanged', 'running');
    const result = await runScenario(scenario, projectRoot, { baseUrl });
    state.results.push(result);
    autoTestEvents.emit('scenarioCompleted', result);

    // 3. Generate proof report
    autoTestEvents.emit('phaseChanged', 'reporting');
    let report = await generateProofReport(
      scenario,
      result,
      projectRoot,
      moduleId,
      moduleName
    );

    // 4. If failed, generate hypotheses
    if (!result.success) {
      autoTestEvents.emit('phaseChanged', 'debugging');
      report = await enrichReportWithHypotheses(report, scenario, codebaseContext);
      autoTestEvents.emit('hypothesesGenerated', report.hypothesis);
    }

    autoTestEvents.emit('testCompleted', report);
    return report;

  } finally {
    state.isRunning = false;
    state.currentScenario = null;
    state.currentStep = 0;
  }
}

/**
 * Run a quick smoke test
 */
export async function runSmokeTest(
  projectRoot: string,
  baseUrl: string,
  pages: string[] = ['/']
): Promise<ProofReport> {
  state.isRunning = true;
  autoTestEvents.emit('testStarted', { type: 'smoke' });

  try {
    // Generate smoke test scenario
    const scenario = await generateSmokeTest(
      'Application smoke test',
      pages,
      baseUrl
    );
    state.currentScenario = scenario;

    // Run it
    const result = await runScenario(scenario, projectRoot, { baseUrl });
    state.results.push(result);

    // Generate report
    let report = await generateProofReport(
      scenario,
      result,
      projectRoot,
      undefined,
      'Smoke Test'
    );

    if (!result.success) {
      report = await enrichReportWithHypotheses(report, scenario);
    }

    autoTestEvents.emit('testCompleted', report);
    return report;

  } finally {
    state.isRunning = false;
    state.currentScenario = null;
  }
}

/**
 * Run a custom scenario
 */
export async function runCustomScenario(
  scenario: TestScenario,
  projectRoot: string,
  config?: Partial<UITestConfig>
): Promise<ProofReport> {
  state.isRunning = true;
  state.currentScenario = scenario;
  autoTestEvents.emit('testStarted', { scenarioId: scenario.id });

  try {
    // Run the scenario
    const result = await runScenario(scenario, projectRoot, config);
    state.results.push(result);

    // Generate report
    let report = await generateProofReport(
      scenario,
      result,
      projectRoot,
      scenario.moduleId,
      scenario.name
    );

    if (!result.success) {
      report = await enrichReportWithHypotheses(report, scenario);
    }

    autoTestEvents.emit('testCompleted', report);
    return report;

  } finally {
    state.isRunning = false;
    state.currentScenario = null;
  }
}

/**
 * Quick visual verification
 */
export async function quickVerify(
  baseUrl: string,
  projectRoot: string
): Promise<{ success: boolean; screenshotPath?: string; error?: string }> {
  return quickVisualCheck(baseUrl, projectRoot);
}

/**
 * Get all test reports for a project
 */
export async function getReports(projectRoot: string): Promise<ProofReport[]> {
  return getProofReports(projectRoot);
}

/**
 * Get recent test results
 */
export function getRecentResults(): TestResult[] {
  return [...state.results].reverse().slice(0, 10);
}

/**
 * Clear test history
 */
export function clearHistory(): void {
  state.results = [];
}
