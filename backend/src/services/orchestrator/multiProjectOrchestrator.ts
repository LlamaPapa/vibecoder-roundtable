/**
 * Multi-Project Orchestrator
 *
 * Central coordinator for managing multiple projects through the debugging pipeline.
 * Handles queuing, prioritization, resource allocation, and service coordination.
 */

import { EventEmitter } from 'events';
import { v4 as uuidv4 } from 'uuid';
import {
  ManagedProject,
  ProjectConfig,
  ProjectStatus,
  PipelineStage,
  ProjectStats,
  ProjectServices,
  QueuedWork,
  WorkType,
  OrchestratorState,
  OrchestratorConfig,
  OrchestratorStats,
  ProjectUpdate,
} from './types.js';

// Import other services
import { bootstrapProject } from '../projectBootstrap/index.js';
import { startServer, stopServer } from '../devServer/index.js';
import { startWatching, stopWatching } from '../continuousWatcher/index.js';
import { queueTask as queueExecutorTask } from '../claudeExecutor/index.js';
import { queueTask as queueDebugTask } from '../debugAgent/index.js';

// Event emitter
export const orchestratorEvents = new EventEmitter();

// Default configurations
const DEFAULT_ORCHESTRATOR_CONFIG: OrchestratorConfig = {
  maxConcurrentProjects: 3,
  maxConcurrentWork: 5,
  defaultTimeout: 300000,
  enableRecovery: true,
  pauseOnFailure: false,
};

const DEFAULT_PROJECT_CONFIG: ProjectConfig = {
  description: '',
  outcome: '',
  priority: 5,
  autoStart: true,
  autoFix: true,
  maxConcurrency: 2,
  timeout: 300000,
  watchEnabled: true,
  env: {},
};

// State
let config: OrchestratorConfig = { ...DEFAULT_ORCHESTRATOR_CONFIG };
const projects: Map<string, ManagedProject> = new Map();
const workQueue: QueuedWork[] = [];
const activeWork: Map<string, QueuedWork> = new Map();
let isRunning = false;
let startedAt: string | undefined;

// Stats
const stats: OrchestratorStats = {
  totalProjects: 0,
  activeProjects: 0,
  completedProjects: 0,
  failedProjects: 0,
  totalWorkItems: 0,
  completedWorkItems: 0,
  failedWorkItems: 0,
  totalApiCost: 0,
  uptime: 0,
};

/**
 * Configure the orchestrator
 */
export function configure(newConfig: Partial<OrchestratorConfig>): void {
  config = { ...config, ...newConfig };
  orchestratorEvents.emit('configured', config);
}

/**
 * Get orchestrator state
 */
export function getState(): OrchestratorState {
  return {
    projects: Array.from(projects.values()),
    queue: [...workQueue],
    activeWork: Array.from(activeWork.values()),
    config,
    stats: {
      ...stats,
      uptime: startedAt ? Date.now() - new Date(startedAt).getTime() : 0,
      startedAt,
    },
    isRunning,
  };
}

/**
 * Register a new project
 */
export async function registerProject(
  name: string,
  projectRoot: string,
  projectConfig: Partial<ProjectConfig> = {}
): Promise<ManagedProject> {
  const fullConfig = { ...DEFAULT_PROJECT_CONFIG, ...projectConfig };

  const project: ManagedProject = {
    id: uuidv4(),
    name,
    projectRoot,
    status: 'registered',
    pipelineStage: 'idle',
    config: fullConfig,
    stats: {
      modulesTotal: 0,
      modulesCompleted: 0,
      testsPassed: 0,
      testsFailed: 0,
      fixAttempts: 0,
      fixSuccesses: 0,
      codeGenerations: 0,
      totalDuration: 0,
      apiCost: 0,
    },
    services: {},
    createdAt: new Date().toISOString(),
  };

  projects.set(project.id, project);
  stats.totalProjects++;

  orchestratorEvents.emit('projectRegistered', project);

  // Auto-start bootstrap if configured
  if (fullConfig.autoStart && isRunning) {
    queueWork(project.id, 'bootstrap', {}, fullConfig.priority);
  }

  return project;
}

/**
 * Update project
 */
