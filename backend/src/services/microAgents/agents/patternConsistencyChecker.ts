/**
 * Pattern Consistency Checker (Static + AI)
 *
 * Ensures the plan uses patterns consistent with the existing codebase:
 * - Classes vs functional components
 * - State management approach
 * - Error handling patterns
 * - File organization
 * - Import styles
 * - Async patterns (callbacks vs promises vs async/await)
 *
 * This prevents introducing inconsistent patterns that cause confusion.
 */

import { MicroAgent, MicroAgentIssue, ValidationContext } from '../types.js';
import { messageCompletionWithUsage } from '../../../providers/anthropic.js';
import { trackApiCall } from '../../costTracker.js';

const CHECKER_PROMPT = `You are a codebase consistency checker. Your job is to ensure new code follows established patterns.

COMPARE the plan against the codebase analysis and flag inconsistencies.

CHECK FOR:
1. Component style: Is codebase using classes or functional components? Does plan match?
2. State management: What pattern does codebase use? Does plan match?
3. Error handling: How does codebase handle errors? Does plan match?
4. Async patterns: callbacks vs promises vs async/await - does plan match codebase?
5. File organization: Does plan put files in the expected locations?
6. Import style: Named vs default exports - does plan match codebase?
7. Typing: Is codebase strict TypeScript? Does plan maintain that?

OUTPUT FORMAT (JSON only):
{
  "issues": [
    {
      "severity": "error" | "warning" | "suggestion",
      "pattern": "name of the pattern being violated",
      "codebaseUses": "what the codebase uses",
      "planUses": "what the plan uses",
      "message": "human readable explanation",
      "fix": "how to make it consistent"
    }
  ],
  "consistency": "high" | "medium" | "low",
  "analysis": "brief explanation"
}

If patterns are consistent, return:
{
  "issues": [],
  "consistency": "high",
  "analysis": "Plan follows codebase patterns"
}`;

export const patternConsistencyChecker: MicroAgent = {
  name: 'pattern-consistency-checker',
  description: 'Ensures plan uses patterns consistent with codebase',
  type: 'ai',

  async run(context: ValidationContext): Promise<MicroAgentIssue[]> {
    const { plan, codebase, brief } = context;
    const issues: MicroAgentIssue[] = [];

    // Step 1: Static checks for obvious pattern mismatches
    const staticIssues = runStaticPatternChecks(plan, codebase);
    issues.push(...staticIssues);

    // Step 2: AI analysis for deeper pattern issues
    try {
      const aiIssues = await runAIPatternCheck(plan, codebase, brief);
      issues.push(...aiIssues);
    } catch (error) {
      console.error('pattern-consistency-checker AI analysis failed:', error);
    }

    return issues;
  },
};

/**
 * Run static pattern checks
 */
