/**
 * FUTURE PAIN SCAN ENDPOINT
 *
 * POST /api/future-pain/run
 *
 * Predicts top regrets in 2-4 weeks and recommends Fix now vs Defer.
 * Uses two critique perspectives (Risk Analyst + Pragmatist) + synthesis.
 */

import { Router, Request, Response } from 'express';
import path from 'path';
import fs from 'fs/promises';
import { chatCompletionWithUsage } from '../providers/openai.js';
import { messageCompletionWithUsage } from '../providers/anthropic.js';
import { trackApiCall } from '../services/costTracker.js';
import { getRoleModel, getModelConfig } from '../config/models.js';
import { enforceTokenHardCap } from '../middleware/enforceTokenHardCap.js';
import { getSessionIdFromRequest } from '../services/intentSession.js';
import {
  FuturePainRequest,
  FuturePainResponse,
  FuturePainCritiqueResult,
  FuturePainModelPreset,
  Snapshot,
  DocMeta,
  CANONICAL_DOCS,
} from '../types/index.js';

const router = Router();

// Apply token hard cap middleware
router.use(enforceTokenHardCap);

// In-memory lock: Map<"sessionId:snapshotId", boolean>
const runningScans = new Map<string, boolean>();

// Constants
const MAX_PLAN_MARKDOWN_LENGTH = 50000;
const MAX_OUTPUT_WORDS = 1500;
const MAX_CONTEXT_CHARS = 80000;

// System prompts for the two critique perspectives
const RISK_ANALYST_SYSTEM = `ROLE: RISK ANALYST (Future Pain Scan)

GOAL:
Analyze the implementation plan and identify risks that will cause pain in 2-4 weeks. Focus on technical debt, maintenance burden, integration risks, and edge cases that compound over time.

YOUR TASK:
1) Identify the top 3-5 risks that will hurt most in 2-4 weeks
2) For each risk, explain WHY it becomes painful over time (not just what it is)
3) Focus on: technical debt, maintenance burden, integration complexity, edge cases that compound
4) Be specific to THIS plan - no generic advice

OUTPUT FORMAT:
## RISK ANALYSIS

### Risk 1: [Name]
- **What:** Brief description
- **Why painful in 2-4 weeks:** How this compounds/worsens
- **Severity:** High/Medium/Low
- **Recommendation:** Fix now / Defer / Ignore

### Risk 2: [Name]
...

### Risk 3: [Name]
...

## KEY CONCERNS
- Bullet list of specific technical concerns

## ASSUMPTIONS
- What you assumed about the codebase/context

Keep analysis focused and actionable. Be blunt about real risks.`;

const PRAGMATIST_SYSTEM = `ROLE: PRAGMATIST (Future Pain Scan)

GOAL:
Analyze the implementation plan from a practical shipping perspective. Identify what can be cut, deferred, or simplified without losing core value. Focus on effort vs value tradeoffs.

YOUR TASK:
1) Identify what's overbuilt or unnecessary for v1
2) Find work that can be deferred without blocking core value
3) Suggest simplifications that reduce implementation effort
4) Call out scope creep risks

OUTPUT FORMAT:
## PRAGMATIST ANALYSIS

### What to Cut
- Items that can be removed entirely from v1
- Explain why each isn't needed yet

### What to Defer
- Items that can wait for v2
- What triggers the need for these later

### What to Simplify
- Complex approaches that have simpler alternatives
- Trade-offs of simpler approach

### Scope Creep Warnings
- Where the plan might expand during implementation
- How to prevent it

## RECOMMENDATION
One paragraph summary: ship as-is / cut X / simplify Y

Keep it practical. Optimize for shipping, not perfection.`;