export function updateProject(projectId: string, update: ProjectUpdate): ManagedProject | null {
  const project = projects.get(projectId);
  if (!project) return null;

  if (update.status) project.status = update.status;
  if (update.pipelineStage) project.pipelineStage = update.pipelineStage;
  if (update.stats) Object.assign(project.stats, update.stats);
  if (update.services) Object.assign(project.services, update.services);
  if (update.error !== undefined) project.error = update.error;

  project.lastActivity = new Date().toISOString();

  orchestratorEvents.emit('projectUpdated', project);
  return project;
}

/**
 * Get project by ID
 */
export function getProject(projectId: string): ManagedProject | null {
  return projects.get(projectId) || null;
}

/**
 * Get all projects
 */
export function getAllProjects(): ManagedProject[] {
  return Array.from(projects.values());
}

/**
 * Remove a project
 */
export async function removeProject(projectId: string): Promise<boolean> {
  const project = projects.get(projectId);
  if (!project) return false;

  // Stop services
  if (project.services.devServerId) {
    await stopServer(project.services.devServerId);
  }
  if (project.services.watcherId) {
    await stopWatching(project.services.watcherId);
  }

  // Remove from queue
  for (let i = workQueue.length - 1; i >= 0; i--) {
    if (workQueue[i].projectId === projectId) {
      workQueue.splice(i, 1);
    }
  }

  projects.delete(projectId);
  orchestratorEvents.emit('projectRemoved', project);
  return true;
}

/**
 * Queue work for a project
 */
export function queueWork(
  projectId: string,
  type: WorkType,
  data: any = {},
  priority: number = 5
): QueuedWork {
  const work: QueuedWork = {
    id: uuidv4(),
    projectId,
    type,
    priority,
    data,
    status: 'queued',
    createdAt: new Date().toISOString(),
  };

  // Insert in priority order
  let inserted = false;
  for (let i = 0; i < workQueue.length; i++) {
    if (workQueue[i].priority < priority) {
      workQueue.splice(i, 0, work);
      inserted = true;
      break;
    }
  }
  if (!inserted) {
    workQueue.push(work);
  }

  stats.totalWorkItems++;
  orchestratorEvents.emit('workQueued', work);

  // Process queue if running
  if (isRunning) {
    processQueue();
  }

  return work;
}

/**
 * Start the orchestrator
 */
export function start(): void {
  if (isRunning) return;

  isRunning = true;
  startedAt = new Date().toISOString();

  orchestratorEvents.emit('orchestratorStarted');

  // Start processing
  processQueue();
}

/**
 * Stop the orchestrator
 */
export async function stop(): Promise<void> {
  if (!isRunning) return;

  isRunning = false;

  // Wait for active work to complete (with timeout)
  const timeout = setTimeout(() => {
    activeWork.clear();
  }, 30000);

  while (activeWork.size > 0) {
    await new Promise(r => setTimeout(r, 100));
  }

  clearTimeout(timeout);

  orchestratorEvents.emit('orchestratorStopped');
}

/**
 * Pause the orchestrator
 */
export function pause(): void {
  isRunning = false;
  orchestratorEvents.emit('orchestratorPaused');
}

/**
 * Resume the orchestrator
 */
export function resume(): void {
  isRunning = true;
  orchestratorEvents.emit('orchestratorResumed');
  processQueue();
}

/**
 * Process the work queue
 */
async function processQueue(): Promise<void> {
  if (!isRunning) return;

  // Check capacity
  const activeProjects = new Set(Array.from(activeWork.values()).map(w => w.projectId));
  if (activeWork.size >= config.maxConcurrentWork) return;
  if (activeProjects.size >= config.maxConcurrentProjects) return;

  // Find next work item
  for (let i = 0; i < workQueue.length; i++) {
    const work = workQueue[i];
    const project = projects.get(work.projectId);
    if (!project) {
      workQueue.splice(i, 1);
      i--;
      continue;
    }

    // Check project concurrency
    const projectWorkCount = Array.from(activeWork.values())
      .filter(w => w.projectId === work.projectId).length;
    if (projectWorkCount >= project.config.maxConcurrency) continue;

    // Check if we can add this project
    if (!activeProjects.has(work.projectId) && activeProjects.size >= config.maxConcurrentProjects) {
      continue;
    }

    // Execute this work
    workQueue.splice(i, 1);
    executeWork(work);
    break;
  }
}

/**
 * Execute a work item
 */
