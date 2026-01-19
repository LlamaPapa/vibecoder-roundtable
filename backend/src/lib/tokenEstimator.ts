/**
 * TOKEN ESTIMATOR
 *
 * Conservative token estimation for circuit breaker purposes.
 * Uses chars/3 heuristic (conservative - real tokenizers typically get chars/4).
 *
 * This is NOT meant to be precise - it's meant to catch runaway requests.
 */

import { OUTPUT_TOKEN_RESERVE } from '../config/tokenCaps.js';

/**
 * Estimate tokens from a string using conservative heuristic.
 * Uses ceil(chars / 3) which overestimates compared to actual tokenizers.
 */
export function estimateTokens(text: string | null | undefined): number {
  if (!text) return 0;
  return Math.ceil(text.length / 3);
}

/**
 * Estimate total tokens for a roundtable-style request.
 * Includes all text that will be sent to the model.
 */
export function estimateTokensForRequest(body: Record<string, unknown>): number {
  let total = 0;

  // Recursively sum all string values in the body
  const countStrings = (obj: unknown): void => {
    if (typeof obj === 'string') {
      total += estimateTokens(obj);
    } else if (Array.isArray(obj)) {
      obj.forEach(countStrings);
    } else if (obj && typeof obj === 'object') {
      Object.values(obj).forEach(countStrings);
    }
  };

  countStrings(body);

  // Add reserve for output tokens
  total += OUTPUT_TOKEN_RESERVE;

  return total;
}

/**
 * Format token count for display.
 */
export function formatTokenCount(tokens: number): string {
  if (tokens >= 1000000) {
    return `${(tokens / 1000000).toFixed(1)}M`;
  }
  if (tokens >= 1000) {
    return `${(tokens / 1000).toFixed(1)}K`;
  }
  return tokens.toString();
}
