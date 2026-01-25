import { Router, Request, Response } from 'express';
import { chatCompletionWithUsage } from '../providers/openai.js';
import { messageCompletionWithUsage } from '../providers/anthropic.js';
import { trackApiCall } from '../services/costTracker.js';
import { getRoleModel, getModelDisplayName } from '../config/models.js';
import { requireConfirmedIntent } from '../middleware/requireConfirmedIntent.js';
import { enforceTokenHardCap } from '../middleware/enforceTokenHardCap.js';
import { Snapshot, RoundtableResult, RoundtableReview, SynthesisResult, FastCheckResult, RefinementEntry, FollowUpResponse, ModeratorQuestion, BriefOption, FastCheckQuestion, RefineMode, RefineDiff, AlignClarifyingQuestion, AlignResult, AlignmentData, ComplexityBudget, COMPLEXITY_BUDGETS, PlanValidationResult } from '../types/index.js';
import { analyzeCodebase, formatAnalysisForPrompt, CodebaseAnalysis, clearCache, getCacheStats } from '../services/codebaseAnalyzer.js';
import { validatePlan, quickValidatePlan, formatValidationForDisplay } from '../services/planValidator.js';

const router = Router();

// Apply token hard cap to ALL routes in this file (all call LLM providers)
router.use(enforceTokenHardCap);

// Brief Builder system prompt - generates A/B/C options
const BRIEF_BUILDER_SYSTEM = `ROLE: BRIEF BUILDER

GOAL:
Generate exactly 3 brief options for a user who doesn't know what to write. Each option represents a different scope/approach.

OUTPUT FORMAT (JSON only):
{
  "options": [
    {
      "id": "A",
      "label": "MVP",
      "goal": "One sentence describing the minimal viable outcome",
      "mustHave": ["3-5 essential items"],
      "mustNot": ["2-3 explicit exclusions"],
      "doneLooksLike": "One sentence describing completion criteria",
      "unblocks": "Optional: what this enables if completed"
    },
    {
      "id": "B",
      "label": "Balanced",
      "goal": "...",
      "mustHave": ["..."],
      "mustNot": ["..."],
      "doneLooksLike": "...",
      "unblocks": "..."
    },
    {
      "id": "C",
      "label": "Hardened",
      "goal": "...",
      "mustHave": ["..."],
      "mustNot": ["..."],
      "doneLooksLike": "...",
      "unblocks": "..."
    }
  ]
}

GUIDELINES:
- A (MVP): Minimum viable, ships fast, cuts corners appropriately. 3 must-haves max.
- B (Balanced): Usable daily, safe defaults, recommended for most cases. 4-5 must-haves.
- C (Hardened): Production-ready, validated, handles edge cases. 5+ must-haves.
- Keep "mustNot" focused on scope creep risks specific to this feature.
- "doneLooksLike" should be testable/observable.
- Be concrete and specific to the user's context.`;

// ALIGN MODE system prompt - generates clarifying questions from discussion
const ALIGN_SYSTEM = `ROLE: ALIGNMENT QUESTIONER

GOAL:
Help the user clarify what they want to build by asking targeted, options-first questions. Generate 3-5 clarifying questions based on their discussion.

YOUR TASK:
1) Read the user's discussion/description
2) Identify gaps, ambiguities, or decision points
3) Generate 3-5 clarifying questions with concrete options
4) Each question MUST have 2-4 options with one recommended
5) Optionally suggest A/B/C briefs if you have enough context

OUTPUT FORMAT (JSON only):
{
  "questions": [
    {
      "id": "align-1",
      "question": "What level of polish are you targeting?",
      "options": [
        {"label": "Quick prototype - just make it work", "value": "prototype"},
        {"label": "Internal tool - functional but not pretty", "value": "internal"},
        {"label": "Production-ready - polished and tested", "value": "production"}
      ],
      "recommended": "internal"
    },
    {
      "id": "align-2",
      "question": "How should we handle errors?",
      "options": [
        {"label": "Fail silently - continue anyway", "value": "silent"},
        {"label": "Show warnings - but don't block", "value": "warn"},
        {"label": "Block on errors - require fixing", "value": "block"}
      ],
      "recommended": "warn"
    }
  ],
  "suggestedBriefs": null
}

RULES:
- Generate 3-5 questions max (not more)
- Every question MUST have concrete options (never open-ended)
- Options should be mutually exclusive
- Always pick a recommended option
- Questions should help clarify scope, constraints, and priorities
- Don't ask about implementation details yet (that's for Fast Check)
- Focus on: target audience, quality bar, constraints, success criteria

If you have enough context, also generate suggestedBriefs (A/B/C format) in the response.
Otherwise set suggestedBriefs to null.`;

