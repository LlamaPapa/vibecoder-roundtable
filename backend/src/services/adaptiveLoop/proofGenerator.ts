/**
 * Proof Generator Service
 *
 * Runs tests and generates proof that a module works:
 * 1. Run test suite (npm test, pytest, etc.)
 * 2. Run type checking
 * 3. Run linting
 * 4. Generate a summary report
 */

import { spawn } from 'child_process';
import * as fs from 'fs/promises';
import * as path from 'path';
import { Module, ModuleProof } from './types.js';

const DEFAULT_TIMEOUT = 60000; // 60 seconds

interface CommandResult {
  success: boolean;
  output: string;
  exitCode: number;
}

/**
 * Run a command and capture output
 */
async function runCommand(
  command: string,
  args: string[],
  cwd: string,
  timeout: number = DEFAULT_TIMEOUT
): Promise<CommandResult> {
  return new Promise((resolve) => {
    let output = '';
    let killed = false;

    const proc = spawn(command, args, {
      cwd,
      shell: true,
      env: { ...process.env, CI: 'true' },
    });

    const timeoutId = setTimeout(() => {
      killed = true;
      proc.kill('SIGTERM');
    }, timeout);

    proc.stdout.on('data', (data: Buffer) => {
      output += data.toString();
    });

    proc.stderr.on('data', (data: Buffer) => {
      output += data.toString();
    });

    proc.on('close', (code) => {
      clearTimeout(timeoutId);
      resolve({
        success: !killed && code === 0,
        output,
        exitCode: killed ? -1 : (code ?? -1),
      });
    });

    proc.on('error', (err) => {
      clearTimeout(timeoutId);
      resolve({
        success: false,
        output: `Command failed: ${err.message}`,
        exitCode: -1,
      });
    });
  });
}

/**
 * Detect the test framework and command
 */
async function detectTestCommand(projectRoot: string): Promise<{ command: string; args: string[] } | null> {
  try {
    const packageJsonPath = path.join(projectRoot, 'package.json');
    const packageJson = JSON.parse(await fs.readFile(packageJsonPath, 'utf-8'));

    // Check for test script
    if (packageJson.scripts?.test && packageJson.scripts.test !== 'echo "Error: no test specified" && exit 1') {
      return { command: 'npm', args: ['test'] };
    }

    // Check for common test frameworks
    const deps = { ...packageJson.dependencies, ...packageJson.devDependencies };

    if (deps.jest) return { command: 'npx', args: ['jest', '--passWithNoTests'] };
    if (deps.vitest) return { command: 'npx', args: ['vitest', 'run'] };
    if (deps.mocha) return { command: 'npx', args: ['mocha'] };

    return null;
  } catch {
    // Check for Python
    try {
      await fs.access(path.join(projectRoot, 'pytest.ini'));
      return { command: 'pytest', args: [] };
    } catch {
      // No test framework detected
      return null;
    }
  }
}

/**
 * Detect type check command
 */
async function detectTypeCheckCommand(projectRoot: string): Promise<{ command: string; args: string[] } | null> {
  try {
    const tsconfigPath = path.join(projectRoot, 'tsconfig.json');
    await fs.access(tsconfigPath);
    return { command: 'npx', args: ['tsc', '--noEmit'] };
  } catch {
    return null;
  }
}

/**
 * Detect lint command
 */
async function detectLintCommand(projectRoot: string): Promise<{ command: string; args: string[] } | null> {
  try {
    const packageJsonPath = path.join(projectRoot, 'package.json');
    const packageJson = JSON.parse(await fs.readFile(packageJsonPath, 'utf-8'));

    if (packageJson.scripts?.lint) {
      return { command: 'npm', args: ['run', 'lint'] };
    }

    const deps = { ...packageJson.dependencies, ...packageJson.devDependencies };
    if (deps.eslint) return { command: 'npx', args: ['eslint', '.', '--max-warnings', '0'] };

    return null;
  } catch {
    return null;
  }
}

