/**
 * CONFIG ROUTES
 *
 * Exposes runtime configuration to the frontend.
 * Currently only exposes tokenHardCap for the circuit breaker UI.
 */

import { Router, Request, Response } from 'express';
import { getTokenHardCap, OUTPUT_TOKEN_RESERVE } from '../config/tokenCaps.js';

const router = Router();

/**
 * GET /api/config
 * Returns runtime configuration values for frontend use.
 */
router.get('/', (_req: Request, res: Response) => {
  res.json({
    tokenHardCap: getTokenHardCap(),
    outputTokenReserve: OUTPUT_TOKEN_RESERVE,
  });
});

export default router;
