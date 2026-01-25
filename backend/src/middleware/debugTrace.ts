import type { Request, Response, NextFunction } from 'express';
import { recordRequest, recordLog } from '../services/debugStore.js';
import { getSessionIdFromRequest } from '../services/intentSession.js';

// Extend Express Request to include traceId
declare global {
  namespace Express {
    interface Request {
      traceId?: string;
    }
  }
}

// Middleware that extracts X-Trace-ID and records requests
export function debugTraceMiddleware(req: Request, res: Response, next: NextFunction): void {
  const traceId = req.headers['x-trace-id'];

  // If no trace ID header, pass through
  if (!traceId || typeof traceId !== 'string') {
    next();
    return;
  }

  // Attach traceId to request for use in logging
  req.traceId = traceId;

  const sessionId = getSessionIdFromRequest(req);
  const startTime = Date.now();

  // Log the incoming request
  recordLog(traceId, sessionId, 'info', `[${req.method}] ${req.path}`, {
    query: req.query,
    body: req.body ? Object.keys(req.body) : undefined,
  });

  // Echo trace ID in response header
  res.setHeader('X-Trace-ID', traceId);

  // Capture response finish to record request
  res.on('finish', () => {
    const duration = Date.now() - startTime;
    recordRequest(traceId, sessionId, req.method, req.path, res.statusCode, duration);

    // Log completion with timing
    recordLog(traceId, sessionId, 'info', `[${req.method}] ${req.path} completed`, {
      status: res.statusCode,
      duration,
    });
  });

  next();
}

// Helper to log with trace context (can be called from anywhere with req)
export function traceLog(
  req: Request,
  level: 'info' | 'warn' | 'error' | 'debug',
  message: string,
  meta?: Record<string, unknown>
): void {
  const traceId = req.traceId;
  if (!traceId) return;

  const sessionId = getSessionIdFromRequest(req);
  recordLog(traceId, sessionId, level, message, meta);

  // Also log to console with trace context
  const prefix = `[trace:${traceId.slice(0, 12)}]`;
  switch (level) {
    case 'error':
      console.error(prefix, message, meta || '');
      break;
    case 'warn':
      console.warn(prefix, message, meta || '');
      break;
    case 'debug':
      console.debug(prefix, message, meta || '');
      break;
    default:
      console.log(prefix, message, meta || '');
  }
}