/**
 * Generate proof for a module
 */
export async function generateProof(
  module: Module,
  projectRoot: string
): Promise<ModuleProof> {
  const results: string[] = [];
  let testsRun = 0;
  let testsPassed = 0;
  let testsFailed = 0;

  // Run tests
  const testCmd = await detectTestCommand(projectRoot);
  if (testCmd) {
    results.push('=== RUNNING TESTS ===');
    const testResult = await runCommand(testCmd.command, testCmd.args, projectRoot);
    results.push(testResult.output);

    if (testResult.success) {
      results.push('✓ Tests passed');
      testsPassed++;
    } else {
      results.push('✗ Tests failed');
      testsFailed++;
    }
    testsRun++;
  } else {
    results.push('No test framework detected');
  }

  // Run type check
  const typeCmd = await detectTypeCheckCommand(projectRoot);
  if (typeCmd) {
    results.push('\n=== TYPE CHECKING ===');
    const typeResult = await runCommand(typeCmd.command, typeCmd.args, projectRoot);
    results.push(typeResult.output);

    if (typeResult.success) {
      results.push('✓ Type check passed');
      testsPassed++;
    } else {
      results.push('✗ Type check failed');
      testsFailed++;
    }
    testsRun++;
  }

  // Run lint
  const lintCmd = await detectLintCommand(projectRoot);
  if (lintCmd) {
    results.push('\n=== LINTING ===');
    const lintResult = await runCommand(lintCmd.command, lintCmd.args, projectRoot);
    results.push(lintResult.output);

    if (lintResult.success) {
      results.push('✓ Lint passed');
      testsPassed++;
    } else {
      results.push('✗ Lint failed');
      testsFailed++;
    }
    testsRun++;
  }

  // Try to run build
  results.push('\n=== BUILD CHECK ===');
  const buildResult = await runCommand('npm', ['run', 'build'], projectRoot, 120000);
  if (buildResult.success) {
    results.push('✓ Build succeeded');
    testsPassed++;
  } else {
    results.push('✗ Build failed');
    results.push(buildResult.output.slice(-500)); // Last 500 chars of error
    testsFailed++;
  }
  testsRun++;

  // Generate summary
  results.push('\n=== SUMMARY ===');
  results.push(`Module: ${module.name}`);
  results.push(`Tests run: ${testsRun}`);
  results.push(`Passed: ${testsPassed}`);
  results.push(`Failed: ${testsFailed}`);
  results.push(`Status: ${testsFailed === 0 ? 'PASSED' : 'FAILED'}`);

  const proof: ModuleProof = {
    testsRun,
    testsPassed,
    testsFailed,
    testOutput: results.join('\n'),
    generatedAt: new Date().toISOString(),
  };

  return proof;
}

/**
 * Run a quick build check (faster than full proof)
 */
export async function quickBuildCheck(projectRoot: string): Promise<{ success: boolean; output: string }> {
  const result = await runCommand('npm', ['run', 'build'], projectRoot, 120000);
  return {
    success: result.success,
    output: result.output,
  };
}

/**
 * Save proof report to file
 */
export async function saveProofReport(
  proof: ModuleProof,
  module: Module,
  projectRoot: string
): Promise<string> {
  const reportsDir = path.join(projectRoot, '.adaptive-loop', 'reports');
  await fs.mkdir(reportsDir, { recursive: true });

  const filename = `${module.name}-${Date.now()}.txt`;
  const filepath = path.join(reportsDir, filename);

  const report = `
PROOF REPORT
============
Module: ${module.name}
Generated: ${proof.generatedAt}

Tests Run: ${proof.testsRun}
Passed: ${proof.testsPassed}
Failed: ${proof.testsFailed}

OUTPUT:
${proof.testOutput}
`;

  await fs.writeFile(filepath, report, 'utf-8');
  return filepath;
}
