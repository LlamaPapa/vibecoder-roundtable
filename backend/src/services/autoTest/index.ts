/**
 * Auto Test Module
 *
 * Exports all automated UI testing functionality.
 * Supports both built-in Playwright runner and ui-debugger integration.
 */

// Types
export * from './types.js';

// Scenario Generator (built-in)
export { generateTestScenario, generateFeatureTest, generateSmokeTest } from './scenarioGenerator.js';

// Playwright Runner (built-in)
export { runScenario, runScenarios, isPlaywrightAvailable, quickVisualCheck } from './playwrightRunner.js';

// Proof Capture
export { generateProofReport, getProofReports, getProofReport } from './proofCapture.js';

// Debug Feeder
export {
  generateHypotheses,
  enrichReportWithHypotheses,
  formatHypotheses,
  generateHypothesesFromBundle,
  analyzeUiDebuggerResult,
} from './debugFeeder.js';
export type { UiDebuggerAnalysis } from './debugFeeder.js';

// Flow Generator (for ui-debugger)
export {
  generateFlow,
  generateSmokeFlow,
  ensureUiDebuggerConfig,
} from './flowGenerator.js';
export type { FlowGenerationInput, GeneratedFlow } from './flowGenerator.js';

// UI Debugger Runner
export {
  isUiDebuggerAvailable,
  runFlow,
  runAllFlows,
  listFlows,
  initProject as initUiDebugger,
} from './uiDebuggerRunner.js';
export type { RunSummary, FlowRunResult } from './uiDebuggerRunner.js';

// Auto Test Runner (orchestrator)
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

// Auto-Fix Loop
export {
  runAutoFixLoop,
  generateAutoFixReport,
  autoFixEvents,
} from './autoFixLoop.js';
export type { FixAttempt, AutoFixResult, AutoFixConfig } from './autoFixLoop.js';

// Screenshot Annotator (AI Vision)
export {
  analyzeScreenshot,
  compareScreenshots,
  analyzeFailure,
  analyzeTestRun,
  formatAnnotationMarkdown,
} from './screenshotAnnotator.js';
export type {
  ScreenshotAnnotation,
  VisibleElement,
  PotentialIssue,
  UIState,
  ScreenshotComparison,
} from './screenshotAnnotator.js';

// Browser Capture (Console/Network)
export {
  createCapture,
  setupPageCapture,
  capturePerformanceMetrics,
  getErrors,
  formatCaptureMarkdown,
  createDiagnosticSummary,
} from './browserCapture.js';
export type {
  ConsoleMessage,
  NetworkRequest,
  NetworkResponse,
  FailedRequest,
  PerformanceMetrics,
  BrowserCapture,
} from './browserCapture.js';