const FUTURE_PAIN_SYNTHESIZER_SYSTEM = `ROLE: FUTURE PAIN SYNTHESIZER

GOAL:
Combine the Risk Analyst and Pragmatist critiques into a single, actionable output. Follow the strict format below.

OUTPUT FORMAT (REQUIRED - follow exactly):

## LAYMAN WINDOW

**Top 3 things that might hurt in 2-4 weeks:**
1. [Risk 1 in plain language - one sentence]
2. [Risk 2 in plain language - one sentence]
3. [Risk 3 in plain language - one sentence]

**What I'd do:** [1-2 sentence recommendation]

---

## TECHNICAL WINDOW

### Top 3 Future Pain Risks

#### 1. [Risk Name]
- **Description:** [2-3 sentences]
- **Timeframe:** When this becomes painful
- **Recommendation:** A) Fix now | B) Defer | C) Ignore → **Recommended: [X]**
- **Rationale:** Why this recommendation

#### 2. [Risk Name]
- **Description:** [2-3 sentences]
- **Timeframe:** When this becomes painful
- **Recommendation:** A) Fix now | B) Defer | C) Ignore → **Recommended: [X]**
- **Rationale:** Why this recommendation

#### 3. [Risk Name]
- **Description:** [2-3 sentences]
- **Timeframe:** When this becomes painful
- **Recommendation:** A) Fix now | B) Defer | C) Ignore → **Recommended: [X]**
- **Rationale:** Why this recommendation

### Smallest Fix-Now Changes
- [ ] [Specific action 1]
- [ ] [Specific action 2]
- [ ] [Specific action 3]

### If Deferred: Watch For
- [Signal 1 that deferred work is now needed]
- [Signal 2 that deferred work is now needed]

RULES:
- Output MUST be ≤1500 words
- Include BOTH Layman and Technical windows
- Be specific to the plan - no generic advice
- If critiques disagree, pick the more conservative recommendation`;

// Helper: Read snapshot from disk (we need to resolve projectRoot from snapshotId)
// For v1, we'll receive the snapshot data via a separate mechanism or require brief data
// Since snapshots are in-memory, we need to get brief/projectRoot from the locked brief
// For now, we'll require the client to send the snapshot data indirectly via stored context

// Helper: Read docs from project context folder
async function readCoreDocs(projectRoot: string): Promise<DocMeta[]> {
  const docs: DocMeta[] = [];
  const contextDir = path.join(projectRoot, 'context');

  for (const docName of CANONICAL_DOCS) {
    const docPath = path.join(contextDir, docName);
    try {
      const stats = await fs.stat(docPath);
      const content = await fs.readFile(docPath, 'utf-8');
      docs.push({
        name: docName,
        path: docPath,
        content,
        lastModified: stats.mtime.toISOString(),
        exists: true,
      });
    } catch {
      docs.push({
        name: docName,
        path: docPath,
        content: '',
        lastModified: '',
        exists: false,
      });
    }
  }

  return docs;
}

// Helper: Count words in text
function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(w => w.length > 0).length;
}

// Helper: Truncate text to max words
function truncateToMaxWords(text: string, maxWords: number): { text: string; truncated: boolean } {
  const words = text.trim().split(/\s+/).filter(w => w.length > 0);
  if (words.length <= maxWords) {
    return { text, truncated: false };
  }

  // Find a good truncation point (end of a section if possible)
  const truncatedWords = words.slice(0, maxWords);
  const truncatedText = truncatedWords.join(' ');

  return {
    text: truncatedText + '\n\n[... output truncated at ' + maxWords + ' words ...]',
    truncated: true,
  };
}

// Helper: Check if output matches expected format
function checkOutputFormat(text: string): boolean {
  const hasLaymanWindow = /##\s*LAYMAN\s*WINDOW/i.test(text);
  const hasTechnicalWindow = /##\s*TECHNICAL\s*WINDOW/i.test(text);
  const hasTop3 = /Top\s*3/i.test(text);

  return hasLaymanWindow && hasTechnicalWindow && hasTop3;
}

