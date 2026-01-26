/**
 * Project Bootstrapper
 *
 * Analyzes and prepares any project for the debugging pipeline.
 * Detects tech stack, installs dependencies, generates module breakdown.
 */

import { EventEmitter } from 'events';
import { v4 as uuidv4 } from 'uuid';
import * as fs from 'fs/promises';
import * as path from 'path';
import { exec } from 'child_process';
import { promisify } from 'util';
import { messageCompletionWithUsage } from '../../providers/anthropic.js';
import { trackApiCall } from '../costTracker.js';
import {
  ProjectAnalysis,
  ProjectType,
  PackageManager,
  ProjectStructure,
  DependencyInfo,
  DirectoryInfo,
  FileCount,
  BootstrapConfig,
  BootstrapResult,
  BootstrapAction,
  ModuleDefinition,
} from './types.js';

const execAsync = promisify(exec);
const MODEL = 'opus-4.5';

// Event emitter
export const bootstrapEvents = new EventEmitter();

// Default config
const DEFAULT_CONFIG: BootstrapConfig = {
  installPlaywright: true,
  installVitest: true,
  installEslint: false,
  installPrettier: false,
  createTestConfig: true,
  createCiConfig: false,
  generateModules: true,
  initGit: false,
  dryRun: false,
};

// Storage
const analyses: Map<string, ProjectAnalysis> = new Map();

/**
 * Analyze a project
 */
export async function analyzeProject(projectRoot: string): Promise<ProjectAnalysis> {
  bootstrapEvents.emit('analysisStarted', projectRoot);

  const projectName = path.basename(projectRoot);
  const startTime = Date.now();

  // Detect package manager
  const packageManager = await detectPackageManager(projectRoot);

  // Read package.json
  const packageJson = await readPackageJson(projectRoot);

  // Detect project type
  const projectType = detectProjectType(packageJson);

  // Analyze structure
  const structure = await analyzeStructure(projectRoot);

  // Analyze dependencies
  const dependencies = analyzeDependencies(packageJson);

  // Check for tools
  const configFiles = await findConfigFiles(projectRoot);
  const hasPlaywright = 'playwright' in (packageJson.devDependencies || {}) ||
                        '@playwright/test' in (packageJson.devDependencies || {});
  const hasVitest = 'vitest' in (packageJson.devDependencies || {});
  const hasJest = 'jest' in (packageJson.devDependencies || {});
  const hasEslint = 'eslint' in (packageJson.devDependencies || {}) ||
                    configFiles.some(f => f.includes('eslint'));
  const hasTypescript = 'typescript' in (packageJson.devDependencies || {}) ||
                        configFiles.includes('tsconfig.json');
  const hasPrettier = 'prettier' in (packageJson.devDependencies || {}) ||
                      configFiles.some(f => f.includes('prettier'));

  // Check git
  let hasGit = false;
  try {
    await fs.access(path.join(projectRoot, '.git'));
    hasGit = true;
  } catch {}

  // Count source files
  const sourceFiles = await countSourceFiles(projectRoot);

  const analysis: ProjectAnalysis = {
    id: uuidv4(),
    projectRoot,
    projectName,
    projectType,
    packageManager,
    hasTests: structure.testDirectories.length > 0 || hasVitest || hasJest || hasPlaywright,
    hasPlaywright,
    hasVitest,
    hasJest,
    hasEslint,
    hasTypescript,
    hasPrettier,
    hasGit,
    structure,
    dependencies,
    scripts: packageJson.scripts || {},
    configFiles,
    sourceFiles,
    analyzedAt: new Date().toISOString(),
  };

  analyses.set(analysis.id, analysis);
  bootstrapEvents.emit('analysisComplete', analysis);

  return analysis;
}

/**
 * Bootstrap a project for the pipeline
 */
