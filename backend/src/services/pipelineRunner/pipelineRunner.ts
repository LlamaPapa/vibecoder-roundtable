/**
 * Pipeline Runner Service
 *
 * The brain that ties everything together:
 * 1. Runs build → captures output
 * 2. On failure → feeds to debug agent → gets analysis
 * 3. Generates fix prompt → spawns Claude Code
 * 4. Verifies fix → loops until success or max attempts
 * 5. Runs tests → same loop
 * 6. Reports results
 */

import { spawn, execSync } from 'child_process';
import { EventEmitter } from 'events';
import { v4 as uuidv4 } from 'uuid';
import path from 'path';
import fs from 'fs';
import {
  PipelineConfig,
  PipelineRun,
  PipelineStage,
  PipelineState,
  CommandResult,
  FixAttempt,
} from './types.js';
import { analyzeFailureDirect } from '../debugAgent/index.js';
import { thinkingCompletionWithUsage } from '../../providers/anthropic.js';

// Event emitter for real-time updates
export const pipelineEvents = new EventEmitter();

// State
const state: PipelineState = {
  isRunning: false,
  currentRun: null,
  history: [],
  stats: {
    totalRuns: 0,
    successfulRuns: 0,
    failedRuns: 0,
    totalFixAttempts: 0,
    successfulFixes: 0,
  },
};

// Default config
const DEFAULT_CONFIG: Partial<PipelineConfig> = {
  buildCommand: 'npm run build',
  testCommand: 'npm test',
  devCommand: 'npm run dev',
  maxFixAttempts: 3,
  autoFix: true,
  runTests: true,
  timeout: 300000,
  useClaudeCode: true,
};

/**
 * Get current state
 */
export function getState(): PipelineState {
  return { ...state };
}

/**
 * Get run by ID
 */
export function getRun(runId: string): PipelineRun | undefined {
  if (state.currentRun?.id === runId) return state.currentRun;
  return state.history.find((r) => r.id === runId);
}

/**
 * Get run history
 */
export function getHistory(): PipelineRun[] {
  return [...state.history];
}

/**
 * Execute a command and capture output
 */
async function executeCommand(
  command: string,
  cwd: string,
  timeout: number,
  onLog?: (msg: string) => void
): Promise<CommandResult> {
  const startTime = Date.now();

  return new Promise((resolve) => {
    const [cmd, ...args] = command.split(' ');
    const proc = spawn(cmd, args, {
      cwd,
      shell: true,
      env: { ...process.env, FORCE_COLOR: '0' },
    });

    let stdout = '';
    let stderr = '';

    proc.stdout.on('data', (data) => {
      const text = data.toString();
      stdout += text;
      onLog?.(`[stdout] ${text.trim()}`);
    });

    proc.stderr.on('data', (data) => {
      const text = data.toString();
      stderr += text;
      onLog?.(`[stderr] ${text.trim()}`);
    });

    const timer = setTimeout(() => {
      proc.kill('SIGTERM');
      resolve({
        success: false,
        exitCode: -1,
        stdout,
        stderr: stderr + '\n[TIMEOUT] Command exceeded time limit',
        duration: Date.now() - startTime,
      });
    }, timeout);

    proc.on('close', (code) => {
      clearTimeout(timer);
      resolve({
        success: code === 0,
        exitCode: code ?? -1,
        stdout,
        stderr,
        duration: Date.now() - startTime,
      });
    });

    proc.on('error', (err) => {
      clearTimeout(timer);
      resolve({
        success: false,
        exitCode: -1,
        stdout,
        stderr: stderr + '\n' + err.message,
        duration: Date.now() - startTime,
      });
    });
  });
}

/**
 * Generate fix prompt from analysis
 */
async function generateFixPrompt(
  projectRoot: string,
  failure: CommandResult,
  analysis: any
): Promise<string> {
  const systemPrompt = `You are a debugging assistant. Generate a clear, actionable prompt for Claude Code to fix this error.

The prompt should:
1. Clearly state what's broken
2. Include the specific error message
3. Reference the affected files
4. Give clear instructions on what to fix
5. Be concise but complete

Output ONLY the prompt text, nothing else.`;

  const errorLog = failure.stderr || failure.stdout;
  const userPrompt = `PROJECT: ${projectRoot}

ERROR:
${errorLog.slice(-3000)}

ANALYSIS:
${JSON.stringify(analysis, null, 2)}

Generate a prompt for Claude Code to fix this issue.`;

  try {
    const response = await thinkingCompletionWithUsage(systemPrompt, userPrompt, 'opus-4.5', 5000);
    return response.content;
  } catch (error) {
    // Fallback to simple prompt
    return `Fix the following error in ${projectRoot}:

${errorLog.slice(-2000)}

Affected files: ${analysis.affectedFiles?.join(', ') || 'unknown'}

Root cause: ${analysis.rootCause?.description || 'See error above'}`;
  }
}

/**
 * Run Claude Code to apply fix
 */
