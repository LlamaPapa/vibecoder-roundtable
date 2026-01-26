/**
 * Claude Code Executor Types
 *
 * Types for executing Claude Code CLI to generate/modify code.
 */

export type ExecutionStatus = 'pending' | 'running' | 'completed' | 'failed' | 'timeout' | 'cancelled';

export interface ExecutionTask {
  id: string;
  projectId: string;
  moduleId?: string;
  prompt: string;
  workingDirectory: string;
  status: ExecutionStatus;
  config: ExecutionConfig;
  result?: ExecutionResult;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
}

export interface ExecutionConfig {
  /** Maximum time in milliseconds before timeout */
  timeout: number;
  /** Allow Claude to make edits without confirmation */
  dangerouslyAllowWrites: boolean;
  /** Maximum number of API turns */
  maxTurns: number;
  /** Model to use (sonnet, opus, haiku) */
  model: 'sonnet' | 'opus' | 'haiku';
  /** Whether to allow bash commands */
  allowBash: boolean;
  /** Whether to allow MCP tools */
  allowMcp: boolean;
  /** Additional CLI flags */
  additionalFlags?: string[];
  /** Environment variables to pass */
  env?: Record<string, string>;
  /** Files to focus on (passed as context) */
  focusFiles?: string[];
  /** System prompt override */
  systemPrompt?: string;
}

export interface ExecutionResult {
  success: boolean;
  output: string;
  error?: string;
  exitCode: number;
  filesCreated: FileChange[];
  filesModified: FileChange[];
  filesDeleted: string[];
  duration: number;
  tokenUsage?: TokenUsage;
  conversationId?: string;
}

export interface FileChange {
  path: string;
  relativePath: string;
  changeType: 'created' | 'modified' | 'deleted';
  linesAdded?: number;
  linesRemoved?: number;
  size?: number;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  totalCost?: number;
}

export interface ExecutorState {
  isRunning: boolean;
  currentTask: ExecutionTask | null;
  queuedTasks: ExecutionTask[];
  completedTasks: ExecutionTask[];
  config: ExecutorGlobalConfig;
}

export interface ExecutorGlobalConfig {
  /** Maximum concurrent executions */
  maxConcurrent: number;
  /** Default timeout for tasks */
  defaultTimeout: number;
  /** Default model */
  defaultModel: 'sonnet' | 'opus' | 'haiku';
  /** Path to claude CLI */
  claudePath: string;
  /** Enable verbose logging */
  verbose: boolean;
  /** Auto-retry failed tasks */
  autoRetry: boolean;
  /** Max retries per task */
  maxRetries: number;
}

export interface FileSnapshot {
  files: Map<string, FileInfo>;
  timestamp: string;
}

export interface FileInfo {
  path: string;
  size: number;
  mtime: string;
  hash?: string;
}

export interface DiffResult {
  created: string[];
  modified: string[];
  deleted: string[];
}
