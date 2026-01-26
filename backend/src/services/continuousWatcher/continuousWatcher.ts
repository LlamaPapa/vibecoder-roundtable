/**
 * Continuous Watcher
 *
 * Watches project files and automatically triggers tests/pipeline.
 * Uses chokidar for cross-platform file watching.
 */

import { EventEmitter } from 'events';
import { v4 as uuidv4 } from 'uuid';
import * as path from 'path';
import * as fs from 'fs/promises';
import {
  WatchedProject,
  WatchConfig,
  WatcherStatus,
  WatchStats,
  FileChange,
  TriggerEvent,
  TriggerResult,
  ContinuousWatcherState,
  GlobalWatchConfig,
} from './types.js';

// Event emitter
export const watcherEvents = new EventEmitter();

// Default configurations
const DEFAULT_GLOBAL_CONFIG: GlobalWatchConfig = {
  maxWatchers: 10,
  defaultDebounceMs: 500,
  defaultThrottleMs: 5000,
  enabled: true,
};

const DEFAULT_WATCH_CONFIG: WatchConfig = {
  include: ['**/*.ts', '**/*.tsx', '**/*.js', '**/*.jsx', '**/*.vue', '**/*.css'],
  exclude: ['**/node_modules/**', '**/dist/**', '**/build/**', '**/.git/**', '**/coverage/**'],
  debounceMs: 500,
  throttleMs: 5000,
  autoTest: true,
  autoPipeline: false,
  watchCreate: true,
  watchModify: true,
  watchDelete: true,
  recursive: true,
  maxBuffer: 100,
};

// State
let globalConfig: GlobalWatchConfig = { ...DEFAULT_GLOBAL_CONFIG };
const watchers: Map<string, WatchedProject> = new Map();
const fsWatchers: Map<string, any> = new Map(); // Chokidar instances
const pendingChanges: Map<string, FileChange[]> = new Map();
const debounceTimers: Map<string, NodeJS.Timeout> = new Map();
const lastTriggerTimes: Map<string, number> = new Map();
const triggers: Map<string, TriggerEvent> = new Map();

/**
 * Configure global settings
 */
export function configure(config: Partial<GlobalWatchConfig>): void {
  globalConfig = { ...globalConfig, ...config };
  watcherEvents.emit('configured', globalConfig);
}

/**
 * Get watcher state
 */
export function getState(): ContinuousWatcherState {
  return {
    watchers: Array.from(watchers.values()),
    globalConfig,
    totalTriggers: triggers.size,
    isRunning: Array.from(watchers.values()).some(w => w.status === 'watching'),
  };
}

/**
 * Start watching a project
 */
export async function startWatching(
  projectId: string,
  projectRoot: string,
  config: Partial<WatchConfig> = {}
): Promise<WatchedProject> {
  if (!globalConfig.enabled) {
    throw new Error('File watching is globally disabled');
  }

  if (watchers.size >= globalConfig.maxWatchers) {
    throw new Error(`Maximum number of watchers (${globalConfig.maxWatchers}) reached`);
  }

  // Check if already watching
  const existing = findWatcherByProject(projectId);
  if (existing && existing.status === 'watching') {
    return existing;
  }

  const fullConfig: WatchConfig = {
    ...DEFAULT_WATCH_CONFIG,
    debounceMs: globalConfig.defaultDebounceMs,
    throttleMs: globalConfig.defaultThrottleMs,
    ...config,
  };

  const watcher: WatchedProject = {
    id: uuidv4(),
    projectId,
    projectRoot,
    status: 'idle',
    config: fullConfig,
    stats: {
      totalChanges: 0,
      totalTriggers: 0,
      testsTriggered: 0,
      pipelinesTriggered: 0,
      uptime: 0,
    },
    createdAt: new Date().toISOString(),
  };

  watchers.set(watcher.id, watcher);

  // Start the file watcher
  await initializeWatcher(watcher);

  return watcher;
}

/**
 * Initialize file watcher using native fs.watch with polling fallback
 */