function runStaticPatternChecks(
  plan: ValidationContext['plan'],
  codebase: ValidationContext['codebase']
): MicroAgentIssue[] {
  const issues: MicroAgentIssue[] = [];

  // Check class vs functional style
  if (codebase.usesFunctions && !codebase.usesClasses) {
    // Codebase is functional, check if plan introduces classes
    const classPatterns = /\bclass\s+\w+/gi;
    if (classPatterns.test(plan.rawText)) {
      issues.push({
        agent: 'pattern-consistency-checker',
        severity: 'warning',
        category: 'pattern-mismatch',
        message: 'Plan may introduce class-based code in a functional codebase',
        fix: 'Use functional patterns instead of classes to maintain consistency',
        context: {
          pattern: 'component-style',
          codebaseUses: 'functional',
          planUses: 'classes',
        },
      });
    }
  }

  if (codebase.usesClasses && !codebase.usesFunctions) {
    // Codebase is class-based, check if plan uses only functions
    const funcPatterns = /\bfunction\s+\w+|const\s+\w+\s*=\s*(?:async\s*)?\(/gi;
    const classPatterns = /\bclass\s+\w+/gi;
    if (funcPatterns.test(plan.rawText) && !classPatterns.test(plan.rawText)) {
      issues.push({
        agent: 'pattern-consistency-checker',
        severity: 'suggestion',
        category: 'pattern-mismatch',
        message: 'Codebase uses classes but plan uses only functions',
        fix: 'Consider using class-based patterns to maintain consistency',
        context: {
          pattern: 'component-style',
          codebaseUses: 'classes',
          planUses: 'functional',
        },
      });
    }
  }

  // Check TypeScript consistency
  if (codebase.hasTypes) {
    // Codebase uses TypeScript, check plan files
    const jsFiles = plan.files.filter(
      (f) => f.path.endsWith('.js') || f.path.endsWith('.jsx')
    );
    if (jsFiles.length > 0) {
      issues.push({
        agent: 'pattern-consistency-checker',
        severity: 'warning',
        category: 'pattern-mismatch',
        message: `Plan creates ${jsFiles.length} JavaScript files in a TypeScript codebase`,
        fix: 'Use .ts/.tsx extensions instead of .js/.jsx',
        context: {
          pattern: 'typescript',
          codebaseUses: 'TypeScript',
          planUses: 'JavaScript',
          files: jsFiles.map((f) => f.path),
        },
      });
    }
  }

  // Check test file patterns
  if (codebase.hasTests) {
    const testFiles = plan.files.filter(
      (f) =>
        f.path.includes('.test.') ||
        f.path.includes('.spec.') ||
        f.path.includes('__tests__')
    );

    // Detect test naming pattern from codebase
    const codebaseUsesSpec = codebase.existingFiles.some((f) =>
      f.includes('.spec.')
    );
    const codebaseUsesTest = codebase.existingFiles.some((f) =>
      f.includes('.test.')
    );

    for (const testFile of testFiles) {
      if (codebaseUsesSpec && testFile.path.includes('.test.')) {
        issues.push({
          agent: 'pattern-consistency-checker',
          severity: 'suggestion',
          category: 'pattern-mismatch',
          message: `Test file "${testFile.path}" uses .test. but codebase uses .spec.`,
          file: testFile.path,
          fix: 'Rename to use .spec. extension for consistency',
          context: {
            pattern: 'test-naming',
            codebaseUses: '.spec.',
            planUses: '.test.',
          },
        });
      }
      if (codebaseUsesTest && testFile.path.includes('.spec.')) {
        issues.push({
          agent: 'pattern-consistency-checker',
          severity: 'suggestion',
          category: 'pattern-mismatch',
          message: `Test file "${testFile.path}" uses .spec. but codebase uses .test.`,
          file: testFile.path,
          fix: 'Rename to use .test. extension for consistency',
          context: {
            pattern: 'test-naming',
            codebaseUses: '.test.',
            planUses: '.spec.',
          },
        });
      }
    }
  }

  // Check folder structure patterns
  const codebaseFolders = new Set(
    codebase.folderStructure.map((f) => f.split('/')[0])
  );

  for (const file of plan.files) {
    const topFolder = file.path.split('/')[0];

    // If creating a new top-level folder, warn
    if (
      !codebaseFolders.has(topFolder) &&
      !['src', 'lib', 'dist', 'build', 'node_modules'].includes(topFolder)
    ) {
      issues.push({
        agent: 'pattern-consistency-checker',
        severity: 'suggestion',
        category: 'pattern-mismatch',
        message: `Plan creates new top-level folder "${topFolder}" not in existing codebase`,
        file: file.path,
        fix: `Consider placing in existing folder structure: ${Array.from(codebaseFolders).slice(0, 5).join(', ')}`,
        context: {
          pattern: 'folder-structure',
          existingFolders: Array.from(codebaseFolders),
          newFolder: topFolder,
        },
      });
    }
  }

  return issues;
}

/**
 * Run AI-powered pattern analysis
 */
async function runAIPatternCheck(
  plan: ValidationContext['plan'],
  codebase: ValidationContext['codebase'],
  brief: string
): Promise<MicroAgentIssue[]> {
  const analysisPrompt = buildPatternPrompt(plan, codebase, brief);

  const response = await messageCompletionWithUsage(
    CHECKER_PROMPT + '\n\nRespond with JSON only.',
    analysisPrompt,
    'opus-4.5'
  );

  trackApiCall(response, 'micro-agent/pattern-consistency-checker');

  const result = JSON.parse(response.content);
  const issues: MicroAgentIssue[] = [];

  if (result.issues && Array.isArray(result.issues)) {
    for (const issue of result.issues) {
      issues.push({
        agent: 'pattern-consistency-checker',
        severity: mapSeverity(issue.severity),
        category: 'pattern-mismatch',
        message: issue.message,
        fix: issue.fix,
        context: {
          pattern: issue.pattern,
          codebaseUses: issue.codebaseUses,
          planUses: issue.planUses,
          consistency: result.consistency,
        },
      });
    }
  }

  return issues;
}

/**
 * Build the pattern analysis prompt
 */
function buildPatternPrompt(
  plan: ValidationContext['plan'],
  codebase: ValidationContext['codebase'],
  brief: string
): string {
  const lines: string[] = [];

  lines.push('## CODEBASE PATTERNS (ground truth):');
  lines.push('');
  lines.push(`Tech Stack: ${codebase.techStack.join(', ')}`);
  lines.push(`Code Style: ${codebase.codeStyle}`);
  lines.push(`Uses Classes: ${codebase.usesClasses}`);
  lines.push(`Uses Functions: ${codebase.usesFunctions}`);
  lines.push(`Has TypeScript: ${codebase.hasTypes}`);
  lines.push(`Has Tests: ${codebase.hasTests}`);
  lines.push('');

  lines.push('### Existing Services:');
  codebase.existingServices.slice(0, 10).forEach((s) => lines.push(`  - ${s}`));
  lines.push('');

  lines.push('### Existing Components:');
  codebase.existingComponents.slice(0, 10).forEach((c) => lines.push(`  - ${c}`));
  lines.push('');

  lines.push('### Folder Structure:');
  codebase.folderStructure.slice(0, 15).forEach((f) => lines.push(`  - ${f}`));
  lines.push('');

  lines.push('## PLAN TO CHECK:');
  lines.push('');
  lines.push(`Title: ${plan.title}`);
  lines.push('');

  lines.push('### Files being created/modified:');
  for (const file of plan.files) {
    lines.push(`  - [${file.action.toUpperCase()}] ${file.path}`);
  }
  lines.push('');

  lines.push('### Brief:');
  lines.push(brief.slice(0, 500));
  lines.push('');

  lines.push('### Plan Content (first 2000 chars):');
  lines.push(plan.rawText.slice(0, 2000));

  return lines.join('\n');
}

/**
 * Map severity string to type
 */
function mapSeverity(severity: string): 'error' | 'warning' | 'suggestion' {
  if (severity === 'error') return 'error';
  if (severity === 'warning') return 'warning';
  return 'suggestion';
}
