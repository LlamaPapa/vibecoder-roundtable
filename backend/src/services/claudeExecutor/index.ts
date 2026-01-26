/**
 * Claude Code Executor Module
 *
 * Executes Claude Code CLI to generate and modify code.
 */

export * from './types.js';

export {
  configure,
  getState,
  queueTask,
  executeNow,
  cancelCurrent,
  cancelAll,
  getTask,
  getProjectTasks,
  clearHistory,
  startProcessing,
  checkClaudeAvailable,
  executorEvents,
} from './claudeCodeExecutor.js';