async function initializeWatcher(watcher: WatchedProject): Promise<void> {
  try {
    // Use native recursive watching (Node.js 18+)
    const ac = new AbortController();

    watcher.status = 'watching';
    watcher.startedAt = new Date().toISOString();

    // Start watching recursively
    const watchDir = async (dir: string) => {
      try {
        const fsWatcher = fs.watch(dir, {
          recursive: watcher.config.recursive,
          signal: ac.signal,
        });

        // Store abort controller for cleanup
        fsWatchers.set(watcher.id, { abort: () => ac.abort(), dir });

        for await (const event of fsWatcher) {
          if (watcher.status !== 'watching') break;

          const filePath = event.filename ? path.join(dir, event.filename) : dir;
          const relativePath = path.relative(watcher.projectRoot, filePath);

          // Check if file matches patterns
          if (!shouldWatch(relativePath, watcher.config)) {
            continue;
          }

          const change: FileChange = {
            type: event.eventType === 'rename' ? 'create' : 'modify',
            path: filePath,
            relativePath,
            timestamp: new Date().toISOString(),
          };

          handleFileChange(watcher, change);
        }
      } catch (err) {
        if ((err as any).code !== 'ABORT_ERR') {
          watcher.status = 'error';
          watcher.error = err instanceof Error ? err.message : String(err);
          watcherEvents.emit('watcherError', watcher, err);
        }
      }
    };

    watchDir(watcher.projectRoot);
    watcherEvents.emit('watcherStarted', watcher);

  } catch (error) {
    watcher.status = 'error';
    watcher.error = error instanceof Error ? error.message : String(error);
    watcherEvents.emit('watcherError', watcher, error);
    throw error;
  }
}

/**
 * Check if a file path matches watch patterns
 */
function shouldWatch(relativePath: string, config: WatchConfig): boolean {
  // Check excludes first
  for (const pattern of config.exclude) {
    if (matchGlob(relativePath, pattern)) {
      return false;
    }
  }

  // Check includes
  for (const pattern of config.include) {
    if (matchGlob(relativePath, pattern)) {
      return true;
    }
  }

  return false;
}

/**
 * Simple glob matching
 */
function matchGlob(path: string, pattern: string): boolean {
  // Convert glob to regex
  const regexPattern = pattern
    .replace(/\*\*/g, '{{GLOBSTAR}}')
    .replace(/\*/g, '[^/]*')
    .replace(/{{GLOBSTAR}}/g, '.*')
    .replace(/\?/g, '.');

  const regex = new RegExp(`^${regexPattern}$`);
  return regex.test(path);
}

/**
 * Handle a file change event
 */
function handleFileChange(watcher: WatchedProject, change: FileChange): void {
  watcher.stats.totalChanges++;
  watcher.stats.lastChangeAt = change.timestamp;
  watcher.lastChange = change;

  watcherEvents.emit('fileChanged', watcher, change);

  // Buffer changes
  const changes = pendingChanges.get(watcher.id) || [];
  changes.push(change);
  if (changes.length > watcher.config.maxBuffer) {
    changes.shift();
  }
  pendingChanges.set(watcher.id, changes);

  // Debounce trigger
  const existingTimer = debounceTimers.get(watcher.id);
  if (existingTimer) {
    clearTimeout(existingTimer);
  }

  const timer = setTimeout(() => {
    processPendingChanges(watcher);
  }, watcher.config.debounceMs);

  debounceTimers.set(watcher.id, timer);
}

/**
 * Process buffered changes and potentially trigger
 */
async function processPendingChanges(watcher: WatchedProject): Promise<void> {
  const changes = pendingChanges.get(watcher.id) || [];
  if (changes.length === 0) return;

  // Check throttle
  const lastTrigger = lastTriggerTimes.get(watcher.id) || 0;
  const now = Date.now();
  if (now - lastTrigger < watcher.config.throttleMs) {
    // Schedule for later
    const delay = watcher.config.throttleMs - (now - lastTrigger);
    setTimeout(() => processPendingChanges(watcher), delay);
    return;
  }

  // Clear pending changes
  pendingChanges.set(watcher.id, []);
  lastTriggerTimes.set(watcher.id, now);

  // Determine action
  let action: 'test' | 'pipeline' | 'none' = 'none';
  if (watcher.config.autoPipeline) {
    action = 'pipeline';
  } else if (watcher.config.autoTest) {
    action = 'test';
  }

  if (action === 'none') {
    watcherEvents.emit('changesIgnored', watcher, changes);
    return;
  }

  // Create trigger event
  const trigger: TriggerEvent = {
    id: uuidv4(),
    type: 'file-change',
    projectId: watcher.projectId,
    changes: [...changes],
    action,
    status: 'pending',
    createdAt: new Date().toISOString(),
  };

  triggers.set(trigger.id, trigger);
  watcher.stats.totalTriggers++;
  watcher.stats.lastTriggerAt = trigger.createdAt;
  watcher.lastTrigger = trigger;

  if (action === 'test') {
    watcher.stats.testsTriggered++;
  } else {
    watcher.stats.pipelinesTriggered++;
  }

  watcherEvents.emit('triggerCreated', watcher, trigger);

  // Execute the trigger (emit event for external handling)
  trigger.status = 'running';
  watcherEvents.emit('triggerStarted', watcher, trigger);

  // The actual test/pipeline execution is handled externally
  // This allows flexibility in how tests are run
  watcherEvents.emit('triggerAction', {
    triggerId: trigger.id,
    projectId: watcher.projectId,
    projectRoot: watcher.projectRoot,
    action: trigger.action,
    changes: trigger.changes,
  });
}

