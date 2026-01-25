/**
 * Codebase Analyzer Service
 *
 * Scans a project directory to extract:
 * - File structure and naming patterns
 * - Existing services/components/utilities
 * - Tech stack detection
 * - Code style patterns
 *
 * This grounds the roundtable reviewers in REALITY, not just documentation.
 */

import * as fs from 'fs';
import * as path from 'path';

export interface NamingPatterns {
  files: string;        // e.g., "kebab-case", "camelCase", "PascalCase"
  folders: string;      // e.g., "kebab-case", "lowercase"
  components: string;   // e.g., "PascalCase"
  functions: string;    // e.g., "camelCase"
}

export interface CodebaseAnalysis {
  projectRoot: string;
  analyzedAt: string;

  // Structure
  fileCount: number;
  folderStructure: string[];           // Top-level folders
  existingFiles: string[];             // Key files (services, components, utils)

  // Patterns
  namingPatterns: NamingPatterns;
  techStack: string[];                 // Detected technologies
  existingServices: string[];          // e.g., ["auth", "database", "api"]
  existingComponents: string[];        // e.g., ["Button", "Modal", "Header"]
  existingUtils: string[];             // e.g., ["formatDate", "parseJSON"]

  // Style
  codeStyle: string;                   // Summary of detected patterns
  usesClasses: boolean;
  usesFunctions: boolean;
  hasTests: boolean;
  hasTypes: boolean;                   // TypeScript detected

  // Warnings
  warnings: string[];                  // Things to watch out for
}

// File extensions to analyze
const CODE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.py', '.go', '.rs', '.java'];
const CONFIG_FILES = ['package.json', 'tsconfig.json', 'pyproject.toml', 'go.mod', 'Cargo.toml', 'pom.xml'];
const IGNORE_DIRS = ['node_modules', '.git', 'dist', 'build', '__pycache__', '.next', 'coverage', '.venv', 'venv'];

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
      functions: 'unknown',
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

  // Get top-level structure
  const topLevel = fs.readdirSync(resolvedRoot);
  analysis.folderStructure = topLevel.filter(item => {
    const fullPath = path.join(resolvedRoot, item);
    return fs.statSync(fullPath).isDirectory() && !IGNORE_DIRS.includes(item);
  });

  // Detect tech stack from config files
  analysis.techStack = detectTechStack(resolvedRoot, topLevel);
  analysis.hasTypes = analysis.techStack.includes('typescript');

  // Scan for code files
  const codeFiles = scanForCodeFiles(resolvedRoot, '', 0);
  analysis.fileCount = codeFiles.length;
  analysis.existingFiles = codeFiles.slice(0, 100); // Limit to first 100

  // Detect naming patterns
  analysis.namingPatterns = detectNamingPatterns(codeFiles);

  // Find services, components, utils
  const categorized = categorizeFiles(codeFiles);
  analysis.existingServices = categorized.services;
  analysis.existingComponents = categorized.components;
  analysis.existingUtils = categorized.utils;

  // Detect code style from sample files
  const styleAnalysis = analyzeCodeStyle(resolvedRoot, codeFiles.slice(0, 10));
  analysis.usesClasses = styleAnalysis.usesClasses;
  analysis.usesFunctions = styleAnalysis.usesFunctions;
  analysis.codeStyle = styleAnalysis.summary;

  // Check for tests
  analysis.hasTests = codeFiles.some(f =>
    f.includes('.test.') || f.includes('.spec.') || f.includes('__tests__')
  );

  // Generate warnings
  analysis.warnings = generateWarnings(analysis);

  return analysis;
}

