import { Router, Request, Response } from 'express';
import { messageCompletionWithUsage } from '../providers/anthropic.js';
import { trackApiCall } from '../services/costTracker.js';
import { enforceTokenHardCap } from '../middleware/enforceTokenHardCap.js';
import {
  getSessionIdFromRequest,
  setConfirmationByProjectRoot,
  setConfirmationBySnapshot,
  getConfirmationByProjectRoot,
  getConfirmationBySnapshot,
  clearConfirmationByProjectRoot,
  clearConfirmationBySnapshot,
  setLastParaphrase,
  hashText,
} from '../services/intentSession.js';
import {
  INTENT_MAX_CHARS,
  PARAPHRASE_MAX_CHARS,
  type IntentParaphraseResult,
  type IntentConfirmResponse,
  type IntentSchema,
} from '../types/index.js';

const router = Router();

// Manual validation for paraphrase response (no zod dependency)
function validateParaphraseResponse(data: unknown): { paraphraseOneLine: string; intentSchema: IntentSchema } | null {
  if (!data || typeof data !== 'object') return null;

  const obj = data as Record<string, unknown>;

  // Validate paraphraseOneLine
  if (typeof obj.paraphraseOneLine !== 'string') return null;
  if (obj.paraphraseOneLine.length > PARAPHRASE_MAX_CHARS) {
    // Truncate if too long instead of failing
    obj.paraphraseOneLine = obj.paraphraseOneLine.slice(0, PARAPHRASE_MAX_CHARS);
  }

  // Validate intentSchema (optional fields)
  const schema: IntentSchema = {};
  if (obj.intentSchema && typeof obj.intentSchema === 'object') {
    const s = obj.intentSchema as Record<string, unknown>;
    if (typeof s.goal === 'string') schema.goal = s.goal;
    if (typeof s.targetUser === 'string') schema.targetUser = s.targetUser;
    if (Array.isArray(s.keyOutputs)) schema.keyOutputs = s.keyOutputs.filter(x => typeof x === 'string');
    if (Array.isArray(s.constraints)) schema.constraints = s.constraints.filter(x => typeof x === 'string');
  }

  return {
    paraphraseOneLine: obj.paraphraseOneLine as string,
    intentSchema: schema,
  };
}

// System prompt for single composite paraphrase call
const PARAPHRASE_SYSTEM_PROMPT = `You are an intent summarizer. Given a user's feature description or project intent, you must:

1. Create a ONE-SENTENCE paraphrase (max 120 chars) that captures the core goal
2. Extract a structured schema with optional fields

Respond with ONLY valid JSON in this exact format:
{
  "paraphraseOneLine": "A single sentence summary, max 120 characters",
  "intentSchema": {
    "goal": "The primary goal or outcome",
    "targetUser": "Who will use this (if mentioned)",
    "keyOutputs": ["deliverable 1", "deliverable 2"],
    "constraints": ["constraint 1", "constraint 2"]
  }
}

Rules:
- paraphraseOneLine MUST be under 120 characters
- Only include schema fields that are clearly mentioned or strongly implied
- If something isn't mentioned, omit the field entirely
- Do NOT add assumptions or features not in the input
- Return ONLY the JSON, no markdown, no explanations`;

/**
 * POST /api/intent/paraphrase
 * Single composite call: paraphrase + schema extraction
 * Protected by token hard cap (calls LLM)
 */
router.post('/paraphrase', enforceTokenHardCap, async (req: Request, res: Response) => {
  try {
    const { projectRoot, text, point } = req.body;

    // Validate required fields
    if (!projectRoot || typeof projectRoot !== 'string') {
      return res.status(400).json({ error: 'projectRoot is required' });
    }

    if (!text || typeof text !== 'string') {
      return res.status(400).json({
        paraphraseOneLine: null,
        intentSchema: null,
        error: 'EMPTY_TEXT',
      } as IntentParaphraseResult);
    }

    const trimmedText = text.trim();
    if (trimmedText.length === 0) {
      return res.status(400).json({
        paraphraseOneLine: null,
        intentSchema: null,
        error: 'EMPTY_TEXT',
      } as IntentParaphraseResult);
    }

    if (trimmedText.length > INTENT_MAX_CHARS) {
      return res.status(400).json({
        paraphraseOneLine: null,
        intentSchema: null,
        error: 'TEXT_TOO_LONG',
      } as IntentParaphraseResult);
    }

    // Use fast model for paraphrase (cost-efficient)
    const model = 'opus-4.5';

    // Make single model call
    let result = await messageCompletionWithUsage(
      PARAPHRASE_SYSTEM_PROMPT,
      `User's intent:\n\n${trimmedText}`,
      model
    );

    // Track cost
    trackApiCall(result, '/api/intent/paraphrase');

    // Parse and validate response
    let parsed: { paraphraseOneLine: string; intentSchema: IntentSchema } | null;

    // Clean up response (remove markdown if present)
    let content = result.content.trim();
    if (content.startsWith('```json')) {
      content = content.slice(7);
    }
    if (content.startsWith('```')) {
      content = content.slice(3);
    }
    if (content.endsWith('```')) {
      content = content.slice(0, -3);
    }
    content = content.trim();

    try {
      const rawParsed = JSON.parse(content);
      parsed = validateParaphraseResponse(rawParsed);
    } catch {
      parsed = null;
    }

    if (!parsed) {
      // Retry once with stricter instruction
      console.log('Paraphrase parse failed, retrying with stricter prompt...');

      result = await messageCompletionWithUsage(
        PARAPHRASE_SYSTEM_PROMPT + '\n\nCRITICAL: Return ONLY valid JSON. No markdown code blocks. No explanations.',
        `User's intent:\n\n${trimmedText}`,
        model
      );

      // Track retry cost
      trackApiCall(result, '/api/intent/paraphrase (retry)');

      content = result.content.trim();
      if (content.startsWith('```json')) {
        content = content.slice(7);
      }
      if (content.startsWith('```')) {
        content = content.slice(3);
      }
      if (content.endsWith('```')) {
        content = content.slice(0, -3);
      }
      content = content.trim();

      try {
        const rawParsed = JSON.parse(content);
        parsed = validateParaphraseResponse(rawParsed);
      } catch {
        parsed = null;
      }

      if (!parsed) {
        // Still failed after retry
        console.error('Paraphrase failed after retry:', result.content);
        return res.status(200).json({
          paraphraseOneLine: null,
          intentSchema: null,
          error: 'PARAPHRASE_INVALID',
        } as IntentParaphraseResult);
      }
    }

    // Store last paraphrase for UX reuse
    const sessionId = getSessionIdFromRequest(req);
    setLastParaphrase(sessionId, projectRoot, parsed.paraphraseOneLine, parsed.intentSchema);

    // Log metadata only (not full text)
    console.log(`[intent/paraphrase] projectRoot=${projectRoot}, point=${point || 'unknown'}, success=true`);

    return res.json({
      paraphraseOneLine: parsed.paraphraseOneLine,
      intentSchema: parsed.intentSchema,
    } as IntentParaphraseResult);

  } catch (error) {
    console.error('Error in /api/intent/paraphrase:', error);
    return res.status(500).json({
      paraphraseOneLine: null,
      intentSchema: null,
      error: 'PARAPHRASE_INVALID',
    } as IntentParaphraseResult);
  }
});