async function runClaudeCode(
  projectRoot: string,
  prompt: string,
  claudeCodePath?: string
): Promise<string> {
  // Find claude executable
  const claudePath = claudeCodePath || 'claude';

  // Write prompt to temp file
  const promptFile = path.join(projectRoot, '.claude-fix-prompt.txt');
  fs.writeFileSync(promptFile, prompt);

  try {
    // Run claude with the prompt
    const result = execSync(
      `cd "${projectRoot}" && ${claudePath} --print "${prompt.replace(/"/g, '\\"')}"`,
      {
        encoding: 'utf-8',
        timeout: 120000, // 2 minute timeout
        maxBuffer: 10 * 1024 * 1024,
      }
    );
    return result;
  } catch (error: any) {
    return `Claude Code execution failed: ${error.message}\n${error.stdout || ''}\n${error.stderr || ''}`;
  } finally {
    // Cleanup
    try {
      fs.unlinkSync(promptFile);
    } catch {}
  }
}

/**
 * Update run stage
 */
function updateStage(run: PipelineRun, stage: PipelineStage, config: PipelineConfig) {
  run.status = stage;
  config.onStageChange?.(stage);
  pipelineEvents.emit('stage', { runId: run.id, stage });
  pipelineEvents.emit('update', run);
}

/**
 * Log message
 */
function log(run: PipelineRun, message: string, config: PipelineConfig) {
  config.onLog?.(message);
  pipelineEvents.emit('log', { runId: run.id, message, timestamp: new Date().toISOString() });
}

/**
 * Run the full pipeline
 */
