/**
 * Automated UI Testing Types
 *
 * Types for the automated UI test generation and execution system.
 */

export interface TestStep {
  id: string;
  order: number;
  action: 'navigate' | 'click' | 'type' | 'wait' | 'assert' | 'screenshot';
  target?: string; // CSS selector or URL
  value?: string; // Text to type or assertion value
  description: string;
}

export interface TestScenario {
  id: string;
  name: string;
  description: string;
  moduleId?: string;
  steps: TestStep[];
  generatedAt: string;
  baseUrl: string;
}

export interface StepResult {
  stepId: string;
  success: boolean;
  error?: string;
  screenshotPath?: string;
  duration: number;
}

export interface TestResult {
  scenarioId: string;
  scenarioName: string;
  success: boolean;
  stepResults: StepResult[];
  totalDuration: number;
  screenshotPaths: string[];
  videoPath?: string;
  startedAt: string;
  completedAt: string;
}

export interface ProofReport {
  id: string;
  moduleId?: string;
  moduleName?: string;
  testResult: TestResult;
  summary: string;
  hypothesis?: DebugHypothesis[];
  reportPath: string;
  generatedAt: string;
}

export interface DebugHypothesis {
  id: string;
  probability: 'high' | 'medium' | 'low';
  category: 'ui' | 'api' | 'state' | 'timing' | 'data';
  description: string;
  suggestedFix: string;
  relatedStep?: string;
  relatedFile?: string;
}

export interface UITestConfig {
  baseUrl: string;
  headless: boolean;
  timeout: number;
  screenshotOnEachStep: boolean;
  recordVideo: boolean;
  viewport: { width: number; height: number };
}

export interface GenerateScenarioInput {
  moduleName: string;
  moduleDescription: string;
  filesCreated: string[];
  codebaseContext: string;
  baseUrl: string;
}

export interface AutoTestState {
  isRunning: boolean;
  currentScenario: TestScenario | null;
  currentStep: number;
  results: TestResult[];
}
