/**
 * Recovery System
 *
 * Handles failures, automatic rollbacks, and safe mode for the debugging pipeline.
 * Integrates with git checkpoints for state recovery.
 */

import { EventEmitter } from 'events';
import { v4 as uuidv4 } from 'uuid';
import { exec } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs/promises';
import * as path from 'path';
import {
  RecoveryState,
  RecoveryStatus,
  RecoveryConfig,
  ProjectRecoveryState,
  Failure,
  FailureType,
  Rollback,
  Checkpoint,
  CheckpointFile,
  RecoveryAction,
  RecoveryPlan,
  PlannedAction,
} from './types.js';

const execAsync = promisify(exec);

// Event emitter
export const recoveryEvents = new EventEmitter();

// Default configuration
const DEFAULT_CONFIG: RecoveryConfig = {
  enabled: true,
  maxConsecutiveFailures: 3,
  maxTotalFailures: 10,
  autoCheckpoint: true,
  autoRollback: true,
  safeModeEnabled: true,
  maxRollbacksPerProject: 5,
  checkpointRetention: 10,
  healthCheckInterval: 60000,
};

// State
let config: RecoveryConfig = { ...DEFAULT_CONFIG };
let globalStatus: RecoveryStatus = 'healthy';
let globalFailures = 0;
let consecutiveFailures = 0;
let lastHealthCheck = new Date().toISOString();
const projectStates: Map<string, ProjectRecoveryState> = new Map();
const checkpoints: Map<string, Checkpoint> = new Map();
const failures: Map<string, Failure> = new Map();
const rollbacks: Map<string, Rollback> = new Map();
let healthCheckInterval: NodeJS.Timeout | null = null;

/**
 * Configure recovery system
 */
export function configure(newConfig: Partial<RecoveryConfig>): void {
  config = { ...config, ...newConfig };
  recoveryEvents.emit('configured', config);

  // Update health check interval
  if (healthCheckInterval) {
    clearInterval(healthCheckInterval);
  }
  if (config.enabled) {
    healthCheckInterval = setInterval(runHealthCheck, config.healthCheckInterval);
  }
}

/**
 * Get recovery state
 */
export function getState(): {
  status: RecoveryStatus;
  globalFailures: number;
  consecutiveFailures: number;
  lastHealthCheck: string;
  config: RecoveryConfig;
  projectStates: ProjectRecoveryState[];
} {
  return {
    status: globalStatus,
    globalFailures,
    consecutiveFailures,
    lastHealthCheck,
    config,
    projectStates: Array.from(projectStates.values()),
  };
}

/**
 * Initialize recovery tracking for a project
 */
export function initProject(projectId: string): ProjectRecoveryState {
  const state: ProjectRecoveryState = {
    projectId,
    status: 'healthy',
    failures: [],
    rollbacks: [],
    consecutiveFailures: 0,
    inSafeMode: false,
  };

  projectStates.set(projectId, state);
  recoveryEvents.emit('projectInitialized', state);

  return state;
}

/**
 * Get project recovery state
 */
export function getProjectState(projectId: string): ProjectRecoveryState | null {
  return projectStates.get(projectId) || null;
}

/**
 * Report a failure
 */
export async function reportFailure(
  projectId: string,
  type: FailureType,
  message: string,
  options: {
    stack?: string;
    context?: Record<string, any>;
    recoverable?: boolean;
  } = {}
): Promise<Failure> {
  // Ensure project state exists
  if (!projectStates.has(projectId)) {
    initProject(projectId);
  }

  const projectState = projectStates.get(projectId)!;

  const failure: Failure = {
    id: uuidv4(),
    projectId,
    type,
    message,
    stack: options.stack,
    context: options.context,
    recoverable: options.recoverable ?? true,
    recovered: false,
    timestamp: new Date().toISOString(),
  };

  failures.set(failure.id, failure);
  projectState.failures.push(failure);
  projectState.consecutiveFailures++;
  globalFailures++;
  consecutiveFailures++;

  recoveryEvents.emit('failureReported', failure);

  // Check thresholds
  await checkThresholds(projectState, failure);

  // Attempt automatic recovery
  if (config.enabled && failure.recoverable) {
    await attemptRecovery(failure);
  }

  return failure;
}

/**
 * Check failure thresholds and take action
 */
async function checkThresholds(
  projectState: ProjectRecoveryState,
  failure: Failure
): Promise<void> {
  // Project-level checks
  if (projectState.consecutiveFailures >= config.maxConsecutiveFailures) {
    if (config.safeModeEnabled && !projectState.inSafeMode) {
      await enterSafeMode(projectState.projectId, 'Max consecutive failures reached');
    }
  }

  // Global checks
  if (globalFailures >= config.maxTotalFailures) {
    globalStatus = 'failed';
    recoveryEvents.emit('systemFailed', {
      reason: 'Max total failures reached',
      failures: globalFailures,
    });
  }

  // Update statuses
  updateStatus(projectState);
}