export async function runPipeline(config: PipelineConfig): Promise<PipelineRun> {
  const fullConfig = { ...DEFAULT_CONFIG, ...config } as Required<PipelineConfig>;

  // Create run
  const run: PipelineRun = {
    id: uuidv4(),
    projectId: fullConfig.projectId,
    projectRoot: fullConfig.projectRoot,
    status: 'idle',
    fixAttempts: [],
    startedAt: new Date().toISOString(),
    success: false,
  };

  state.isRunning = true;
  state.currentRun = run;
  state.stats.totalRuns++;

  pipelineEvents.emit('start', run);

  try {
    // === PHASE 1: BUILD ===
    log(run, `Starting build: ${fullConfig.buildCommand}`, fullConfig);
    updateStage(run, 'building', fullConfig);

    let buildResult = await executeCommand(
      fullConfig.buildCommand,
      fullConfig.projectRoot,
      fullConfig.timeout,
      (msg) => log(run, msg, fullConfig)
    );

    run.buildResult = buildResult;

    // Build failed - enter fix loop
    let fixAttempt = 0;
    while (!buildResult.success && fixAttempt < fullConfig.maxFixAttempts && fullConfig.autoFix) {
      fixAttempt++;
      state.stats.totalFixAttempts++;
      log(run, `Build failed. Fix attempt ${fixAttempt}/${fullConfig.maxFixAttempts}`, fullConfig);

      // Analyze failure
      updateStage(run, 'analyzing', fullConfig);
      log(run, 'Analyzing failure with Claude Opus 4.5...', fullConfig);

      const analysis = await analyzeFailureDirect(fullConfig.projectId, {
        type: 'build',
        error: 'Build failed',
        logs: buildResult.stderr + '\n' + buildResult.stdout,
        exitCode: buildResult.exitCode,
      });

      // Generate fix prompt
      updateStage(run, 'fixing', fullConfig);
      const fixPrompt = await generateFixPrompt(fullConfig.projectRoot, buildResult, analysis);
      log(run, `Generated fix prompt (${fixPrompt.length} chars)`, fullConfig);

      // Apply fix with Claude Code
      let claudeOutput = '';
      if (fullConfig.useClaudeCode) {
        log(run, 'Running Claude Code to apply fix...', fullConfig);
        claudeOutput = await runClaudeCode(fullConfig.projectRoot, fixPrompt, fullConfig.claudeCodePath);
        log(run, `Claude Code output: ${claudeOutput.slice(0, 500)}...`, fullConfig);
      }

      // Verify fix
      updateStage(run, 'verifying', fullConfig);
      log(run, 'Verifying fix...', fullConfig);
      buildResult = await executeCommand(
        fullConfig.buildCommand,
        fullConfig.projectRoot,
        fullConfig.timeout,
        (msg) => log(run, msg, fullConfig)
      );

      // Record attempt
      run.fixAttempts.push({
        attempt: fixAttempt,
        analysis,
        fixPrompt,
        claudeCodeOutput: claudeOutput,
        result: buildResult,
        timestamp: new Date().toISOString(),
      });

      run.buildResult = buildResult;

      if (buildResult.success) {
        state.stats.successfulFixes++;
        log(run, `Build fixed on attempt ${fixAttempt}!`, fullConfig);
      }
    }

    // If build still fails after all attempts
    if (!buildResult.success) {
      run.status = 'failed';
      run.success = false;
      run.error = 'Build failed after all fix attempts';
      run.summary = `Build failed. ${fixAttempt} fix attempts made.`;
      state.stats.failedRuns++;
      log(run, `Pipeline failed: ${run.error}`, fullConfig);
      return finishRun(run);
    }

    log(run, 'Build successful!', fullConfig);

    // === PHASE 2: TESTS ===
    if (fullConfig.runTests) {
      log(run, `Starting tests: ${fullConfig.testCommand}`, fullConfig);
      updateStage(run, 'testing', fullConfig);

      let testResult = await executeCommand(
        fullConfig.testCommand,
        fullConfig.projectRoot,
        fullConfig.timeout,
        (msg) => log(run, msg, fullConfig)
      );

      run.testResult = testResult;

      // Test failed - enter fix loop
      fixAttempt = 0;
      while (!testResult.success && fixAttempt < fullConfig.maxFixAttempts && fullConfig.autoFix) {
        fixAttempt++;
        state.stats.totalFixAttempts++;
        log(run, `Tests failed. Fix attempt ${fixAttempt}/${fullConfig.maxFixAttempts}`, fullConfig);

        // Analyze failure
        updateStage(run, 'analyzing', fullConfig);
        log(run, 'Analyzing test failure with Claude Opus 4.5...', fullConfig);

        const analysis = await analyzeFailureDirect(fullConfig.projectId, {
          type: 'test',
          error: 'Tests failed',
          logs: testResult.stderr + '\n' + testResult.stdout,
          exitCode: testResult.exitCode,
        });

        // Generate fix prompt
        updateStage(run, 'fixing', fullConfig);
        const fixPrompt = await generateFixPrompt(fullConfig.projectRoot, testResult, analysis);
        log(run, `Generated fix prompt (${fixPrompt.length} chars)`, fullConfig);

        // Apply fix
        let claudeOutput = '';
        if (fullConfig.useClaudeCode) {
          log(run, 'Running Claude Code to apply fix...', fullConfig);
          claudeOutput = await runClaudeCode(fullConfig.projectRoot, fixPrompt, fullConfig.claudeCodePath);
          log(run, `Claude Code output: ${claudeOutput.slice(0, 500)}...`, fullConfig);
        }

        // Re-run build first (in case fix broke it)
        updateStage(run, 'verifying', fullConfig);
        log(run, 'Verifying build still works...', fullConfig);
        const rebuildResult = await executeCommand(
          fullConfig.buildCommand,
          fullConfig.projectRoot,
          fullConfig.timeout
        );

        if (!rebuildResult.success) {
          log(run, 'Fix broke the build! Continuing to next attempt...', fullConfig);
          continue;
        }

        // Re-run tests
        log(run, 'Re-running tests...', fullConfig);
        testResult = await executeCommand(
          fullConfig.testCommand,
          fullConfig.projectRoot,
          fullConfig.timeout,
          (msg) => log(run, msg, fullConfig)
        );

        // Record attempt
        run.fixAttempts.push({
          attempt: fixAttempt,
          analysis,
          fixPrompt,
          claudeCodeOutput: claudeOutput,
          result: testResult,
          timestamp: new Date().toISOString(),
        });

        run.testResult = testResult;

        if (testResult.success) {
          state.stats.successfulFixes++;
          log(run, `Tests fixed on attempt ${fixAttempt}!`, fullConfig);
        }
      }

      // If tests still fail
      if (!testResult.success) {
        run.status = 'failed';
        run.success = false;
        run.error = 'Tests failed after all fix attempts';
        run.summary = `Tests failed. ${fixAttempt} fix attempts made. Build was successful.`;
        state.stats.failedRuns++;
        log(run, `Pipeline failed: ${run.error}`, fullConfig);
        return finishRun(run);
      }

      log(run, 'All tests passed!', fullConfig);
    }

    // === SUCCESS ===
    run.status = 'complete';
    run.success = true;
    run.summary = `Pipeline complete. Build: OK${fullConfig.runTests ? ', Tests: OK' : ''}. ${run.fixAttempts.length} fixes applied.`;
    state.stats.successfulRuns++;
    log(run, `Pipeline successful! ${run.summary}`, fullConfig);

    return finishRun(run);
  } catch (error) {
    run.status = 'failed';
    run.success = false;
    run.error = error instanceof Error ? error.message : 'Unknown error';
    state.stats.failedRuns++;
    log(run, `Pipeline error: ${run.error}`, fullConfig);
    return finishRun(run);
  }
}

/**
 * Finish run and cleanup
 */
function finishRun(run: PipelineRun): PipelineRun {
  run.completedAt = new Date().toISOString();
  run.duration = new Date(run.completedAt).getTime() - new Date(run.startedAt).getTime();

  state.isRunning = false;
  state.currentRun = null;
  state.history.unshift(run);

  // Keep last 50 runs
  if (state.history.length > 50) {
    state.history = state.history.slice(0, 50);
  }

  pipelineEvents.emit('complete', run);
  return run;
}

/**
 * Stop current run
 */
export function stopPipeline(): boolean {
  if (!state.isRunning || !state.currentRun) {
    return false;
  }

  state.currentRun.status = 'failed';
  state.currentRun.error = 'Manually stopped';
  finishRun(state.currentRun);
  return true;
}
