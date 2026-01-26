/**
 * Import Path Checker (Static)
 *
 * Validates import paths in the plan:
 * - Checks for invalid relative paths
 * - Detects potential circular dependencies
 * - Validates package imports exist
 * - Ensures import style consistency (named vs default)
 *
 * This is a STATIC check - no AI needed.
 */

import { MicroAgent, MicroAgentIssue, ValidationContext } from '../types.js';

// Common import patterns to detect
const IMPORT_PATTERNS = {
  // ES6 imports
  esImport: /import\s+(?:{[^}]+}|\*\s+as\s+\w+|\w+)\s+from\s+['"]([^'"]+)['"]/g,
  // Dynamic imports
  dynamicImport: /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  // Require statements
  require: /require\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
};

// Common problematic patterns
const PROBLEMATIC_PATTERNS = {
  // Parent directory traversal that goes too far
  deepTraversal: /(?:\.\.\/){4,}/,
  // Absolute paths (usually wrong in source code)
  absolutePath: /^\/(?!api\/|node_modules\/)/,
  // Windows paths
  windowsPath: /\\/,
};

export const importPathChecker: MicroAgent = {
  name: 'import-path-checker',
  description: 'Validates import paths and detects circular dependencies',
  type: 'static',

  async run(context: ValidationContext): Promise<MicroAgentIssue[]> {
    const { plan, codebase } = context;
    const issues: MicroAgentIssue[] = [];

    // Build a map of files being created
    const plannedFiles = new Set(
      plan.files
        .filter((f) => f.action === 'create')
        .map((f) => normalizeImportPath(f.path))
    );

    // Build a map of existing files
    const existingFiles = new Set(
      codebase.existingFiles.map((f) => normalizeImportPath(f))
    );

    // Extract all imports mentioned in the plan
    const imports = extractImports(plan.rawText);

    // Check each import
    for (const importInfo of imports) {
      const importIssues = validateImport(
        importInfo,
        plannedFiles,
        existingFiles,
        codebase
      );
      issues.push(...importIssues);
    }

    // Check for circular dependencies within the plan
    const circularIssues = detectCircularDependencies(plan);
    issues.push(...circularIssues);

    // Check import style consistency
    const styleIssues = checkImportStyleConsistency(plan.rawText, codebase);
    issues.push(...styleIssues);

    return issues;
  },
};

interface ImportInfo {
  path: string;
  type: 'relative' | 'package' | 'alias';
  sourceFile?: string;
  line?: string;
}

/**
 * Extract all imports from plan text
 */
function extractImports(planText: string): ImportInfo[] {
  const imports: ImportInfo[] = [];

  // Extract ES6 imports
  for (const pattern of Object.values(IMPORT_PATTERNS)) {
    pattern.lastIndex = 0;
    let match;
    while ((match = pattern.exec(planText)) !== null) {
      const importPath = match[1];
      imports.push({
        path: importPath,
        type: classifyImport(importPath),
        line: match[0],
      });
    }
  }

  return imports;
}

/**
 * Classify import type
 */
function classifyImport(importPath: string): 'relative' | 'package' | 'alias' {
  if (importPath.startsWith('.') || importPath.startsWith('/')) {
    return 'relative';
  }
  if (importPath.startsWith('@') || importPath.startsWith('~')) {
    return 'alias';
  }
  return 'package';
}

/**
 * Validate a single import
 */
function validateImport(
  importInfo: ImportInfo,
  plannedFiles: Set<string>,
  existingFiles: Set<string>,
  codebase: ValidationContext['codebase']
): MicroAgentIssue[] {
  const issues: MicroAgentIssue[] = [];
  const { path: importPath, type } = importInfo;

  // Check for problematic patterns
  if (PROBLEMATIC_PATTERNS.deepTraversal.test(importPath)) {
    issues.push({
      agent: 'import-path-checker',
      severity: 'warning',
      category: 'file-reference',
      message: `Import path "${importPath}" has excessive directory traversal`,
      fix: 'Consider using path aliases or reorganizing file structure',
      context: { importPath, pattern: 'deep-traversal' },
    });
  }

  if (PROBLEMATIC_PATTERNS.absolutePath.test(importPath)) {
    issues.push({
      agent: 'import-path-checker',
      severity: 'error',
      category: 'file-reference',
      message: `Import uses absolute path "${importPath}" which is not portable`,
      fix: 'Use relative imports or path aliases instead',
      context: { importPath, pattern: 'absolute-path' },
    });
  }

  if (PROBLEMATIC_PATTERNS.windowsPath.test(importPath)) {
    issues.push({
      agent: 'import-path-checker',
      severity: 'error',
      category: 'file-reference',
      message: `Import uses Windows-style path "${importPath}"`,
      fix: 'Use forward slashes for cross-platform compatibility',
      context: { importPath, pattern: 'windows-path' },
    });
  }

  // For relative imports, check if target exists
  if (type === 'relative') {
    const normalizedPath = normalizeImportPath(importPath);

    // Check various extensions
    const possiblePaths = [
      normalizedPath,
      `${normalizedPath}.ts`,
      `${normalizedPath}.tsx`,
      `${normalizedPath}.js`,
      `${normalizedPath}.jsx`,
      `${normalizedPath}/index.ts`,
      `${normalizedPath}/index.tsx`,
      `${normalizedPath}/index.js`,
    ];

    const exists =
      possiblePaths.some((p) => existingFiles.has(p)) ||
      possiblePaths.some((p) => plannedFiles.has(p));

    if (!exists && !importPath.includes('node_modules')) {
      // Only warn, not error, as we might not have full context
      issues.push({
        agent: 'import-path-checker',
        severity: 'warning',
        category: 'file-reference',
        message: `Import "${importPath}" may reference a non-existent file`,
        fix: 'Verify the import path is correct or add the missing file to the plan',
        context: { importPath, checkedPaths: possiblePaths },
      });
    }
  }

  // For package imports, check if it's a known package
  if (type === 'package') {
    const knownPackages = extractKnownPackages(codebase);
    const packageName = importPath.split('/')[0];

    // Don't flag common Node.js built-ins
    const builtins = [
      'fs', 'path', 'http', 'https', 'crypto', 'url', 'util', 'os',
      'events', 'stream', 'buffer', 'child_process', 'cluster',
    ];

    if (
      !knownPackages.has(packageName) &&
      !builtins.includes(packageName) &&
      !packageName.startsWith('@types/')
    ) {
      issues.push({
        agent: 'import-path-checker',
        severity: 'suggestion',
        category: 'file-reference',
        message: `Package "${packageName}" may need to be installed`,
        fix: `Run: npm install ${packageName}`,
        context: { importPath, packageName },
      });
    }
  }

  return issues;
}

