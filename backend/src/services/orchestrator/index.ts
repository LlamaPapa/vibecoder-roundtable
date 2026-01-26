/**
 * Multi-Project Orchestrator Module
 *
 * Central coordinator for the debugging pipeline.
 */

export * from './types.js';

export {
  configure,
  getState,
  registerProject,
  updateProject,
  getProject,
  getAllProjects,
  removeProject,
  queueWork,
  start,
  stop,
  pause,
  resume,
  reportTestResults,
  reportFixSuccess,
  completeProject,
  failProject,
  getWork,
  cancelWork,
  clearQueue,
  orchestratorEvents,
} from './multiProjectOrchestrator.js';