/**
 * POST /api/intent/confirm
 * Write confirmed state to server session
 */
router.post('/confirm', async (req: Request, res: Response) => {
  try {
    const { snapshotId, projectRoot, confirmedIntent, text } = req.body;

    // Validate required fields
    if (!projectRoot || typeof projectRoot !== 'string') {
      return res.status(400).json({ error: 'projectRoot is required' });
    }

    if (typeof confirmedIntent !== 'boolean') {
      return res.status(400).json({ error: 'confirmedIntent must be a boolean' });
    }

    const sessionId = getSessionIdFromRequest(req);

    if (confirmedIntent === true) {
      // Confirming: require text
      if (!text || typeof text !== 'string' || text.trim().length === 0) {
        return res.status(400).json({ error: 'text is required when confirming intent' });
      }

      const trimmedText = text.trim();
      const confirmation = {
        confirmedIntent: true,
        confirmedIntentText: trimmedText,
        confirmedTextHash: hashText(trimmedText),
        updatedAt: Date.now(),
        projectRoot,
      };

      // Store by projectRoot (Point A, before snapshot)
      setConfirmationByProjectRoot(sessionId, projectRoot, confirmation);

      // Also store by snapshotId if provided (Point B, after snapshot)
      if (snapshotId && typeof snapshotId === 'string') {
        setConfirmationBySnapshot(sessionId, snapshotId, confirmation);
      }

      console.log(`[intent/confirm] sessionId=${sessionId}, projectRoot=${projectRoot}, snapshotId=${snapshotId || 'none'}, confirmed=true`);

      return res.json({
        projectRoot,
        snapshotId: snapshotId || undefined,
        confirmedIntent: true,
        confirmedIntentTextPresent: true,
      } as IntentConfirmResponse);

    } else {
      // Rejecting/clearing: invalidate confirmation
      clearConfirmationByProjectRoot(sessionId, projectRoot);

      if (snapshotId && typeof snapshotId === 'string') {
        clearConfirmationBySnapshot(sessionId, snapshotId);
      }

      console.log(`[intent/confirm] sessionId=${sessionId}, projectRoot=${projectRoot}, snapshotId=${snapshotId || 'none'}, confirmed=false (cleared)`);

      return res.json({
        projectRoot,
        snapshotId: snapshotId || undefined,
        confirmedIntent: false,
        confirmedIntentTextPresent: false,
      } as IntentConfirmResponse);
    }

  } catch (error) {
    console.error('Error in /api/intent/confirm:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/intent/status
 * Check if intent is confirmed for a given projectRoot/snapshotId
 */
router.get('/status', async (req: Request, res: Response) => {
  try {
    const { projectRoot, snapshotId } = req.query;

    if (!projectRoot || typeof projectRoot !== 'string') {
      return res.status(400).json({ error: 'projectRoot query param is required' });
    }

    const sessionId = getSessionIdFromRequest(req);

    // Check snapshotId first if provided
    if (snapshotId && typeof snapshotId === 'string') {
      const snapshotConfirmation = getConfirmationBySnapshot(sessionId, snapshotId);
      if (snapshotConfirmation?.confirmedIntent && snapshotConfirmation.confirmedIntentText) {
        return res.json({
          projectRoot,
          snapshotId,
          isConfirmed: true,
          confirmedTextHash: snapshotConfirmation.confirmedTextHash,
        });
      }
    }

    // Check projectRoot
    const projectConfirmation = getConfirmationByProjectRoot(sessionId, projectRoot);
    if (projectConfirmation?.confirmedIntent && projectConfirmation.confirmedIntentText) {
      return res.json({
        projectRoot,
        snapshotId: snapshotId || undefined,
        isConfirmed: true,
        confirmedTextHash: projectConfirmation.confirmedTextHash,
      });
    }

    return res.json({
      projectRoot,
      snapshotId: snapshotId || undefined,
      isConfirmed: false,
    });

  } catch (error) {
    console.error('Error in /api/intent/status:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
