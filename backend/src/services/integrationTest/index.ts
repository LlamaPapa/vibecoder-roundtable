/**
 * Integration Test Module
 *
 * Comprehensive E2E testing after all modules complete.
 */

export * from './types.js';

export {
  generateJourneys,
  createSuite,
  runSuite,
  getResults,
  getResult,
  formatResultMarkdown,
  integrationTestEvents,
} from './integrationRunner.js';
