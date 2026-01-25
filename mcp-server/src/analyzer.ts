/**
 * Codebase Analyzer for MCP Server
 *
 * Standalone implementation that scans a project to extract:
 * - File structure and naming patterns
 * - Existing services/components/utilities
 * - Tech stack detection
 * - Code style patterns
 */

import * as fs from 'fs';
import * as fsPromises from 'fs/promises';
import * as path from 'path';

export interface NamingPatterns {
  files: string;
  folders: string;
  components: string;
  functions: string;
}

export interface CodebaseAnalysis {
  projectRoot: string;
  analyzedAt: string;
  fileCount: number;
  folderStructure: string[];
  existingFiles: string[];
  namingPatterns: NamingPatterns;
  techStack: string[];
  existingServices: string[];
  existingComponents: string[];
  existingUtils: string[];
  codeStyle: string;
  usesClasses: boolean;
  usesFunctions: boolean;
  hasTests: boolean;
  hasTypes: boolean;
  warnings: string[];
}

const CODE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.py', '.go', '.rs', '.java'];
const IGNORE_DIRS = ['node_modules', '.git', 'dist', 'build', '__pycache__', '.next', 'coverage', '.venv', 'venv', '.cache', '.turbo'];

/**
 * Analyze a codebase and extract patterns
 */
export async function analyzeCodebase(projectRoot: string): Promise<CodebaseAnalysis> {
  const resolvedRoot = path.resolve(projectRoot);

  if (!fs.existsSync(resolvedRoot)) {
    throw new Error(`Project root does not exist: ${resolvedRoot}`);
  }

  const analysis: CodebaseAnalysis = {
    projectRoot: resolvedRoot,
    analyzedAt: new Date().toISOString(),
    fileCount: 0,
    folderStructure: [],
    existingFiles: [],
    namingPatterns: {
      files: 'unknown',
      folders: 'unknown',
      components: 'unknown',
      functions: 'camelCase',
    },
    techStack: [],
    existingServices: [],
    existingComponents: [],
    existingUtils: [],
    codeStyle: '',
    usesClasses: false,
    usesFunctions: false,
    hasTests: false,
    hasTypes: false,
    warnings: [],
  };

  // Get top-level folders
  const topLevel = await fsPromises.readdir(resolvedRoot);
  for (const item of topLevel) {
    const fullPath = path.join(resolvedRoot, item);
    try {
      const stat = await fsPromises.lstat(fullPath);
      if (stat.isDirectory() && !stat.isSymbolicLink() && !IGNORE_DIRS.includes(item)) {
        analysis.folderStructure.push(item);
      }
    } catch {
      // Skip items we can't stat
    }
  }

  // Detect tech stack
  analysis.techStack = await detectTechStack(resolvedRoot);
  analysis.hasTypes = analysis.techStack.includes('typescript');

  // Scan for code files
  const files = await scanForCodeFiles(resolvedRoot, '', 0, 6, 2000);
  analysis.fileCount = files.length;
  analysis.existingFiles = files.slice(0, 100);

  // Detect naming patterns
  analysis.namingPatterns = detectNamingPatterns(files);

  // Find services, components, utils
  const categorized = categorizeFiles(files);
  analysis.existingServices = categorized.services;
  analysis.existingComponents = categorized.components;
  analysis.existingUtils = categorized.utils;

  // Detect code style
  const styleAnalysis = await analyzeCodeStyle(resolvedRoot, files.slice(0, 10));
  analysis.usesClasses = styleAnalysis.usesClasses;
  analysis.usesFunctions = styleAnalysis.usesFunctions;
  analysis.codeStyle = styleAnalysis.summary;

  // Check for tests
  analysis.hasTests = files.some(f =>
    f.includes('.test.') || f.includes('.spec.') || f.includes('__tests__')
  );

  // Generate warnings
  analysis.warnings = generateWarnings(analysis);

  return analysis;
}

async function detectTechStack(root: string): Promise<string[]> {
  const stack: string[] = [];

  const packageJsonPath = path.join(root, 'package.json');
  if (fs.existsSync(packageJsonPath)) {
    stack.push('node');
    try {
      const content = await fsPromises.readFile(packageJsonPath, 'utf-8');
      const pkg = JSON.parse(content);
      const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };

      if (allDeps.react) stack.push('react');
      if (allDeps.vue) stack.push('vue');
      if (allDeps.express) stack.push('express');
      if (allDeps.fastify) stack.push('fastify');
      if (allDeps.next) stack.push('nextjs');
      if (allDeps.prisma || allDeps['@prisma/client']) stack.push('prisma');
      if (allDeps.typescript) stack.push('typescript');
      if (allDeps.tailwindcss) stack.push('tailwind');
      if (allDeps.vite) stack.push('vite');
    } catch {
      // Ignore parse errors
    }
  }

  if (fs.existsSync(path.join(root, 'tsconfig.json'))) {
    if (!stack.includes('typescript')) stack.push('typescript');
  }

  if (fs.existsSync(path.join(root, 'pyproject.toml')) || fs.existsSync(path.join(root, 'requirements.txt'))) {
    stack.push('python');
  }

  if (fs.existsSync(path.join(root, 'go.mod'))) {
    stack.push('go');
  }

  if (fs.existsSync(path.join(root, 'Cargo.toml'))) {
    stack.push('rust');
  }

  return stack;
}