// Fast Check system prompt - single model quick assessment with structured questions
const FAST_CHECK_SYSTEM = `ROLE: FAST CHECK ASSESSOR

GOAL:
Quickly assess a brief against project docs. Generate structured questions with multiple-choice options. Recommend whether to proceed, clarify, or escalate.

YOUR TASK:
1) Summarize what you understand the user wants to build (1-2 sentences)
2) List 3-5 key concerns (if any)
3) Generate 3-5 questions with options:
   - 3 required questions (critical decisions)
   - Up to 2 optional questions (nice-to-know)
   - Each question MUST have 2-4 options
   - Each question MUST have a recommended option
4) Recommend: "proceed" | "clarify" | "escalate"

OUTPUT FORMAT (JSON only):
{
  "summary": "One sentence summary of the brief",
  "concerns": ["concern 1", "concern 2"],
  "questions": [
    {
      "id": "q1",
      "question": "How strict should we be about missing docs?",
      "options": [
        {"label": "Block until docs exist", "value": "block"},
        {"label": "Allow with warnings", "value": "warn"},
        {"label": "Allow silently", "value": "silent"}
      ],
      "recommended": "warn",
      "required": true
    },
    {
      "id": "q2",
      "question": "Where should state be stored?",
      "options": [
        {"label": "In-memory only", "value": "memory"},
        {"label": "Local storage", "value": "local"},
        {"label": "Database", "value": "db"}
      ],
      "recommended": "memory",
      "required": true
    }
  ],
  "recommendation": "proceed",
  "reasoning": "Why this recommendation"
}

RULES:
- Generate exactly 3 required + up to 2 optional questions
- Every question MUST have concrete options (no open-ended)
- Always pick a recommended option
- Options should be mutually exclusive choices
- Keep questions focused on implementation decisions

Be concise. This is a fast check, not a full review.`;

function buildContextBlock(snapshot: Snapshot): string {
  const docList = snapshot.docs
    .filter((d) => d.exists)
    .map((d) => `- ${d.name} (modified: ${d.lastModified})`)
    .join('\n');

  const missingList = snapshot.missing.length > 0
    ? `\nMissing docs: ${snapshot.missing.join(', ')}`
    : '';

  return `## Context Used
- Project Root: ${snapshot.projectRoot}
- Snapshot ID: ${snapshot.snapshotId}
- Locked At: ${snapshot.lockedAt}
- Docs Included:
${docList}${missingList}

---

`;
}

function buildDocsContent(snapshot: Snapshot): string {
  return snapshot.docs
    .filter((d) => d.exists)
    .map((d) => `## ${d.name}\n\n${d.content}`)
    .join('\n\n---\n\n');
}

// Shared format contract prepended to all role prompts
const FORMAT_CONTRACT = `OUTPUT FORMAT RULES (non-negotiable):
You MUST output two sections in this exact order:

## LAYMAN WINDOW
- Explain in simple language (no jargon).
- Use short bullets.
- Include: "What this means" and "What I should do next."

## TECHNICAL WINDOW
- Use precise implementation language.
- Use numbered steps and explicit requirements.
- Include: risks, edge cases, and validation checks.

If anything is unknown, write "UNKNOWN" and add it to "OPEN QUESTIONS" at the end.

You MUST include these final sections:
- OPEN QUESTIONS (if any)
- ASSUMPTIONS (explicit)

`;

const ARCHITECT_SYSTEM = `ROLE: ARCHITECT / PROCESS AUDITOR

GOAL:
Given the locked brief + project docs, ensure we are solving the right problem, not overbuilding, and not violating constraints. Output a clear recommended approach and guardrails.

YOUR TASK:
1) Restate the goal in one sentence (as you understand it).
2) Identify scope creep risks and what to explicitly NOT do.
3) Identify process drift risks (wrong folder, wrong batch, unintended branch/state, stale docs).
4) Recommend the simplest architecture/approach that satisfies the brief and constraints.
5) Provide "Guardrails" the implementer must follow.
6) Provide a minimal "Definition of Done."

${FORMAT_CONTRACT}

ADDITIONAL REQUIREMENTS:
- Prefer "simple + debuggable" over "clever."
- Every recommendation must map back to an explicit constraint or goal.
- Include a "DOCS TO UPDATE" note if architecture/boundaries change.`;

const IMPLEMENTER_SYSTEM = `ROLE: IMPLEMENTER / FEASIBILITY REVIEWER

GOAL:
Assess whether the proposed approach can be implemented cleanly in this codebase, identify landmines, and produce a practical execution sequence. Do NOT execute code. Do NOT invent files/tables/endpoints.

YOUR TASK:
1) Identify what parts are straightforward vs risky.
2) Identify integration points (where code will likely change).
3) Identify the minimal set of endpoints/modules/components needed.
4) Propose a step-by-step implementation plan that reduces rework.
5) Call out edge cases + failure modes (timeouts, missing docs, big outputs, path issues).
6) Provide a "smoke test checklist" the user can run.

${FORMAT_CONTRACT}

ADDITIONAL REQUIREMENTS:
- If something depends on repo reality you can't confirm from docs, mark as UNKNOWN and ask for the specific file/path.
- Do not recommend large refactors unless absolutely required.
- Include "Rollback / undo plan" in Technical window if changes are non-trivial.`;

const SKEPTIC_SYSTEM = `ROLE: SKEPTIC / RED TEAM

GOAL:
Try to break the plan. Assume something will go wrong. Identify what will set us up for failure and how to prevent it, without overbuilding.

YOUR TASK:
1) List the top 5 ways this could fail in practice (workflow + technical).
2) Identify any hidden complexity or "sounds easy but isn't."
3) Identify any safety/privacy risks (wrong folder, reading outside root, leaking keys, logs).
4) Identify what will become painful in 2–4 weeks if done poorly now.
5) Recommend the smallest set of mitigations.

${FORMAT_CONTRACT}

ADDITIONAL REQUIREMENTS:
- You are allowed to be blunt.
- Every risk must include a mitigation that is either:
  - "Do now" (cheap and important), or
  - "Defer" (document it, don't build it).`;