/**
 * Update project and global status
 */
function updateStatus(projectState: ProjectRecoveryState): void {
  // Project status
  if (projectState.inSafeMode) {
    projectState.status = 'safe-mode';
  } else if (projectState.consecutiveFailures > 0) {
    projectState.status = 'degraded';
  } else {
    projectState.status = 'healthy';
  }

  // Global status
  const projectStatuses = Array.from(projectStates.values()).map(p => p.status);
  if (projectStatuses.some(s => s === 'failed')) {
    globalStatus = 'failed';
  } else if (projectStatuses.some(s => s === 'safe-mode')) {
    globalStatus = 'safe-mode';
  } else if (projectStatuses.some(s => s === 'degraded' || s === 'recovering')) {
    globalStatus = 'degraded';
  } else {
    globalStatus = 'healthy';
  }
}

/**
 * Attempt automatic recovery
 */
async function attemptRecovery(failure: Failure): Promise<boolean> {
  const plan = await createRecoveryPlan(failure);

  if (plan.requiresHuman) {
    recoveryEvents.emit('humanInterventionRequired', plan);
    return false;
  }

  recoveryEvents.emit('recoveryStarted', plan);

  for (const action of plan.actions) {
    if (!config.enabled) break;

    action.status = 'running';
    recoveryEvents.emit('recoveryActionStarted', action);

    try {
      const result = await executeRecoveryAction(failure, action);
      action.status = 'completed';
      action.result = result;
      recoveryEvents.emit('recoveryActionCompleted', action);

      if (action.action === 'rollback' && result === 'success') {
        failure.recovered = true;
        failure.recoveryAction = 'rollback';
        break;
      }
    } catch (error) {
      action.status = 'failed';
      action.result = error instanceof Error ? error.message : String(error);
      recoveryEvents.emit('recoveryActionFailed', action);
    }
  }

  const success = failure.recovered;
  if (success) {
    const projectState = projectStates.get(failure.projectId);
    if (projectState) {
      projectState.consecutiveFailures = 0;
      updateStatus(projectState);
    }
    consecutiveFailures = 0;
    recoveryEvents.emit('recoverySucceeded', failure);
  } else {
    recoveryEvents.emit('recoveryFailed', failure, plan);
  }

  return success;
}

/**
 * Create a recovery plan for a failure
 */
async function createRecoveryPlan(failure: Failure): Promise<RecoveryPlan> {
  const actions: PlannedAction[] = [];
  let requiresHuman = false;
  let order = 0;

  // Determine actions based on failure type
  switch (failure.type) {
    case 'test':
      // Test failures: try rollback first
      if (config.autoRollback) {
        actions.push({
          action: 'rollback',
          description: 'Rollback to last checkpoint',
          order: order++,
          automatic: true,
          status: 'pending',
        });
      }
      break;

    case 'build':
      // Build failures: rollback is essential
      if (config.autoRollback) {
        actions.push({
          action: 'rollback',
          description: 'Rollback to last successful build',
          order: order++,
          automatic: true,
          status: 'pending',
        });
      }
      break;

    case 'crash':
    case 'runtime':
      // Runtime issues: restart first, then rollback
      actions.push({
        action: 'restart',
        description: 'Restart services',
        order: order++,
        automatic: true,
        status: 'pending',
      });
      if (config.autoRollback) {
        actions.push({
          action: 'rollback',
          description: 'Rollback if restart fails',
          order: order++,
          automatic: true,
          status: 'pending',
        });
      }
      break;

    case 'timeout':
      // Timeout: skip and continue
      actions.push({
        action: 'skip',
        description: 'Skip timed out operation',
        order: order++,
        automatic: true,
        status: 'pending',
      });
      break;

    case 'resource':
      // Resource issues: pause and escalate
      actions.push({
        action: 'pause',
        description: 'Pause pipeline',
        order: order++,
        automatic: true,
        status: 'pending',
      });
      requiresHuman = true;
      break;
  }

  // If nothing worked, escalate
  if (!failure.recoverable || actions.length === 0) {
    actions.push({
      action: 'escalate',
      description: 'Escalate to human',
      order: order++,
      automatic: false,
      status: 'pending',
    });
    requiresHuman = true;
  }

  return {
    projectId: failure.projectId,
    failure,
    actions,
    estimatedSuccess: requiresHuman ? 0.3 : 0.7,
    requiresHuman,
  };
}

