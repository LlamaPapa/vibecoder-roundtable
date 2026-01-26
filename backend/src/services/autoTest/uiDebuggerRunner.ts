/**
 * UI Debugger Runner
 *
 * Executes flows using the ui-debugger CLI and reads the resulting debug bundles.
 */

import { spawn, exec } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs/promises';
import * as path from 'path';

const execAsync = promisify(exec);

export interface RunSummary {
  version: string;
  runnerVersion: string;
  timestamp: string;
  durationMs: number;
  flow: {
    name: string;
    description: string;
    filePath: string;
    contentHash: string;
  };
  target: {
    name: string;
    repoPath: string;
    gitSha?: string;
    gitDirty?: boolean;
    gitBranch?: string;
  };
  result: {
    passed: boolean;
    checks: Array<{
      name: string;
      passed: boolean;
      details?: string;
    }>;
  };
  artifacts: {
    screenshots: string[];
    trace?: string;
  };
}

export interface FlowRunResult {
  success: boolean;
  flowName: string;
  bundlePath: string;
  summary: RunSummary | null;
  screenshots: string[];
  tracePath: string | null;
  error?: string;
}

/**
 * Check if ui-debugger CLI is available
 */
export async function isUiDebuggerAvailable(): Promise<boolean> {
  try {
    await execAsync('npx ui-debugger --version');
    return true;
  } catch {
    // Try checking if it's installed globally
    try {
      await execAsync('ui-debugger --version');
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * Get the ui-debugger command (npx or global)
 */
async function getUiDebuggerCommand(): Promise<string> {
  try {
    await execAsync('ui-debugger --version');
    return 'ui-debugger';
  } catch {
    return 'npx ui-debugger';
  }
}

/**
 * Run a flow using ui-debugger CLI
 */
export async function runFlow(
  projectRoot: string,
  flowName: string,
  options: {
    headed?: boolean;
    skipServers?: boolean;
    guard?: boolean;
  } = {}
): Promise<FlowRunResult> {
  const { headed = false, skipServers = false, guard = false } = options;

  const cmd = await getUiDebuggerCommand();
  const args = [
    'run',
    '--project', projectRoot,
    '--flow', flowName,
    '--json',
  ];

  if (headed) args.push('--headed');
  if (skipServers) args.push('--skip-servers');
  if (guard) args.push('--guard');

  const fullCommand = `${cmd} ${args.join(' ')}`;

  try {
    const { stdout, stderr } = await execAsync(fullCommand, {
      cwd: projectRoot,
      timeout: 300000, // 5 minute timeout
      maxBuffer: 10 * 1024 * 1024, // 10MB buffer
    });

    // Parse JSON output
    let result: any;
    try {
      result = JSON.parse(stdout);
    } catch {
      // Non-JSON output, try to find the bundle path
      console.log('ui-debugger stdout:', stdout);
      if (stderr) console.error('ui-debugger stderr:', stderr);
    }

    // Find the latest bundle
    const bundlePath = await findLatestBundle(projectRoot, flowName);
    if (!bundlePath) {
      return {
        success: false,
        flowName,
        bundlePath: '',
        summary: null,
        screenshots: [],
        tracePath: null,
        error: 'Could not find debug bundle after run',
      };
    }

    // Read the summary
    const summary = await readRunSummary(bundlePath);

    // Get screenshot paths
    const screenshots = await getScreenshots(bundlePath);

    // Get trace path
    const tracePath = await getTracePath(bundlePath);

    return {
      success: summary?.result.passed ?? false,
      flowName,
      bundlePath,
      summary,
      screenshots,
      tracePath,
    };
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);

    // Even if the command failed, try to find the bundle (tests may have failed)
    const bundlePath = await findLatestBundle(projectRoot, flowName);
    if (bundlePath) {
      const summary = await readRunSummary(bundlePath);
      const screenshots = await getScreenshots(bundlePath);
      const tracePath = await getTracePath(bundlePath);

      return {
        success: false,
        flowName,
        bundlePath,
        summary,
        screenshots,
        tracePath,
        error: errorMessage,
      };
    }

    return {
      success: false,
      flowName,
      bundlePath: '',
      summary: null,
      screenshots: [],
      tracePath: null,
      error: errorMessage,
    };
  }
}

/**
 * Find the latest debug bundle for a flow
 */
async function findLatestBundle(
  projectRoot: string,
  flowName: string
): Promise<string | null> {
  const artifactsDir = path.join(projectRoot, '.ui-debugger', 'artifacts', 'ui-debugger');

  try {
    await fs.access(artifactsDir);
  } catch {
    // Try alternative path
    const altDir = path.join(projectRoot, 'artifacts', 'ui-debugger');
    try {
      await fs.access(altDir);
      return findBundleInDir(altDir, flowName);
    } catch {
      return null;
    }
  }

  return findBundleInDir(artifactsDir, flowName);
}

async function findBundleInDir(dir: string, flowName: string): Promise<string | null> {
  try {
    // Structure: artifacts/ui-debugger/<project>/<timestamp>/<flow>/
    const projects = await fs.readdir(dir);

    for (const project of projects) {
      const projectDir = path.join(dir, project);
      const stat = await fs.stat(projectDir);
      if (!stat.isDirectory()) continue;

      const timestamps = await fs.readdir(projectDir);
      // Sort by timestamp descending
      timestamps.sort().reverse();

      for (const timestamp of timestamps) {
        const timestampDir = path.join(projectDir, timestamp);
        const tsStat = await fs.stat(timestampDir);
        if (!tsStat.isDirectory()) continue;

        const flowDir = path.join(timestampDir, flowName);
        try {
          await fs.access(flowDir);
          return flowDir;
        } catch {
          // Flow dir doesn't exist in this timestamp
          continue;
        }
      }
    }

    return null;
  } catch {
    return null;
  }
}

/**
 * Read run-summary.json from a bundle
 */
async function readRunSummary(bundlePath: string): Promise<RunSummary | null> {
  const summaryPath = path.join(bundlePath, 'run-summary.json');

  try {
    const content = await fs.readFile(summaryPath, 'utf-8');
    return JSON.parse(content);
  } catch {
    return null;
  }
}

/**
 * Get screenshot paths from a bundle
 */
async function getScreenshots(bundlePath: string): Promise<string[]> {
  const screenshotsDir = path.join(bundlePath, 'screenshots');

  try {
    const files = await fs.readdir(screenshotsDir);
    return files
      .filter(f => f.endsWith('.png') || f.endsWith('.jpg'))
      .map(f => path.join(screenshotsDir, f));
  } catch {
    return [];
  }
}

/**
 * Get trace.zip path from a bundle
 */
async function getTracePath(bundlePath: string): Promise<string | null> {
  const tracePath = path.join(bundlePath, 'trace.zip');

  try {
    await fs.access(tracePath);
    return tracePath;
  } catch {
    return null;
  }
}

/**
 * List available flows in a project
 */
export async function listFlows(projectRoot: string): Promise<string[]> {
  const flowsDir = path.join(projectRoot, '.ui-debugger', 'flows');

  try {
    const files = await fs.readdir(flowsDir);
    return files
      .filter(f => f.endsWith('.flow.ts'))
      .map(f => f.replace('.flow.ts', ''));
  } catch {
    return [];
  }
}

/**
 * Initialize ui-debugger for a project (if not already initialized)
 */
export async function initProject(projectRoot: string): Promise<boolean> {
  const configPath = path.join(projectRoot, '.ui-debugger', 'ui-debugger.config.json');

  try {
    await fs.access(configPath);
    return true; // Already initialized
  } catch {
    // Not initialized
  }

  const cmd = await getUiDebuggerCommand();

  try {
    await execAsync(`${cmd} init --project ${projectRoot}`, {
      cwd: projectRoot,
      timeout: 30000,
    });
    return true;
  } catch (error) {
    console.error('Failed to initialize ui-debugger:', error);
    return false;
  }
}

/**
 * Run all flows in sequence
 */
export async function runAllFlows(
  projectRoot: string,
  options: {
    headed?: boolean;
    skipServers?: boolean;
  } = {}
): Promise<FlowRunResult[]> {
  const flows = await listFlows(projectRoot);
  const results: FlowRunResult[] = [];

  for (const flow of flows) {
    const result = await runFlow(projectRoot, flow, options);
    results.push(result);

    // Stop on first failure if not in headed mode
    if (!result.success && !options.headed) {
      break;
    }
  }

  return results;
}
