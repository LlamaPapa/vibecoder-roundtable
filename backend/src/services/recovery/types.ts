/**
 * Recovery System Types
 *
 * Types for handling failures, rollbacks, and safe mode.
 */

export type RecoveryStatus = 'healthy' | 'degraded' | 'recovering' | 'safe-mode' | 'failed';
export type FailureType = 'test' | 'build' | 'runtime' | 'crash' | 'timeout' | 'resource';
export type RecoveryAction = 'rollback' | 'restart' | 'skip' | 'pause' | 'safe-mode' | 'escalate';

export interface RecoveryState {
  status: RecoveryStatus;
  projects: Map<string, ProjectRecoveryState>;
  globalFailures: number;
  consecutiveFailures: number;
  lastHealthCheck: string;
  config: RecoveryConfig;
}

export interface ProjectRecoveryState {
  projectId: string;
  status: RecoveryStatus;
  failures: Failure[];
  rollbacks: Rollback[];
  consecutiveFailures: number;
  lastCheckpoint?: string;
  inSafeMode: boolean;
}

export interface Failure {
  id: string;
  projectId: string;
  type: FailureType;
  message: string;
  stack?: string;
  context?: Record<string, any>;
  recoverable: boolean;
  recoveryAction?: RecoveryAction;
  recovered: boolean;
  timestamp: string;
}

export interface Rollback {
  id: string;
  projectId: string;
  checkpointId: string;
  reason: string;
  filesReverted: string[];
  success: boolean;
  error?: string;
  startedAt: string;
  completedAt?: string;
}

export interface Checkpoint {
  id: string;
  projectId: string;
  projectRoot: string;
  gitCommit: string;
  gitBranch: string;
  description: string;
  files: CheckpointFile[];
  createdAt: string;
  automatic: boolean;
}

export interface CheckpointFile {
  path: string;
  hash: string;
  size: number;
}

export interface RecoveryConfig {
  /** Enable automatic recovery */
  enabled: boolean;
  /** Max consecutive failures before safe mode */
  maxConsecutiveFailures: number;
  /** Max total failures before stopping */
  maxTotalFailures: number;
  /** Auto-create checkpoints before risky operations */
  autoCheckpoint: boolean;
  /** Auto-rollback on failure */
  autoRollback: boolean;
  /** Enter safe mode on critical failure */
  safeModeEnabled: boolean;
  /** Max rollbacks per project */
  maxRollbacksPerProject: number;
  /** Checkpoint retention (keep last N) */
  checkpointRetention: number;
  /** Health check interval in ms */
  healthCheckInterval: number;
}

export interface RecoveryPlan {
  projectId: string;
  failure: Failure;
  actions: PlannedAction[];
  estimatedSuccess: number;
  requiresHuman: boolean;
}

export interface PlannedAction {
  action: RecoveryAction;
  description: string;
  order: number;
  automatic: boolean;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped';
  result?: string;
}
