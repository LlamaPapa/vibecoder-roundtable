/**
 * Recovery System Module
 *
 * Handles failures, rollbacks, and safe mode.
 */

export * from './types.js';

export {
  configure,
  getState,
  initProject,
  getProjectState,
  reportFailure,
  enterSafeMode,
  exitSafeMode,
  createCheckpoint,
  getCheckpoints,
  manualRollback,
  reportSuccess,
  getFailure,
  getProjectFailures,
  clearProjectState,
  recoveryEvents,
} from './recoverySystem.js';
