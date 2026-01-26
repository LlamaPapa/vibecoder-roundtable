/**
 * Micro-Agents API Routes
 *
 * Endpoints for running the micro-agent validation pipeline.
 */

import { Router, Request, Response } from 'express';
import {
  runValidation,
  getRegisteredAgents,
  formatValidationResult,
  groupIssuesByCategory,
  groupIssuesByFile,
  ValidationResult,
  FixRequest,
  FixResult,
} from '../services/microAgents/index.js';
import { analyzeCodebase } from '../services/codebaseAnalyzer.js';
import { messageCompletionWithUsage } from '../providers/anthropic.js';
import { trackApiCall } from '../services/costTracker.js';

const router = Router();

/**
 * GET /api/micro-agents/status
 * Get status of all registered micro-agents
 */
router.get('/status', (_req: Request, res: Response) => {
  const agents = getRegisteredAgents();

  res.json({
    status: 'ready',
    agentCount: agents.length,
    agents: agents.map((a) => ({
      name: a.name,
      description: a.description,
      type: a.type,
    })),
  });
});

/**
 * POST /api/micro-agents/validate
 * Run all micro-agents against a plan
 *
 * Body:
 * - planText: string (the PLAN.md content)
 * - brief: string (the original brief)
 * - projectRoot: string (path to project)
 * - complexityBudget?: 'mvp' | 'standard' | 'production'
 * - agents?: string[] (optional: only run these agents)
 */
