import { Request, Response, NextFunction } from 'express';
import {
  getSessionIdFromRequest,
  isIntentConfirmed,
  getConfirmationByProjectRoot,
  getConfirmationBySnapshot,
} from '../services/intentSession.js';

/**
 * Middleware to require confirmed intent before allowing generation endpoints.
 *
 * Point A (align): Requires confirmation by projectRoot
 * Point B (synthesize): Requires confirmation by snapshotId
 *
 * Returns 403 { error: "INTENT_NOT_CONFIRMED" } if not confirmed.
 *
 * Usage:
 *   router.post('/align', requireConfirmedIntent('projectRoot'), async (req, res) => { ... });
 *   router.post('/synthesize', requireConfirmedIntent('snapshot'), async (req, res) => { ... });
 */
export function requireConfirmedIntent(mode: 'projectRoot' | 'snapshot') {
  return (req: Request, res: Response, next: NextFunction) => {
    const sessionId = getSessionIdFromRequest(req);

    if (mode === 'projectRoot') {
      // Point A: Check by projectRoot from request body
      const { projectRoot, discussion } = req.body;

      if (!projectRoot || typeof projectRoot !== 'string') {
        return res.status(400).json({ error: 'projectRoot is required' });
      }

      const confirmation = getConfirmationByProjectRoot(sessionId, projectRoot);

      if (!confirmation?.confirmedIntent || !confirmation.confirmedIntentText) {
        console.log(`[requireConfirmedIntent] BLOCKED: projectRoot=${projectRoot}, sessionId=${sessionId}, no confirmation`);
        return res.status(403).json({ error: 'INTENT_NOT_CONFIRMED' });
      }

      // Attach confirmed text to request for the endpoint to use
      (req as any).confirmedIntentText = confirmation.confirmedIntentText;

      console.log(`[requireConfirmedIntent] ALLOWED: projectRoot=${projectRoot}, sessionId=${sessionId}`);
      return next();
    }

    if (mode === 'snapshot') {
      // Point B: Check by snapshotId from request body
      const { snapshot } = req.body;
      const snapshotId = snapshot?.snapshotId;
      const projectRoot = snapshot?.projectRoot;

      if (!snapshotId || typeof snapshotId !== 'string') {
        return res.status(400).json({ error: 'snapshot.snapshotId is required' });
      }

      // First try snapshotId
      const snapshotConfirmation = getConfirmationBySnapshot(sessionId, snapshotId);
      if (snapshotConfirmation?.confirmedIntent && snapshotConfirmation.confirmedIntentText) {
        (req as any).confirmedIntentText = snapshotConfirmation.confirmedIntentText;
        console.log(`[requireConfirmedIntent] ALLOWED: snapshotId=${snapshotId}, sessionId=${sessionId}`);
        return next();
      }

      // Fallback: try projectRoot (in case copy didn't happen yet)
      if (projectRoot && typeof projectRoot === 'string') {
        const projectConfirmation = getConfirmationByProjectRoot(sessionId, projectRoot);
        if (projectConfirmation?.confirmedIntent && projectConfirmation.confirmedIntentText) {
          (req as any).confirmedIntentText = projectConfirmation.confirmedIntentText;
          console.log(`[requireConfirmedIntent] ALLOWED (via projectRoot): snapshotId=${snapshotId}, projectRoot=${projectRoot}, sessionId=${sessionId}`);
          return next();
        }
      }

      console.log(`[requireConfirmedIntent] BLOCKED: snapshotId=${snapshotId}, projectRoot=${projectRoot || 'none'}, sessionId=${sessionId}, no confirmation`);
      return res.status(403).json({ error: 'INTENT_NOT_CONFIRMED' });
    }

    // Unknown mode
    return res.status(500).json({ error: 'Invalid middleware configuration' });
  };
}

/**
 * Get the confirmed intent text from the request (attached by middleware)
 */
export function getConfirmedIntentText(req: Request): string | null {
  return (req as any).confirmedIntentText || null;
}
