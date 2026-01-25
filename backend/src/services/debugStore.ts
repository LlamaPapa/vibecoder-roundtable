import type {
  DebugRequestEntry,
  DebugLogEntry,
  DebugTraceData,
  DebugBackendBundle,
} from '../types/index.js';

// In-memory store for debug traces, keyed by traceId
const traceStore: Map<string, DebugTraceData> = new Map();

// Max traces to keep (prevent memory bloat)
const MAX_TRACES = 100;

// Max entries per trace
const MAX_REQUESTS_PER_TRACE = 200;
const MAX_LOGS_PER_TRACE = 500;

// Generate a simple unique ID
function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

// Get or create trace data for a traceId
function getOrCreateTrace(traceId: string, sessionId: string): DebugTraceData {
  let trace = traceStore.get(traceId);
  if (!trace) {
    // Evict oldest traces if at capacity
    if (traceStore.size >= MAX_TRACES) {
      const oldestKey = traceStore.keys().next().value;
      if (oldestKey) {
        traceStore.delete(oldestKey);
      }
    }

    trace = {
      traceId,
      sessionId,
      requests: [],
      logs: [],
      createdAt: new Date().toISOString(),
    };
    traceStore.set(traceId, trace);
  }
  return trace;
}

// Record a request for a trace
export function recordRequest(
  traceId: string,
  sessionId: string,
  method: string,
  path: string,
  status: number,
  duration: number
): void {
  const trace = getOrCreateTrace(traceId, sessionId);

  // Don't exceed max requests
  if (trace.requests.length >= MAX_REQUESTS_PER_TRACE) {
    trace.requests.shift(); // Remove oldest
  }

  const entry: DebugRequestEntry = {
    id: generateId(),
    timestamp: new Date().toISOString(),
    method,
    path,
    status,
    duration,
    traceId,
    sessionId,
  };

  trace.requests.push(entry);
}

// Record a log entry for a trace
export function recordLog(
  traceId: string,
  sessionId: string,
  level: DebugLogEntry['level'],
  message: string,
  meta?: Record<string, unknown>
): void {
  const trace = getOrCreateTrace(traceId, sessionId);

  // Don't exceed max logs
  if (trace.logs.length >= MAX_LOGS_PER_TRACE) {
    trace.logs.shift(); // Remove oldest
  }

  const entry: DebugLogEntry = {
    id: generateId(),
    timestamp: new Date().toISOString(),
    level,
    message,
    meta,
    traceId,
    sessionId,
  };

  trace.logs.push(entry);
}

// Get the debug bundle for a trace
export function getBundle(traceId: string, requestingSessionId: string): DebugBackendBundle | null {
  const trace = traceStore.get(traceId);

  if (!trace) {
    return null;
  }

  // Security check: only allow same sessionId to retrieve bundle
  if (trace.sessionId !== requestingSessionId) {
    console.warn(
      `[debugStore] Session mismatch: trace belongs to ${trace.sessionId}, requested by ${requestingSessionId}`
    );
    return null;
  }

  return {
    traceId: trace.traceId,
    sessionId: trace.sessionId,
    requests: [...trace.requests],
    logs: [...trace.logs],
    capturedAt: new Date().toISOString(),
  };
}

// Check if a trace exists
export function hasTrace(traceId: string): boolean {
  return traceStore.has(traceId);
}

// Clear all traces (for testing)
export function clearAllTraces(): void {
  traceStore.clear();
}

// Get all trace IDs (for debugging)
export function getAllTraceIds(): string[] {
  return Array.from(traceStore.keys());
}
