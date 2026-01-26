/**
 * Dev Server Manager
 *
 * Manages development servers for UI testing.
 * Auto-detects framework, starts/stops servers, health checks.
 */

import { EventEmitter } from 'events';
import { spawn, ChildProcess } from 'child_process';
import { v4 as uuidv4 } from 'uuid';
import * as fs from 'fs/promises';
import * as path from 'path';
import * as http from 'http';
import * as https from 'https';
import {
  DevServer,
  ServerConfig,
  ServerStatus,
  Framework,
  HealthCheckResult,
  ServerManagerState,
  FrameworkDetection,
} from './types.js';

// Event emitter
export const serverEvents = new EventEmitter();

// Default configuration
const DEFAULT_CONFIG: ServerConfig = {
  port: 0, // Auto-detect
  healthCheckPath: '/',
  healthCheckInterval: 5000,
  startupTimeout: 60000,
  autoRestart: true,
  maxRestarts: 3,
  killTimeout: 10000,
};

// State
const servers: Map<string, DevServer> = new Map();
const processes: Map<string, ChildProcess> = new Map();
const healthIntervals: Map<string, NodeJS.Timeout> = new Map();
let defaultConfig: ServerConfig = { ...DEFAULT_CONFIG };

/**
 * Configure default settings
 */
export function configure(config: Partial<ServerConfig>): void {
  defaultConfig = { ...defaultConfig, ...config };
  serverEvents.emit('configured', defaultConfig);
}

/**
 * Get manager state
 */
export function getState(): ServerManagerState {
  return {
    servers: Array.from(servers.values()),
    defaultConfig,
  };
}

/**
 * Start a dev server for a project
 */
export async function startServer(
  projectId: string,
  projectRoot: string,
  config: Partial<ServerConfig> = {}
): Promise<DevServer> {
  // Check if already running
  const existing = findServerByProject(projectId);
  if (existing && existing.status === 'running') {
    return existing;
  }

  const fullConfig = { ...defaultConfig, ...config };

  // Detect framework
  const detection = await detectFramework(projectRoot, fullConfig);

  // Find available port
  const port = fullConfig.port || detection.defaultPort || await findAvailablePort(3000);

  const server: DevServer = {
    id: uuidv4(),
    projectId,
    projectRoot,
    framework: detection.framework,
    status: 'starting',
    port,
    url: `http://localhost:${port}`,
    command: fullConfig.command || detection.command,
    args: fullConfig.args || [...detection.args, '--port', String(port)],
    env: {
      ...process.env,
      PORT: String(port),
      ...fullConfig.env,
    } as Record<string, string>,
    restartCount: 0,
  };

  servers.set(server.id, server);
  serverEvents.emit('serverCreated', server);

  // Start the process
  await spawnServer(server, fullConfig);

  return server;
}

/**
 * Spawn the server process
 */
async function spawnServer(server: DevServer, config: ServerConfig): Promise<void> {
  return new Promise((resolve, reject) => {
    console.log(`[DevServer] Starting: ${server.command} ${server.args.join(' ')}`);
    console.log(`[DevServer] CWD: ${server.projectRoot}`);

    const proc = spawn(server.command, server.args, {
      cwd: server.projectRoot,
      env: server.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: false,
    });

    processes.set(server.id, proc);
    server.pid = proc.pid;

    let startupOutput = '';

    // Capture output
    proc.stdout?.on('data', (data) => {
      const chunk = data.toString();
      startupOutput += chunk;
      serverEvents.emit('serverOutput', server.id, chunk);
    });

    proc.stderr?.on('data', (data) => {
      const chunk = data.toString();
      startupOutput += chunk;
      serverEvents.emit('serverError', server.id, chunk);
    });

    // Handle process exit
    proc.on('exit', (code, signal) => {
      const wasRunning = server.status === 'running';
      server.status = 'stopped';
      server.pid = undefined;
      processes.delete(server.id);
      stopHealthCheck(server.id);

      serverEvents.emit('serverStopped', server, code, signal);

      // Auto-restart logic
      if (wasRunning && config.autoRestart && server.restartCount < config.maxRestarts) {
        server.restartCount++;
        serverEvents.emit('serverRestarting', server);
        setTimeout(() => {
          server.status = 'starting';
          spawnServer(server, config);
        }, 2000);
      }
    });

    proc.on('error', (err) => {
      server.status = 'error';
      server.error = err.message;
      serverEvents.emit('serverError', server.id, err.message);
      reject(err);
    });

    // Wait for server to be ready
    const startTime = Date.now();
    const checkReady = async () => {
      if (Date.now() - startTime > config.startupTimeout) {
        server.status = 'error';
        server.error = 'Startup timeout';
        reject(new Error('Server startup timeout'));
        return;
      }

      const health = await checkHealth(server.url, config.healthCheckPath);
      if (health.healthy) {
        server.status = 'running';
        server.startedAt = new Date().toISOString();
        server.healthCheckPassed = true;
        server.lastHealthCheck = health.checkedAt;
        serverEvents.emit('serverStarted', server);

        // Start health check interval
        startHealthCheck(server.id, config);

        resolve();
      } else {
        setTimeout(checkReady, 1000);
      }
    };

    // Give process time to initialize before checking
    setTimeout(checkReady, 2000);
  });
}

