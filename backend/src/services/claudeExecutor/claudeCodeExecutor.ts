/**
 * Claude Code Executor
 *
 * Executes Claude Code CLI to generate and modify code based on prompts.
 * Tracks file changes, captures output, and manages execution lifecycle.
 */

import { EventEmitter } from 'events';
import { spawn, ChildProcess } from 'child_process';
import { v4 as uuidv4 } from 'uuid';
import * as fs from 'fs/promises';
import * as path from 'path';
import * as crypto from 'crypto';
import {
  ExecutionTask,
  ExecutionConfig,
  ExecutionResult,
  ExecutorState,
  ExecutorGlobalConfig,
  FileSnapshot,
  FileInfo,
  FileChange,
  DiffResult,
  ExecutionStatus,
} from './types.js';

// Event emitter for execution events
export const executorEvents = new EventEmitter();

// Default configurations
const DEFAULT_CONFIG: ExecutorGlobalConfig = {
  maxConcurrent: 1,
  defaultTimeout: 300000, // 5 minutes
  defaultModel: 'sonnet',
  claudePath: 'claude', // Assumes claude is in PATH
  verbose: true,
  autoRetry: true,
  maxRetries: 2,
};

const DEFAULT_TASK_CONFIG: ExecutionConfig = {
  timeout: 300000,
  dangerouslyAllowWrites: true,
  maxTurns: 50,
  model: 'sonnet',
  allowBash: true,
  allowMcp: false,
};

// State
let globalConfig: ExecutorGlobalConfig = { ...DEFAULT_CONFIG };
let currentTask: ExecutionTask | null = null;
let taskQueue: ExecutionTask[] = [];
let completedTasks: ExecutionTask[] = [];
let activeProcess: ChildProcess | null = null;
let isProcessing = false;

/**
 * Configure the executor
 */
export function configure(config: Partial<ExecutorGlobalConfig>): void {
  globalConfig = { ...globalConfig, ...config };
  executorEvents.emit('configured', globalConfig);
}

/**
 * Get current executor state
 */
export function getState(): ExecutorState {
  return {
    isRunning: isProcessing,
    currentTask,
    queuedTasks: [...taskQueue],
    completedTasks: completedTasks.slice(-50), // Keep last 50
    config: globalConfig,
  };
}

/**
 * Queue a new execution task
 */
export function queueTask(
  projectId: string,
  prompt: string,
  workingDirectory: string,
  options: {
    moduleId?: string;
    config?: Partial<ExecutionConfig>;
    priority?: boolean;
  } = {}
): ExecutionTask {
  const task: ExecutionTask = {
    id: uuidv4(),
    projectId,
    moduleId: options.moduleId,
    prompt,
    workingDirectory,
    status: 'pending',
    config: {
      ...DEFAULT_TASK_CONFIG,
      model: globalConfig.defaultModel,
      timeout: globalConfig.defaultTimeout,
      ...options.config,
    },
    createdAt: new Date().toISOString(),
  };

  if (options.priority) {
    taskQueue.unshift(task);
  } else {
    taskQueue.push(task);
  }

  executorEvents.emit('taskQueued', task);

  // Auto-start if not running
  if (!isProcessing) {
    processQueue();
  }

  return task;
}

/**
 * Execute a task immediately (bypasses queue)
 */
export async function executeNow(
  projectId: string,
  prompt: string,
  workingDirectory: string,
  config: Partial<ExecutionConfig> = {}
): Promise<ExecutionResult> {
  const task: ExecutionTask = {
    id: uuidv4(),
    projectId,
    prompt,
    workingDirectory,
    status: 'pending',
    config: {
      ...DEFAULT_TASK_CONFIG,
      model: globalConfig.defaultModel,
      timeout: globalConfig.defaultTimeout,
      ...config,
    },
    createdAt: new Date().toISOString(),
  };

  return executeTask(task);
}

/**
 * Process the task queue
 */
async function processQueue(): Promise<void> {
  if (isProcessing || taskQueue.length === 0) {
    return;
  }

  isProcessing = true;
  executorEvents.emit('processingStarted');

  while (taskQueue.length > 0) {
    const task = taskQueue.shift()!;
    currentTask = task;

    try {
      const result = await executeTask(task);
      task.result = result;
      task.status = result.success ? 'completed' : 'failed';

      // Retry logic
      if (!result.success && globalConfig.autoRetry) {
        const retryCount = (task as any).retryCount || 0;
        if (retryCount < globalConfig.maxRetries) {
          (task as any).retryCount = retryCount + 1;
          task.status = 'pending';
          taskQueue.unshift(task);
          executorEvents.emit('taskRetrying', task, retryCount + 1);
          continue;
        }
      }
    } catch (error) {
      task.status = 'failed';
      task.result = {
        success: false,
        output: '',
        error: error instanceof Error ? error.message : String(error),
        exitCode: -1,
        filesCreated: [],
        filesModified: [],
        filesDeleted: [],
        duration: 0,
      };
    }

    task.completedAt = new Date().toISOString();
    completedTasks.push(task);
    currentTask = null;

    executorEvents.emit('taskCompleted', task);
  }

  isProcessing = false;
  executorEvents.emit('processingComplete');
}

