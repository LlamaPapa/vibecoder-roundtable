/**
 * Integration Test Types
 *
 * Types for running comprehensive end-to-end tests
 * after all modules are complete.
 */

export type IntegrationTestStatus = 'pending' | 'running' | 'passed' | 'failed' | 'skipped';

export interface UserJourney {
  id: string;
  name: string;
  description: string;
  steps: JourneyStep[];
  criticalPath: boolean; // If true, failure blocks sign-off
  timeout: number; // ms
}

export interface JourneyStep {
  id: string;
  order: number;
  action: string;
  target?: string;
  value?: string;
  assertion?: string;
  screenshot?: boolean;
}

export interface IntegrationTestSuite {
  id: string;
  projectId: string;
  journeys: UserJourney[];
  status: IntegrationTestStatus;
  createdAt: string;
}

export interface JourneyResult {
  journeyId: string;
  journeyName: string;
  status: IntegrationTestStatus;
  stepResults: StepResult[];
  screenshots: string[];
  duration: number;
  error?: string;
}

export interface StepResult {
  stepId: string;
  passed: boolean;
  duration: number;
  error?: string;
  screenshot?: string;
}

export interface IntegrationTestResult {
  id: string;
  suiteId: string;
  projectId: string;
  status: IntegrationTestStatus;
  journeyResults: JourneyResult[];
  summary: TestSummary;
  startedAt: string;
  completedAt: string;
  duration: number;
}

export interface TestSummary {
  totalJourneys: number;
  passed: number;
  failed: number;
  skipped: number;
  criticalFailures: number;
  passRate: number;
}

export interface IntegrationTestConfig {
  baseUrl: string;
  timeout: number;
  retries: number;
  parallel: boolean;
  screenshotOnFailure: boolean;
  screenshotOnSuccess: boolean;
  headless: boolean;
  slowMo: number;
}