/**
 * Stop a server
 */
export async function stopServer(serverId: string): Promise<boolean> {
  const server = servers.get(serverId);
  if (!server) return false;

  const proc = processes.get(serverId);
  if (!proc) {
    server.status = 'stopped';
    return true;
  }

  server.status = 'stopping';
  stopHealthCheck(serverId);

  return new Promise((resolve) => {
    const timeout = setTimeout(() => {
      proc.kill('SIGKILL');
      resolve(true);
    }, defaultConfig.killTimeout);

    proc.on('exit', () => {
      clearTimeout(timeout);
      server.status = 'stopped';
      server.pid = undefined;
      processes.delete(serverId);
      serverEvents.emit('serverStopped', server);
      resolve(true);
    });

    // Try graceful shutdown first
    proc.kill('SIGTERM');
  });
}

/**
 * Stop server by project ID
 */
export async function stopProjectServer(projectId: string): Promise<boolean> {
  const server = findServerByProject(projectId);
  if (server) {
    return stopServer(server.id);
  }
  return false;
}

/**
 * Stop all servers
 */
export async function stopAll(): Promise<number> {
  let count = 0;
  for (const server of servers.values()) {
    if (server.status === 'running' || server.status === 'starting') {
      await stopServer(server.id);
      count++;
    }
  }
  return count;
}

/**
 * Restart a server
 */
export async function restartServer(serverId: string): Promise<DevServer | null> {
  const server = servers.get(serverId);
  if (!server) return null;

  await stopServer(serverId);
  server.restartCount = 0;
  server.status = 'starting';

  await spawnServer(server, defaultConfig);
  return server;
}

/**
 * Get server by ID
 */
export function getServer(serverId: string): DevServer | null {
  return servers.get(serverId) || null;
}

/**
 * Find server by project ID
 */
export function findServerByProject(projectId: string): DevServer | null {
  for (const server of servers.values()) {
    if (server.projectId === projectId) {
      return server;
    }
  }
  return null;
}

/**
 * Get all servers
 */
export function getAllServers(): DevServer[] {
  return Array.from(servers.values());
}

/**
 * Check server health
 */
async function checkHealth(baseUrl: string, path: string): Promise<HealthCheckResult> {
  const url = `${baseUrl}${path}`;
  const startTime = Date.now();

  return new Promise((resolve) => {
    const protocol = url.startsWith('https') ? https : http;

    const req = protocol.get(url, { timeout: 5000 }, (res) => {
      resolve({
        healthy: res.statusCode !== undefined && res.statusCode >= 200 && res.statusCode < 500,
        statusCode: res.statusCode,
        responseTime: Date.now() - startTime,
        checkedAt: new Date().toISOString(),
      });
    });

    req.on('error', (err) => {
      resolve({
        healthy: false,
        error: err.message,
        checkedAt: new Date().toISOString(),
      });
    });

    req.on('timeout', () => {
      req.destroy();
      resolve({
        healthy: false,
        error: 'Timeout',
        checkedAt: new Date().toISOString(),
      });
    });
  });
}

/**
 * Perform health check on a server
 */