async function executeWork(work: QueuedWork): Promise<void> {
  work.status = 'running';
  work.startedAt = new Date().toISOString();
  activeWork.set(work.id, work);

  const project = projects.get(work.projectId);
  if (project) {
    project.lastActivity = work.startedAt;
    stats.activeProjects = new Set(Array.from(activeWork.values()).map(w => w.projectId)).size;
  }

  orchestratorEvents.emit('workStarted', work);

  try {
    const result = await executeWorkType(work, project!);
    work.status = 'completed';
    work.result = result;
    stats.completedWorkItems++;
  } catch (error) {
    work.status = 'failed';
    work.error = error instanceof Error ? error.message : String(error);
    stats.failedWorkItems++;

    if (project && config.pauseOnFailure) {
      project.status = 'paused';
      orchestratorEvents.emit('projectPaused', project, work.error);
    }
  }

  work.completedAt = new Date().toISOString();
  activeWork.delete(work.id);

  orchestratorEvents.emit('workCompleted', work);

  // Continue processing
  processQueue();
}

/**
 * Execute specific work type
 */
async function executeWorkType(work: QueuedWork, project: ManagedProject): Promise<any> {
  switch (work.type) {
    case 'bootstrap':
      return executeBootstrap(project);

    case 'generate-code':
      return executeCodeGeneration(project, work.data);

    case 'run-tests':
      return executeTests(project, work.data);

    case 'run-ui-tests':
      return executeUITests(project, work.data);

    case 'debug-failure':
      return executeDebug(project, work.data);

    case 'run-integration':
      return executeIntegrationTests(project);

    case 'run-sign-off':
      return executeSignOff(project);

    case 'start-server':
      return executeStartServer(project);

    case 'stop-server':
      return executeStopServer(project);

    default:
      throw new Error(`Unknown work type: ${work.type}`);
  }
}

/**
 * Execute bootstrap
 */
async function executeBootstrap(project: ManagedProject): Promise<any> {
  updateProject(project.id, { status: 'bootstrapping', pipelineStage: 'bootstrap' });

  const result = await bootstrapProject(project.projectRoot, {
    installPlaywright: true,
    installVitest: true,
    generateModules: true,
  });

  if (result.success) {
    updateProject(project.id, {
      status: 'ready',
      pipelineStage: 'idle',
      stats: { modulesTotal: result.modules?.length || 0 },
    });

    // Auto-start watching if configured
    if (project.config.watchEnabled) {
      try {
        const watcher = await startWatching(project.id, project.projectRoot, {
          autoTest: true,
          autoPipeline: false,
        });
        updateProject(project.id, { services: { watcherId: watcher.id } });
      } catch {
        // Watching is optional
      }
    }
  } else {
    updateProject(project.id, {
      status: 'failed',
      error: result.errors.join(', '),
    });
  }

  return result;
}

/**
 * Execute code generation
 */
async function executeCodeGeneration(project: ManagedProject, data: any): Promise<any> {
  updateProject(project.id, { status: 'running', pipelineStage: 'generate' });

  const task = queueExecutorTask(
    project.id,
    data.prompt,
    project.projectRoot,
    {
      moduleId: data.moduleId,
      config: {
        timeout: project.config.timeout,
        model: 'sonnet',
        dangerouslyAllowWrites: true,
      },
      priority: true,
    }
  );

  updateProject(project.id, {
    services: { executorTaskId: task.id },
    stats: { codeGenerations: project.stats.codeGenerations + 1 },
  });

  return task;
}

/**
 * Execute tests
 */
async function executeTests(project: ManagedProject, data: any): Promise<any> {
  updateProject(project.id, { pipelineStage: 'test' });

  // Tests are executed externally - this queues the task
  orchestratorEvents.emit('testsRequested', project, data);

  return { queued: true, projectId: project.id };
}

/**
 * Execute UI tests
 */
async function executeUITests(project: ManagedProject, data: any): Promise<any> {
  updateProject(project.id, { pipelineStage: 'test' });

  // Ensure dev server is running
  if (!project.services.devServerId) {
    await executeStartServer(project);
  }

  orchestratorEvents.emit('uiTestsRequested', project, data);

  return { queued: true, projectId: project.id };
}

/**
 * Execute debugging
 */