/**
 * Execute a single task
 */
async function executeTask(task: ExecutionTask): Promise<ExecutionResult> {
  task.status = 'running';
  task.startedAt = new Date().toISOString();
  executorEvents.emit('taskStarted', task);

  const startTime = Date.now();

  // Take snapshot of files before execution
  const beforeSnapshot = await takeSnapshot(task.workingDirectory);

  // Build CLI arguments
  const args = buildCliArgs(task);

  if (globalConfig.verbose) {
    console.log(`[ClaudeExecutor] Running: ${globalConfig.claudePath} ${args.join(' ')}`);
    console.log(`[ClaudeExecutor] Working directory: ${task.workingDirectory}`);
    console.log(`[ClaudeExecutor] Prompt: ${task.prompt.slice(0, 200)}...`);
  }

  let output = '';
  let errorOutput = '';
  let exitCode = 0;
  let timedOut = false;

  try {
    const result = await new Promise<{ stdout: string; stderr: string; exitCode: number }>((resolve, reject) => {
      // Spawn claude process
      const proc = spawn(globalConfig.claudePath, args, {
        cwd: task.workingDirectory,
        env: {
          ...process.env,
          ...task.config.env,
          // Force non-interactive mode
          CI: 'true',
          CLAUDE_CODE_ENTRYPOINT: 'vibecoder-executor',
        },
        stdio: ['pipe', 'pipe', 'pipe'],
      });

      activeProcess = proc;

      // Set timeout
      const timeoutId = setTimeout(() => {
        timedOut = true;
        proc.kill('SIGTERM');
        setTimeout(() => {
          if (!proc.killed) {
            proc.kill('SIGKILL');
          }
        }, 5000);
      }, task.config.timeout);

      // Capture stdout
      proc.stdout?.on('data', (data) => {
        const chunk = data.toString();
        output += chunk;
        executorEvents.emit('taskOutput', task, chunk);
      });

      // Capture stderr
      proc.stderr?.on('data', (data) => {
        const chunk = data.toString();
        errorOutput += chunk;
        executorEvents.emit('taskError', task, chunk);
      });

      // Send prompt via stdin
      proc.stdin?.write(task.prompt);
      proc.stdin?.end();

      proc.on('close', (code) => {
        clearTimeout(timeoutId);
        activeProcess = null;
        resolve({
          stdout: output,
          stderr: errorOutput,
          exitCode: code ?? 0,
        });
      });

      proc.on('error', (err) => {
        clearTimeout(timeoutId);
        activeProcess = null;
        reject(err);
      });
    });

    output = result.stdout;
    errorOutput = result.stderr;
    exitCode = result.exitCode;
  } catch (error) {
    errorOutput = error instanceof Error ? error.message : String(error);
    exitCode = -1;
  }

  // Take snapshot after execution
  const afterSnapshot = await takeSnapshot(task.workingDirectory);

  // Calculate diff
  const diff = calculateDiff(beforeSnapshot, afterSnapshot);

  // Build file changes
  const filesCreated = await buildFileChanges(diff.created, task.workingDirectory, 'created');
  const filesModified = await buildFileChanges(diff.modified, task.workingDirectory, 'modified');

  const duration = Date.now() - startTime;

  // Parse token usage from output if available
  const tokenUsage = parseTokenUsage(output);

  const result: ExecutionResult = {
    success: exitCode === 0 && !timedOut,
    output,
    error: timedOut ? 'Execution timed out' : errorOutput || undefined,
    exitCode,
    filesCreated,
    filesModified,
    filesDeleted: diff.deleted,
    duration,
    tokenUsage,
  };

  if (timedOut) {
    task.status = 'timeout';
  }

  return result;
}

/**
 * Build CLI arguments for claude command
 */
function buildCliArgs(task: ExecutionTask): string[] {
  const args: string[] = [];

  // Print mode (non-interactive)
  args.push('--print');

  // Model selection
  args.push('--model', task.config.model);

  // Allow writes
  if (task.config.dangerouslyAllowWrites) {
    args.push('--dangerously-skip-permissions');
  }

  // Max turns
  args.push('--max-turns', String(task.config.maxTurns));

  // Bash settings
  if (!task.config.allowBash) {
    args.push('--disallowedTools', 'Bash');
  }

  // System prompt
  if (task.config.systemPrompt) {
    args.push('--system-prompt', task.config.systemPrompt);
  }

  // Additional flags
  if (task.config.additionalFlags) {
    args.push(...task.config.additionalFlags);
  }

  // The prompt itself (as positional argument)
  args.push(task.prompt);

  return args;
}

/**
 * Take a snapshot of files in directory
 */
