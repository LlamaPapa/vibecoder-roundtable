/**
 * Plan Parser
 *
 * Extracts structured data from PLAN.md text for micro-agent validation.
 * Parses phases, files, dependencies from free-form plan text.
 */

import { ParsedPlan, Phase, PlannedFile, Dependency } from './types.js';

// Common file extensions to detect
const FILE_EXTENSIONS = /\.(ts|tsx|js|jsx|json|css|scss|html|md|yaml|yml|env|sql|graphql|prisma)$/i;

// Patterns for detecting file actions
const CREATE_PATTERNS = [
  /create\s+(?:new\s+)?(?:file\s+)?[`"']?([^\s`"']+)[`"']?/gi,
  /add\s+(?:new\s+)?(?:file\s+)?[`"']?([^\s`"']+)[`"']?/gi,
  /new\s+file[:\s]+[`"']?([^\s`"']+)[`"']?/gi,
  /write\s+(?:to\s+)?[`"']?([^\s`"']+)[`"']?/gi,
];

const MODIFY_PATTERNS = [
  /modify\s+[`"']?([^\s`"']+)[`"']?/gi,
  /update\s+[`"']?([^\s`"']+)[`"']?/gi,
  /edit\s+[`"']?([^\s`"']+)[`"']?/gi,
  /change\s+[`"']?([^\s`"']+)[`"']?/gi,
  /in\s+[`"']?([^\s`"']+)[`"']?\s*[,:]?\s*(?:add|update|modify)/gi,
];

const DELETE_PATTERNS = [
  /delete\s+[`"']?([^\s`"']+)[`"']?/gi,
  /remove\s+(?:file\s+)?[`"']?([^\s`"']+)[`"']?/gi,
];

// Import/dependency patterns
const IMPORT_PATTERNS = [
  /import\s+.*?from\s+['"]([^'"]+)['"]/g,
  /require\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  /depends\s+on\s+[`"']?([^\s`"']+)[`"']?/gi,
  /uses\s+[`"']?([^\s`"']+)[`"']?/gi,
];

/**
 * Parse a PLAN.md text into structured data
 */
export function parsePlan(planText: string): ParsedPlan {
  const title = extractTitle(planText);
  const phases = extractPhases(planText);
  const files = extractFiles(planText, phases);
  const dependencies = extractDependencies(planText, files);

  return {
    title,
    phases,
    files,
    dependencies,
    rawText: planText,
  };
}

/**
 * Extract the plan title
 */
function extractTitle(planText: string): string {
  // Look for first H1 or H2 heading
  const h1Match = planText.match(/^#\s+(.+)$/m);
  if (h1Match) return h1Match[1].trim();

  const h2Match = planText.match(/^##\s+(.+)$/m);
  if (h2Match) return h2Match[1].trim();

  // Look for "PLAN:" or "Plan:" at start
  const planMatch = planText.match(/^(?:PLAN|Plan)[:\s]+(.+)$/m);
  if (planMatch) return planMatch[1].trim();

  return 'Untitled Plan';
}

/**
 * Extract phases from the plan
 */
function extractPhases(planText: string): Phase[] {
  const phases: Phase[] = [];

  // Match "Phase N" or "## Phase N" or "### Phase N: Name"
  const phaseRegex = /(?:^|\n)(?:#{1,3}\s*)?Phase\s*(\d+)[:\s]*([^\n]*)/gi;
  let match;
  const phaseMatches: { index: number; number: number; name: string }[] = [];

  while ((match = phaseRegex.exec(planText)) !== null) {
    phaseMatches.push({
      index: match.index,
      number: parseInt(match[1], 10),
      name: match[2]?.trim() || `Phase ${match[1]}`,
    });
  }

  // If no explicit phases, create a single phase
  if (phaseMatches.length === 0) {
    phases.push({
      number: 1,
      name: 'Implementation',
      files: [],
      description: '',
      steps: extractSteps(planText),
    });
    return phases;
  }

  // Extract content for each phase
  for (let i = 0; i < phaseMatches.length; i++) {
    const current = phaseMatches[i];
    const nextIndex = phaseMatches[i + 1]?.index ?? planText.length;
    const phaseContent = planText.slice(current.index, nextIndex);

    const steps = extractSteps(phaseContent);
    const filesInPhase = extractFilesFromSection(phaseContent);

    phases.push({
      number: current.number,
      name: current.name,
      files: filesInPhase,
      description: phaseContent.slice(0, 200).trim(),
      steps,
    });
  }

  return phases;
}

/**
 * Extract numbered steps from text
 */
function extractSteps(text: string): string[] {
  const steps: string[] = [];

  // Match numbered items: "1. ", "1) ", "Step 1:", etc.
  const stepRegex = /(?:^|\n)\s*(?:(?:Step\s*)?\d+[.):\s]+)(.+)/gi;
  let match;

  while ((match = stepRegex.exec(text)) !== null) {
    const step = match[1].trim();
    if (step.length > 5) {
      steps.push(step);
    }
  }

  // Also match bullet points if no numbered steps
  if (steps.length === 0) {
    const bulletRegex = /(?:^|\n)\s*[-*]\s+(.+)/g;
    while ((match = bulletRegex.exec(text)) !== null) {
      const step = match[1].trim();
      if (step.length > 5) {
        steps.push(step);
      }
    }
  }

  return steps;
}

/**
 * Extract file paths from a section of text
 */
function extractFilesFromSection(text: string): string[] {
  const files: string[] = [];

  // Match backtick-wrapped paths
  const backtickRegex = /`([^`]+)`/g;
  let match;

  while ((match = backtickRegex.exec(text)) !== null) {
    const potential = match[1];
    if (FILE_EXTENSIONS.test(potential) || potential.includes('/')) {
      files.push(normalizePath(potential));
    }
  }

  // Match paths in quotes
  const quoteRegex = /['"]([^'"]+)['"]/g;
  while ((match = quoteRegex.exec(text)) !== null) {
    const potential = match[1];
    if (FILE_EXTENSIONS.test(potential) || potential.includes('/')) {
      files.push(normalizePath(potential));
    }
  }

  // Match obvious file paths (word/word.ext)
  const pathRegex = /\b([\w-]+\/[\w./-]+\.(ts|tsx|js|jsx|json|css|md))\b/g;
  while ((match = pathRegex.exec(text)) !== null) {
    files.push(normalizePath(match[1]));
  }

  return [...new Set(files)]; // Dedupe
}

/**
 * Normalize a file path
 */
function normalizePath(path: string): string {
  // Remove leading ./ or /
  let normalized = path.replace(/^\.?\//, '');
  // Remove trailing slashes
  normalized = normalized.replace(/\/+$/, '');
  return normalized;
}

/**
 * Extract all files with their actions
 */
function extractFiles(planText: string, phases: Phase[]): PlannedFile[] {
  const files: Map<string, PlannedFile> = new Map();

  // Extract from each phase
  phases.forEach((phase) => {
    phase.files.forEach((filePath) => {
      if (!files.has(filePath)) {
        const action = detectAction(planText, filePath);
        files.set(filePath, {
          path: filePath,
          action,
          phase: phase.number,
          description: extractFileDescription(planText, filePath),
        });
      }
    });
  });

  // Also scan entire document for files not in phases
  const allMentionedFiles = extractFilesFromSection(planText);
  allMentionedFiles.forEach((filePath) => {
    if (!files.has(filePath)) {
      const action = detectAction(planText, filePath);
      files.set(filePath, {
        path: filePath,
        action,
        phase: 1, // Default to phase 1 if not in a phase
        description: extractFileDescription(planText, filePath),
      });
    }
  });

  return Array.from(files.values());
}

/**
 * Detect what action is being taken on a file
 */
function detectAction(planText: string, filePath: string): 'create' | 'modify' | 'delete' {
  const escapedPath = filePath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // Check for create patterns near this file
  for (const pattern of CREATE_PATTERNS) {
    pattern.lastIndex = 0;
    const contextRegex = new RegExp(`(create|add|new|write)[^.]*${escapedPath}`, 'i');
    if (contextRegex.test(planText)) {
      return 'create';
    }
  }

  // Check for delete patterns
  for (const pattern of DELETE_PATTERNS) {
    pattern.lastIndex = 0;
    const contextRegex = new RegExp(`(delete|remove)[^.]*${escapedPath}`, 'i');
    if (contextRegex.test(planText)) {
      return 'delete';
    }
  }

  // Check for modify patterns
  for (const pattern of MODIFY_PATTERNS) {
    pattern.lastIndex = 0;
    const contextRegex = new RegExp(`(modify|update|edit|change)[^.]*${escapedPath}`, 'i');
    if (contextRegex.test(planText)) {
      return 'modify';
    }
  }

  // Default: if file path looks new (not in common existing patterns), assume create
  // Otherwise assume modify
  if (filePath.includes('new') || filePath.includes('New')) {
    return 'create';
  }

  return 'create'; // Default to create for new files mentioned
}

/**
 * Extract a description of what's being done to a file
 */
function extractFileDescription(planText: string, filePath: string): string {
  const escapedPath = filePath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // Find the line containing this file and get context
  const lineRegex = new RegExp(`[^\n]*${escapedPath}[^\n]*`, 'gi');
  const match = lineRegex.exec(planText);

  if (match) {
    return match[0].trim().slice(0, 200);
  }

  return '';
}

/**
 * Extract dependencies between files
 */
function extractDependencies(planText: string, files: PlannedFile[]): Dependency[] {
  const dependencies: Dependency[] = [];
  const fileSet = new Set(files.map((f) => f.path));

  files.forEach((file) => {
    const deps: string[] = [];

    // Find the section about this file
    const escapedPath = file.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const sectionRegex = new RegExp(`${escapedPath}[^#]*`, 'i');
    const sectionMatch = sectionRegex.exec(planText);

    if (sectionMatch) {
      const section = sectionMatch[0];

      // Look for imports/requires
      for (const pattern of IMPORT_PATTERNS) {
        pattern.lastIndex = 0;
        let match;
        while ((match = pattern.exec(section)) !== null) {
          const importPath = normalizeImportPath(match[1], file.path);
          if (fileSet.has(importPath)) {
            deps.push(importPath);
          }
        }
      }

      // Look for explicit "depends on" mentions
      const dependsRegex = /depends?\s+on\s+[`"']?([^\s`"',]+)[`"']?/gi;
      let match;
      while ((match = dependsRegex.exec(section)) !== null) {
        const depPath = normalizePath(match[1]);
        if (fileSet.has(depPath)) {
          deps.push(depPath);
        }
      }
    }

    // Infer dependencies from file types
    const inferredDeps = inferDependencies(file, files);
    deps.push(...inferredDeps);

    if (deps.length > 0) {
      dependencies.push({
        file: file.path,
        dependsOn: [...new Set(deps)],
        phase: file.phase,
      });
    }
  });

  return dependencies;
}

/**
 * Normalize an import path relative to the importing file
 */
function normalizeImportPath(importPath: string, fromFile: string): string {
  // Handle relative imports
  if (importPath.startsWith('.')) {
    const fromDir = fromFile.split('/').slice(0, -1).join('/');
    const parts = importPath.split('/');
    let result = fromDir.split('/');

    parts.forEach((part) => {
      if (part === '..') {
        result.pop();
      } else if (part !== '.') {
        result.push(part);
      }
    });

    let normalized = result.join('/');
    // Add extension if missing
    if (!FILE_EXTENSIONS.test(normalized)) {
      normalized += '.ts';
    }
    return normalized;
  }

  return importPath;
}

/**
 * Infer dependencies based on file type patterns
 */
function inferDependencies(file: PlannedFile, allFiles: PlannedFile[]): string[] {
  const deps: string[] = [];
  const fileName = file.path.split('/').pop() || '';

  // Component files often depend on types
  if (fileName.endsWith('.tsx') || fileName.endsWith('.jsx')) {
    const typeFiles = allFiles.filter(
      (f) => f.path.includes('types') && f.phase <= file.phase
    );
    typeFiles.forEach((tf) => {
      if (!deps.includes(tf.path)) deps.push(tf.path);
    });
  }

  // Service files often depend on types
  if (fileName.includes('Service') || fileName.includes('service')) {
    const typeFiles = allFiles.filter(
      (f) => f.path.includes('types') && f.phase <= file.phase
    );
    typeFiles.forEach((tf) => {
      if (!deps.includes(tf.path)) deps.push(tf.path);
    });
  }

  // Route files often depend on services
  if (fileName.includes('route') || fileName.includes('Route')) {
    const serviceFiles = allFiles.filter(
      (f) =>
        (f.path.includes('service') || f.path.includes('Service')) &&
        f.phase <= file.phase
    );
    serviceFiles.forEach((sf) => {
      if (!deps.includes(sf.path)) deps.push(sf.path);
    });
  }

  return deps;
}

/**
 * Get a summary of the parsed plan
 */
export function getPlanSummary(plan: ParsedPlan): string {
  const lines = [
    `Title: ${plan.title}`,
    `Phases: ${plan.phases.length}`,
    `Files: ${plan.files.length}`,
    `  - Create: ${plan.files.filter((f) => f.action === 'create').length}`,
    `  - Modify: ${plan.files.filter((f) => f.action === 'modify').length}`,
    `  - Delete: ${plan.files.filter((f) => f.action === 'delete').length}`,
    `Dependencies: ${plan.dependencies.length}`,
  ];

  return lines.join('\n');
}