export async function bootstrapProject(
  projectRoot: string,
  config: Partial<BootstrapConfig> = {}
): Promise<BootstrapResult> {
  const fullConfig = { ...DEFAULT_CONFIG, ...config };
  const startTime = Date.now();
  const actions: BootstrapAction[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];

  bootstrapEvents.emit('bootstrapStarted', projectRoot);

  // First analyze
  const analysis = await analyzeProject(projectRoot);

  // Install Playwright if needed
  if (fullConfig.installPlaywright && !analysis.hasPlaywright) {
    const action = await installDependency(
      projectRoot,
      '@playwright/test',
      analysis.packageManager,
      true,
      fullConfig.dryRun
    );
    actions.push(action);
    if (!action.success) errors.push(action.error || 'Failed to install Playwright');

    // Install browsers
    if (action.success && !fullConfig.dryRun) {
      const browserAction = await runCommand(
        projectRoot,
        'npx playwright install chromium',
        'Install Playwright Chromium browser'
      );
      actions.push(browserAction);
    }
  } else if (analysis.hasPlaywright) {
    actions.push({
      type: 'skip',
      description: 'Playwright already installed',
      success: true,
    });
  }

  // Install Vitest if needed
  if (fullConfig.installVitest && !analysis.hasVitest) {
    const action = await installDependency(
      projectRoot,
      'vitest',
      analysis.packageManager,
      true,
      fullConfig.dryRun
    );
    actions.push(action);
    if (!action.success) errors.push(action.error || 'Failed to install Vitest');
  } else if (analysis.hasVitest) {
    actions.push({
      type: 'skip',
      description: 'Vitest already installed',
      success: true,
    });
  }

  // Create test configs
  if (fullConfig.createTestConfig) {
    // Playwright config
    if (fullConfig.installPlaywright || analysis.hasPlaywright) {
      const playwrightConfigPath = path.join(projectRoot, 'playwright.config.ts');
      const hasConfig = analysis.configFiles.includes('playwright.config.ts') ||
                        analysis.configFiles.includes('playwright.config.js');

      if (!hasConfig) {
        const action = await createFile(
          playwrightConfigPath,
          generatePlaywrightConfig(analysis),
          fullConfig.dryRun
        );
        actions.push(action);
      } else {
        actions.push({
          type: 'skip',
          description: 'Playwright config already exists',
          success: true,
        });
      }
    }

    // Vitest config
    if (fullConfig.installVitest || analysis.hasVitest) {
      const vitestConfigPath = path.join(projectRoot, 'vitest.config.ts');
      const hasConfig = analysis.configFiles.includes('vitest.config.ts') ||
                        analysis.configFiles.includes('vitest.config.js');

      if (!hasConfig) {
        const action = await createFile(
          vitestConfigPath,
          generateVitestConfig(analysis),
          fullConfig.dryRun
        );
        actions.push(action);
      } else {
        actions.push({
          type: 'skip',
          description: 'Vitest config already exists',
          success: true,
        });
      }
    }
  }

  // Generate modules
  let modules: ModuleDefinition[] | undefined;
  if (fullConfig.generateModules) {
    try {
      modules = await generateModuleBreakdown(analysis);
      actions.push({
        type: 'run',
        description: `Generated ${modules.length} module definitions`,
        success: true,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to generate modules';
      warnings.push(msg);
      actions.push({
        type: 'run',
        description: 'Generate module breakdown',
        success: false,
        error: msg,
      });
    }
  }

  // Init git if needed
  if (fullConfig.initGit && !analysis.hasGit && !fullConfig.dryRun) {
    const action = await runCommand(projectRoot, 'git init', 'Initialize git repository');
    actions.push(action);

    // Create .gitignore if missing
    const gitignorePath = path.join(projectRoot, '.gitignore');
    try {
      await fs.access(gitignorePath);
    } catch {
      await createFile(gitignorePath, generateGitignore(analysis), fullConfig.dryRun);
    }
  }

  const duration = Date.now() - startTime;

  const result: BootstrapResult = {
    success: errors.length === 0,
    projectId: analysis.id,
    analysis,
    actions,
    modules,
    errors,
    warnings,
    duration,
  };

  bootstrapEvents.emit('bootstrapComplete', result);

  return result;
}

/**
 * Detect package manager
 */
async function detectPackageManager(projectRoot: string): Promise<PackageManager> {
  // Check for lockfiles
  const checks = [
    { file: 'bun.lockb', manager: 'bun' as PackageManager },
    { file: 'pnpm-lock.yaml', manager: 'pnpm' as PackageManager },
    { file: 'yarn.lock', manager: 'yarn' as PackageManager },
    { file: 'package-lock.json', manager: 'npm' as PackageManager },
  ];

  for (const check of checks) {
    try {
      await fs.access(path.join(projectRoot, check.file));
      return check.manager;
    } catch {}
  }

  return 'npm';
}

/**
 * Read package.json
 */
async function readPackageJson(projectRoot: string): Promise<any> {
  try {
    const content = await fs.readFile(path.join(projectRoot, 'package.json'), 'utf-8');
    return JSON.parse(content);
  } catch {
    return {};
  }
}

/**
 * Detect project type
 */
function detectProjectType(pkg: any): ProjectType {
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };

  if (deps.next) return 'next';
  if (deps.react) return 'react';
  if (deps.vue) return 'vue';
  if (deps['@angular/core']) return 'angular';
  if (deps.express) return 'express';

  // Check for Python
  // (Would need different detection for Python projects)

  return 'node';
}

/**
 * Analyze project structure
 */
async function analyzeStructure(projectRoot: string): Promise<ProjectStructure> {
  const rootFiles: string[] = [];
  const directories: DirectoryInfo[] = [];
  const entryPoints: string[] = [];
  const testDirectories: string[] = [];
  const sourceDirectories: string[] = [];

  const entries = await fs.readdir(projectRoot, { withFileTypes: true });

  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;

    if (entry.isFile()) {
      rootFiles.push(entry.name);

      // Check for entry points
      if (['index.ts', 'index.js', 'main.ts', 'main.js', 'App.tsx', 'App.jsx'].includes(entry.name)) {
        entryPoints.push(entry.name);
      }
    } else if (entry.isDirectory()) {
      const dirPath = path.join(projectRoot, entry.name);
      const files = await countFilesInDir(dirPath);

      let type: DirectoryInfo['type'] = 'other';
      const lowerName = entry.name.toLowerCase();

      if (['src', 'lib', 'app', 'components', 'pages', 'features'].includes(lowerName)) {
        type = 'source';
        sourceDirectories.push(entry.name);
      } else if (['test', 'tests', '__tests__', 'spec', 'specs', 'e2e'].includes(lowerName)) {
        type = 'test';
        testDirectories.push(entry.name);
      } else if (['config', 'configs', 'scripts'].includes(lowerName)) {
        type = 'config';
      } else if (['dist', 'build', 'out', '.next'].includes(lowerName)) {
        type = 'build';
      }

      directories.push({
        path: entry.name,
        name: entry.name,
        fileCount: files,
        type,
      });
    }
  }

  return {
    rootFiles,
    directories,
    entryPoints,
    testDirectories,
    sourceDirectories,
  };
}

