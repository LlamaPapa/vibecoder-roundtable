import { Router, Request, Response } from 'express';
import { getBundle } from '../services/debugStore.js';
import { getSessionIdFromRequest } from '../services/intentSession.js';

const router = Router();

// GET /api/debug/bundle/:traceId
// Returns the backend portion of the debug bundle for a trace
// Requires matching X-Session-ID for security
router.get('/bundle/:traceId', (req: Request, res: Response) => {
  const { traceId } = req.params;
  const sessionId = getSessionIdFromRequest(req);

  if (!traceId) {
    res.status(400).json({ error: 'Missing traceId parameter' });
    return;
  }

  const bundle = getBundle(traceId, sessionId);

  if (!bundle) {
    res.status(404).json({
      error: 'Bundle not found or session mismatch',
      hint: 'The trace may have expired or belongs to a different session',
    });
    return;
  }

  res.json(bundle);
});

export default router;
