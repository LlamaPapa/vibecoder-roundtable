/**
 * Micro-Agents Index
 *
 * Exports the runner and registers all available micro-agents.
 */

// Export types
export * from './types.js';

// Export parser
export { parsePlan, getPlanSummary } from './planParser.js';

// Export runner functions
export {
  runValidation,
  registerAgent,
  getRegisteredAgents,
  formatValidationResult,
  groupIssuesByCategory,
  groupIssuesByFile,
} from './runner.js';

// Import and register all agents
import { registerAgent } from './runner.js';

// Static agents (no AI needed)
import { fileReferenceChecker } from './agents/fileReferenceChecker.js';
import { namingConventionChecker } from './agents/namingConventionChecker.js';
import { existenceConflictChecker } from './agents/existenceConflictChecker.js';

// AI agents (use cheap model for validation)
import { dependencyOrderChecker } from './agents/dependencyOrderChecker.js';
import { scopeChecker } from './agents/scopeChecker.js';

/**
 * Initialize and register all micro-agents
 * Call this once at startup
 */
export function initializeMicroAgents(): void {
  console.log('Initializing micro-agents...');

  // Register static agents first (they're faster)
  registerAgent(fileReferenceChecker);
  registerAgent(namingConventionChecker);
  registerAgent(existenceConflictChecker);

  // Register AI agents
  registerAgent(dependencyOrderChecker);
  registerAgent(scopeChecker);

  console.log('Micro-agents initialized');
}

// Auto-initialize when imported
initializeMicroAgents();
