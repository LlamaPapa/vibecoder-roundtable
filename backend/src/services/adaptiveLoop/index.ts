/**
 * Adaptive Loop Module
 *
 * Exports all adaptive loop functionality.
 */

// Types
export * from './types.js';

// Module Planner
export {
  breakIntoModules,
  reevaluateModules,
  getNextModule,
} from './modulePlanner.js';

// Prompt Generator
export {
  generateModulePrompt,
  getCodebaseSnapshot,
  generateFixPrompt,
} from './promptGenerator.js';

// Proof Generator
export {
  generateProof,
  quickBuildCheck,
  saveProofReport,
} from './proofGenerator.js';

// Pre-flight Checker
export {
  runPreflightCheck,
  quickCheck,
} from './preflightChecker.js';

// Adaptive Runner
export {
  getState,
  getProject,
  getAllProjects,
  createProject,
  startProject,
  pauseExecution,
  resumeExecution,
  stopExecution,
  retryModuleWithFix,
  loopEvents,
} from './adaptiveRunner.js';