/**
 * Count files in a directory
 */
async function countFilesInDir(dir: string): Promise<number> {
  let count = 0;
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isFile()) count++;
      else if (entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules') {
        count += await countFilesInDir(path.join(dir, entry.name));
      }
    }
  } catch {}
  return count;
}

/**
 * Analyze dependencies
 */
function analyzeDependencies(pkg: any): DependencyInfo {
  const dependencies = pkg.dependencies || {};
  const devDependencies = pkg.devDependencies || {};

  return {
    dependencies,
    devDependencies,
    totalCount: Object.keys(dependencies).length + Object.keys(devDependencies).length,
  };
}

/**
 * Find config files
 */
async function findConfigFiles(projectRoot: string): Promise<string[]> {
  const configPatterns = [
    'tsconfig.json', 'jsconfig.json',
    'vite.config.ts', 'vite.config.js',
    'next.config.js', 'next.config.mjs',
    'webpack.config.js',
    'vitest.config.ts', 'vitest.config.js',
    'playwright.config.ts', 'playwright.config.js',
    'jest.config.js', 'jest.config.ts',
    '.eslintrc', '.eslintrc.js', '.eslintrc.json', 'eslint.config.js',
    '.prettierrc', '.prettierrc.js', 'prettier.config.js',
    'tailwind.config.js', 'tailwind.config.ts',
  ];

  const found: string[] = [];
  for (const pattern of configPatterns) {
    try {
      await fs.access(path.join(projectRoot, pattern));
      found.push(pattern);
    } catch {}
  }

  return found;
}