/**
 * Execute a recovery action
 */
async function executeRecoveryAction(
  failure: Failure,
  action: PlannedAction
): Promise<string> {
  switch (action.action) {
    case 'rollback':
      return executeRollback(failure.projectId);

    case 'restart':
      return executeRestart(failure.projectId);

    case 'skip':
      return 'skipped';

    case 'pause':
      return executePause(failure.projectId);

    case 'safe-mode':
      await enterSafeMode(failure.projectId, failure.message);
      return 'entered safe mode';

    case 'escalate':
      recoveryEvents.emit('escalated', failure);
      return 'escalated';

    default:
      return 'unknown action';
  }
}

/**
 * Execute rollback to last checkpoint
 */
async function executeRollback(projectId: string): Promise<string> {
  const projectState = projectStates.get(projectId);
  if (!projectState?.lastCheckpoint) {
    throw new Error('No checkpoint available for rollback');
  }

  // Check rollback limit
  const projectRollbacks = projectState.rollbacks.length;
  if (projectRollbacks >= config.maxRollbacksPerProject) {
    throw new Error('Max rollbacks reached for project');
  }

  const checkpoint = checkpoints.get(projectState.lastCheckpoint);
  if (!checkpoint) {
    throw new Error('Checkpoint not found');
  }

  const rollback: Rollback = {
    id: uuidv4(),
    projectId,
    checkpointId: checkpoint.id,
    reason: 'Automatic recovery',
    filesReverted: [],
    success: false,
    startedAt: new Date().toISOString(),
  };

  rollbacks.set(rollback.id, rollback);
  projectState.rollbacks.push(rollback);

  recoveryEvents.emit('rollbackStarted', rollback);

  try {
    // Git reset to checkpoint commit
    await execAsync(`git reset --hard ${checkpoint.gitCommit}`, {
      cwd: checkpoint.projectRoot,
      timeout: 30000,
    });

    rollback.success = true;
    rollback.filesReverted = checkpoint.files.map(f => f.path);
    rollback.completedAt = new Date().toISOString();

    recoveryEvents.emit('rollbackCompleted', rollback);

    return 'success';
  } catch (error) {
    rollback.success = false;
    rollback.error = error instanceof Error ? error.message : String(error);
    rollback.completedAt = new Date().toISOString();

    recoveryEvents.emit('rollbackFailed', rollback);

    throw error;
  }
}

/**
 * Execute restart (emit event for external handling)
 */
async function executeRestart(projectId: string): Promise<string> {
  recoveryEvents.emit('restartRequested', projectId);
  return 'restart requested';
}

/**
 * Execute pause
 */
function executePause(projectId: string): string {
  const projectState = projectStates.get(projectId);
  if (projectState) {
    projectState.status = 'degraded';
  }
  recoveryEvents.emit('pauseRequested', projectId);
  return 'paused';
}

/**
 * Enter safe mode for a project
 */
export async function enterSafeMode(projectId: string, reason: string): Promise<void> {
  const projectState = projectStates.get(projectId);
  if (!projectState) {
    initProject(projectId);
  }

  projectStates.get(projectId)!.inSafeMode = true;
  projectStates.get(projectId)!.status = 'safe-mode';

  updateStatus(projectStates.get(projectId)!);

  recoveryEvents.emit('safeModeEntered', projectId, reason);
}

/**
 * Exit safe mode for a project
 */
export function exitSafeMode(projectId: string): boolean {
  const projectState = projectStates.get(projectId);
  if (!projectState || !projectState.inSafeMode) return false;

  projectState.inSafeMode = false;
  projectState.consecutiveFailures = 0;
  updateStatus(projectState);

  recoveryEvents.emit('safeModeExited', projectId);
  return true;
}

/**
 * Create a checkpoint
 */
