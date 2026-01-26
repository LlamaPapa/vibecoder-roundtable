/**
 * Continuous Watcher Types
 *
 * Types for file watching and automatic pipeline triggering.
 */

export type WatcherStatus = 'idle' | 'watching' | 'paused' | 'error';
export type TriggerType = 'file-change' | 'manual' | 'schedule' | 'webhook';

export interface WatchedProject {
  id: string;
  projectId: string;
  projectRoot: string;
  status: WatcherStatus;
  config: WatchConfig;
  stats: WatchStats;
  lastChange?: FileChange;
  lastTrigger?: TriggerEvent;
  error?: string;
  createdAt: string;
  startedAt?: string;
}

export interface WatchConfig {
  /** Glob patterns to watch */
  include: string[];
  /** Glob patterns to ignore */
  exclude: string[];
  /** Debounce delay in ms before triggering */
  debounceMs: number;
  /** Minimum interval between triggers in ms */
  throttleMs: number;
  /** Auto-run tests on change */
  autoTest: boolean;
  /** Auto-run full pipeline on change */
  autoPipeline: boolean;
  /** Watch for file creation */
  watchCreate: boolean;
  /** Watch for file modification */
  watchModify: boolean;
  /** Watch for file deletion */
  watchDelete: boolean;
  /** Recursive watch */
  recursive: boolean;
  /** Max events to buffer */
  maxBuffer: number;
}

export interface WatchStats {
  totalChanges: number;
  totalTriggers: number;
  testsTriggered: number;
  pipelinesTriggered: number;
  lastChangeAt?: string;
  lastTriggerAt?: string;
  uptime: number;
}

export interface FileChange {
  type: 'create' | 'modify' | 'delete';
  path: string;
  relativePath: string;
  timestamp: string;
}

export interface TriggerEvent {
  id: string;
  type: TriggerType;
  projectId: string;
  changes: FileChange[];
  action: 'test' | 'pipeline' | 'none';
  status: 'pending' | 'running' | 'completed' | 'failed';
  result?: TriggerResult;
  createdAt: string;
  completedAt?: string;
}

export interface TriggerResult {
  success: boolean;
  testsRun?: number;
  testsPassed?: number;
  testsFailed?: number;
  pipelineStatus?: string;
  error?: string;
  duration: number;
}

export interface ContinuousWatcherState {
  watchers: WatchedProject[];
  globalConfig: GlobalWatchConfig;
  totalTriggers: number;
  isRunning: boolean;
}

export interface GlobalWatchConfig {
  /** Maximum concurrent watchers */
  maxWatchers: number;
  /** Default debounce for all watchers */
  defaultDebounceMs: number;
  /** Default throttle for all watchers */
  defaultThrottleMs: number;
  /** Enable file watching globally */
  enabled: boolean;
}