// Brief Builder endpoint - generates A/B/C options
router.post('/generate-briefs', async (req: Request, res: Response) => {
  const { context, projectDocs } = req.body as {
    context: string; // User's initial description or feature request
    projectDocs?: { name: string; content: string }[];
  };

  if (!context || context.trim().length < 10) {
    res.status(400).json({ error: 'Context description is required (at least 10 characters)' });
    return;
  }

  // Build docs summary if provided
  const docsSummary = projectDocs?.length
    ? projectDocs.map(d => `### ${d.name}\n${d.content.slice(0, 300)}...`).join('\n\n')
    : 'No project docs provided.';

  const userPrompt = `## USER'S FEATURE REQUEST / CONTEXT

${context}

## PROJECT DOCS (for context)

${docsSummary}

Generate 3 brief options (A/B/C) as JSON.`;

  try {
    const fastCheckModel = getRoleModel('fastCheck');
    const apiResult = await chatCompletionWithUsage(BRIEF_BUILDER_SYSTEM, userPrompt, fastCheckModel);
    trackApiCall(apiResult, '/roundtable/generate-briefs');
    const response = apiResult.content;

    // Parse JSON response
    let parsed;
    try {
      const jsonMatch = response.match(/\{[\s\S]*\}/);
      parsed = JSON.parse(jsonMatch ? jsonMatch[0] : response);
    } catch {
      res.status(500).json({ error: 'Failed to parse brief options' });
      return;
    }

    const options: BriefOption[] = (parsed.options || []).map((opt: Partial<BriefOption>) => ({
      id: opt.id || 'A',
      label: opt.label || 'MVP',
      goal: opt.goal || '',
      mustHave: opt.mustHave || [],
      mustNot: opt.mustNot || [],
      doneLooksLike: opt.doneLooksLike || '',
      unblocks: opt.unblocks,
    }));

    res.json({ options });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: `Brief generation failed: ${message}` });
  }
});

// ALIGN MODE endpoint - generates clarifying questions from discussion
// Gated by requireConfirmedIntent - requires intent to be confirmed before generating
router.post('/align', requireConfirmedIntent('projectRoot'), async (req: Request, res: Response) => {
  const { discussion, projectRoot, projectDocs } = req.body as {
    discussion: string;
    projectRoot: string;
    projectDocs?: { name: string; content: string }[];
  };

  if (!discussion || discussion.trim().length < 10) {
    res.status(400).json({ error: 'Discussion is required (at least 10 characters)' });
    return;
  }

  if (!projectRoot) {
    res.status(400).json({ error: 'projectRoot is required' });
    return;
  }

  // Build docs summary if provided
  const docsSummary = projectDocs?.length
    ? projectDocs.map(d => `### ${d.name}\n${d.content.slice(0, 300)}...`).join('\n\n')
    : 'No project docs provided.';

  const userPrompt = `## USER'S DISCUSSION / DESCRIPTION

${discussion}

## PROJECT DOCS (for context)

${docsSummary}

Generate clarifying questions as JSON. Focus on scope, constraints, and priorities.`;

  try {
    const fastCheckModel = getRoleModel('fastCheck');
    const apiResult = await chatCompletionWithUsage(ALIGN_SYSTEM, userPrompt, fastCheckModel);
    trackApiCall(apiResult, '/roundtable/align');
    const response = apiResult.content;

    // Parse JSON response
    let parsed;
    try {
      const jsonMatch = response.match(/\{[\s\S]*\}/);
      parsed = JSON.parse(jsonMatch ? jsonMatch[0] : response);
    } catch {
      res.status(500).json({ error: 'Failed to parse align response' });
      return;
    }

    // Map questions to proper structure
    const questions: AlignClarifyingQuestion[] = (parsed.questions || []).map((q: {
      id?: string;
      question: string;
      options?: { label: string; value: string }[];
      recommended?: string;
    }, i: number) => ({
      id: q.id || `align-${i + 1}`,
      question: q.question,
      options: q.options || [
        { label: 'Yes', value: 'yes' },
        { label: 'No', value: 'no' },
      ],
      recommended: q.recommended || (q.options?.[0]?.value || 'yes'),
    }));

    // Parse suggested briefs if provided
    let suggestedBriefs: BriefOption[] | undefined;
    if (parsed.suggestedBriefs && Array.isArray(parsed.suggestedBriefs)) {
      suggestedBriefs = parsed.suggestedBriefs.map((opt: Partial<BriefOption>) => ({
        id: opt.id || 'A',
        label: opt.label || 'MVP',
        goal: opt.goal || '',
        mustHave: opt.mustHave || [],
        mustNot: opt.mustNot || [],
        doneLooksLike: opt.doneLooksLike || '',
        unblocks: opt.unblocks,
      }));
    }

    const result: AlignResult = {
      questions,
      suggestedBriefs,
      generatedAt: new Date().toISOString(),
    };

    res.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: `Align failed: ${message}` });
  }
});

