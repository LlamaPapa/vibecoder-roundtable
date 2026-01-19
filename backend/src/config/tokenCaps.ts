/**
 * TOKEN HARD CAP CONFIG
 *
 * Circuit breaker for runaway token usage.
 * This is NOT a budget tool - it's a "something weird is happening" detector.
 *
 * Set TOKEN_HARD_CAP env var to a high value (10x normal max).
 * Fail-fast if missing or invalid - prevents accidental unlimited spend.
 */

// Reserve for output tokens (conservative estimate)
export const OUTPUT_TOKEN_RESERVE = 4000;

// Lazy-loaded token hard cap (validated on first access)
let _tokenHardCap: number | null = null;

/**
 * Get the TOKEN_HARD_CAP value. Validates and caches on first access.
 * Throws if TOKEN_HARD_CAP is missing or invalid.
 */
export function getTokenHardCap(): number {
  if (_tokenHardCap !== null) {
    return _tokenHardCap;
  }

  const envValue = process.env.TOKEN_HARD_CAP;

  if (!envValue) {
    throw new Error(
      'TOKEN_HARD_CAP environment variable is required.\n' +
      'Set it to a high value (e.g., 200000) to act as a circuit breaker.\n' +
      'Example: TOKEN_HARD_CAP=200000'
    );
  }

  const parsed = parseInt(envValue, 10);

  if (!Number.isFinite(parsed) || parsed < 1) {
    throw new Error(
      `TOKEN_HARD_CAP must be a positive integer >= 1. Got: "${envValue}"`
    );
  }

  _tokenHardCap = parsed;

  // Log on startup (but don't log in tests)
  if (process.env.NODE_ENV !== 'test') {
    console.log(`[tokenCaps] TOKEN_HARD_CAP=${_tokenHardCap} (circuit breaker enabled)`);
  }

  return _tokenHardCap;
}

// For backwards compatibility - will be called when middleware runs
export const TOKEN_HARD_CAP = {
  get value() {
    return getTokenHardCap();
  }
};