/**
 * Detect circular dependencies in the plan
 */
function detectCircularDependencies(
  plan: ValidationContext['plan']
): MicroAgentIssue[] {
  const issues: MicroAgentIssue[] = [];

  // Build dependency graph from plan
  const graph = new Map<string, Set<string>>();

  for (const dep of plan.dependencies) {
    if (!graph.has(dep.file)) {
      graph.set(dep.file, new Set());
    }
    dep.dependsOn.forEach((d) => graph.get(dep.file)!.add(d));
  }

  // Detect cycles using DFS
  const visited = new Set<string>();
  const recursionStack = new Set<string>();

  function hasCycle(node: string, path: string[]): string[] | null {
    visited.add(node);
    recursionStack.add(node);

    const neighbors = graph.get(node) || new Set();
    for (const neighbor of neighbors) {
      if (!visited.has(neighbor)) {
        const cyclePath = hasCycle(neighbor, [...path, node]);
        if (cyclePath) return cyclePath;
      } else if (recursionStack.has(neighbor)) {
        return [...path, node, neighbor];
      }
    }

    recursionStack.delete(node);
    return null;
  }

  for (const node of graph.keys()) {
    if (!visited.has(node)) {
      const cyclePath = hasCycle(node, []);
      if (cyclePath) {
        issues.push({
          agent: 'import-path-checker',
          severity: 'error',
          category: 'dependency-order',
          message: `Circular dependency detected: ${cyclePath.join(' → ')}`,
          fix: 'Refactor to break the circular dependency. Consider extracting shared code to a separate module.',
          context: { cycle: cyclePath },
        });
        break; // Report one cycle at a time
      }
    }
  }

  return issues;
}

/**
 * Check import style consistency
 */
function checkImportStyleConsistency(
  planText: string,
  codebase: ValidationContext['codebase']
): MicroAgentIssue[] {
  const issues: MicroAgentIssue[] = [];

  // Count named vs default imports in plan
  const namedImports = (planText.match(/import\s*{/g) || []).length;
  const defaultImports = (planText.match(/import\s+\w+\s+from/g) || []).length;

  // If codebase has a strong preference, check if plan follows it
  const codebaseStyle = codebase.codeStyle.toLowerCase();

  if (codebaseStyle.includes('named') && defaultImports > namedImports * 2) {
    issues.push({
      agent: 'import-path-checker',
      severity: 'suggestion',
      category: 'pattern-mismatch',
      message: 'Codebase prefers named imports but plan uses many default imports',
      fix: 'Consider using named imports: import { X } from "module"',
      context: { namedImports, defaultImports },
    });
  }

  // Check for mixing require and import
  const hasRequire = /require\s*\(/.test(planText);
  const hasImport = /import\s+/.test(planText);

  if (hasRequire && hasImport) {
    issues.push({
      agent: 'import-path-checker',
      severity: 'suggestion',
      category: 'pattern-mismatch',
      message: 'Plan mixes require() and import statements',
      fix: 'Use ES6 imports consistently: import X from "module"',
      context: { hasRequire, hasImport },
    });
  }

  return issues;
}

/**
 * Normalize an import path
 */
function normalizeImportPath(path: string): string {
  return path
    .replace(/^\.\//, '')
    .replace(/\.(ts|tsx|js|jsx)$/, '')
    .replace(/\/index$/, '');
}

/**
 * Extract known packages from codebase
 */
function extractKnownPackages(
  codebase: ValidationContext['codebase']
): Set<string> {
  const packages = new Set<string>();

  // Extract from tech stack
  codebase.techStack.forEach((tech) => {
    const name = tech.toLowerCase().replace(/[^a-z0-9-]/g, '');
    if (name) packages.add(name);
  });

  // Common framework packages
  if (codebase.techStack.some((t) => t.toLowerCase().includes('react'))) {
    packages.add('react');
    packages.add('react-dom');
  }
  if (codebase.techStack.some((t) => t.toLowerCase().includes('express'))) {
    packages.add('express');
  }
  if (codebase.techStack.some((t) => t.toLowerCase().includes('typescript'))) {
    packages.add('typescript');
  }

  return packages;
}