async function takeSnapshot(directory: string): Promise<FileSnapshot> {
  const files = new Map<string, FileInfo>();

  async function scanDir(dir: string): Promise<void> {
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true });

      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);

        // Skip common non-essential directories
        if (entry.isDirectory()) {
          if (['node_modules', '.git', 'dist', 'build', '.next', '.cache'].includes(entry.name)) {
            continue;
          }
          await scanDir(fullPath);
        } else {
          try {
            const stats = await fs.stat(fullPath);
            files.set(fullPath, {
              path: fullPath,
              size: stats.size,
              mtime: stats.mtime.toISOString(),
            });
          } catch {
            // Skip files we can't stat
          }
        }
      }
    } catch {
      // Skip directories we can't read
    }
  }

  await scanDir(directory);

  return {
    files,
    timestamp: new Date().toISOString(),
  };
}

/**
 * Calculate diff between two snapshots
 */
function calculateDiff(before: FileSnapshot, after: FileSnapshot): DiffResult {
  const created: string[] = [];
  const modified: string[] = [];
  const deleted: string[] = [];

  // Find created and modified
  for (const [path, afterInfo] of after.files) {
    const beforeInfo = before.files.get(path);
    if (!beforeInfo) {
      created.push(path);
    } else if (beforeInfo.mtime !== afterInfo.mtime || beforeInfo.size !== afterInfo.size) {
      modified.push(path);
    }
  }

  // Find deleted
  for (const path of before.files.keys()) {
    if (!after.files.has(path)) {
      deleted.push(path);
    }
  }

  return { created, modified, deleted };
}

/**
 * Build FileChange objects from paths
 */
async function buildFileChanges(
  paths: string[],
  baseDir: string,
  changeType: 'created' | 'modified'
): Promise<FileChange[]> {
  const changes: FileChange[] = [];

  for (const filePath of paths) {
    try {
      const stats = await fs.stat(filePath);
      const relativePath = path.relative(baseDir, filePath);

      changes.push({
        path: filePath,
        relativePath,
        changeType,
        size: stats.size,
      });
    } catch {
      // Skip files we can't stat
    }
  }

  return changes;
}

/**
 * Parse token usage from Claude output
 */
function parseTokenUsage(output: string): { inputTokens: number; outputTokens: number } | undefined {
  // Look for usage patterns in output
  // Claude Code outputs token counts in various formats
  const inputMatch = output.match(/input[_\s]?tokens?[:\s]+(\d+)/i);
  const outputMatch = output.match(/output[_\s]?tokens?[:\s]+(\d+)/i);

  if (inputMatch || outputMatch) {
    return {
      inputTokens: inputMatch ? parseInt(inputMatch[1]) : 0,
      outputTokens: outputMatch ? parseInt(outputMatch[1]) : 0,
    };
  }

  return undefined;
}

/**
 * Cancel the current task
 */
export function cancelCurrent(): boolean {
  if (activeProcess && !activeProcess.killed) {
    activeProcess.kill('SIGTERM');
    if (currentTask) {
      currentTask.status = 'cancelled';
      executorEvents.emit('taskCancelled', currentTask);
    }
    return true;
  }
  return false;
}

/**
 * Cancel all queued tasks
 */
export function cancelAll(): number {
  const cancelled = taskQueue.length;
  taskQueue = [];
  cancelCurrent();
  executorEvents.emit('allCancelled', cancelled);
  return cancelled;
}

/**
 * Get a specific task
 */
export function getTask(taskId: string): ExecutionTask | null {
  if (currentTask?.id === taskId) return currentTask;
  return taskQueue.find(t => t.id === taskId) ||
         completedTasks.find(t => t.id === taskId) ||
         null;
}

/**
 * Get all tasks for a project
 */
export function getProjectTasks(projectId: string): ExecutionTask[] {
  return [
    ...taskQueue.filter(t => t.projectId === projectId),
    ...(currentTask?.projectId === projectId ? [currentTask] : []),
    ...completedTasks.filter(t => t.projectId === projectId),
  ];
}

/**
 * Clear completed task history
 */
export function clearHistory(): void {
  completedTasks = [];
  executorEvents.emit('historyCleared');
}

/**
 * Start processing (if stopped)
 */
export function startProcessing(): void {
  if (!isProcessing && taskQueue.length > 0) {
    processQueue();
  }
}

/**
 * Check if claude CLI is available
 */
export async function checkClaudeAvailable(): Promise<{
  available: boolean;
  version?: string;
  error?: string;
}> {
  return new Promise((resolve) => {
    const proc = spawn(globalConfig.claudePath, ['--version'], {
      timeout: 5000,
    });

    let output = '';
    proc.stdout?.on('data', (data) => {
      output += data.toString();
    });

    proc.on('close', (code) => {
      if (code === 0) {
        resolve({
          available: true,
          version: output.trim(),
        });
      } else {
        resolve({
          available: false,
          error: 'Claude CLI exited with non-zero code',
        });
      }
    });

    proc.on('error', (err) => {
      resolve({
        available: false,
        error: err.message,
      });
    });
  });
}