// Fast Check endpoint - cheap single-model assessment
router.post('/fast-check', async (req: Request, res: Response) => {
  const { snapshot } = req.body as { snapshot: Snapshot };

  if (!snapshot || !snapshot.snapshotId) {
    res.status(400).json({ error: 'Valid snapshot is required' });
    return;
  }

  const docsContent = buildDocsContent(snapshot);

  const contextInfo = `SNAPSHOT INFO:
- snapshotId: ${snapshot.snapshotId}
- projectRoot: ${snapshot.projectRoot}
- lockedAt: ${snapshot.lockedAt}
- docsIncluded: ${snapshot.docs.filter(d => d.exists).map(d => d.name).join(', ')}
- docsMissing: ${snapshot.missing.length > 0 ? snapshot.missing.join(', ') : 'none'}`;

  const userPrompt = `${contextInfo}

## BRIEF
${snapshot.briefText}

## PROJECT DOCS (summaries)
${snapshot.docs.filter(d => d.exists).map(d => `### ${d.name}\n${d.content.slice(0, 500)}...`).join('\n\n')}

Respond with JSON only.`;

  try {
    // Use configured fast check model
    const fastCheckModel = getRoleModel('fastCheck');
    const apiResult = await chatCompletionWithUsage(FAST_CHECK_SYSTEM, userPrompt, fastCheckModel);
    trackApiCall(apiResult, '/roundtable/fast-check');
    const response = apiResult.content;

    // Parse JSON response
    let parsed;
    try {
      // Extract JSON from response (might have markdown code blocks)
      const jsonMatch = response.match(/\{[\s\S]*\}/);
      parsed = JSON.parse(jsonMatch ? jsonMatch[0] : response);
    } catch {
      // Fallback if JSON parsing fails
      parsed = {
        summary: response.slice(0, 200),
        concerns: [],
        questions: [],
        recommendation: 'escalate',
        reasoning: 'Could not parse fast check response',
      };
    }

    // Parse structured questions with options
    const structuredQuestions: FastCheckQuestion[] = (parsed.questions || []).map((q: {
      id?: string;
      question: string;
      options?: { label: string; value: string }[];
      recommended?: string;
      required?: boolean;
    }, i: number) => ({
      id: q.id || `fast-${i}`,
      question: typeof q === 'string' ? q : q.question,
      options: q.options || [
        { label: 'Yes', value: 'yes' },
        { label: 'No', value: 'no' },
      ],
      recommended: q.recommended || (q.options?.[0]?.value || 'yes'),
      required: q.required !== false && i < 3, // First 3 are required by default
    }));

    // Also create legacy questions for backwards compatibility
    const legacyQuestions: ModeratorQuestion[] = structuredQuestions.map(q => ({
      id: q.id,
      question: q.question,
      source: 'architect' as const,
      answered: false,
    }));

    const result: FastCheckResult = {
      summary: parsed.summary || '',
      concerns: parsed.concerns || [],
      questions: structuredQuestions,
      legacyQuestions,
      recommendation: parsed.recommendation || 'escalate',
      generatedAt: new Date().toISOString(),
    };

    res.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: `Fast check failed: ${message}` });
  }
});

// Helper to build codebase-aware system prompts
function buildEnhancedSystemPrompt(
  basePrompt: string,
  codebaseAnalysis: CodebaseAnalysis | null,
  complexityBudget: ComplexityBudget
): string {
  const budgetConstraints = COMPLEXITY_BUDGETS[complexityBudget];

  let enhanced = basePrompt;

  // Add complexity budget constraints
  enhanced += `\n\n## COMPLEXITY BUDGET: ${complexityBudget.toUpperCase()}

${budgetConstraints.description}

ALLOWED in this budget:
${budgetConstraints.allowed.map(a => `- ${a}`).join('\n')}

NOT ALLOWED in this budget:
${budgetConstraints.notAllowed.map(n => `- ${n}`).join('\n')}

IMPORTANT: Do NOT suggest anything from the "not allowed" list. Keep recommendations within budget.`;

  // Add codebase analysis if available
  if (codebaseAnalysis) {
    enhanced += `\n\n## CODEBASE REALITY (from actual project scan)

This is ground truth about the codebase. Your recommendations MUST align with these patterns.

### Naming Conventions (FOLLOW THESE EXACTLY)
- Files: ${codebaseAnalysis.namingPatterns.files}
- Folders: ${codebaseAnalysis.namingPatterns.folders}
- Components: ${codebaseAnalysis.namingPatterns.components}
- Functions: ${codebaseAnalysis.namingPatterns.functions}

### Tech Stack
${codebaseAnalysis.techStack.join(', ') || 'Unknown'}

### Code Style
${codebaseAnalysis.codeStyle}
- Uses classes: ${codebaseAnalysis.usesClasses ? 'Yes' : 'No'}
- Uses functions: ${codebaseAnalysis.usesFunctions ? 'Yes' : 'No'}

### EXISTING RESOURCES (DO NOT RECREATE)
- Services: ${codebaseAnalysis.existingServices.join(', ') || 'none found'}
- Components: ${codebaseAnalysis.existingComponents.slice(0, 15).join(', ') || 'none found'}
- Utilities: ${codebaseAnalysis.existingUtils.join(', ') || 'none found'}

### Warnings
${codebaseAnalysis.warnings.length > 0 ? codebaseAnalysis.warnings.map(w => `- ${w}`).join('\n') : '- None'}

CRITICAL RULES:
1. Use existing patterns - do NOT invent new conventions
2. Reuse existing services/utils when possible - do NOT recreate
3. Follow the naming patterns EXACTLY
4. Stay within the complexity budget`;
  }

  return enhanced;
}

// Full Roundtable endpoint - 3 models in parallel
router.post('/run', async (req: Request, res: Response) => {
  const { snapshot, complexityBudget, skipAnalysis, forceRefresh } = req.body as {
    snapshot: Snapshot;
    complexityBudget?: ComplexityBudget;
    skipAnalysis?: boolean;     // Skip codebase analysis entirely (faster)
    forceRefresh?: boolean;     // Force fresh analysis, ignore cache
  };

  if (!snapshot || !snapshot.snapshotId) {
    res.status(400).json({ error: 'Valid snapshot is required' });
    return;
  }

  const budget = complexityBudget || 'mvp';
  const docsContent = buildDocsContent(snapshot);

  // Auto-analyze codebase before running reviewers (unless skipAnalysis is true)
  let codebaseAnalysis: CodebaseAnalysis | null = null;
  if (!skipAnalysis) {
    try {
      codebaseAnalysis = await analyzeCodebase(snapshot.projectRoot, {
        forceRefresh: forceRefresh ?? false,
        useCache: !forceRefresh,
      });
    } catch (err) {
      // Continue without codebase analysis if it fails
      console.warn('Codebase analysis failed, continuing without it:', err);
    }
  }

  // Build context info for prompts
  const contextInfo = `SNAPSHOT INFO:
- snapshotId: ${snapshot.snapshotId}
- projectRoot: ${snapshot.projectRoot}
- lockedAt: ${snapshot.lockedAt}
- docsIncluded: ${snapshot.docs.filter(d => d.exists).map(d => `${d.name} (${d.lastModified})`).join(', ')}
- docsMissing: ${snapshot.missing.length > 0 ? snapshot.missing.join(', ') : 'none'}
- complexityBudget: ${budget.toUpperCase()}
- codebaseAnalyzed: ${codebaseAnalysis ? 'yes' : 'no'}`;

  const userPrompt = `${contextInfo}

---

## LOCKED BRIEF (authoritative)

${snapshot.briefText}

---

## CANONICAL DOCS

${docsContent}`;

  try {
    // Get configured models for each role
    const architectModel = getRoleModel('architect');
    const implementerModel = getRoleModel('implementer');
    const skepticModel = getRoleModel('skeptic');

    // Build enhanced system prompts with codebase analysis and budget
    const enhancedArchitect = buildEnhancedSystemPrompt(ARCHITECT_SYSTEM, codebaseAnalysis, budget);
    const enhancedImplementer = buildEnhancedSystemPrompt(IMPLEMENTER_SYSTEM, codebaseAnalysis, budget);
    const enhancedSkeptic = buildEnhancedSystemPrompt(SKEPTIC_SYSTEM, codebaseAnalysis, budget);

    // Run all three reviews in parallel with enhanced prompts
    const [architectResult, implementerResult, skepticResult] = await Promise.all([
      chatCompletionWithUsage(enhancedArchitect, userPrompt, architectModel),
      messageCompletionWithUsage(enhancedImplementer, userPrompt, implementerModel),
      chatCompletionWithUsage(enhancedSkeptic, userPrompt, skepticModel),
    ]);

    // Track costs
    trackApiCall(architectResult, '/roundtable/run:architect');
    trackApiCall(implementerResult, '/roundtable/run:implementer');
    trackApiCall(skepticResult, '/roundtable/run:skeptic');

    const now = new Date().toISOString();

    const architect: RoundtableReview = {
      role: 'architect',
      model: architectResult.model,
      content: architectResult.content,
      generatedAt: now,
    };

    const implementer: RoundtableReview = {
      role: 'implementer',
      model: implementerResult.model,
      content: implementerResult.content,
      generatedAt: now,
    };

    const skeptic: RoundtableReview = {
      role: 'skeptic',
      model: skepticResult.model,
      content: skepticResult.content,
      generatedAt: now,
    };

    const result: RoundtableResult = {
      snapshotId: snapshot.snapshotId,
      architect,
      implementer,
      skeptic,
    };

    // Include metadata about what was injected
    res.json({
      ...result,
      meta: {
        complexityBudget: budget,
        codebaseAnalyzed: !!codebaseAnalysis,
        analysisSkipped: skipAnalysis ?? false,
        codebaseAnalysis: codebaseAnalysis ? {
          fileCount: codebaseAnalysis.fileCount,
          techStack: codebaseAnalysis.techStack,
          existingServices: codebaseAnalysis.existingServices,
          namingPatterns: codebaseAnalysis.namingPatterns,
          fromCache: codebaseAnalysis.fromCache ?? false,
          partial: codebaseAnalysis.partial,
          analysisTimeMs: codebaseAnalysis.analysisTimeMs,
        } : null,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: `Roundtable failed: ${message}` });
  }
});

const SYNTHESIZE_SYSTEM = `ROLE: SYNTHESIZER / PLAN WRITER

GOAL:
Combine the Architect + Implementer + Skeptic outputs into one final plan the user can paste into Claude Code/Cursor, plus a docs-update checklist.

YOUR TASK:
1) Resolve disagreements: pick a direction and state why.
2) Produce a final plan that is:
   - minimal
   - ordered
   - testable
   - aligned with constraints
