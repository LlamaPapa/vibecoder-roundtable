/**
 * Plan Validator Service
 *
 * Validates a PLAN.md against codebase analysis to detect:
 * - Drift risks (plan doesn't match codebase reality)
 * - Overbuilding (plan exceeds complexity budget)
 * - Naming issues (plan uses wrong conventions)
 * - Existence conflicts (plan creates things that already exist)
 *
 * This replaces manual ChatGPT validation with automated checks.
 */

import { messageCompletionWithUsage } from '../providers/anthropic.js';
import { trackApiCall } from './costTracker.js';
import { getRoleModel } from '../config/models.js';
import { CodebaseAnalysis, formatAnalysisForPrompt } from './codebaseAnalyzer.js';
import {
  PlanValidationResult,
  ValidationIssue,
  ComplexityBudget,
  COMPLEXITY_BUDGETS,
} from '../types/index.js';

const VALIDATOR_SYSTEM = `ROLE: PLAN VALIDATOR

GOAL:
Compare a PLAN.md against actual codebase analysis and complexity budget.
Identify issues BEFORE the plan is executed.

YOUR TASK:
1) Check for DRIFT RISKS: Does the plan match codebase reality?
   - Wrong file paths or folder structure
   - Creating files that should go elsewhere
   - Missing integration with existing code

2) Check for OVERBUILDING: Does the plan exceed the complexity budget?
   - Features not in the "allowed" list
   - Patterns in the "not allowed" list
   - Unnecessary abstractions

3) Check for NAMING ISSUES: Does the plan follow conventions?
   - File naming (kebab-case, camelCase, etc.)
   - Component naming
   - Function naming

4) Check for EXISTENCE CONFLICTS: Does the plan recreate existing things?
   - Services that already exist
   - Components that already exist
   - Utilities that already exist

OUTPUT FORMAT (JSON only):
{
  "valid": true/false,
  "issues": [
    {
      "type": "drift|overbuilding|naming|existence|convention",
      "severity": "error|warning|info",
      "message": "Description of the issue",
      "suggestion": "How to fix it",
      "lineReference": "Optional reference to plan step"
    }
  ],
  "driftRisks": ["risk 1", "risk 2"],
  "overbuildingWarnings": ["warning 1"],
  "namingIssues": ["issue 1"],
  "existenceConflicts": ["conflict 1"],
  "suggestions": ["suggestion 1", "suggestion 2"]
}

RULES:
- Be specific. Reference actual file names from the codebase analysis.
- Severity "error" = must fix before proceeding
- Severity "warning" = should fix, but can proceed
- Severity "info" = nice to know, optional fix
- Focus on issues that will cause REAL problems during execution.
- Don't flag theoretical issues - only practical ones.`;

/**
 * Validate a plan against codebase analysis
 */