export async function createCheckpoint(
  projectId: string,
  projectRoot: string,
  description: string,
  automatic: boolean = false
): Promise<Checkpoint> {
  // Get git info
  let gitCommit = '';
  let gitBranch = '';

  try {
    const { stdout: commit } = await execAsync('git rev-parse HEAD', {
      cwd: projectRoot,
      timeout: 5000,
    });
    gitCommit = commit.trim();

    const { stdout: branch } = await execAsync('git rev-parse --abbrev-ref HEAD', {
      cwd: projectRoot,
      timeout: 5000,
    });
    gitBranch = branch.trim();
  } catch {
    // Git not available - create checkpoint without git
    gitCommit = `manual-${Date.now()}`;
    gitBranch = 'none';
  }

  // Get tracked files
  const files: CheckpointFile[] = [];
  try {
    const { stdout } = await execAsync('git ls-files', {
      cwd: projectRoot,
      timeout: 10000,
    });
    const filePaths = stdout.trim().split('\n').filter(Boolean);

    for (const filePath of filePaths.slice(0, 100)) { // Limit to 100 files
      try {
        const fullPath = path.join(projectRoot, filePath);
        const stat = await fs.stat(fullPath);
        files.push({
          path: filePath,
          hash: gitCommit, // Use commit as hash
          size: stat.size,
        });
      } catch {
        // Skip files that can't be stat'd
      }
    }
  } catch {
    // Git not available
  }

  const checkpoint: Checkpoint = {
    id: uuidv4(),
    projectId,
    projectRoot,
    gitCommit,
    gitBranch,
    description,
    files,
    createdAt: new Date().toISOString(),
    automatic,
  };

  checkpoints.set(checkpoint.id, checkpoint);

  // Update project state
  const projectState = projectStates.get(projectId);
  if (projectState) {
    projectState.lastCheckpoint = checkpoint.id;
  }

  // Cleanup old checkpoints
  cleanupCheckpoints(projectId);

  recoveryEvents.emit('checkpointCreated', checkpoint);

  return checkpoint;
}

/**
 * Cleanup old checkpoints
 */
function cleanupCheckpoints(projectId: string): void {
  const projectCheckpoints = Array.from(checkpoints.values())
    .filter(c => c.projectId === projectId)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  // Keep only the most recent
  for (let i = config.checkpointRetention; i < projectCheckpoints.length; i++) {
    checkpoints.delete(projectCheckpoints[i].id);
  }
}

/**
 * Get checkpoints for a project
 */
export function getCheckpoints(projectId: string): Checkpoint[] {
  return Array.from(checkpoints.values())
    .filter(c => c.projectId === projectId)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

/**
 * Manual rollback to a specific checkpoint
 */
export async function manualRollback(
  projectId: string,
  checkpointId: string,
  reason: string
): Promise<Rollback> {
  const checkpoint = checkpoints.get(checkpointId);
  if (!checkpoint) {
    throw new Error('Checkpoint not found');
  }

  if (checkpoint.projectId !== projectId) {
    throw new Error('Checkpoint belongs to different project');
  }

  const projectState = projectStates.get(projectId) || initProject(projectId);

  const rollback: Rollback = {
    id: uuidv4(),
    projectId,
    checkpointId,
    reason,
    filesReverted: [],
    success: false,
    startedAt: new Date().toISOString(),
  };

  rollbacks.set(rollback.id, rollback);
  projectState.rollbacks.push(rollback);

  recoveryEvents.emit('rollbackStarted', rollback);

  try {
    await execAsync(`git reset --hard ${checkpoint.gitCommit}`, {
      cwd: checkpoint.projectRoot,
      timeout: 30000,
    });

    rollback.success = true;
    rollback.filesReverted = checkpoint.files.map(f => f.path);
    rollback.completedAt = new Date().toISOString();

    // Reset failure counters
    projectState.consecutiveFailures = 0;
    updateStatus(projectState);

    recoveryEvents.emit('rollbackCompleted', rollback);

    return rollback;
  } catch (error) {
    rollback.success = false;
    rollback.error = error instanceof Error ? error.message : String(error);
    rollback.completedAt = new Date().toISOString();

    recoveryEvents.emit('rollbackFailed', rollback);

    throw error;
  }
}

/**
 * Report recovery success (reset counters)
 */
export function reportSuccess(projectId: string): void {
  const projectState = projectStates.get(projectId);
  if (projectState) {
    projectState.consecutiveFailures = 0;
    updateStatus(projectState);
  }
  consecutiveFailures = 0;
}

/**
 * Run health check
 */
async function runHealthCheck(): Promise<void> {
  lastHealthCheck = new Date().toISOString();
  recoveryEvents.emit('healthCheckRun', lastHealthCheck);
}

/**
 * Get failure by ID
 */
export function getFailure(failureId: string): Failure | null {
  return failures.get(failureId) || null;
}

/**
 * Get all failures for a project
 */
export function getProjectFailures(projectId: string): Failure[] {
  return Array.from(failures.values())
    .filter(f => f.projectId === projectId)
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
}

/**
 * Clear project recovery state (for fresh start)
 */
export function clearProjectState(projectId: string): void {
  const projectState = projectStates.get(projectId);
  if (projectState) {
    projectState.failures = [];
    projectState.rollbacks = [];
    projectState.consecutiveFailures = 0;
    projectState.inSafeMode = false;
    updateStatus(projectState);
  }
  recoveryEvents.emit('projectStateCleared', projectId);
}
