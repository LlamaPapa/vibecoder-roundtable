/**
 * Naming Convention Checker (Static)
 *
 * Checks if the plan uses naming conventions consistent with the codebase.
 * Uses the naming patterns detected by codebaseAnalyzer.
 *
 * This is a STATIC check - no AI needed.
 */

import { MicroAgent, MicroAgentIssue, ValidationContext } from '../types.js';

// Naming pattern detection functions
const NAMING_PATTERNS = {
  'kebab-case': /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/,
  camelCase: /^[a-z][a-zA-Z0-9]*$/,
  PascalCase: /^[A-Z][a-zA-Z0-9]*$/,
  snake_case: /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/,
  SCREAMING_SNAKE_CASE: /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/,
  lowercase: /^[a-z][a-z0-9]*$/,
};

type NamingPattern = keyof typeof NAMING_PATTERNS;

export const namingConventionChecker: MicroAgent = {
  name: 'naming-convention-checker',
  description: 'Checks if plan follows codebase naming conventions',
  type: 'static',

  async run(context: ValidationContext): Promise<MicroAgentIssue[]> {
    const issues: MicroAgentIssue[] = [];
    const { plan, codebase } = context;
    const { namingPatterns } = codebase;

    for (const file of plan.files) {
      const pathParts = file.path.split('/');
      const fileName = pathParts[pathParts.length - 1];
      const folders = pathParts.slice(0, -1);

      // Check file naming
      const fileNameWithoutExt = fileName.replace(/\.[^.]+$/, '');
      const fileIssue = checkNaming(
        fileNameWithoutExt,
        namingPatterns.files as NamingPattern,
        'file'
      );
      if (fileIssue) {
        issues.push({
          agent: 'naming-convention-checker',
          severity: 'warning',
          category: 'naming-convention',
          message: `File "${fileName}" doesn't match codebase pattern (${namingPatterns.files})`,
          file: file.path,
          phase: file.phase,
          fix: `Rename to "${convertToPattern(fileNameWithoutExt, namingPatterns.files as NamingPattern)}${getExtension(fileName)}"`,
          context: { expected: namingPatterns.files, actual: detectPattern(fileNameWithoutExt) },
        });
      }

      // Check folder naming
      for (const folder of folders) {
        if (folder === '.' || folder === '..') continue;

        const folderIssue = checkNaming(
          folder,
          namingPatterns.folders as NamingPattern,
          'folder'
        );
        if (folderIssue) {
          issues.push({
            agent: 'naming-convention-checker',
            severity: 'warning',
            category: 'naming-convention',
            message: `Folder "${folder}" doesn't match codebase pattern (${namingPatterns.folders})`,
            file: file.path,
            phase: file.phase,
            fix: `Rename folder to "${convertToPattern(folder, namingPatterns.folders as NamingPattern)}"`,
            context: { expected: namingPatterns.folders, actual: detectPattern(folder) },
          });
        }
      }

      // Check component naming (for .tsx/.jsx files)
      if (fileName.endsWith('.tsx') || fileName.endsWith('.jsx')) {
        const componentName = fileNameWithoutExt;
        const componentIssue = checkNaming(
          componentName,
          namingPatterns.components as NamingPattern,
          'component'
        );
        if (componentIssue) {
          issues.push({
            agent: 'naming-convention-checker',
            severity: 'warning',
            category: 'naming-convention',
            message: `Component "${componentName}" doesn't match codebase pattern (${namingPatterns.components})`,
            file: file.path,
            phase: file.phase,
            fix: `Rename to "${convertToPattern(componentName, namingPatterns.components as NamingPattern)}"`,
            context: { expected: namingPatterns.components, actual: detectPattern(componentName) },
          });
        }
      }

      // Check service/utility naming
      if (
        file.path.includes('service') ||
        file.path.includes('Service') ||
        file.path.includes('util') ||
        file.path.includes('Util')
      ) {
        // Services/utils typically use camelCase or PascalCase
        const funcPattern = namingPatterns.functions as NamingPattern;
        if (funcPattern && !NAMING_PATTERNS.camelCase.test(fileNameWithoutExt) && !NAMING_PATTERNS.PascalCase.test(fileNameWithoutExt)) {
          issues.push({
            agent: 'naming-convention-checker',
            severity: 'suggestion',
            category: 'naming-convention',
            message: `Service/utility "${fileNameWithoutExt}" might not follow function naming convention (${funcPattern})`,
            file: file.path,
            phase: file.phase,
            fix: `Consider using ${funcPattern} naming`,
          });
        }
      }
    }

    // Check for inconsistencies within the plan itself
    const planFilePatterns = new Map<string, string[]>();
    for (const file of plan.files) {
      const fileName = file.path.split('/').pop()!.replace(/\.[^.]+$/, '');
      const pattern = detectPattern(fileName);
      if (!planFilePatterns.has(pattern)) {
        planFilePatterns.set(pattern, []);
      }
      planFilePatterns.get(pattern)!.push(file.path);
    }

    // If plan uses multiple patterns, that's inconsistent
    if (planFilePatterns.size > 2) {
      const patterns = Array.from(planFilePatterns.keys());
      issues.push({
        agent: 'naming-convention-checker',
        severity: 'suggestion',
        category: 'naming-convention',
        message: `Plan uses multiple naming patterns: ${patterns.join(', ')}`,
        fix: `Consider standardizing on one naming convention for consistency`,
        context: {
          patterns: Object.fromEntries(planFilePatterns),
        },
      });
    }

    return issues;
  },
};