/**
 * Count source files
 */
async function countSourceFiles(projectRoot: string): Promise<FileCount> {
  const byExtension: Record<string, number> = {};
  let total = 0;

  async function scan(dir: string): Promise<void> {
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'dist') continue;

        const fullPath = path.join(dir, entry.name);
        if (entry.isFile()) {
          const ext = path.extname(entry.name).toLowerCase();
          if (['.ts', '.tsx', '.js', '.jsx', '.vue', '.py', '.css', '.scss'].includes(ext)) {
            byExtension[ext] = (byExtension[ext] || 0) + 1;
            total++;
          }
        } else if (entry.isDirectory()) {
          await scan(fullPath);
        }
      }
    } catch {}
  }

  await scan(projectRoot);

  return { total, byExtension };
}

/**
 * Install a dependency
 */
async function installDependency(
  projectRoot: string,
  pkg: string,
  manager: PackageManager,
  dev: boolean,
  dryRun: boolean
): Promise<BootstrapAction> {
  const commands: Record<PackageManager, string> = {
    npm: `npm install ${dev ? '--save-dev' : ''} ${pkg}`,
    yarn: `yarn add ${dev ? '--dev' : ''} ${pkg}`,
    pnpm: `pnpm add ${dev ? '-D' : ''} ${pkg}`,
    bun: `bun add ${dev ? '-d' : ''} ${pkg}`,
  };

  const cmd = commands[manager];

  if (dryRun) {
    return {
      type: 'install',
      description: `Would run: ${cmd}`,
      target: pkg,
      success: true,
    };
  }

  return runCommand(projectRoot, cmd, `Install ${pkg}`);
}

/**
 * Run a command
 */
async function runCommand(
  cwd: string,
  command: string,
  description: string
): Promise<BootstrapAction> {
  try {
    const { stdout, stderr } = await execAsync(command, { cwd, timeout: 300000 });
    return {
      type: 'run',
      description,
      success: true,
      output: stdout || stderr,
    };
  } catch (error) {
    const err = error as { message?: string; stdout?: string; stderr?: string };
    return {
      type: 'run',
      description,
      success: false,
      error: err.message || 'Command failed',
      output: err.stderr || err.stdout,
    };
  }
}

/**
 * Create a file
 */
async function createFile(
  filePath: string,
  content: string,
  dryRun: boolean
): Promise<BootstrapAction> {
  if (dryRun) {
    return {
      type: 'create',
      description: `Would create: ${path.basename(filePath)}`,
      target: filePath,
      success: true,
    };
  }

  try {
    await fs.writeFile(filePath, content, 'utf-8');
    return {
      type: 'create',
      description: `Created ${path.basename(filePath)}`,
      target: filePath,
      success: true,
    };
  } catch (error) {
    return {
      type: 'create',
      description: `Create ${path.basename(filePath)}`,
      target: filePath,
      success: false,
      error: error instanceof Error ? error.message : 'Failed to create file',
    };
  }
}

/**
 * Generate Playwright config
 */
function generatePlaywrightConfig(analysis: ProjectAnalysis): string {
  return `import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: 'html',
  use: {
    baseURL: 'http://localhost:${analysis.projectType === 'next' ? '3000' : '5173'}',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    command: 'npm run dev',
    url: 'http://localhost:${analysis.projectType === 'next' ? '3000' : '5173'}',
    reuseExistingServer: !process.env.CI,
  },
});
`;
}

/**
 * Generate Vitest config
 */