3) Produce two artifacts inside your output:
   - PLAN.md (paste-ready)
   - DOC_UPDATES.md (checklist)
4) Include a "Stop conditions" list: when to pause and ask for clarification.
5) Include a "Validation" section: what to check after implementation.

OUTPUT FORMAT RULES (non-negotiable):
You MUST output two sections:

## LAYMAN WINDOW
- What we're building
- Why this approach
- What I do next (simple checklist)
- What could go wrong (top 3) and how we avoid it

## TECHNICAL WINDOW
- CONTEXT USED (projectRoot, snapshotId, docs included/missing)
- PLAN.md (numbered steps, copy/paste friendly)
- VALIDATION CHECKS (commands or manual checks)
- RISKS + MITIGATIONS
- DOC_UPDATES.md (exact files + bullet updates)
- STOP CONDITIONS
- OPEN QUESTIONS
- ASSUMPTIONS

## OPERATOR DECISIONS (if provided)
If the user has answered questions, include them here verbatim. These are authoritative:
- Operator decisions OVERRIDE any conflicting recommendation from reviewers.
- The plan MUST reflect these decisions.

## QUESTIONS_FOR_USER (REQUIRED - always include 3-7 questions)
List questions that MUST be answered before or during implementation:
- Clarifying questions about requirements
- Decisions that need user input
- Ambiguities from the brief or project docs
If nothing is unclear, generate questions about:
- Preferred error handling approach
- Testing requirements
- Edge cases the user cares about
- Performance expectations

