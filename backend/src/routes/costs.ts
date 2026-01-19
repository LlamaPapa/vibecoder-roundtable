import { Router, Request, Response } from 'express';
import { getSessionCosts, resetSessionCosts, getCostSummary } from '../services/costTracker.js';

const router = Router();

// Get current session costs
router.get('/', (_req: Request, res: Response) => {
  const costs = getSessionCosts();
  res.json(costs);
});

// Get human-readable summary
router.get('/summary', (_req: Request, res: Response) => {
  const summary = getCostSummary();
  res.type('text/plain').send(summary);
});

// Reset session costs
router.post('/reset', (_req: Request, res: Response) => {
  resetSessionCosts();
  res.json({ message: 'Session costs reset', sessionStart: new Date().toISOString() });
});

export default router;