/**
 * Check if a name matches the expected pattern
 */
function checkNaming(name: string, expectedPattern: NamingPattern, type: string): boolean {
  if (!expectedPattern || !NAMING_PATTERNS[expectedPattern]) {
    return false; // Can't check without a pattern
  }

  // Skip check for common exceptions
  if (isException(name, type)) {
    return false;
  }

  return !NAMING_PATTERNS[expectedPattern].test(name);
}

/**
 * Detect what naming pattern a string uses
 */
function detectPattern(name: string): string {
  if (NAMING_PATTERNS['kebab-case'].test(name)) return 'kebab-case';
  if (NAMING_PATTERNS.PascalCase.test(name)) return 'PascalCase';
  if (NAMING_PATTERNS.camelCase.test(name)) return 'camelCase';
  if (NAMING_PATTERNS.snake_case.test(name)) return 'snake_case';
  if (NAMING_PATTERNS.SCREAMING_SNAKE_CASE.test(name)) return 'SCREAMING_SNAKE_CASE';
  return 'unknown';
}

/**
 * Convert a string to a target naming pattern
 */
function convertToPattern(name: string, targetPattern: NamingPattern): string {
  // First, split into words
  const words = splitIntoWords(name);

  switch (targetPattern) {
    case 'kebab-case':
      return words.map((w) => w.toLowerCase()).join('-');
    case 'camelCase':
      return words
        .map((w, i) =>
          i === 0 ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()
        )
        .join('');
    case 'PascalCase':
      return words.map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join('');
    case 'snake_case':
      return words.map((w) => w.toLowerCase()).join('_');
    case 'SCREAMING_SNAKE_CASE':
      return words.map((w) => w.toUpperCase()).join('_');
    case 'lowercase':
      return words.map((w) => w.toLowerCase()).join('');
    default:
      return name;
  }
}

/**
 * Split a name into words (handles various formats)
 */
function splitIntoWords(name: string): string[] {
  // Handle kebab-case
  if (name.includes('-')) {
    return name.split('-');
  }
  // Handle snake_case
  if (name.includes('_')) {
    return name.split('_');
  }
  // Handle camelCase/PascalCase
  return name.split(/(?=[A-Z])/).filter((w) => w.length > 0);
}

/**
 * Get file extension
 */
function getExtension(fileName: string): string {
  const match = fileName.match(/\.[^.]+$/);
  return match ? match[0] : '';
}

/**
 * Check if name is a common exception
 */
function isException(name: string, type: string): boolean {
  const exceptions = [
    'index',
    'Index',
    'App',
    'app',
    'main',
    'Main',
    'types',
    'Types',
    'utils',
    'Utils',
    'helpers',
    'Helpers',
    'constants',
    'Constants',
    'config',
    'Config',
  ];
  return exceptions.includes(name);
}
