/**
 * Micro-Agent Runner
 *
 * Orchestrates all micro-agents in parallel, collects results,
 * and produces a unified validation report.
 */

import {
  MicroAgent,
  MicroAgentIssue,
  ValidationContext,
  ValidationResult,
  ValidationSummary,
  AgentResult,
} from './types.js';
import { parsePlan } from './planParser.js';
import { CodebaseAnalysis } from '../codebaseAnalyzer.js';

// Registry of all available micro-agents
const agentRegistry: MicroAgent[] = [];

/**
 * Register a micro-agent
 */
export function registerAgent(agent: MicroAgent): void {
  // Check for duplicate names
  if (agentRegistry.some((a) => a.name === agent.name)) {
    console.warn(`Agent "${agent.name}" already registered, skipping duplicate`);
    return;
  }
  agentRegistry.push(agent);
  console.log(`Registered micro-agent: ${agent.name} (${agent.type})`);
}

/**
 * Get all registered agents
 */
export function getRegisteredAgents(): MicroAgent[] {
  return [...agentRegistry];
}

/**
 * Run all registered micro-agents against a plan
 */
export async function runValidation(
  planText: string,
  brief: string,
  codebase: CodebaseAnalysis,
  projectRoot: string,
  options: {
    complexityBudget?: 'mvp' | 'standard' | 'production';
    agents?: string[]; // Optional: only run these agents
    timeout?: number;  // Timeout per agent in ms
  } = {}
): Promise<ValidationResult> {
  const startTime = Date.now();
  const { complexityBudget = 'mvp', agents: agentFilter, timeout = 10000 } = options;

  // Parse the plan
  const plan = parsePlan(planText);

  // Build validation context
  const context: ValidationContext = {
    plan,
    brief,
    codebase,
    projectRoot,
    complexityBudget,
  };

  // Filter agents if specified
  let agentsToRun = agentRegistry;
  if (agentFilter && agentFilter.length > 0) {
    agentsToRun = agentRegistry.filter((a) => agentFilter.includes(a.name));
  }

  if (agentsToRun.length === 0) {
    return {
      passed: true,
      issues: [],
      summary: {
        totalIssues: 0,
        errors: 0,
        warnings: 0,
        suggestions: 0,
        passedAgents: [],
        failedAgents: [],
      },
      agentResults: [],
      validatedAt: new Date().toISOString(),
    };
  }

  // Run all agents in parallel with timeout
  const agentPromises = agentsToRun.map((agent) =>
    runAgentWithTimeout(agent, context, timeout)
  );

  const results = await Promise.all(agentPromises);

  // Aggregate results
  const allIssues: MicroAgentIssue[] = [];
  const agentResults: AgentResult[] = [];
  const passedAgents: string[] = [];
  const failedAgents: string[] = [];

  results.forEach((result) => {
    agentResults.push(result);
    allIssues.push(...result.issues);

    if (result.passed && !result.error) {
      passedAgents.push(result.agent);
    } else {
      failedAgents.push(result.agent);
    }
  });

  // Sort issues by severity (errors first)
  allIssues.sort((a, b) => {
    const severityOrder = { error: 0, warning: 1, suggestion: 2 };
    return severityOrder[a.severity] - severityOrder[b.severity];
  });

  // Calculate summary
  const summary: ValidationSummary = {
    totalIssues: allIssues.length,
    errors: allIssues.filter((i) => i.severity === 'error').length,
    warnings: allIssues.filter((i) => i.severity === 'warning').length,
    suggestions: allIssues.filter((i) => i.severity === 'suggestion').length,
    passedAgents,
    failedAgents,
  };

  // Passed = no errors (warnings are OK)
  const passed = summary.errors === 0;

  console.log(
    `Validation complete: ${passed ? 'PASSED' : 'FAILED'} ` +
    `(${summary.errors} errors, ${summary.warnings} warnings, ${summary.suggestions} suggestions) ` +
    `in ${Date.now() - startTime}ms`
  );

  return {
    passed,
    issues: allIssues,
    summary,
    agentResults,
    validatedAt: new Date().toISOString(),
  };
}

/**
 * Run a single agent with timeout protection
 */
