/**
 * TOKEN HARD CAP MIDDLEWARE
 *
 * Circuit breaker that rejects requests estimated to exceed the token cap.
 * Returns 413 (Payload Too Large) with exact JSON: { error: "token_cap_exceeded", cap: N }
 *
 * Apply this middleware BEFORE any route that calls an LLM provider.
 */

import { Request, Response, NextFunction } from 'express';
import { getTokenHardCap } from '../config/tokenCaps.js';
import { estimateTokensForRequest, formatTokenCount } from '../lib/tokenEstimator.js';

export function enforceTokenHardCap(req: Request, res: Response, next: NextFunction): void {
  const tokenHardCap = getTokenHardCap();
  const estimatedTokens = estimateTokensForRequest(req.body || {});

  if (estimatedTokens > tokenHardCap) {
    // Log sanitized info (no prompt content)
    console.log(
      `[tokenCap] BLOCKED: ${req.method} ${req.path} - ` +
      `estimated=${formatTokenCount(estimatedTokens)} cap=${formatTokenCount(tokenHardCap)}`
    );

    // Return 413 with exact JSON response
    res.status(413).json({
      error: 'token_cap_exceeded',
      cap: tokenHardCap,
    });
    return;
  }

  // Under cap - proceed
  next();
}
