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
 *
 * STABILITY FEATURES:
 * - Timeout protection (default 10s)
 * - Async file operations
 * - Partial analysis support (returns what we got if timeout)
 * - Symlink detection (prevents infinite loops)
 * - Configurable depth and limits
 */

import * as fs from 'fs';
import * as fsPromises from 'fs/promises';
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

  // NEW: Stability metadata
  partial: boolean;                    // True if analysis was incomplete
  partialReason?: string;              // Why it was partial (timeout, error, depth limit)
  analysisTimeMs: number;              // How long the analysis took
  scannedDepth: number;                // How deep we actually scanned

  // Cache metadata
  fromCache?: boolean;                 // True if served from cache
  cacheAge?: number;                   // How old the cached result is (ms)
}

export interface AnalyzerOptions {
  timeout?: number;      // Max time in ms (default: 10000)
  maxDepth?: number;     // Max directory depth (default: 6)
  maxFiles?: number;     // Max files to scan (default: 2000)
  useCache?: boolean;    // Use cached results if available (default: true)
  cacheTtlMs?: number;   // Cache TTL in ms (default: 300000 = 5 min)
  forceRefresh?: boolean; // Force fresh scan, ignore cache (default: false)
}

const DEFAULT_OPTIONS: Required<AnalyzerOptions> = {
  timeout: 10000,
  maxDepth: 6,
  maxFiles: 2000,
  useCache: true,
  cacheTtlMs: 300000,    // 5 minutes
  forceRefresh: false,
};

// ============ CACHE LAYER ============
interface CacheEntry {
  analysis: CodebaseAnalysis;
  cachedAt: number;
  projectRoot: string;
}

// In-memory cache
const analysisCache = new Map<string, CacheEntry>();

/**
 * Generate cache key from project root
 */
function getCacheKey(projectRoot: string): string {
  return path.resolve(projectRoot);
}

/**
 * Check if cached entry is still valid
 */
function isCacheValid(entry: CacheEntry, ttlMs: number): boolean {
  return Date.now() - entry.cachedAt < ttlMs;
}

/**
 * Get cached analysis if valid
 */
export function getCachedAnalysis(
  projectRoot: string,
  ttlMs: number = DEFAULT_OPTIONS.cacheTtlMs
): CodebaseAnalysis | null {
  const key = getCacheKey(projectRoot);
  const entry = analysisCache.get(key);

  if (entry && isCacheValid(entry, ttlMs)) {
    // Add cache metadata to the returned analysis
    return {
      ...entry.analysis,
      fromCache: true,
      cacheAge: Date.now() - entry.cachedAt,
    } as CodebaseAnalysis;
  }

  return null;
}

/**
 * Store analysis in cache
 */
function setCachedAnalysis(projectRoot: string, analysis: CodebaseAnalysis): void {
  const key = getCacheKey(projectRoot);
  analysisCache.set(key, {
    analysis,
    cachedAt: Date.now(),
    projectRoot: key,
  });
}

/**
 * Clear cache for a specific project
 */
export function clearCache(projectRoot?: string): void {
  if (projectRoot) {
    analysisCache.delete(getCacheKey(projectRoot));
  } else {
    analysisCache.clear();
  }
}

/**
 * Get cache stats for debugging
 */
export function getCacheStats(): { entries: number; keys: string[] } {
  return {
    entries: analysisCache.size,
    keys: Array.from(analysisCache.keys()),
  };
}
// ============ END CACHE LAYER ============

// File extensions to analyze
const CODE_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.py', '.go', '.rs', '.java'];
const IGNORE_DIRS = ['node_modules', '.git', 'dist', 'build', '__pycache__', '.next', 'coverage', '.venv', 'venv', '.cache', '.turbo'];

// Timeout error class
class AnalysisTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AnalysisTimeoutError';
  }
}

/**
 * Run a promise with a timeout
 */
