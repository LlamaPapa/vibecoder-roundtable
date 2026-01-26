/**
 * Scope Checker (AI)
 *
 * Checks if the plan exceeds the scope of the original brief.
 * Detects overbuilding, scope creep, and unnecessary complexity.
 *
 * Uses the complexity budget to determine what's allowed.
 */

import { MicroAgent, MicroAgentIssue, ValidationContext } from '../types.js';
import { messageCompletionWithUsage } from '../../../providers/anthropic.js';
import { trackApiCall } from '../../costTracker.js';
import { COMPLEXITY_BUDGETS } from '../../../types/index.js';

const CHECKER_PROMPT = `You are a scope validator. Your job is to check if a plan exceeds the scope of the original brief.

RULES:
1. Compare the PLAN against the BRIEF - the plan should implement what was asked, not more
2. Check against the COMPLEXITY BUDGET constraints
3. Flag features/patterns that weren't requested
4. Flag unnecessary abstraction layers
5. Flag "nice-to-haves" that should be deferred
6. Be practical - minor additions for code quality are OK

SEVERITY GUIDE:
- "error": Plan includes major features not in brief, or violates "not allowed" constraints
- "warning": Plan includes minor additions or patterns that weren't requested
- "suggestion": Opportunities to simplify without changing functionality

OUTPUT FORMAT (JSON only):
{
  "issues": [
    {
      "severity": "error" | "warning" | "suggestion",
      "type": "scope-creep" | "overbuilding" | "unnecessary-complexity" | "budget-violation",
      "message": "what the issue is",
      "evidence": "specific part of plan that shows this",
      "fix": "how to fix it"
    }
  ],
  "scopeMatch": "full" | "partial" | "exceeds",
  "analysis": "brief explanation"
}`;

export const scopeChecker: MicroAgent = {
  name: 'scope-checker',
  description: 'Checks if plan exceeds brief scope or complexity budget',
  type: 'ai',

  async run(context: ValidationContext): Promise<MicroAgentIssue[]> {
    const { plan, brief, complexityBudget = 'mvp' } = context;

    // Get budget constraints
    const budgetConstraints = COMPLEXITY_BUDGETS[complexityBudget];

    // Build analysis prompt
    const analysisPrompt = buildAnalysisPrompt(plan, brief, budgetConstraints);

    try {
      const response = await messageCompletionWithUsage(
        CHECKER_PROMPT + '\n\nRespond with JSON only.',
        analysisPrompt,
        'opus-4.5'
      );

      // Track the API call
      trackApiCall(response, 'micro-agent/scope-checker');

      // Parse response
      const result = JSON.parse(response.content);

      // Convert to MicroAgentIssues
      const issues: MicroAgentIssue[] = [];

      if (result.issues && Array.isArray(result.issues)) {
        for (const issue of result.issues) {
          issues.push({
            agent: 'scope-checker',
            severity: mapSeverity(issue.severity),
            category: 'scope-creep',
            message: issue.message,
            fix: issue.fix,
            context: {
              type: issue.type,
              evidence: issue.evidence,
              scopeMatch: result.scopeMatch,
            },
          });
        }
      }

      // Add a summary issue if scope exceeds
      if (result.scopeMatch === 'exceeds' && issues.length === 0) {
        issues.push({
          agent: 'scope-checker',
          severity: 'warning',
          category: 'scope-creep',
          message: 'Plan may exceed the scope of the original brief',
          fix: 'Review the plan to ensure all items are necessary for the brief',
          context: { analysis: result.analysis },
        });
      }

      return issues;
    } catch (error) {
      console.error('scope-checker AI failed, using static fallback:', error);
      return staticScopeCheck(plan, brief, budgetConstraints);
    }
  },
};

/**
 * Build the analysis prompt
 */
