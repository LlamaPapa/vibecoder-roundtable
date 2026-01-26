/**
 * Auto Test Module
 *
 * Exports all automated UI testing functionality.
 */

// Types
export * from './types.js';

// Scenario Generator
export { generateTestScenario, generateFeatureTest, generateSmokeTest } from './scenarioGenerator.js';

// Playwright Runner
export { runScenario, runScenarios, isPlaywrightAvailable, quickVisualCheck } from './playwrightRunner.js';

// Proof Capture
export { generateProofReport, getProofReports, getProofReport } from './proofCapture.js';

// Debug Feeder
export { generateHypotheses, enrichReportWithHypotheses, formatHypotheses } from './debugFeeder.js';

// Auto Test Runner
export {
  getAutoTestState,
  checkReadiness,
  testModule,
  runSmokeTest,
  runCustomScenario,
  quickVerify,
  getReports,
  getRecentResults,
  clearHistory,
  autoTestEvents,
} from './autoTestRunner.js';