async function scanForCodeFiles(
  root: string,
  relativePath: string,
  depth: number,
  maxDepth: number,
  maxFiles: number,
  currentFiles: string[] = []
): Promise<string[]> {
  if (depth > maxDepth || currentFiles.length >= maxFiles) {
    return currentFiles;
  }

  const currentPath = path.join(root, relativePath);

  try {
    const items = await fsPromises.readdir(currentPath);

    for (const item of items) {
      if (currentFiles.length >= maxFiles) break;
      if (IGNORE_DIRS.includes(item)) continue;

      const itemRelativePath = relativePath ? `${relativePath}/${item}` : item;
      const fullPath = path.join(currentPath, item);

      try {
        const stat = await fsPromises.lstat(fullPath);

        if (stat.isSymbolicLink()) continue;

        if (stat.isDirectory()) {
          await scanForCodeFiles(root, itemRelativePath, depth + 1, maxDepth, maxFiles, currentFiles);
        } else if (CODE_EXTENSIONS.some(ext => item.endsWith(ext))) {
          currentFiles.push(itemRelativePath);
        }
      } catch {
        // Skip items we can't stat
      }
    }
  } catch {
    // Ignore permission errors
  }

  return currentFiles;
}

function detectNamingPatterns(files: string[]): NamingPatterns {
  const patterns: NamingPatterns = {
    files: 'unknown',
    folders: 'unknown',
    components: 'unknown',
    functions: 'camelCase',
  };

  if (files.length === 0) return patterns;

  const fileNames = files.map(f => path.basename(f, path.extname(f)));
  patterns.files = detectCase(fileNames);

  const folderNames = [...new Set(files.map(f => path.dirname(f).split('/')[0]).filter(Boolean))];
  patterns.folders = detectCase(folderNames);

  const componentLike = fileNames.filter(f =>
    f.length > 0 && f[0] === f[0].toUpperCase() && !f.includes('-') && !f.includes('_')
  );
  if (componentLike.length > 0) {
    patterns.components = 'PascalCase';
  }

  return patterns;
}

function detectCase(names: string[]): string {
  if (names.length === 0) return 'unknown';

  let kebab = 0, camel = 0, pascal = 0, snake = 0;

  for (const name of names) {
    if (!name || name.length === 0) continue;
    if (name.includes('-')) kebab++;
    else if (name.includes('_')) snake++;
    else if (name[0] === name[0].toUpperCase()) pascal++;
    else camel++;
  }

  const max = Math.max(kebab, camel, pascal, snake);
  if (max === 0) return 'unknown';
  if (max === kebab) return 'kebab-case';
  if (max === snake) return 'snake_case';
  if (max === pascal) return 'PascalCase';
  return 'camelCase';
}

function categorizeFiles(files: string[]): { services: string[]; components: string[]; utils: string[] } {
  const result = {
    services: [] as string[],
    components: [] as string[],
    utils: [] as string[],
  };

  for (const file of files) {
    const lower = file.toLowerCase();
    const baseName = path.basename(file, path.extname(file));

    if (lower.includes('service') || lower.includes('/services/')) {
      result.services.push(baseName);
    } else if (lower.includes('component') || lower.includes('/components/')) {
      result.components.push(baseName);
    } else if (lower.includes('util') || lower.includes('/utils/') || lower.includes('/lib/') || lower.includes('helper')) {
      result.utils.push(baseName);
    }
  }

  result.services = [...new Set(result.services)].slice(0, 20);
  result.components = [...new Set(result.components)].slice(0, 30);
  result.utils = [...new Set(result.utils)].slice(0, 20);

  return result;
}

async function analyzeCodeStyle(
  root: string,
  sampleFiles: string[]
): Promise<{ usesClasses: boolean; usesFunctions: boolean; summary: string }> {
  let classCount = 0;
  let functionCount = 0;
  let arrowCount = 0;

  for (const file of sampleFiles.slice(0, 5)) {
    try {
      const content = await fsPromises.readFile(path.join(root, file), 'utf-8');
      classCount += (content.match(/\bclass\s+\w+/g) || []).length;
      functionCount += (content.match(/\bfunction\s+\w+/g) || []).length;
      arrowCount += (content.match(/\bconst\s+\w+\s*=\s*(\([^)]*\)|[^=])\s*=>/g) || []).length;
    } catch {
      // Ignore read errors
    }
  }

  const usesClasses = classCount > 2;
  const usesFunctions = functionCount > 2 || arrowCount > 5;

  let summary = '';
  if (usesClasses && usesFunctions) {
    summary = 'Mixed: classes and functions';
  } else if (usesClasses) {
    summary = 'Class-based architecture';
  } else if (arrowCount > functionCount) {
    summary = 'Functional style with arrow functions';
  } else {
    summary = 'Functional style';
  }

  return { usesClasses, usesFunctions, summary };
}

function generateWarnings(analysis: CodebaseAnalysis): string[] {
  const warnings: string[] = [];

  if (analysis.fileCount > 500) {
    warnings.push('Large codebase - scope changes carefully');
  }

  if (!analysis.hasTypes && analysis.techStack.includes('node')) {
    warnings.push('No TypeScript detected');
  }

  if (!analysis.hasTests) {
    warnings.push('No test files detected');
  }

  return warnings;
}