async function executeDebug(project: ManagedProject, data: any): Promise<any> {
  updateProject(project.id, { pipelineStage: 'debug' });

  // Convert numeric priority to debug agent priority type
  const debugPriority = project.config.priority >= 8 ? 'critical' :
                        project.config.priority >= 6 ? 'high' :
                        project.config.priority >= 4 ? 'medium' : 'low';

  const task = queueDebugTask(
    project.id,
    data.source || 'orchestrator',
    data.failure,
    {
      moduleId: data.moduleId,
      priority: debugPriority as 'critical' | 'high' | 'medium' | 'low',
    }
  );

  updateProject(project.id, {
    stats: { fixAttempts: project.stats.fixAttempts + 1 },
  });

  return task;
}

/**
 * Execute integration tests
 */
async function executeIntegrationTests(project: ManagedProject): Promise<any> {
  updateProject(project.id, { pipelineStage: 'integrate' });

  orchestratorEvents.emit('integrationTestsRequested', project);

  return { queued: true, projectId: project.id };
}

/**
 * Execute sign-off
 */
async function executeSignOff(project: ManagedProject): Promise<any> {
  updateProject(project.id, { pipelineStage: 'sign-off' });

  orchestratorEvents.emit('signOffRequested', project);

  return { queued: true, projectId: project.id };
}

/**
 * Execute start server
 */
async function executeStartServer(project: ManagedProject): Promise<any> {
  const server = await startServer(project.id, project.projectRoot, {
    env: project.config.env,
  });

  updateProject(project.id, {
    services: { devServerId: server.id },
  });

  return server;
}

/**
 * Execute stop server
 */
async function executeStopServer(project: ManagedProject): Promise<any> {
  if (project.services.devServerId) {
    await stopServer(project.services.devServerId);
    updateProject(project.id, {
      services: { devServerId: undefined },
    });
  }
  return { stopped: true };
}

/**
 * Report test results back to orchestrator
 */
export function reportTestResults(
  projectId: string,
  passed: number,
  failed: number,
  failures?: any[]
): void {
  const project = projects.get(projectId);
  if (!project) return;

  updateProject(projectId, {
    stats: {
      testsPassed: project.stats.testsPassed + passed,
      testsFailed: project.stats.testsFailed + failed,
    },
  });

  // Auto-queue debug tasks for failures
  if (failed > 0 && project.config.autoFix && failures) {
    for (const failure of failures.slice(0, 5)) { // Limit to 5
      queueWork(projectId, 'debug-failure', { failure }, project.config.priority);
    }
  }

  orchestratorEvents.emit('testResultsReceived', project, { passed, failed, failures });
}

/**
 * Report fix success
 */
export function reportFixSuccess(projectId: string): void {
  const project = projects.get(projectId);
  if (!project) return;

  updateProject(projectId, {
    stats: { fixSuccesses: project.stats.fixSuccesses + 1 },
  });
}

/**
 * Mark project completed
 */
export function completeProject(projectId: string): void {
  const project = projects.get(projectId);
  if (!project) return;

  updateProject(projectId, {
    status: 'completed',
    pipelineStage: 'idle',
  });
  project.completedAt = new Date().toISOString();

  stats.completedProjects++;
  stats.activeProjects = new Set(
    Array.from(projects.values())
      .filter(p => p.status === 'running')
      .map(p => p.id)
  ).size;

  orchestratorEvents.emit('projectCompleted', project);
}

/**
 * Mark project failed
 */
export function failProject(projectId: string, error: string): void {
  const project = projects.get(projectId);
  if (!project) return;

  updateProject(projectId, {
    status: 'failed',
    pipelineStage: 'idle',
    error,
  });

  stats.failedProjects++;

  orchestratorEvents.emit('projectFailed', project, error);
}

/**
 * Get work by ID
 */
export function getWork(workId: string): QueuedWork | null {
  return activeWork.get(workId) || workQueue.find(w => w.id === workId) || null;
}

/**
 * Cancel queued work
 */
export function cancelWork(workId: string): boolean {
  const index = workQueue.findIndex(w => w.id === workId);
  if (index >= 0) {
    workQueue.splice(index, 1);
    orchestratorEvents.emit('workCancelled', workId);
    return true;
  }
  return false;
}

/**
 * Clear all work queue
 */
export function clearQueue(): number {
  const count = workQueue.length;
  workQueue.length = 0;
  orchestratorEvents.emit('queueCleared', count);
  return count;
}