// Helper: Build context header for artifact
function buildContextHeader(
  snapshotId: string,
  projectRoot: string,
  docs: DocMeta[],
  models: { riskAnalyst: string; pragmatist: string; synthesizer: string },
  usage: { inputTokens: number; outputTokens: number; estimatedCost: number },
  flags: { didTruncateContext: boolean; partialResults: boolean }
): string {
  const docsInfo = docs
    .filter(d => d.exists)
    .map(d => `- ${d.name} (${d.lastModified})`)
    .join('\n');

  const missingDocs = docs
    .filter(d => !d.exists)
    .map(d => d.name)
    .join(', ');

  return `<!-- Context Used
snapshotId: ${snapshotId}
projectRoot: ${projectRoot}
generatedAt: ${new Date().toISOString()}

Docs Included:
${docsInfo || '- none'}
${missingDocs ? `\nMissing Docs: ${missingDocs}` : ''}

Models Used:
- Risk Analyst: ${models.riskAnalyst}
- Pragmatist: ${models.pragmatist}
- Synthesizer: ${models.synthesizer}

Token Usage:
- Input: ${usage.inputTokens.toLocaleString()}
- Output: ${usage.outputTokens.toLocaleString()}
- Estimated Cost: $${usage.estimatedCost.toFixed(4)}

Flags:
- didTruncateContext: ${flags.didTruncateContext}
- partialResults: ${flags.partialResults}
-->

`;
}

// Helper: Save artifact to disk
async function saveArtifact(
  content: string,
  snapshotId: string
): Promise<{ filename: string; path: string }> {
  // Artifact root is vibecoder-roundtable/artifacts (relative to backend cwd)
  const artifactsDir = path.resolve(process.cwd(), '..', 'artifacts');

  // Ensure directory exists
  await fs.mkdir(artifactsDir, { recursive: true });

  // Generate filename: FUTURE_PAIN_{timestamp}_{snapshotId}.md
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const shortSnapshotId = snapshotId.slice(0, 8);
  const filename = `FUTURE_PAIN_${timestamp}_${shortSnapshotId}.md`;
  const filepath = path.join(artifactsDir, filename);

  await fs.writeFile(filepath, content, 'utf-8');

  return { filename, path: filepath };
}