/**
 * Mark a trigger as completed
 */
export function completeTrigger(
  triggerId: string,
  result: TriggerResult
): void {
  const trigger = triggers.get(triggerId);
  if (!trigger) return;

  trigger.status = result.success ? 'completed' : 'failed';
  trigger.result = result;
  trigger.completedAt = new Date().toISOString();

  watcherEvents.emit('triggerCompleted', trigger);
}

/**
 * Stop watching a project
 */
export async function stopWatching(watcherId: string): Promise<boolean> {
  const watcher = watchers.get(watcherId);
  if (!watcher) return false;

  watcher.status = 'idle';

  // Stop file watcher
  const fsWatcher = fsWatchers.get(watcherId);
  if (fsWatcher) {
    fsWatcher.abort();
    fsWatchers.delete(watcherId);
  }

  // Clear timers
  const timer = debounceTimers.get(watcherId);
  if (timer) {
    clearTimeout(timer);
    debounceTimers.delete(watcherId);
  }

  pendingChanges.delete(watcherId);

  watcherEvents.emit('watcherStopped', watcher);
  return true;
}

/**
 * Stop watching by project ID
 */
export async function stopProjectWatching(projectId: string): Promise<boolean> {
  const watcher = findWatcherByProject(projectId);
  if (watcher) {
    return stopWatching(watcher.id);
  }
  return false;
}

/**
 * Pause a watcher
 */
export function pauseWatching(watcherId: string): boolean {
  const watcher = watchers.get(watcherId);
  if (!watcher || watcher.status !== 'watching') return false;

  watcher.status = 'paused';
  watcherEvents.emit('watcherPaused', watcher);
  return true;
}

/**
 * Resume a paused watcher
 */
export function resumeWatching(watcherId: string): boolean {
  const watcher = watchers.get(watcherId);
  if (!watcher || watcher.status !== 'paused') return false;

  watcher.status = 'watching';
  watcherEvents.emit('watcherResumed', watcher);
  return true;
}

/**
 * Stop all watchers
 */
export async function stopAll(): Promise<number> {
  let count = 0;
  for (const watcher of watchers.values()) {
    if (watcher.status === 'watching' || watcher.status === 'paused') {
      await stopWatching(watcher.id);
      count++;
    }
  }
  return count;
}

/**
 * Get watcher by ID
 */
export function getWatcher(watcherId: string): WatchedProject | null {
  return watchers.get(watcherId) || null;
}

/**
 * Find watcher by project ID
 */
export function findWatcherByProject(projectId: string): WatchedProject | null {
  for (const watcher of watchers.values()) {
    if (watcher.projectId === projectId) {
      return watcher;
    }
  }
  return null;
}

/**
 * Get all watchers
 */
export function getAllWatchers(): WatchedProject[] {
  return Array.from(watchers.values());
}

/**
 * Get trigger by ID
 */
export function getTrigger(triggerId: string): TriggerEvent | null {
  return triggers.get(triggerId) || null;
}

/**
 * Get recent triggers
 */
export function getRecentTriggers(limit: number = 50): TriggerEvent[] {
  return Array.from(triggers.values())
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, limit);
}

/**
 * Manual trigger
 */
export function manualTrigger(
  projectId: string,
  action: 'test' | 'pipeline'
): TriggerEvent {
  const watcher = findWatcherByProject(projectId);

  const trigger: TriggerEvent = {
    id: uuidv4(),
    type: 'manual',
    projectId,
    changes: [],
    action,
    status: 'pending',
    createdAt: new Date().toISOString(),
  };

  triggers.set(trigger.id, trigger);

  if (watcher) {
    watcher.stats.totalTriggers++;
    if (action === 'test') {
      watcher.stats.testsTriggered++;
    } else {
      watcher.stats.pipelinesTriggered++;
    }
    watcher.lastTrigger = trigger;
  }

  watcherEvents.emit('triggerCreated', watcher, trigger);
  watcherEvents.emit('triggerAction', {
    triggerId: trigger.id,
    projectId,
    projectRoot: watcher?.projectRoot,
    action,
    changes: [],
  });

  return trigger;
}
