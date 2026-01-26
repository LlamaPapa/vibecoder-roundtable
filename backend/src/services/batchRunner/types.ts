/**
 * Batch Runner Types
 *
 * Types for the prompt queue and batch execution system.
 */

export type PromptStatus = 'pending' | 'running' | 'completed' | 'failed' | 'paused';

export interface QueuedPrompt {
  id: string;
  index: number;
  prompt: string;
  description?: string;
  status: PromptStatus;
  output?: string;
  error?: string;
  startedAt?: string;
  completedAt?: string;
  validationResult?: ValidationGateResult;
}

export interface PromptQueue {
  id: string;
  name: string;
  projectRoot: string;
  prompts: QueuedPrompt[];
  currentIndex: number;
  status: 'idle' | 'running' | 'paused' | 'completed' | 'failed';
  createdAt: string;
  updatedAt: string;
}

export interface ValidationGateResult {
  passed: boolean;
  errors: number;
  warnings: number;
  issues: Array<{
    severity: 'error' | 'warning';
    message: string;
    file?: string;
  }>;
}

export interface ExecutionResult {
  success: boolean;
  output: string;
  error?: string;
  exitCode: number;
  durationMs: number;
  filesChanged?: string[];
}

export interface BatchRunnerConfig {
  projectRoot: string;
  validateAfterEach: boolean;
  stopOnError: boolean;
  stopOnValidationFailure: boolean;
  timeoutMs: number;
}

export interface BatchRunnerState {
  queue: PromptQueue | null;
  config: BatchRunnerConfig;
  isRunning: boolean;
  isPaused: boolean;
}

export interface BatchRunnerEvents {
  onPromptStart: (prompt: QueuedPrompt) => void;
  onPromptComplete: (prompt: QueuedPrompt, result: ExecutionResult) => void;
  onPromptFailed: (prompt: QueuedPrompt, error: string) => void;
  onValidationComplete: (prompt: QueuedPrompt, result: ValidationGateResult) => void;
  onQueueComplete: (queue: PromptQueue) => void;
  onQueuePaused: (queue: PromptQueue, reason: string) => void;
}
