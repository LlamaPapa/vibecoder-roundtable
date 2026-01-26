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

// Verify Loop (auto-wire)
export {
  verify,
  isVerifyRunning,
  getCurrentModule,
  verifyLoopEvents,
} from './verifyLoop.js';
export type { VerifyInput, VerifyResult, ScenarioResult } from './verifyLoop.js';

// Agent Log Reader
export {
  findLatestRoundtable,
  findRoundtableBySnapshot,
  extractInsights,
  formatInsightsForTestSpec,
  getProjectInsights,
} from './agentLogReader.js';
export type { AgentConcern, AgentReview, RoundtableArtifact, AgentInsights } from './agentLogReader.js';

// Verify Gate
export {
  getGateState,
  getProjectGates,
  canProceed,
  initGate,
  verifyAndGate,
  overrideGate,
  resetGate,
  clearProjectGates,
  getGateSummary,
  requireGatePassed,
  gateEvents,
} from './verifyGate.js';
export type { GateStatus, GateState, GateConfig } from './verifyGate.js';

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

// Documentation Reader
export {
  findDocFiles,
  readProjectDocs,
  findRelatedCodeFiles,
} from './docReader.js';
export type {
  DocFile,
  ImplementedFeature,
  ProjectDocs,
} from './docReader.js';

// Documentation Creator
export {
  createImplementationReport,
  saveReport as saveImplementationReport,
} from './docCreator.js';
export type {
  TestableItem,
  ImplementationReport,
  CreateReportInput,
} from './docCreator.js';