// Main endpoint
router.post('/run', async (req: Request, res: Response) => {
  const sessionId = getSessionIdFromRequest(req);

  if (!sessionId) {
    res.status(400).json({ error: 'X-Session-ID header is required' });
    return;
  }

  const { snapshotId, planMarkdown, modelPreset = 'cheap', shipMode } = req.body as FuturePainRequest;

  // Validation
  if (!snapshotId || typeof snapshotId !== 'string') {
    res.status(400).json({ error: 'snapshotId is required' });
    return;
  }

  if (!planMarkdown || typeof planMarkdown !== 'string' || planMarkdown.trim().length === 0) {
    res.status(400).json({ error: 'planMarkdown is required and must be non-empty' });
    return;
  }

  if (planMarkdown.length > MAX_PLAN_MARKDOWN_LENGTH) {
    res.status(413).json({
      error: 'planMarkdown exceeds maximum length',
      maxLength: MAX_PLAN_MARKDOWN_LENGTH,
      actualLength: planMarkdown.length,
    });
    return;
  }

  // Check for concurrent run lock
  const lockKey = `${sessionId}:${snapshotId}`;
  if (runningScans.get(lockKey)) {
    res.status(409).json({ error: 'scan_already_running' });
    return;
  }

  // Set lock
  runningScans.set(lockKey, true);

  try {
    // For v1, we need to get projectRoot from the snapshot
    // The snapshot contains projectRoot. Client should send it or we derive from context
    // Since we don't have a snapshot store, we'll require briefText to contain context
    // or we parse it from planMarkdown which typically has Context Used header

    // Extract projectRoot from planMarkdown context header if present
    const projectRootMatch = planMarkdown.match(/Project Root:\s*(.+)/i) ||
                             planMarkdown.match(/projectRoot:\s*(.+)/i);
    let projectRoot = projectRootMatch ? projectRootMatch[1].trim() : '';

    // Also try to extract briefText from planMarkdown
    const briefMatch = planMarkdown.match(/## LOCKED BRIEF[\s\S]*?(?=##|$)/i);
    const briefText = briefMatch ? briefMatch[0].trim() : '';

    // If no projectRoot found, return error
    if (!projectRoot) {
      res.status(400).json({
        error: 'Could not derive projectRoot from planMarkdown. Ensure plan includes Context Used header.',
      });
      return;
    }

    // Read core docs from project
    const docs = await readCoreDocs(projectRoot);

    // Build context for prompts (priority order with truncation)
    let contextParts: string[] = [];
    let didTruncateContext = false;

    // 1. Brief (if extracted)
    if (briefText) {
      contextParts.push(`## LOCKED BRIEF\n\n${briefText}`);
    }

    // 2. Plan markdown
    contextParts.push(`## PLAN\n\n${planMarkdown}`);

    // 3. Core docs (truncate from bottom if needed)
    const existingDocs = docs.filter(d => d.exists);
    for (const doc of existingDocs) {
      const docSection = `## ${doc.name}\n\n${doc.content}`;
      contextParts.push(docSection);
    }

    // Join and check total length
    let fullContext = contextParts.join('\n\n---\n\n');

    if (fullContext.length > MAX_CONTEXT_CHARS) {
      didTruncateContext = true;
      // Truncate from bottom (remove docs first)
      while (fullContext.length > MAX_CONTEXT_CHARS && contextParts.length > 2) {
        contextParts.pop();
        fullContext = contextParts.join('\n\n---\n\n');
      }
      fullContext += '\n\n[... context truncated ...]';
    }

    // Determine models based on preset
    const useUpgrade = modelPreset === 'upgrade';
    const riskAnalystModel = getRoleModel('riskAnalyst', useUpgrade);
    const pragmatistModel = getRoleModel('pragmatist', useUpgrade);
    const synthesizerModel = getRoleModel('futurePainSynthesizer', useUpgrade);

    // Track total usage
    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let totalCost = 0;

    // Run critiques with Promise.allSettled
    const critiquePromises = [
      chatCompletionWithUsage(RISK_ANALYST_SYSTEM, fullContext, riskAnalystModel),
      messageCompletionWithUsage(PRAGMATIST_SYSTEM, fullContext, pragmatistModel),
    ];

    const critiqueResults = await Promise.allSettled(critiquePromises);

    // Process critique results
    const critiques: FuturePainCritiqueResult[] = [];
    const failedCritiques: string[] = [];

    // Risk Analyst result
    if (critiqueResults[0].status === 'fulfilled') {
      const result = critiqueResults[0].value;
      trackApiCall(result, '/future-pain/run:riskAnalyst');
      totalInputTokens += result.usage.inputTokens;
      totalOutputTokens += result.usage.outputTokens;
      const pricing = getModelConfig(riskAnalystModel);
      totalCost += (result.usage.inputTokens / 1_000_000) * pricing.costPerMillionInput +
                   (result.usage.outputTokens / 1_000_000) * pricing.costPerMillionOutput;
      critiques.push({
        role: 'riskAnalyst',
        model: result.model,
        content: result.content,
        status: 'fulfilled',
      });
    } else {
      failedCritiques.push('riskAnalyst');
      critiques.push({
        role: 'riskAnalyst',
        model: riskAnalystModel,
        content: '',
        status: 'rejected',
        error: critiqueResults[0].reason?.message || 'Unknown error',
      });
    }

    // Pragmatist result
    if (critiqueResults[1].status === 'fulfilled') {
      const result = critiqueResults[1].value;
      trackApiCall(result, '/future-pain/run:pragmatist');
      totalInputTokens += result.usage.inputTokens;
      totalOutputTokens += result.usage.outputTokens;
      const pricing = getModelConfig(pragmatistModel);
      totalCost += (result.usage.inputTokens / 1_000_000) * pricing.costPerMillionInput +
                   (result.usage.outputTokens / 1_000_000) * pricing.costPerMillionOutput;
      critiques.push({
        role: 'pragmatist',
        model: result.model,
        content: result.content,
        status: 'fulfilled',
      });
    } else {
      failedCritiques.push('pragmatist');
      critiques.push({
        role: 'pragmatist',
        model: pragmatistModel,
        content: '',
        status: 'rejected',
        error: critiqueResults[1].reason?.message || 'Unknown error',
      });
    }

    // Check if both critiques failed
    const successfulCritiques = critiques.filter(c => c.status === 'fulfilled');
    if (successfulCritiques.length === 0) {
      res.status(500).json({
        error: 'all_critiques_failed',
        details: critiques.map(c => ({ role: c.role, error: c.error })),
      });
      return;
    }

    // Build synthesis input
    const synthesisInput = `## CONTEXT
${fullContext}

---

## RISK ANALYST CRITIQUE
${critiques[0].status === 'fulfilled' ? critiques[0].content : '[FAILED - Risk Analyst critique unavailable]'}

---

## PRAGMATIST CRITIQUE
${critiques[1].status === 'fulfilled' ? critiques[1].content : '[FAILED - Pragmatist critique unavailable]'}

---

Synthesize these critiques into the required output format. Output ≤${MAX_OUTPUT_WORDS} words.`;

    // Run synthesis
    let synthesisContent: string;
    try {
      const synthesisResult = await chatCompletionWithUsage(
        FUTURE_PAIN_SYNTHESIZER_SYSTEM,
        synthesisInput,
        synthesizerModel
      );
      trackApiCall(synthesisResult, '/future-pain/run:synthesizer');
      totalInputTokens += synthesisResult.usage.inputTokens;
      totalOutputTokens += synthesisResult.usage.outputTokens;
      const pricing = getModelConfig(synthesizerModel);
      totalCost += (synthesisResult.usage.inputTokens / 1_000_000) * pricing.costPerMillionInput +
                   (synthesisResult.usage.outputTokens / 1_000_000) * pricing.costPerMillionOutput;
      synthesisContent = synthesisResult.content;
    } catch (error) {
      res.status(500).json({
        error: 'synthesis_failed',
        critiques: critiques.map(c => ({
          role: c.role,
          status: c.status,
          content: c.content?.slice(0, 500),
        })),
      });
      return;
    }

    // Check output format
    const formatWarning = !checkOutputFormat(synthesisContent);

    // Check word count and truncate if needed
    const wordCount = countWords(synthesisContent);
    let finalOutput = synthesisContent;
    let didTruncateOutput = false;

    if (wordCount > MAX_OUTPUT_WORDS) {
      const truncated = truncateToMaxWords(synthesisContent, MAX_OUTPUT_WORDS);
      finalOutput = truncated.text;
      didTruncateOutput = truncated.truncated;
    }

    // Add warnings to output if needed
    let outputWithWarnings = '';

    if (failedCritiques.length > 0) {
      outputWithWarnings += `## ⚠️ PARTIAL RESULTS\n\nFailed critiques: ${failedCritiques.join(', ')}\n\n`;
    }

    if (formatWarning) {
      outputWithWarnings += `## ⚠️ FORMAT WARNING: Output did not match expected structure.\n\n`;
    }

    if (didTruncateOutput) {
      outputWithWarnings += `## ⚠️ FORMAT WARNING: Output exceeded ${MAX_OUTPUT_WORDS} words and was truncated.\n\n`;
    }

    outputWithWarnings += finalOutput;

    // Build artifact content with header
    const contextHeader = buildContextHeader(
      snapshotId,
      projectRoot,
      docs,
      {
        riskAnalyst: riskAnalystModel,
        pragmatist: pragmatistModel,
        synthesizer: synthesizerModel,
      },
      {
        inputTokens: totalInputTokens,
        outputTokens: totalOutputTokens,
        estimatedCost: totalCost,
      },
      {
        didTruncateContext,
        partialResults: failedCritiques.length > 0,
      }
    );

    const artifactContent = contextHeader + outputWithWarnings;

    // Save artifact
    const artifact = await saveArtifact(artifactContent, snapshotId);

    // Build response
    const response: FuturePainResponse = {
      success: true,
      artifact: {
        filename: artifact.filename,
        path: artifact.path,
      },
      output: {
        markdown: outputWithWarnings,
        wordCount: countWords(finalOutput),
        didTruncateOutput,
        formatWarning,
      },
      models: {
        riskAnalyst: riskAnalystModel,
        pragmatist: pragmatistModel,
        synthesizer: synthesizerModel,
      },
      usage: {
        inputTokens: totalInputTokens,
        outputTokens: totalOutputTokens,
        estimatedCost: totalCost,
      },
      flags: {
        didTruncateContext,
        partialResults: failedCritiques.length > 0,
        failedCritiques,
      },
    };

    res.json(response);

  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error('[future-pain/run] Error:', message);
    res.status(500).json({ error: `Future pain scan failed: ${message}` });
  } finally {
    // Release lock
    runningScans.delete(lockKey);
  }
});

export default router;
