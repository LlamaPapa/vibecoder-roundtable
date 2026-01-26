/**
 * Multi-Project Orchestrator Types
 *
 * Types for managing multiple projects in the debugging pipeline.
 */

export type ProjectStatus = 'registered' | 'bootstrapping' | 'ready' | 'running' | 'paused' | 'completed' | 'failed';
export type PipelineStage = 'idle' | 'bootstrap' | 'generate' | 'test' | 'debug' | 'integrate' | 'sign-off';

export interface ManagedProject {
  id: string;
  name: string;
  projectRoot: string;
  status: ProjectStatus;
  pipelineStage: PipelineStage;
  config: ProjectConfig;
  stats: ProjectStats;
  services: ProjectServices;
  lastActivity?: string;
  error?: string;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
}

export interface ProjectConfig {
  /** Project description for AI context */
  description: string;
  /** Target outcome */
  outcome: string;
  /** Priority (higher = more resources) */
  priority: number;
  /** Auto-start pipeline after bootstrap */
  autoStart: boolean;
  /** Auto-fix failures */
  autoFix: boolean;
  /** Max concurrent tasks for this project */
  maxConcurrency: number;
  /** Timeout for operations in ms */
  timeout: number;
  /** Enable file watching */
  watchEnabled: boolean;
  /** Custom environment variables */
  env: Record<string, string>;
}

export interface ProjectStats {
  modulesTotal: number;
  modulesCompleted: number;
  testsPassed: number;
  testsFailed: number;
  fixAttempts: number;
  fixSuccesses: number;
  codeGenerations: number;
  totalDuration: number;
  apiCost: number;
}

export interface ProjectServices {
  /** Dev server ID if running */
  devServerId?: string;
  /** Watcher ID if watching */
  watcherId?: string;
  /** Adaptive loop project ID */
  adaptiveLoopId?: string;
  /** Current executor task ID */
  executorTaskId?: string;
}

export interface QueuedWork {
  id: string;
  projectId: string;
  type: WorkType;
  priority: number;
  data: any;
  status: 'queued' | 'running' | 'completed' | 'failed';
  result?: any;
  error?: string;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
}

export type WorkType =
  | 'bootstrap'
  | 'generate-code'
  | 'run-tests'
  | 'run-ui-tests'
  | 'debug-failure'
  | 'run-integration'
  | 'run-sign-off'
  | 'start-server'
  | 'stop-server';

export interface OrchestratorState {
  projects: ManagedProject[];
  queue: QueuedWork[];
  activeWork: QueuedWork[];
  config: OrchestratorConfig;
  stats: OrchestratorStats;
  isRunning: boolean;
}

export interface OrchestratorConfig {
  /** Max projects to run concurrently */
  maxConcurrentProjects: number;
  /** Max total concurrent work items */
  maxConcurrentWork: number;
  /** Default project timeout */
  defaultTimeout: number;
  /** Enable auto-recovery */
  enableRecovery: boolean;
  /** Pause on critical failure */
  pauseOnFailure: boolean;
}

export interface OrchestratorStats {
  totalProjects: number;
  activeProjects: number;
  completedProjects: number;
  failedProjects: number;
  totalWorkItems: number;
  completedWorkItems: number;
  failedWorkItems: number;
  totalApiCost: number;
  uptime: number;
  startedAt?: string;
}

export interface ProjectUpdate {
  status?: ProjectStatus;
  pipelineStage?: PipelineStage;
  stats?: Partial<ProjectStats>;
  services?: Partial<ProjectServices>;
  error?: string;
}
