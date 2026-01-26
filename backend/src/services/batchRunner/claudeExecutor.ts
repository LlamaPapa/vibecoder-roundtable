/**
 * Claude Executor Service
 *
 * Invokes Claude Code CLI to execute prompts.
 * Captures output and handles timeouts.
 */

import { spawn } from 'child_process';
import { ExecutionResult } from './types.js';

const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes

/**
 * Execute a prompt using Claude Code CLI
 */
export async function executePrompt(
  prompt: string,
  projectRoot: string,
  timeoutMs: number = DEFAULT_TIMEOUT_MS
): Promise<ExecutionResult> {
  const startTime = Date.now();

  return new Promise((resolve) => {
    let output = '';
    let errorOutput = '';
    let killed = false;

    // Spawn Claude Code CLI
    // Using --print to get output, --dangerously-skip-permissions for automation
    const proc = spawn(
      'claude',
      [
        '-p', prompt,
        '--output-format', 'text',
        '--dangerously-skip-permissions',
      ],
      {
        cwd: projectRoot,
        shell: true,
        env: {
          ...process.env,
          // Ensure Claude doesn't ask for input
          CI: 'true',
        },
      }
    );

    // Set timeout
    const timeoutId = setTimeout(() => {
      killed = true;
      proc.kill('SIGTERM');
      // Give it a moment to clean up, then force kill
      setTimeout(() => {
        if (!proc.killed) {
          proc.kill('SIGKILL');
        }
      }, 5000);
    }, timeoutMs);

    proc.stdout.on('data', (data: Buffer) => {
      output += data.toString();
    });

    proc.stderr.on('data', (data: Buffer) => {
      errorOutput += data.toString();
    });

    proc.on('close', (code) => {
      clearTimeout(timeoutId);
      const durationMs = Date.now() - startTime;

      if (killed) {
        resolve({
          success: false,
          output,
          error: `Execution timed out after ${timeoutMs}ms`,
          exitCode: -1,
          durationMs,
        });
        return;
      }

      const success = code === 0;
      resolve({
        success,
        output: output || errorOutput,
        error: success ? undefined : errorOutput || `Exit code: ${code}`,
        exitCode: code ?? -1,
        durationMs,
      });
    });

    proc.on('error', (err) => {
      clearTimeout(timeoutId);
      const durationMs = Date.now() - startTime;

      resolve({
        success: false,
        output,
        error: `Failed to spawn Claude Code: ${err.message}`,
        exitCode: -1,
        durationMs,
      });
    });
  });
}

/**
 * Check if Claude Code CLI is available
 */
export async function isClaudeAvailable(): Promise<boolean> {
  return new Promise((resolve) => {
    const proc = spawn('claude', ['--version'], { shell: true });

    proc.on('close', (code) => {
      resolve(code === 0);
    });

    proc.on('error', () => {
      resolve(false);
    });

    // Timeout after 5 seconds
    setTimeout(() => {
      proc.kill();
      resolve(false);
    }, 5000);
  });
}

/**
 * Get Claude Code version
 */
export async function getClaudeVersion(): Promise<string | null> {
  return new Promise((resolve) => {
    let output = '';
    const proc = spawn('claude', ['--version'], { shell: true });

    proc.stdout.on('data', (data: Buffer) => {
      output += data.toString();
    });

    proc.on('close', (code) => {
      if (code === 0 && output) {
        resolve(output.trim());
      } else {
        resolve(null);
      }
    });

    proc.on('error', () => {
      resolve(null);
    });

    setTimeout(() => {
      proc.kill();
      resolve(null);
    }, 5000);
  });
}

/**
 * Execute a prompt with streaming output callback
 */
export async function executePromptWithStreaming(
  prompt: string,
  projectRoot: string,
  onOutput: (chunk: string) => void,
  timeoutMs: number = DEFAULT_TIMEOUT_MS
): Promise<ExecutionResult> {
  const startTime = Date.now();

  return new Promise((resolve) => {
    let output = '';
    let errorOutput = '';
    let killed = false;

    const proc = spawn(
      'claude',
      [
        '-p', prompt,
        '--output-format', 'stream-json',
        '--dangerously-skip-permissions',
      ],
      {
        cwd: projectRoot,
        shell: true,
        env: {
          ...process.env,
          CI: 'true',
        },
      }
    );

    const timeoutId = setTimeout(() => {
      killed = true;
      proc.kill('SIGTERM');
      setTimeout(() => {
        if (!proc.killed) {
          proc.kill('SIGKILL');
        }
      }, 5000);
    }, timeoutMs);

    proc.stdout.on('data', (data: Buffer) => {
      const chunk = data.toString();
      output += chunk;
      onOutput(chunk);
    });

    proc.stderr.on('data', (data: Buffer) => {
      errorOutput += data.toString();
    });

    proc.on('close', (code) => {
      clearTimeout(timeoutId);
      const durationMs = Date.now() - startTime;

      if (killed) {
        resolve({
          success: false,
          output,
          error: `Execution timed out after ${timeoutMs}ms`,
          exitCode: -1,
          durationMs,
        });
        return;
      }

      const success = code === 0;
      resolve({
        success,
        output: output || errorOutput,
        error: success ? undefined : errorOutput || `Exit code: ${code}`,
        exitCode: code ?? -1,
        durationMs,
      });
    });

    proc.on('error', (err) => {
      clearTimeout(timeoutId);
      const durationMs = Date.now() - startTime;

      resolve({
        success: false,
        output,
        error: `Failed to spawn Claude Code: ${err.message}`,
        exitCode: -1,
        durationMs,
      });
    });
  });
}
