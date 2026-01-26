/**
 * Debug Agent Types
 *
 * Types for the central debugging coordinator that receives failures,
 * queues them, runs diagnostics, and coordinates fixes.
 */

export type DebugTaskStatus = 'queued' | 'analyzing' | 'fixing' | 'retesting' | 'resolved' | 'failed' | 'escalated';
export type DebugTaskPriority = 'critical' | 'high' | 'medium' | 'low';
export type FailureSource = 'unit-test' | 'type-check' | 'lint' | 'ui-test' | 'integration-test' | 'manual';

export interface DebugTask {
  id: string;
  projectId: string;
  moduleId?: string;
  source: FailureSource;
  priority: DebugTaskPriority;
  status: DebugTaskStatus;

  // Failure details
  failure: FailureDetails;

  // Analysis results
  analysis?: DebugAnalysis;

  // Fix attempts
  fixAttempts: FixAttempt[];

  // Metadata
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string;
  escalatedAt?: string;
  escalationReason?: string;
}

export interface FailureDetails {
  type: 'test' | 'build' | 'runtime' | 'visual';
  message: string;
  stack?: string;
  file?: string;
  line?: number;

  // For UI failures
  screenshots?: string[];
  tracePath?: string;

  // For test failures
  testName?: string;
  expectedResult?: string;
  actualResult?: string;

  // For build failures
  errorCode?: string;

  // Raw data
  rawOutput?: string;
}

export interface DebugAnalysis {
  id: string;
  hypotheses: DebugHypothesis[];
  rootCause?: RootCause;
  affectedFiles: string[];
  suggestedStrategy: DebugStrategy;
  confidence: number; // 0-1
  analyzedAt: string;
}

export interface DebugHypothesis {
  id: string;
  probability: 'high' | 'medium' | 'low';
  category: 'ui' | 'api' | 'state' | 'timing' | 'data' | 'config' | 'dependency';
  description: string;
  suggestedFix: string;
  affectedFiles?: string[];
}

export interface RootCause {
  file: string;
  line?: number;
  description: string;
  confidence: number;
  gitBlame?: {
    commit: string;
    author: string;
    date: string;
  };
}

export type DebugStrategy = 'auto-fix' | 'targeted-fix' | 'rollback' | 'manual' | 'skip';

export interface FixAttempt {
  id: string;
  attemptNumber: number;
  strategy: DebugStrategy;
  hypothesis?: DebugHypothesis;
  prompt?: string;
  executionOutput?: string;
  success: boolean;
  testsPassed?: boolean;
  timestamp: string;
  duration: number;
}

export interface DebugAgentState {
  isRunning: boolean;
  currentTask: DebugTask | null;
  queueLength: number;
  tasksProcessed: number;
  tasksResolved: number;
  tasksFailed: number;
}

export interface DebugAgentConfig {
  maxAttempts: number;
  maxConcurrent: number;
  retryDelay: number;
  autoEscalateAfter: number; // attempts before escalating
  enableAutoFix: boolean;
  enableRollback: boolean;
}

export interface DebugAgentEvents {
  onTaskQueued: (task: DebugTask) => void;
  onTaskStarted: (task: DebugTask) => void;
  onAnalysisComplete: (task: DebugTask, analysis: DebugAnalysis) => void;
  onFixAttempt: (task: DebugTask, attempt: FixAttempt) => void;
  onTaskResolved: (task: DebugTask) => void;
  onTaskFailed: (task: DebugTask) => void;
  onTaskEscalated: (task: DebugTask, reason: string) => void;
}