function buildAnalysisPrompt(
  plan: ValidationContext['plan'],
  brief: string,
  budgetConstraints: typeof COMPLEXITY_BUDGETS['mvp']
): string {
  const lines: string[] = [];

  // Brief
  lines.push('## ORIGINAL BRIEF (what was requested):');
  lines.push('');
  lines.push(brief.slice(0, 2000)); // Truncate if too long
  lines.push('');

  // Budget constraints
  lines.push('## COMPLEXITY BUDGET:');
  lines.push(`Level: ${budgetConstraints.budget}`);
  lines.push(`Description: ${budgetConstraints.description}`);
  lines.push('');
  lines.push('ALLOWED:');
  budgetConstraints.allowed.forEach((a) => lines.push(`  ✓ ${a}`));
  lines.push('');
  lines.push('NOT ALLOWED:');
  budgetConstraints.notAllowed.forEach((n) => lines.push(`  ✗ ${n}`));
  lines.push('');

  // Plan summary
  lines.push('## PLAN TO VALIDATE:');
  lines.push('');
  lines.push(`Title: ${plan.title}`);
  lines.push(`Phases: ${plan.phases.length}`);
  lines.push(`Files: ${plan.files.length}`);
  lines.push('');

  // List all planned files
  lines.push('### Files to be created/modified:');
  for (const file of plan.files) {
    lines.push(`  - [${file.action.toUpperCase()}] ${file.path}`);
    if (file.description) {
      lines.push(`    ${file.description.slice(0, 100)}`);
    }
  }
  lines.push('');

  // List phase descriptions
  lines.push('### Phase Descriptions:');
  for (const phase of plan.phases) {
    lines.push(`\nPhase ${phase.number}: ${phase.name}`);
    if (phase.steps.length > 0) {
      phase.steps.slice(0, 5).forEach((s) => lines.push(`  - ${s.slice(0, 100)}`));
    }
  }
  lines.push('');

  // Instructions
  lines.push('### Your Task:');
  lines.push('1. Compare the plan against the brief - does it do MORE than requested?');
  lines.push('2. Check each file - is it necessary for the brief?');
  lines.push('3. Check against budget constraints - are "not allowed" items present?');
  lines.push('4. Identify any scope creep or overbuilding');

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

/**
 * Static fallback for scope checking
 */
function staticScopeCheck(
  plan: ValidationContext['plan'],
  brief: string,
  budgetConstraints: typeof COMPLEXITY_BUDGETS['mvp']
): MicroAgentIssue[] {
  const issues: MicroAgentIssue[] = [];
  const briefLower = brief.toLowerCase();

  // Check for common overbuilding patterns
  const overbuildingPatterns = [
    { pattern: /test/i, label: 'tests', allowed: budgetConstraints.allowed.some((a) => a.toLowerCase().includes('test')) },
    { pattern: /logging|logger/i, label: 'logging', allowed: budgetConstraints.allowed.some((a) => a.toLowerCase().includes('log')) },
    { pattern: /cache|caching/i, label: 'caching', allowed: !budgetConstraints.notAllowed.some((n) => n.toLowerCase().includes('cach')) },
    { pattern: /abstract|factory|singleton/i, label: 'design patterns', allowed: !budgetConstraints.notAllowed.some((n) => n.toLowerCase().includes('abstract')) },
    { pattern: /middleware/i, label: 'middleware', allowed: true },
  ];

  for (const { pattern, label, allowed } of overbuildingPatterns) {
    if (!allowed) {
      const matchingFiles = plan.files.filter((f) => pattern.test(f.path) || pattern.test(f.description));
      if (matchingFiles.length > 0 && !briefLower.includes(label)) {
        issues.push({
          agent: 'scope-checker',
          severity: 'warning',
          category: 'scope-creep',
          message: `Plan includes ${label} which may not be in scope for ${budgetConstraints.budget} budget`,
          fix: `Consider removing ${label} to stay within ${budgetConstraints.budget} scope`,
          context: {
            files: matchingFiles.map((f) => f.path),
            budgetLevel: budgetConstraints.budget,
          },
        });
      }
    }
  }

  // Check for too many files (might indicate overbuilding)
  if (plan.files.length > 15 && budgetConstraints.budget === 'mvp') {
    issues.push({
      agent: 'scope-checker',
      severity: 'suggestion',
      category: 'scope-creep',
      message: `Plan has ${plan.files.length} files which seems high for MVP scope`,
      fix: 'Consider if all files are truly necessary for the minimal viable implementation',
      context: { fileCount: plan.files.length },
    });
  }

  // Check for too many phases
  if (plan.phases.length > 4 && budgetConstraints.budget === 'mvp') {
    issues.push({
      agent: 'scope-checker',
      severity: 'suggestion',
      category: 'scope-creep',
      message: `Plan has ${plan.phases.length} phases which might indicate overbuilding for MVP`,
      fix: 'Consider consolidating phases or deferring some work',
      context: { phaseCount: plan.phases.length },
    });
  }

  return issues;
}