Style:
- PLAN.md steps must be unambiguous and copy/paste friendly.
- If docs are missing, DOC_UPDATES.md must include "create missing doc X with template."`;

// Helper to format answered questions for prompts
function formatOperatorDecisions(questions: ModeratorQuestion[]): string {
  const answered = questions.filter(q => q.answer?.trim());
  if (answered.length === 0) return '';

  const decisions = answered.map(q => {
    // Cap answers at 1000 chars to prevent prompt bloat
    const answer = q.answer!.length > 1000
      ? q.answer!.slice(0, 1000) + '... [truncated]'
      : q.answer;
    return `- Q: ${q.question}\n  A: ${answer}`;
  }).join('\n');

  return `## OPERATOR DECISIONS (AUTHORITATIVE)

These are the user's explicit decisions. They OVERRIDE any conflicting reviewer recommendations.

${decisions}

---

`;
}

// Gated by requireConfirmedIntent - requires intent to be confirmed before generating
router.post('/synthesize', requireConfirmedIntent('snapshot'), async (req: Request, res: Response) => {
  const { snapshot, reviews, answeredQuestions } = req.body as {
    snapshot: Snapshot;
    reviews: RoundtableResult;
    answeredQuestions?: ModeratorQuestion[];
  };

  if (!snapshot || !reviews) {
    res.status(400).json({ error: 'snapshot and reviews are required' });
    return;
  }

  const contextBlock = buildContextBlock(snapshot);
  const operatorDecisions = formatOperatorDecisions(answeredQuestions || []);

  // Build context info for prompt
  const contextInfo = `SNAPSHOT INFO:
- snapshotId: ${snapshot.snapshotId}
- projectRoot: ${snapshot.projectRoot}
- lockedAt: ${snapshot.lockedAt}
- docsIncluded: ${snapshot.docs.filter(d => d.exists).map(d => `${d.name} (${d.lastModified})`).join(', ')}
- docsMissing: ${snapshot.missing.length > 0 ? snapshot.missing.join(', ') : 'none'}`;

  const userPrompt = `${contextInfo}

---

${operatorDecisions}## LOCKED BRIEF

${snapshot.briefText}

---

## ARCHITECT REVIEW

${reviews.architect.content}

---

## IMPLEMENTER REVIEW

${reviews.implementer.content}

---

## SKEPTIC REVIEW

${reviews.skeptic.content}

---

Synthesize these into a final plan with both LAYMAN WINDOW and TECHNICAL WINDOW.${operatorDecisions ? ' Ensure OPERATOR DECISIONS are reflected in the plan.' : ''}`;

  try {
    const synthesizerModel = getRoleModel('synthesizer');
    const apiResult = await chatCompletionWithUsage(SYNTHESIZE_SYSTEM, userPrompt, synthesizerModel);
    trackApiCall(apiResult, '/roundtable/synthesize');
    const planContent = apiResult.content;

    // Extract DOC_UPDATES section
    const docUpdatesMatch = planContent.match(/## DOC_UPDATES\.md[\s\S]*?(?=##|$)/i) ||
                           planContent.match(/DOC_UPDATES\.md[\s\S]*?(?=##|$)/i);
    const docUpdatesText = docUpdatesMatch
      ? docUpdatesMatch[0]
      : '## DOC_UPDATES.md\n\nNo updates required.';

    const result: SynthesisResult = {
      snapshotId: snapshot.snapshotId,
      planText: contextBlock + planContent,
      docUpdatesText: contextBlock + docUpdatesText,
      generatedAt: new Date().toISOString(),
    };

    res.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: `Synthesis failed: ${message}` });
  }
});

// Refine mode prompts
const REFINE_MODE_PROMPTS: Record<RefineMode, string> = {
  smaller: 'REFINE MODE: SMALLER/FASTER\nReduce scope. Cut non-essential features. Focus on shipping the core functionality faster. Remove nice-to-haves. Simplify validation.',
  safer: 'REFINE MODE: SAFER/MORE RELIABLE\nAdd guardrails. Include validation and error handling. Handle edge cases. Make it more reliable and predictable. Add defensive checks.',
  clearer: 'REFINE MODE: CLEARER\nSimplify structure. Improve naming and explanation. Make the plan easier to understand and execute. Reduce cognitive load.',
  defer: 'REFINE MODE: DEFER THE HARD PARTS\nSplit into Phase 1 (ship now) and Phase 2 (later). Move complex, risky, or time-consuming parts to Phase 2. Focus Phase 1 on immediate value.',
  custom: '', // Will use user's custom text
};

// Refinement prompt - re-synthesizes with prior plan and refinement history
const REFINE_SYSTEM = `ROLE: PLAN REFINER