async function runAgentWithTimeout(
  agent: MicroAgent,
  context: ValidationContext,
  timeout: number
): Promise<AgentResult & { issues: MicroAgentIssue[] }> {
  const startTime = Date.now();

  try {
    // Create timeout promise
    const timeoutPromise = new Promise<never>((_, reject) => {
      setTimeout(() => reject(new Error(`Agent timeout after ${timeout}ms`)), timeout);
    });

    // Race agent vs timeout
    const issues = await Promise.race([agent.run(context), timeoutPromise]);

    const durationMs = Date.now() - startTime;
    const hasErrors = issues.some((i) => i.severity === 'error');

    return {
      agent: agent.name,
      type: agent.type,
      passed: !hasErrors,
      issueCount: issues.length,
      durationMs,
      issues,
    };
  } catch (error) {
    const durationMs = Date.now() - startTime;
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';

    console.error(`Agent "${agent.name}" failed: ${errorMessage}`);

    return {
      agent: agent.name,
      type: agent.type,
      passed: false,
      issueCount: 0,
      durationMs,
      error: errorMessage,
      issues: [],
    };
  }
}

/**
 * Format validation result for display
 */
export function formatValidationResult(result: ValidationResult): string {
  const lines: string[] = [];

  // Header
  if (result.passed) {
    lines.push('✅ VALIDATION PASSED');
  } else {
    lines.push('❌ VALIDATION FAILED');
  }
  lines.push('');

  // Summary
  lines.push(`Summary: ${result.summary.errors} errors, ${result.summary.warnings} warnings, ${result.summary.suggestions} suggestions`);
  lines.push('');

  // Issues by severity
  if (result.issues.length > 0) {
    lines.push('Issues:');
    lines.push('');

    // Errors first
    const errors = result.issues.filter((i) => i.severity === 'error');
    if (errors.length > 0) {
      lines.push('ERRORS:');
      errors.forEach((issue) => {
        lines.push(`  ❌ [${issue.agent}] ${issue.message}`);
        if (issue.file) lines.push(`     File: ${issue.file}`);
        if (issue.fix) lines.push(`     Fix: ${issue.fix}`);
      });
      lines.push('');
    }

    // Warnings
    const warnings = result.issues.filter((i) => i.severity === 'warning');
    if (warnings.length > 0) {
      lines.push('WARNINGS:');
      warnings.forEach((issue) => {
        lines.push(`  ⚠️  [${issue.agent}] ${issue.message}`);
        if (issue.file) lines.push(`     File: ${issue.file}`);
        if (issue.fix) lines.push(`     Fix: ${issue.fix}`);
      });
      lines.push('');
    }

    // Suggestions
    const suggestions = result.issues.filter((i) => i.severity === 'suggestion');
    if (suggestions.length > 0) {
      lines.push('SUGGESTIONS:');
      suggestions.forEach((issue) => {
        lines.push(`  💡 [${issue.agent}] ${issue.message}`);
        if (issue.fix) lines.push(`     Suggestion: ${issue.fix}`);
      });
      lines.push('');
    }
  }

  // Agent breakdown
  lines.push('Agent Results:');
  result.agentResults.forEach((ar) => {
    const status = ar.error ? '💥' : ar.passed ? '✅' : '❌';
    const timing = `${ar.durationMs}ms`;
    const issues = ar.issueCount > 0 ? ` (${ar.issueCount} issues)` : '';
    const error = ar.error ? ` - ERROR: ${ar.error}` : '';
    lines.push(`  ${status} ${ar.agent} [${ar.type}] - ${timing}${issues}${error}`);
  });

  return lines.join('\n');
}

/**
 * Get issues grouped by category
 */
export function groupIssuesByCategory(
  issues: MicroAgentIssue[]
): Record<string, MicroAgentIssue[]> {
  const grouped: Record<string, MicroAgentIssue[]> = {};

  issues.forEach((issue) => {
    if (!grouped[issue.category]) {
      grouped[issue.category] = [];
    }
    grouped[issue.category].push(issue);
  });

  return grouped;
}

/**
 * Get issues grouped by file
 */
export function groupIssuesByFile(
  issues: MicroAgentIssue[]
): Record<string, MicroAgentIssue[]> {
  const grouped: Record<string, MicroAgentIssue[]> = {};

  issues.forEach((issue) => {
    const file = issue.file || '_general';
    if (!grouped[file]) {
      grouped[file] = [];
    }
    grouped[file].push(issue);
  });

  return grouped;
}