function withTimeout<T>(promise: Promise<T>, ms: number, operation: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new AnalysisTimeoutError(`${operation} timed out after ${ms}ms`));
    }, ms);

    promise
      .then((result) => {
        clearTimeout(timer);
        resolve(result);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

/**
 * Analyze a codebase and extract patterns
 * Now with timeout protection, partial analysis support, and caching
 */
export async function analyzeCodebase(
  projectRoot: string,
  options: AnalyzerOptions = {}
): Promise<CodebaseAnalysis> {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const startTime = Date.now();
  const resolvedRoot = path.resolve(projectRoot);

  // Check if project exists
  if (!fs.existsSync(resolvedRoot)) {
    throw new Error(`Project root does not exist: ${resolvedRoot}`);
  }

  // Check cache first (unless forceRefresh is true)
  if (opts.useCache && !opts.forceRefresh) {
    const cached = getCachedAnalysis(resolvedRoot, opts.cacheTtlMs);
    if (cached) {
      return cached;
    }
  }

  // Initialize analysis with defaults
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
    partial: false,
    analysisTimeMs: 0,
    scannedDepth: 0,
  };

  try {
    // Run the full analysis with timeout protection
    await withTimeout(
      doFullAnalysis(resolvedRoot, analysis, opts, startTime),
      opts.timeout,
      'Codebase analysis'
    );

    analysis.analysisTimeMs = Date.now() - startTime;

    // Store in cache (only complete analyses)
    if (!analysis.partial && opts.useCache) {
      setCachedAnalysis(resolvedRoot, analysis);
    }

    return analysis;

  } catch (err) {
    // Handle timeout - return partial results
    if (err instanceof AnalysisTimeoutError) {
      analysis.partial = true;
      analysis.partialReason = `Timeout after ${opts.timeout}ms`;
      analysis.warnings.push(`Analysis incomplete: timed out after ${opts.timeout}ms`);
      analysis.analysisTimeMs = Date.now() - startTime;

      // Generate warnings for partial analysis
      analysis.warnings = generateWarnings(analysis);

      return analysis;
    }

    // Other errors - still return what we have
    analysis.partial = true;
    analysis.partialReason = err instanceof Error ? err.message : 'Unknown error';
    analysis.warnings.push(`Analysis incomplete: ${analysis.partialReason}`);
    analysis.analysisTimeMs = Date.now() - startTime;

    return analysis;
  }
}

/**
 * The actual analysis logic (separated for timeout wrapping)
 */
async function doFullAnalysis(
  resolvedRoot: string,
  analysis: CodebaseAnalysis,
  opts: Required<AnalyzerOptions>,
  startTime: number
): Promise<void> {
  // Get top-level structure (fast, sync is ok here)
  const topLevel = await fsPromises.readdir(resolvedRoot);
  analysis.folderStructure = [];

  for (const item of topLevel) {
    const fullPath = path.join(resolvedRoot, item);
    try {
      const stat = await fsPromises.lstat(fullPath); // lstat to detect symlinks
      if (stat.isDirectory() && !stat.isSymbolicLink() && !IGNORE_DIRS.includes(item)) {
        analysis.folderStructure.push(item);
      }
    } catch {
      // Skip items we can't stat
    }
  }

  // Detect tech stack from config files
  analysis.techStack = await detectTechStack(resolvedRoot);
  analysis.hasTypes = analysis.techStack.includes('typescript');

  // Scan for code files with limits
  const scanResult = await scanForCodeFilesAsync(resolvedRoot, '', 0, opts, startTime);
  analysis.fileCount = scanResult.files.length;
  analysis.existingFiles = scanResult.files.slice(0, 100);
  analysis.scannedDepth = scanResult.maxDepthReached;

  // Check if we hit limits
  if (scanResult.hitFileLimit) {
    analysis.partial = true;
    analysis.partialReason = `Hit file limit (${opts.maxFiles} files)`;
    analysis.warnings.push(`Scanned ${opts.maxFiles} files (limit reached)`);
  }
  if (scanResult.hitDepthLimit) {
    analysis.warnings.push(`Reached max depth (${opts.maxDepth} levels)`);
  }

  // Detect naming patterns
  analysis.namingPatterns = detectNamingPatterns(scanResult.files);

  // Find services, components, utils
  const categorized = categorizeFiles(scanResult.files);
  analysis.existingServices = categorized.services;
  analysis.existingComponents = categorized.components;
  analysis.existingUtils = categorized.utils;

  // Detect code style from sample files (async)
  const styleAnalysis = await analyzeCodeStyleAsync(resolvedRoot, scanResult.files.slice(0, 10));
  analysis.usesClasses = styleAnalysis.usesClasses;
  analysis.usesFunctions = styleAnalysis.usesFunctions;
  analysis.codeStyle = styleAnalysis.summary;

  // Check for tests
  analysis.hasTests = scanResult.files.some(f =>
    f.includes('.test.') || f.includes('.spec.') || f.includes('__tests__')
  );

  // Generate warnings
  analysis.warnings = [...analysis.warnings, ...generateWarnings(analysis)];
}

async function detectTechStack(root: string): Promise<string[]> {
  const stack: string[] = [];

  // Check for config files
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

interface ScanResult {
  files: string[];
  maxDepthReached: number;
  hitFileLimit: boolean;
  hitDepthLimit: boolean;
}

async function scanForCodeFilesAsync(
  root: string,
  relativePath: string,
  depth: number,
  opts: Required<AnalyzerOptions>,
  startTime: number,
  currentFiles: string[] = [],
  maxDepthSeen: number = 0
): Promise<ScanResult> {
  // Check limits
  if (depth > opts.maxDepth) {
    return {
      files: currentFiles,
      maxDepthReached: maxDepthSeen,
      hitFileLimit: false,
      hitDepthLimit: true,
    };
  }

  if (currentFiles.length >= opts.maxFiles) {
    return {
      files: currentFiles,
      maxDepthReached: maxDepthSeen,
      hitFileLimit: true,
      hitDepthLimit: false,
    };
  }

  const currentPath = path.join(root, relativePath);

  try {
    const items = await fsPromises.readdir(currentPath);

    for (const item of items) {
      // Check file limit again inside loop
      if (currentFiles.length >= opts.maxFiles) {
        return {
          files: currentFiles,
          maxDepthReached: Math.max(maxDepthSeen, depth),
          hitFileLimit: true,
          hitDepthLimit: false,
        };
      }

      if (IGNORE_DIRS.includes(item)) continue;

      const itemRelativePath = relativePath ? `${relativePath}/${item}` : item;
      const fullPath = path.join(currentPath, item);

      try {
        const stat = await fsPromises.lstat(fullPath);

        // Skip symlinks to prevent infinite loops
        if (stat.isSymbolicLink()) continue;

        if (stat.isDirectory()) {
          const subResult = await scanForCodeFilesAsync(
            root,
            itemRelativePath,
            depth + 1,
            opts,
            startTime,
            currentFiles,
            Math.max(maxDepthSeen, depth + 1)
          );
          maxDepthSeen = subResult.maxDepthReached;

          if (subResult.hitFileLimit) {
            return subResult;
          }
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

  return {
    files: currentFiles,
    maxDepthReached: Math.max(maxDepthSeen, depth),
    hitFileLimit: false,
    hitDepthLimit: false,
  };
}

function detectNamingPatterns(files: string[]): NamingPatterns {
  const patterns: NamingPatterns = {
    files: 'unknown',
    folders: 'unknown',
    components: 'unknown',
    functions: 'unknown',
  };

  if (files.length === 0) return patterns;

  // Analyze file names
  const fileNames = files.map(f => path.basename(f, path.extname(f)));
  patterns.files = detectCase(fileNames);

  // Analyze folder names
  const folderNames = [...new Set(files.map(f => path.dirname(f).split('/')[0]).filter(Boolean))];
  patterns.folders = detectCase(folderNames);

  // Components are typically PascalCase in React/Vue
  const componentLike = fileNames.filter(f =>
    f.length > 0 && f[0] === f[0].toUpperCase() && !f.includes('-') && !f.includes('_')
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

  // Dedupe and limit
  result.services = [...new Set(result.services)].slice(0, 20);
  result.components = [...new Set(result.components)].slice(0, 30);
  result.utils = [...new Set(result.utils)].slice(0, 20);

  return result;
}

async function analyzeCodeStyleAsync(
  root: string,
  sampleFiles: string[]
): Promise<{ usesClasses: boolean; usesFunctions: boolean; summary: string }> {
  let classCount = 0;
  let functionCount = 0;
  let arrowCount = 0;

  for (const file of sampleFiles.slice(0, 5)) {
    try {
      const content = await fsPromises.readFile(path.join(root, file), 'utf-8');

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

  if (analysis.partial) {
    warnings.push('Analysis was incomplete - results may be missing some patterns');
  }

  return warnings;
}

/**
 * Format analysis for injection into prompts
 */
export function formatAnalysisForPrompt(analysis: CodebaseAnalysis): string {
  const partialNote = analysis.partial
    ? `\n**Note:** Analysis was partial (${analysis.partialReason}). Some patterns may be missing.\n`
    : '';

  const cacheNote = analysis.fromCache
    ? ` (cached ${Math.round((analysis.cacheAge || 0) / 1000)}s ago)`
    : '';

  return `## CODEBASE ANALYSIS (from actual project scan${cacheNote})
${partialNote}
### Project Structure
- Files scanned: ${analysis.fileCount}
- Top-level folders: ${analysis.folderStructure.join(', ') || 'none'}
- Tech stack: ${analysis.techStack.join(', ') || 'unknown'}
- Analysis time: ${analysis.analysisTimeMs}ms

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