function generateVitestConfig(analysis: ProjectAnalysis): string {
  return `import { defineConfig } from 'vitest/config';
${analysis.projectType === 'react' ? "import react from '@vitejs/plugin-react';\n" : ''}
export default defineConfig({
${analysis.projectType === 'react' ? '  plugins: [react()],\n' : ''}  test: {
    globals: true,
    environment: '${analysis.projectType === 'react' || analysis.projectType === 'next' ? 'jsdom' : 'node'}',
    include: ['**/*.{test,spec}.{js,ts,jsx,tsx}'],
    coverage: {
      reporter: ['text', 'json', 'html'],
    },
  },
});
`;
}

/**
 * Generate .gitignore
 */
function generateGitignore(analysis: ProjectAnalysis): string {
  return `# Dependencies
node_modules/

# Build outputs
dist/
build/
.next/
out/

# Test outputs
coverage/
playwright-report/
test-results/

# Environment
.env
.env.local
.env.*.local

# IDE
.vscode/
.idea/

# OS
.DS_Store
Thumbs.db

# Debug
*.log
npm-debug.log*
`;
}

/**
 * Generate module breakdown using AI
 */
async function generateModuleBreakdown(analysis: ProjectAnalysis): Promise<ModuleDefinition[]> {
  const systemPrompt = `You are a software architect analyzing a codebase to break it into testable modules.

Given the project structure, create a list of modules that represent logical units of the codebase.
Each module should be independently testable.

Respond in JSON:
{
  "modules": [
    {
      "name": "Module Name",
      "description": "What this module does",
      "type": "feature|component|service|util|config|test",
      "files": ["list of file patterns this module covers"],
      "dependencies": ["names of other modules this depends on"],
      "estimatedComplexity": "low|medium|high"
    }
  ]
}`;

  const userPrompt = `PROJECT: ${analysis.projectName}
TYPE: ${analysis.projectType}
TYPESCRIPT: ${analysis.hasTypescript}

DIRECTORIES:
${analysis.structure.directories.map(d => `- ${d.name}/ (${d.fileCount} files, type: ${d.type})`).join('\n')}

ROOT FILES:
${analysis.structure.rootFiles.join(', ')}

SOURCE FILES:
${Object.entries(analysis.sourceFiles.byExtension).map(([ext, count]) => `${ext}: ${count}`).join(', ')}

Generate a module breakdown for this project.`;

  try {
    const response = await messageCompletionWithUsage(systemPrompt, userPrompt, MODEL);
    trackApiCall(response, 'bootstrap/generate-modules');

    const jsonMatch = response.content.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return createDefaultModules(analysis);
    }

    const parsed = JSON.parse(jsonMatch[0]);
    return (parsed.modules || []).map((m: any) => ({
      id: uuidv4(),
      name: m.name,
      description: m.description || '',
      type: m.type || 'feature',
      files: m.files || [],
      dependencies: m.dependencies || [],
      estimatedComplexity: m.estimatedComplexity || 'medium',
    }));
  } catch {
    return createDefaultModules(analysis);
  }
}

/**
 * Create default modules
 */
function createDefaultModules(analysis: ProjectAnalysis): ModuleDefinition[] {
  const modules: ModuleDefinition[] = [];

  for (const dir of analysis.structure.directories) {
    if (dir.type === 'source') {
      modules.push({
        id: uuidv4(),
        name: dir.name,
        description: `Source code in ${dir.name}/`,
        type: 'feature',
        files: [`${dir.name}/**/*`],
        dependencies: [],
        estimatedComplexity: dir.fileCount > 20 ? 'high' : dir.fileCount > 5 ? 'medium' : 'low',
      });
    }
  }

  return modules;
}

/**
 * Get analysis by ID
 */
export function getAnalysis(analysisId: string): ProjectAnalysis | null {
  return analyses.get(analysisId) || null;
}

/**
 * Get all analyses
 */
export function getAllAnalyses(): ProjectAnalysis[] {
  return Array.from(analyses.values());
}