function detectTechStack(root: string, topLevel: string[]): string[] {
  const stack: string[] = [];

  // Check for config files
  if (fs.existsSync(path.join(root, 'package.json'))) {
    stack.push('node');
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf-8'));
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

function scanForCodeFiles(root: string, relativePath: string, depth: number): string[] {
  if (depth > 5) return []; // Limit depth

  const files: string[] = [];
  const currentPath = path.join(root, relativePath);

  try {
    const items = fs.readdirSync(currentPath);

    for (const item of items) {
      if (IGNORE_DIRS.includes(item)) continue;

      const itemRelativePath = relativePath ? `${relativePath}/${item}` : item;
      const fullPath = path.join(currentPath, item);
      const stat = fs.statSync(fullPath);

      if (stat.isDirectory()) {
        files.push(...scanForCodeFiles(root, itemRelativePath, depth + 1));
      } else if (CODE_EXTENSIONS.some(ext => item.endsWith(ext))) {
        files.push(itemRelativePath);
      }
    }
  } catch {
    // Ignore permission errors
  }

  return files;
}

function detectNamingPatterns(files: string[]): NamingPatterns {
  const patterns: NamingPatterns = {
    files: 'unknown',
    folders: 'unknown',
    components: 'unknown',
    functions: 'unknown',
  };

  // Analyze file names
  const fileNames = files.map(f => path.basename(f, path.extname(f)));
  patterns.files = detectCase(fileNames);

  // Analyze folder names
  const folderNames = [...new Set(files.map(f => path.dirname(f).split('/')[0]).filter(Boolean))];
  patterns.folders = detectCase(folderNames);

  // Components are typically PascalCase in React/Vue
  const componentLike = fileNames.filter(f =>
    f[0] === f[0].toUpperCase() && !f.includes('-') && !f.includes('_')
  );
  if (componentLike.length > 0) {
    patterns.components = 'PascalCase';
  }

  // Functions - assume camelCase for JS/TS codebases
  patterns.functions = 'camelCase';

  return patterns;
}

function detectCase(names: string[]): string {
  if (names.length === 0) return 'unknown';

  let kebab = 0, camel = 0, pascal = 0, snake = 0;

  for (const name of names) {
    if (name.includes('-')) kebab++;
    else if (name.includes('_')) snake++;
    else if (name[0] === name[0].toUpperCase()) pascal++;
    else camel++;
  }

  const max = Math.max(kebab, camel, pascal, snake);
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

  // Dedupe and limit
  result.services = [...new Set(result.services)].slice(0, 20);
  result.components = [...new Set(result.components)].slice(0, 30);
  result.utils = [...new Set(result.utils)].slice(0, 20);

  return result;
}

function analyzeCodeStyle(root: string, sampleFiles: string[]): { usesClasses: boolean; usesFunctions: boolean; summary: string } {
  let classCount = 0;
  let functionCount = 0;
  let arrowCount = 0;

  for (const file of sampleFiles.slice(0, 5)) {
    try {
      const content = fs.readFileSync(path.join(root, file), 'utf-8');

      // Count patterns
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
    warnings.push('Large codebase detected - consider scoping changes carefully');
  }

  if (!analysis.hasTypes && analysis.techStack.includes('node')) {
    warnings.push('No TypeScript detected - type safety may be limited');
  }

  if (!analysis.hasTests) {
    warnings.push('No test files detected - consider adding tests for new code');
  }

  if (analysis.existingServices.length === 0 && analysis.existingComponents.length === 0) {
    warnings.push('No clear service/component structure detected - establish patterns early');
  }

  return warnings;
}

/**
 * Format analysis for injection into prompts
 */
export function formatAnalysisForPrompt(analysis: CodebaseAnalysis): string {
  return `## CODEBASE ANALYSIS (from actual project scan)

### Project Structure
- Files scanned: ${analysis.fileCount}
- Top-level folders: ${analysis.folderStructure.join(', ') || 'none'}
- Tech stack: ${analysis.techStack.join(', ') || 'unknown'}

### Naming Conventions (FOLLOW THESE)
- Files: ${analysis.namingPatterns.files}
- Folders: ${analysis.namingPatterns.folders}
- Components: ${analysis.namingPatterns.components}
- Functions: ${analysis.namingPatterns.functions}

### Existing Resources (DO NOT RECREATE)
- Services: ${analysis.existingServices.join(', ') || 'none found'}
- Components: ${analysis.existingComponents.join(', ') || 'none found'}
- Utilities: ${analysis.existingUtils.join(', ') || 'none found'}

### Code Style
- Pattern: ${analysis.codeStyle}
- Uses classes: ${analysis.usesClasses ? 'yes' : 'no'}
- Uses functions: ${analysis.usesFunctions ? 'yes' : 'no'}
- Has TypeScript: ${analysis.hasTypes ? 'yes' : 'no'}
- Has tests: ${analysis.hasTests ? 'yes' : 'no'}

### Warnings
${analysis.warnings.length > 0 ? analysis.warnings.map(w => `- ${w}`).join('\n') : '- None'}

---
IMPORTANT: Match existing patterns. Do not create new conventions.
`;
}
