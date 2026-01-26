/**
 * Project Bootstrapper Module
 *
 * Analyzes and prepares projects for the debugging pipeline.
 */

export * from './types.js';

export {
  analyzeProject,
  bootstrapProject,
  getAnalysis,
  getAllAnalyses,
  bootstrapEvents,
} from './projectBootstrapper.js';