export async function validatePlan(
  planText: string,
  codebaseAnalysis: CodebaseAnalysis,
  complexityBudget: ComplexityBudget = 'mvp'
): Promise<PlanValidationResult> {
  const budgetConstraints = COMPLEXITY_BUDGETS[complexityBudget];
  const codebaseContext = formatAnalysisForPrompt(codebaseAnalysis);

  const userPrompt = `## PLAN TO VALIDATE

${planText}

---

## CODEBASE ANALYSIS (ground truth)

${codebaseContext}

---

## COMPLEXITY BUDGET: ${complexityBudget.toUpperCase()}

${budgetConstraints.description}

### Allowed:
${budgetConstraints.allowed.map(a => `- ${a}`).join('\n')}

### NOT Allowed:
${budgetConstraints.notAllowed.map(n => `- ${n}`).join('\n')}

---

Validate this plan and output JSON.`;

  try {
    const model = getRoleModel('fastCheck'); // Use cheap model for validation
    const apiResult = await messageCompletionWithUsage(VALIDATOR_SYSTEM, userPrompt, model);
    trackApiCall(apiResult, '/api/roundtable/validate-plan');

    const response = apiResult.content;

    // Parse JSON response
    let parsed;
    try {
      const jsonMatch = response.match(/\{[\s\S]*\}/);
      parsed = JSON.parse(jsonMatch ? jsonMatch[0] : response);
    } catch {
      // Fallback if parsing fails
      return {
        valid: false,
        issues: [{
          type: 'convention',
          severity: 'warning',
          message: 'Could not parse validation response',
        }],
        driftRisks: [],
        overbuildingWarnings: [],
        namingIssues: [],
        existenceConflicts: [],
        suggestions: ['Re-run validation'],
        validatedAt: new Date().toISOString(),
      };
    }

    return {
      valid: parsed.valid ?? false,
      issues: (parsed.issues || []).map((i: Partial<ValidationIssue>) => ({
        type: i.type || 'convention',
        severity: i.severity || 'warning',
        message: i.message || 'Unknown issue',
        suggestion: i.suggestion,
        lineReference: i.lineReference,
      })),
      driftRisks: parsed.driftRisks || [],
      overbuildingWarnings: parsed.overbuildingWarnings || [],
      namingIssues: parsed.namingIssues || [],
      existenceConflicts: parsed.existenceConflicts || [],
      suggestions: parsed.suggestions || [],
      validatedAt: new Date().toISOString(),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    return {
      valid: false,
      issues: [{
        type: 'convention',
        severity: 'error',
        message: `Validation failed: ${message}`,
      }],
      driftRisks: [],
      overbuildingWarnings: [],
      namingIssues: [],
      existenceConflicts: [],
      suggestions: [],
      validatedAt: new Date().toISOString(),
    };
  }
}

/**
 * Quick validation without LLM - just pattern matching
 * Use this for fast, cheap checks
 */
export function quickValidatePlan(
  planText: string,
  codebaseAnalysis: CodebaseAnalysis,
  complexityBudget: ComplexityBudget = 'mvp'
): PlanValidationResult {
  const issues: ValidationIssue[] = [];
  const budgetConstraints = COMPLEXITY_BUDGETS[complexityBudget];
  const planLower = planText.toLowerCase();

  // Check for overbuilding patterns
  const overbuildingPatterns = [
    { pattern: /dependency injection/i, msg: 'Dependency injection detected' },
    { pattern: /abstract class/i, msg: 'Abstract class detected' },
    { pattern: /factory pattern/i, msg: 'Factory pattern detected' },
    { pattern: /logging framework/i, msg: 'Logging framework suggested' },
    { pattern: /winston|bunyan|pino/i, msg: 'External logging library suggested' },
    { pattern: /feature flag/i, msg: 'Feature flags suggested' },
    { pattern: /comprehensive test/i, msg: 'Comprehensive testing suggested' },
    { pattern: /100% coverage/i, msg: 'Full test coverage suggested' },
  ];

  if (complexityBudget === 'mvp') {
    for (const { pattern, msg } of overbuildingPatterns) {
      if (pattern.test(planText)) {
        issues.push({
          type: 'overbuilding',
          severity: 'warning',
          message: `${msg} - exceeds MVP budget`,
          suggestion: 'Remove or simplify for MVP',
        });
      }
    }
  }

  // Check for naming convention violations
  const { namingPatterns } = codebaseAnalysis;

  // Look for file creation mentions
  const createFileMatches = planText.match(/create\s+([a-zA-Z0-9_\-/.]+\.(ts|tsx|js|jsx))/gi) || [];
  for (const match of createFileMatches) {
    const fileName = match.replace(/create\s+/i, '').split('/').pop() || '';
    const baseName = fileName.replace(/\.(ts|tsx|js|jsx)$/, '');

    if (namingPatterns.files === 'kebab-case' && !baseName.includes('-') && baseName.length > 10) {
      issues.push({
        type: 'naming',
        severity: 'warning',
        message: `File "${fileName}" may not follow kebab-case convention`,
        suggestion: `Consider: ${toKebabCase(baseName)}.ts`,
      });
    }
  }

  // Check for existence conflicts
  for (const service of codebaseAnalysis.existingServices) {
    const serviceLower = service.toLowerCase();
    if (planLower.includes(`create ${serviceLower}`) || planLower.includes(`new ${serviceLower}`)) {
      issues.push({
        type: 'existence',
        severity: 'error',
        message: `Plan may recreate existing service: ${service}`,
        suggestion: `Use or extend existing ${service} instead of creating new`,
      });
    }
  }

  for (const component of codebaseAnalysis.existingComponents) {
    const componentLower = component.toLowerCase();
    if (planLower.includes(`create ${componentLower}`) || planLower.includes(`new ${componentLower} component`)) {
      issues.push({
        type: 'existence',
        severity: 'warning',
        message: `Plan may recreate existing component: ${component}`,
        suggestion: `Check if ${component} can be reused`,
      });
    }
  }

  // Aggregate results
  const driftRisks = issues.filter(i => i.type === 'drift').map(i => i.message);
  const overbuildingWarnings = issues.filter(i => i.type === 'overbuilding').map(i => i.message);
  const namingIssues = issues.filter(i => i.type === 'naming').map(i => i.message);
  const existenceConflicts = issues.filter(i => i.type === 'existence').map(i => i.message);

  const hasErrors = issues.some(i => i.severity === 'error');

  return {
    valid: !hasErrors,
    issues,
    driftRisks,
    overbuildingWarnings,
    namingIssues,
    existenceConflicts,
    suggestions: issues.filter(i => i.suggestion).map(i => i.suggestion!),
    validatedAt: new Date().toISOString(),
  };
}

function toKebabCase(str: string): string {
  return str
    .replace(/([a-z])([A-Z])/g, '$1-$2')
    .replace(/[\s_]+/g, '-')
    .toLowerCase();
}

/**
 * Format validation result for display
 */
export function formatValidationForDisplay(result: PlanValidationResult): string {
  let output = `## Plan Validation Results\n\n`;
  output += `**Status:** ${result.valid ? '✅ Valid' : '❌ Issues Found'}\n`;
  output += `**Validated:** ${result.validatedAt}\n\n`;

  if (result.issues.length > 0) {
    output += `### Issues (${result.issues.length})\n\n`;
    for (const issue of result.issues) {
      const icon = issue.severity === 'error' ? '🔴' : issue.severity === 'warning' ? '🟡' : '🔵';
      output += `${icon} **${issue.type.toUpperCase()}**: ${issue.message}\n`;
      if (issue.suggestion) {
        output += `   → ${issue.suggestion}\n`;
      }
      output += '\n';
    }
  }

  if (result.suggestions.length > 0) {
    output += `### Suggestions\n\n`;
    for (const suggestion of result.suggestions) {
      output += `- ${suggestion}\n`;
    }
  }

  return output;
}
