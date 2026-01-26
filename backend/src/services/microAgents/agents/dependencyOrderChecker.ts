/**
 * Dependency Order Checker (AI)
 *
 * Checks if the execution order in the plan makes sense.
 * Detects when a file is created before its dependencies.
 *
 * Uses AI to understand implicit dependencies that might not be obvious
 * from static analysis alone.
 */

import { MicroAgent, MicroAgentIssue, ValidationContext } from '../types.js';
import { messageCompletionWithUsage } from '../../../providers/anthropic.js';
import { trackApiCall } from '../../costTracker.js';

const CHECKER_PROMPT = `You are a dependency order validator. Your job is to check if a plan's execution order makes sense.

RULES:
1. Files that IMPORT from other files must be created AFTER those files
2. Type definitions should be created before files that use them
3. Utility/helper files should be created before files that use them
4. Service files should be created before route files that use them
5. Base components should be created before composite components

OUTPUT FORMAT (JSON only):
{
  "issues": [
    {
      "severity": "error" | "warning",
      "file": "the file with wrong order",
      "dependsOn": "the file it depends on",
      "filePhase": 1,
      "dependencyPhase": 2,
      "message": "human readable explanation",
      "fix": "suggested fix"
    }
  ],
  "analysis": "brief explanation of the dependency graph"
}

If no issues found, return:
{
  "issues": [],
  "analysis": "All dependencies are correctly ordered"
}`;

export const dependencyOrderChecker: MicroAgent = {
  name: 'dependency-order-checker',
  description: 'Checks if execution order respects dependencies',
  type: 'ai',

  async run(context: ValidationContext): Promise<MicroAgentIssue[]> {
    const { plan, codebase } = context;

    // Build a summary for the AI
    const planSummary = buildPlanSummary(plan, codebase);

    try {
      const response = await messageCompletionWithUsage(
        CHECKER_PROMPT + '\n\nRespond with JSON only.',
        planSummary,
        'opus-4.5'
      );

      // Track the API call
      trackApiCall(response, 'micro-agent/dependency-order');

      // Parse response
      const result = JSON.parse(response.content);

      // Convert to MicroAgentIssues
      const issues: MicroAgentIssue[] = [];

      if (result.issues && Array.isArray(result.issues)) {
        for (const issue of result.issues) {
          issues.push({
            agent: 'dependency-order-checker',
            severity: issue.severity === 'error' ? 'error' : 'warning',
            category: 'dependency-order',
            message: issue.message || `"${issue.file}" depends on "${issue.dependsOn}" but is created first`,
            file: issue.file,
            phase: issue.filePhase,
            fix: issue.fix || `Move "${issue.dependsOn}" to phase ${issue.filePhase - 1} or earlier`,
            context: {
              dependsOn: issue.dependsOn,
              filePhase: issue.filePhase,
              dependencyPhase: issue.dependencyPhase,
            },
          });
        }
      }

      return issues;
    } catch (error) {
      // If AI fails, fall back to static analysis
      console.error('dependency-order-checker AI failed, using static fallback:', error);
      return staticDependencyCheck(plan);
    }
  },
};

/**
 * Build a summary of the plan for AI analysis
 */
function buildPlanSummary(
  plan: ValidationContext['plan'],
  codebase: ValidationContext['codebase']
): string {
  const lines: string[] = [];

  lines.push('## PLAN TO ANALYZE');
  lines.push('');
  lines.push(`Title: ${plan.title}`);
  lines.push('');

  // List phases with files
  lines.push('### Phases and Files:');
  for (const phase of plan.phases) {
    lines.push(`\nPhase ${phase.number}: ${phase.name}`);
    const phaseFiles = plan.files.filter((f) => f.phase === phase.number);
    for (const file of phaseFiles) {
      lines.push(`  - [${file.action.toUpperCase()}] ${file.path}`);
    }
  }

  // List explicit dependencies
  if (plan.dependencies.length > 0) {
    lines.push('\n### Detected Dependencies:');
    for (const dep of plan.dependencies) {
      lines.push(`  - ${dep.file} (phase ${dep.phase}) depends on:`);
      for (const d of dep.dependsOn) {
        const depFile = plan.files.find((f) => f.path === d);
        const depPhase = depFile?.phase || '?';
        lines.push(`      → ${d} (phase ${depPhase})`);
      }
    }
  }

  // Add existing codebase context
  lines.push('\n### Existing Codebase:');
  lines.push(`  - Services: ${codebase.existingServices.slice(0, 10).join(', ') || 'none'}`);
  lines.push(`  - Components: ${codebase.existingComponents.slice(0, 10).join(', ') || 'none'}`);
  lines.push(`  - Utils: ${codebase.existingUtils.slice(0, 10).join(', ') || 'none'}`);

  lines.push('\n### Your Task:');
  lines.push('Check if any file is scheduled to be created BEFORE its dependencies.');
  lines.push('Focus on: imports, type usage, service dependencies, component composition.');

  return lines.join('\n');
}

/**
 * Static fallback for dependency checking
 */
function staticDependencyCheck(plan: ValidationContext['plan']): MicroAgentIssue[] {
  const issues: MicroAgentIssue[] = [];

  for (const dep of plan.dependencies) {
    for (const dependsOn of dep.dependsOn) {
      const depFile = plan.files.find((f) => f.path === dependsOn);

      // If dependency is being created in a later phase, that's wrong
      if (depFile && depFile.action === 'create' && depFile.phase > dep.phase) {
        issues.push({
          agent: 'dependency-order-checker',
          severity: 'error',
          category: 'dependency-order',
          message: `"${dep.file}" (phase ${dep.phase}) depends on "${dependsOn}" which is created later (phase ${depFile.phase})`,
          file: dep.file,
          phase: dep.phase,
          fix: `Move "${dependsOn}" to phase ${dep.phase} or earlier`,
          context: {
            dependsOn,
            filePhase: dep.phase,
            dependencyPhase: depFile.phase,
          },
        });
      }

      // If dependency is in the same phase, warn about order
      if (depFile && depFile.action === 'create' && depFile.phase === dep.phase) {
        issues.push({
          agent: 'dependency-order-checker',
          severity: 'warning',
          category: 'dependency-order',
          message: `"${dep.file}" and "${dependsOn}" are both in phase ${dep.phase} - ensure correct creation order`,
          file: dep.file,
          phase: dep.phase,
          fix: `Move "${dependsOn}" to an earlier phase, or explicitly order within the phase`,
          context: {
            dependsOn,
            samePhase: true,
          },
        });
      }
    }
  }

  return issues;
}