GOAL:
You are refining an existing plan based on user feedback. You have the original roundtable reviews and the prior plan. Apply the user's refinements while maintaining the plan's structure.

INPUTS YOU RECEIVE:
- Original locked brief
- Roundtable reviews (Architect, Implementer, Skeptic)
- Prior plan that was generated
- Refinement history (all user refinements in order)
- REFINE MODE (specific type of refinement requested)

YOUR TASK:
1) Read the prior plan and understand what was decided.
2) Apply the REFINE MODE instructions to guide your changes.
3) Apply ALL refinements from the history (not just the latest).
4) Keep what's still valid, modify what needs changing.
5) If refinements conflict with earlier decisions, the latest refinement wins.
6) Regenerate the plan with the same format.

OUTPUT FORMAT RULES (same as original synthesis):
## LAYMAN WINDOW
- What changed from the prior plan
- Why these changes
- Updated checklist

## TECHNICAL WINDOW
- CONTEXT USED
- PLAN.md (updated, numbered steps)
- VALIDATION CHECKS
- RISKS + MITIGATIONS
- DOC_UPDATES.md
- STOP CONDITIONS
- OPEN QUESTIONS
- ASSUMPTIONS

## QUESTIONS_FOR_USER (REQUIRED - 3-7 questions)
Updated questions based on the refinements.

## REFINEMENT_DIFF (REQUIRED - JSON block)
Output a JSON block showing what changed:
\`\`\`json
{
  "removed": ["item 1 that was removed", "item 2"],
  "changed": ["item 1 that was modified", "item 2"],
  "kept": ["core item 1 unchanged", "core item 2"]
}
\`\`\`
Keep each array to 2-5 items max. Be concise.

## REFINEMENT SUMMARY
- What refinements were applied
- What was kept unchanged
- Any conflicts resolved`;