router.post('/validate', async (req: Request, res: Response) => {
  const {
    planText,
    brief,
    projectRoot,
    complexityBudget = 'mvp',
    agents,
  } = req.body;

  // Validate required fields
  if (!planText || !brief || !projectRoot) {
    res.status(400).json({
      error: 'Missing required fields: planText, brief, projectRoot',
    });
    return;
  }

  try {
    // Get codebase analysis
    console.log(`[micro-agents] Analyzing codebase at ${projectRoot}...`);
    const codebase = await analyzeCodebase(projectRoot);

    // Run validation
    console.log('[micro-agents] Running validation pipeline...');
    const result = await runValidation(planText, brief, codebase, projectRoot, {
      complexityBudget,
      agents,
    });

    // Return structured result
    res.json({
      success: true,
      result,
      formatted: formatValidationResult(result),
      byCategory: groupIssuesByCategory(result.issues),
      byFile: groupIssuesByFile(result.issues),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error('[micro-agents] Validation failed:', message);
    res.status(500).json({
      error: `Validation failed: ${message}`,
    });
  }
});

/**
 * POST /api/micro-agents/validate-quick
 * Run only static (non-AI) micro-agents for fast validation
 */
router.post('/validate-quick', async (req: Request, res: Response) => {
  const { planText, brief, projectRoot } = req.body;

  if (!planText || !brief || !projectRoot) {
    res.status(400).json({
      error: 'Missing required fields: planText, brief, projectRoot',
    });
    return;
  }

  try {
    const codebase = await analyzeCodebase(projectRoot);

    // Only run static agents
    const staticAgents = getRegisteredAgents()
      .filter((a) => a.type === 'static')
      .map((a) => a.name);

    const result = await runValidation(planText, brief, codebase, projectRoot, {
      agents: staticAgents,
    });

    res.json({
      success: true,
      result,
      formatted: formatValidationResult(result),
      mode: 'quick',
      agentsRun: staticAgents,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({
      error: `Quick validation failed: ${message}`,
    });
  }
});

/**
 * POST /api/micro-agents/fix
 * Generate a fixed plan based on validation issues
 *
 * Body:
 * - planText: string (original plan)
 * - issues: MicroAgentIssue[] (issues to fix)
 * - brief: string (original brief for context)
 */
router.post('/fix', async (req: Request, res: Response) => {
  const { planText, issues, brief } = req.body as FixRequest;

  if (!planText || !issues || !brief) {
    res.status(400).json({
      error: 'Missing required fields: planText, issues, brief',
    });
    return;
  }

  if (issues.length === 0) {
    res.json({
      success: true,
      result: {
        fixedPlan: planText,
        changesApplied: [],
        issuesAddressed: 0,
        fixedAt: new Date().toISOString(),
      } as FixResult,
      message: 'No issues to fix',
    });
    return;
  }

  try {
    // Build fix prompt
    const fixPrompt = buildFixPrompt(planText, issues, brief);

    const response = await messageCompletionWithUsage(
      FIX_SYSTEM_PROMPT,
      fixPrompt,
      'opus-4.5'
    );

    // Track the API call
    trackApiCall(response, 'micro-agent/fix');

    // Extract the fixed plan from response
    const fixedPlan = extractPlanFromResponse(response.content);
    const changesApplied = extractChangesFromResponse(response.content);

    const result: FixResult = {
      fixedPlan,
      changesApplied,
      issuesAddressed: issues.length,
      fixedAt: new Date().toISOString(),
    };

    res.json({
      success: true,
      result,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({
      error: `Fix failed: ${message}`,
    });
  }
});

/**
 * POST /api/micro-agents/validate-and-fix
 * Combined endpoint: validate, then auto-fix if issues found
 */
router.post('/validate-and-fix', async (req: Request, res: Response) => {
  const {
    planText,
    brief,
    projectRoot,
    complexityBudget = 'mvp',
    autoFix = true,
  } = req.body;

  if (!planText || !brief || !projectRoot) {
    res.status(400).json({
      error: 'Missing required fields: planText, brief, projectRoot',
    });
    return;
  }

  try {
    // Step 1: Validate
    const codebase = await analyzeCodebase(projectRoot);
    const validationResult = await runValidation(
      planText,
      brief,
      codebase,
      projectRoot,
      { complexityBudget }
    );

    // If passed or no auto-fix, return validation result
    if (validationResult.passed || !autoFix) {
      res.json({
        success: true,
        validation: validationResult,
        fixed: false,
        finalPlan: planText,
      });
      return;
    }

    // Step 2: Fix errors (not warnings/suggestions)
    const errorsToFix = validationResult.issues.filter(
      (i) => i.severity === 'error'
    );

    if (errorsToFix.length === 0) {
      // No errors, just warnings - return as-is
      res.json({
        success: true,
        validation: validationResult,
        fixed: false,
        finalPlan: planText,
        message: 'No errors to fix (warnings only)',
      });
      return;
    }

    // Generate fix
    const fixPrompt = buildFixPrompt(planText, errorsToFix, brief);
    const response = await messageCompletionWithUsage(
      FIX_SYSTEM_PROMPT,
      fixPrompt,
      'opus-4.5'
    );

    trackApiCall(response, 'micro-agent/validate-and-fix');

    const fixedPlan = extractPlanFromResponse(response.content);

    // Step 3: Re-validate the fixed plan
    const revalidationResult = await runValidation(
      fixedPlan,
      brief,
      codebase,
      projectRoot,
      { complexityBudget }
    );

    res.json({
      success: true,
      validation: validationResult,
      fixed: true,
      fixedValidation: revalidationResult,
      finalPlan: fixedPlan,
      changesApplied: extractChangesFromResponse(response.content),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({
      error: `Validate and fix failed: ${message}`,
    });
  }
});

// =============================================================================
// HELPER FUNCTIONS
// =============================================================================

const FIX_SYSTEM_PROMPT = `You are a plan fixer. Your job is to fix issues in an implementation plan.

RULES:
1. Fix all listed issues
2. Keep changes minimal - only fix what's reported
3. Maintain the original plan structure and format
4. Don't add new features or scope
5. Output the complete fixed plan

OUTPUT FORMAT:
## CHANGES MADE
- List each change you made

## FIXED PLAN
[The complete fixed plan, ready to use]`;

function buildFixPrompt(
  planText: string,
  issues: ValidationResult['issues'],
  brief: string
): string {
  const lines: string[] = [];

  lines.push('## ORIGINAL BRIEF');
  lines.push(brief.slice(0, 1000));
  lines.push('');

  lines.push('## ISSUES TO FIX');
  issues.forEach((issue, i) => {
    lines.push(`${i + 1}. [${issue.severity.toUpperCase()}] ${issue.message}`);
    if (issue.file) lines.push(`   File: ${issue.file}`);
    if (issue.fix) lines.push(`   Suggested fix: ${issue.fix}`);
  });
  lines.push('');

  lines.push('## ORIGINAL PLAN');
  lines.push(planText);
  lines.push('');

  lines.push('## YOUR TASK');
  lines.push('Fix all the issues listed above and output the complete fixed plan.');

  return lines.join('\n');
}

function extractPlanFromResponse(response: string): string {
  // Try to extract from ## FIXED PLAN section
  const fixedPlanMatch = response.match(/## FIXED PLAN\s*([\s\S]*?)(?=##|$)/i);
  if (fixedPlanMatch) {
    return fixedPlanMatch[1].trim();
  }

  // Try to extract from PLAN.md marker
  const planMdMatch = response.match(/## PLAN\.md\s*([\s\S]*?)(?=##|$)/i);
  if (planMdMatch) {
    return planMdMatch[1].trim();
  }

  // Fallback: return everything after "CHANGES MADE" section
  const afterChanges = response.split(/## CHANGES MADE[\s\S]*?\n\n/i);
  if (afterChanges.length > 1) {
    return afterChanges[1].trim();
  }

  // Last resort: return the whole response
  return response;
}

function extractChangesFromResponse(response: string): string[] {
  const changes: string[] = [];

  // Try to extract from ## CHANGES MADE section
  const changesMatch = response.match(/## CHANGES MADE\s*([\s\S]*?)(?=##|$)/i);
  if (changesMatch) {
    const changeLines = changesMatch[1].split('\n');
    for (const line of changeLines) {
      const trimmed = line.trim();
      if (trimmed.startsWith('-') || trimmed.match(/^\d+\./)) {
        changes.push(trimmed.replace(/^[-\d.]\s*/, ''));
      }
    }
  }

  return changes;
}

export default router;