export async function healthCheck(serverId: string): Promise<HealthCheckResult> {
  const server = servers.get(serverId);
  if (!server) {
    return {
      healthy: false,
      error: 'Server not found',
      checkedAt: new Date().toISOString(),
    };
  }

  const result = await checkHealth(server.url, defaultConfig.healthCheckPath);
  server.lastHealthCheck = result.checkedAt;
  server.healthCheckPassed = result.healthy;

  serverEvents.emit('healthCheck', server, result);
  return result;
}

/**
 * Start periodic health checks
 */
function startHealthCheck(serverId: string, config: ServerConfig): void {
  stopHealthCheck(serverId);

  const interval = setInterval(async () => {
    const server = servers.get(serverId);
    if (!server || server.status !== 'running') {
      stopHealthCheck(serverId);
      return;
    }

    const result = await checkHealth(server.url, config.healthCheckPath);
    server.lastHealthCheck = result.checkedAt;
    server.healthCheckPassed = result.healthy;

    if (!result.healthy) {
      serverEvents.emit('healthCheckFailed', server, result);
    }
  }, config.healthCheckInterval);

  healthIntervals.set(serverId, interval);
}

/**
 * Stop periodic health checks
 */
function stopHealthCheck(serverId: string): void {
  const interval = healthIntervals.get(serverId);
  if (interval) {
    clearInterval(interval);
    healthIntervals.delete(serverId);
  }
}

/**
 * Detect project framework
 */
async function detectFramework(projectRoot: string, config: ServerConfig): Promise<FrameworkDetection> {
  // If custom command provided, use that
  if (config.command) {
    return {
      framework: 'custom',
      command: config.command,
      args: config.args || [],
      defaultPort: 3000,
      confidence: 1,
    };
  }

  try {
    const packageJsonPath = path.join(projectRoot, 'package.json');
    const content = await fs.readFile(packageJsonPath, 'utf-8');
    const pkg = JSON.parse(content);

    // Check dependencies
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };

    // Vite
    if (deps.vite) {
      return {
        framework: 'vite',
        command: 'npm',
        args: ['run', 'dev', '--'],
        defaultPort: 5173,
        confidence: 0.9,
      };
    }

    // Next.js
    if (deps.next) {
      return {
        framework: 'next',
        command: 'npm',
        args: ['run', 'dev', '--'],
        defaultPort: 3000,
        confidence: 0.9,
      };
    }

    // Create React App
    if (deps['react-scripts']) {
      return {
        framework: 'cra',
        command: 'npm',
        args: ['start'],
        defaultPort: 3000,
        confidence: 0.9,
      };
    }

    // Express or plain Node
    if (deps.express) {
      return {
        framework: 'express',
        command: 'npm',
        args: ['start'],
        defaultPort: 3000,
        confidence: 0.7,
      };
    }

    // Default: try npm run dev
    if (pkg.scripts?.dev) {
      return {
        framework: 'unknown',
        command: 'npm',
        args: ['run', 'dev', '--'],
        defaultPort: 3000,
        confidence: 0.5,
      };
    }

    // Fallback
    return {
      framework: 'unknown',
      command: 'npm',
      args: ['start'],
      defaultPort: 3000,
      confidence: 0.3,
    };
  } catch {
    return {
      framework: 'unknown',
      command: 'npm',
      args: ['start'],
      defaultPort: 3000,
      confidence: 0.1,
    };
  }
}

/**
 * Find an available port
 */
async function findAvailablePort(startPort: number): Promise<number> {
  return new Promise((resolve) => {
    const server = http.createServer();
    server.listen(startPort, () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : startPort;
      server.close(() => resolve(port));
    });
    server.on('error', () => {
      resolve(findAvailablePort(startPort + 1));
    });
  });
}

/**
 * Wait for server to be ready
 */
export async function waitForServer(
  serverId: string,
  timeout: number = 60000
): Promise<boolean> {
  const server = servers.get(serverId);
  if (!server) return false;

  const startTime = Date.now();
  while (Date.now() - startTime < timeout) {
    if (server.status === 'running') {
      const health = await healthCheck(serverId);
      if (health.healthy) return true;
    }
    if (server.status === 'error') return false;
    await new Promise(r => setTimeout(r, 1000));
  }
  return false;
}
