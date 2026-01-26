/**
 * Dev Server Manager Types
 *
 * Types for managing development servers for testing.
 */

export type ServerStatus = 'stopped' | 'starting' | 'running' | 'error' | 'stopping';

export type Framework = 'vite' | 'next' | 'cra' | 'express' | 'custom' | 'unknown';

export interface DevServer {
  id: string;
  projectId: string;
  projectRoot: string;
  framework: Framework;
  status: ServerStatus;
  port: number;
  url: string;
  pid?: number;
  command: string;
  args: string[];
  env: Record<string, string>;
  startedAt?: string;
  lastHealthCheck?: string;
  healthCheckPassed?: boolean;
  restartCount: number;
  error?: string;
}

export interface ServerConfig {
  /** Port to run on (0 = auto-detect) */
  port: number;
  /** Custom start command override */
  command?: string;
  /** Command arguments */
  args?: string[];
  /** Environment variables */
  env?: Record<string, string>;
  /** Health check endpoint path */
  healthCheckPath: string;
  /** Health check interval in ms */
  healthCheckInterval: number;
  /** Startup timeout in ms */
  startupTimeout: number;
  /** Auto-restart on crash */
  autoRestart: boolean;
  /** Max restart attempts */
  maxRestarts: number;
  /** Kill timeout in ms */
  killTimeout: number;
}

export interface HealthCheckResult {
  healthy: boolean;
  statusCode?: number;
  responseTime?: number;
  error?: string;
  checkedAt: string;
}

export interface ServerManagerState {
  servers: DevServer[];
  defaultConfig: ServerConfig;
}

export interface FrameworkDetection {
  framework: Framework;
  command: string;
  args: string[];
  defaultPort: number;
  confidence: number;
}

export interface ServerEvent {
  type: 'started' | 'stopped' | 'error' | 'restart' | 'health';
  serverId: string;
  projectId: string;
  timestamp: string;
  data?: any;
}
