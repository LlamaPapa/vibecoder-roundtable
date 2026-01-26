/**
 * Continuous Watcher Module
 *
 * File watching and automatic pipeline triggering.
 */

export * from './types.js';

export {
  configure,
  getState,
  startWatching,
  stopWatching,
  stopProjectWatching,
  pauseWatching,
  resumeWatching,
  stopAll,
  getWatcher,
  findWatcherByProject,
  getAllWatchers,
  getTrigger,
  getRecentTriggers,
  manualTrigger,
  completeTrigger,
  watcherEvents,
} from './continuousWatcher.js';