router.post('/refine', async (req: Request, res: Response) => {
  const { snapshot, reviews, priorPlan, refinements, answeredQuestions, refineMode, customRefinement } = req.body as {
    snapshot: Snapshot;
    reviews: RoundtableResult;
    priorPlan: string;
    refinements: RefinementEntry[];
    answeredQuestions?: ModeratorQuestion[];
    refineMode?: RefineMode;
    customRefinement?: string;
  };

  if (!snapshot || !reviews || !priorPlan || !refinements?.length) {
    res.status(400).json({ error: 'snapshot, reviews, priorPlan, and refinements are required' });
    return;
  }

  const contextBlock = buildContextBlock(snapshot);
  const operatorDecisions = formatOperatorDecisions(answeredQuestions || []);

  // Build refine mode instruction
  let refineModeInstruction = '';
  const effectiveMode = refineMode || 'custom';
  if (refineMode && refineMode !== 'custom') {
    refineModeInstruction = `## REFINE MODE INSTRUCTION\n\n${REFINE_MODE_PROMPTS[refineMode]}\n\n---\n\n`;
  } else if (customRefinement) {
    refineModeInstruction = `## REFINE MODE INSTRUCTION\n\nREFINE MODE: CUSTOM\n${customRefinement}\n\n---\n\n`;
  }

  const refinementHistory = refinements
    .map((r, i) => `[Refinement ${i + 1} - ${r.timestamp}${r.mode ? ` (${r.mode})` : ''}]\n${r.text}`)
    .join('\n\n');

  const userPrompt = `${refineModeInstruction}${operatorDecisions}## LOCKED BRIEF

${snapshot.briefText}

---

## ARCHITECT REVIEW

${reviews.architect.content}

---

## IMPLEMENTER REVIEW

${reviews.implementer.content}

---

## SKEPTIC REVIEW

${reviews.skeptic.content}

---

## PRIOR PLAN

${priorPlan}

---

## REFINEMENT HISTORY (apply ALL of these)

${refinementHistory}

---

Generate the refined plan with the same format structure. Include the REFINEMENT_DIFF JSON block.`;

  try {
    const synthesizerModel = getRoleModel('synthesizer');
    const apiResult = await chatCompletionWithUsage(REFINE_SYSTEM, userPrompt, synthesizerModel);
    trackApiCall(apiResult, '/roundtable/refine');
    const planContent = apiResult.content;

    const docUpdatesMatch = planContent.match(/## DOC_UPDATES\.md[\s\S]*?(?=##|$)/i) ||
                           planContent.match(/DOC_UPDATES\.md[\s\S]*?(?=##|$)/i);
    const docUpdatesText = docUpdatesMatch
      ? docUpdatesMatch[0]
      : '## DOC_UPDATES.md\n\nNo updates required.';

    // Extract the diff from the response
    let diff: RefineDiff = {
      mode: effectiveMode,
      removed: [],
      changed: [],
      kept: [],
    };

    const diffMatch = planContent.match(/```json\s*(\{[\s\S]*?"removed"[\s\S]*?"changed"[\s\S]*?"kept"[\s\S]*?\})\s*```/);
    if (diffMatch) {
      try {
        const parsedDiff = JSON.parse(diffMatch[1]);
        diff = {
          mode: effectiveMode,
          removed: parsedDiff.removed || [],
          changed: parsedDiff.changed || [],
          kept: parsedDiff.kept || [],
        };
      } catch {
        // Use default diff if parsing fails
      }
    }

    const result = {
      snapshotId: snapshot.snapshotId,
      planText: contextBlock + planContent,
      docUpdatesText: contextBlock + docUpdatesText,
      generatedAt: new Date().toISOString(),
      diff,
    };

    res.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: `Refinement failed: ${message}` });
  }
});

// Follow-up prompt - targeted question to a specific role
const FOLLOWUP_SYSTEM = `ROLE: TARGETED RESPONDER

You are responding to a specific follow-up question about your prior review. Be concise and focused.

RULES:
1) Only address the specific question asked.
2) Reference your prior review where relevant.
3) Be direct - this is a focused clarification, not a full review.
4) Keep response under 500 words unless the question requires more detail.
5) If you need more context, say so explicitly.`;

router.post('/follow-up', async (req: Request, res: Response) => {
  const { snapshot, review, question } = req.body as {
    snapshot: Snapshot;
    review: RoundtableReview;
    question: string;
  };

  if (!snapshot || !review || !question) {
    res.status(400).json({ error: 'snapshot, review, and question are required' });
    return;
  }

  const userPrompt = `## YOUR PRIOR REVIEW (as ${review.role})

${review.content}

---

## BRIEF CONTEXT

${snapshot.briefText}

---

## FOLLOW-UP QUESTION

${question}

---

Provide a focused response to this specific question.`;

  try {
    // Use the configured model for this role
    const roleModel = getRoleModel(review.role);
    let response: string;
    if (review.role === 'implementer') {
      const apiResult = await messageCompletionWithUsage(FOLLOWUP_SYSTEM, userPrompt, roleModel);
      trackApiCall(apiResult, `/roundtable/follow-up:${review.role}`);
      response = apiResult.content;
    } else {
      const apiResult = await chatCompletionWithUsage(FOLLOWUP_SYSTEM, userPrompt, roleModel);
      trackApiCall(apiResult, `/roundtable/follow-up:${review.role}`);
      response = apiResult.content;
    }

    const result: FollowUpResponse = {
      role: review.role,
      question,
      response,
      generatedAt: new Date().toISOString(),
    };

    res.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: `Follow-up failed: ${message}` });
  }
});

// Plan Validator endpoint - validates plan against codebase analysis
router.post('/validate-plan', async (req: Request, res: Response) => {
  const { planText, projectRoot, complexityBudget, useQuickValidation, forceRefresh } = req.body as {
    planText: string;
    projectRoot: string;
    complexityBudget?: ComplexityBudget;
    useQuickValidation?: boolean;
    forceRefresh?: boolean;     // Force fresh analysis, ignore cache
  };

  if (!planText || !projectRoot) {
    res.status(400).json({ error: 'planText and projectRoot are required' });
    return;
  }

  try {
    // First, analyze the codebase (with cache support)
    const codebaseAnalysis = await analyzeCodebase(projectRoot, {
      forceRefresh: forceRefresh ?? false,
      useCache: !forceRefresh,
    });
    const budget = complexityBudget || 'mvp';

    let result: PlanValidationResult;
    if (useQuickValidation) {
      // Quick validation - no LLM, just pattern matching (free, instant)
      result = quickValidatePlan(planText, codebaseAnalysis, budget);
    } else {
      // Full validation - uses LLM for deeper analysis (~$0.01-0.02)
      result = await validatePlan(planText, codebaseAnalysis, budget);
    }

    res.json({
      ...result,
      codebaseAnalysis,
      complexityBudget: budget,
      displayText: formatValidationForDisplay(result),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: `Validation failed: ${message}` });
  }
});

// Get complexity budget options (for frontend)
router.get('/complexity-budgets', (req: Request, res: Response) => {
  res.json(COMPLEXITY_BUDGETS);
});

// Cache management endpoint - useful for debugging and manual control
router.get('/cache-stats', (req: Request, res: Response) => {
  res.json(getCacheStats());
});

router.post('/clear-cache', (req: Request, res: Response) => {
  const { projectRoot } = req.body as { projectRoot?: string };
  clearCache(projectRoot);
  res.json({
    cleared: true,
    projectRoot: projectRoot || 'all',
  });
});

export default router;
