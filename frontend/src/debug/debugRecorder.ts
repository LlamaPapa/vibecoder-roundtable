import type {
  DebugBundle,
  DebugUIEvent,
  DebugNetworkEvent,
  DebugConsoleEvent,
  DebugBackendBundle,
} from '../types';

// Max size for response body capture (5KB)
const RESPONSE_BODY_CAP = 5 * 1024;

// Capture state
interface CaptureState {
  active: boolean;
  traceId: string;
  snapshotId: string | null;
  sessionId: string;
  startedAt: string;
  ui: DebugUIEvent[];
  network: DebugNetworkEvent[];
  console: DebugConsoleEvent[];
  backend: DebugBackendBundle | null;
}

let captureState: CaptureState | null = null;

// Original console methods
const originalConsole = {
  log: console.log.bind(console),
  warn: console.warn.bind(console),
  error: console.error.bind(console),
  info: console.info.bind(console),
  debug: console.debug.bind(console),
};

// Original error handlers
let originalOnError: OnErrorEventHandler | null = null;
let originalOnUnhandledRejection: ((event: PromiseRejectionEvent) => void) | null = null;

// Generate a simple unique ID
function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

// Serialize args for console capture (handle circular refs)
function serializeArgs(args: unknown[]): unknown[] {
  return args.map(arg => {
    try {
      if (typeof arg === 'object' && arg !== null) {
        return JSON.parse(JSON.stringify(arg, (_, value) => {
          if (typeof value === 'function') return '[Function]';
          if (value instanceof Error) {
            return { name: value.name, message: value.message, stack: value.stack };
          }
          return value;
        }));
      }
      return arg;
    } catch {
      return String(arg);
    }
  });
}

// Trim response body to cap
function trimBody(body: string | null | undefined): string | undefined {
  if (!body) return undefined;
  if (body.length <= RESPONSE_BODY_CAP) return body;
  return body.slice(0, RESPONSE_BODY_CAP) + `... [truncated, ${body.length - RESPONSE_BODY_CAP} more bytes]`;
}

// Install console hooks
function installConsoleHooks(): void {
  const levels: Array<'log' | 'warn' | 'error' | 'info' | 'debug'> = ['log', 'warn', 'error', 'info', 'debug'];

  for (const level of levels) {
    console[level] = (...args: unknown[]) => {
      // Call original first
      originalConsole[level](...args);

      // Record if capturing
      if (captureState?.active) {
        const event: DebugConsoleEvent = {
          type: 'console',
          level,
          timestamp: new Date().toISOString(),
          args: serializeArgs(args),
        };
        captureState.console.push(event);
      }
    };
  }
}

// Restore console
function restoreConsole(): void {
  const levels: Array<'log' | 'warn' | 'error' | 'info' | 'debug'> = ['log', 'warn', 'error', 'info', 'debug'];
  for (const level of levels) {
    console[level] = originalConsole[level];
  }
}

// Install error handlers
function installErrorHandlers(): void {
  originalOnError = window.onerror;
  originalOnUnhandledRejection = window.onunhandledrejection as ((event: PromiseRejectionEvent) => void) | null;

  window.onerror = (message, source, lineno, colno, error) => {
    if (captureState?.active) {
      const event: DebugUIEvent = {
        type: 'ui',
        subtype: 'error',
        timestamp: new Date().toISOString(),
        data: {
          message: String(message),
          source,
          lineno,
          colno,
          error: error ? { name: error.name, message: error.message, stack: error.stack } : null,
        },
      };
      captureState.ui.push(event);
    }

    // Call original if exists
    if (originalOnError) {
      return originalOnError(message, source, lineno, colno, error);
    }
    return false;
  };

  window.onunhandledrejection = (event: PromiseRejectionEvent) => {
    if (captureState?.active) {
      const reason = event.reason;
      const uiEvent: DebugUIEvent = {
        type: 'ui',
        subtype: 'unhandledrejection',
        timestamp: new Date().toISOString(),
        data: {
          reason: reason instanceof Error
            ? { name: reason.name, message: reason.message, stack: reason.stack }
            : String(reason),
        },
      };
      captureState.ui.push(uiEvent);
    }

    // Call original if exists
    if (originalOnUnhandledRejection) {
      originalOnUnhandledRejection(event);
    }
  };
}

// Restore error handlers
function restoreErrorHandlers(): void {
  window.onerror = originalOnError;
  window.onunhandledrejection = originalOnUnhandledRejection as OnErrorEventHandler;
}

// Get current session ID from sessionStorage
function getCurrentSessionId(): string {
  let sessionId = sessionStorage.getItem('roundtable-session-id');
  if (!sessionId) {
    sessionId = `session-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    sessionStorage.setItem('roundtable-session-id', sessionId);
  }
  return sessionId;
}

// Start a debug capture session
export function startCapture(traceId: string, snapshotId: string | null): void {
  if (captureState?.active) {
    console.warn('[DebugRecorder] Capture already active, stopping previous capture');
    stopCapture();
  }

  captureState = {
    active: true,
    traceId,
    snapshotId,
    sessionId: getCurrentSessionId(),
    startedAt: new Date().toISOString(),
    ui: [],
    network: [],
    console: [],
    backend: null,
  };

  installConsoleHooks();
  installErrorHandlers();

  originalConsole.log('[DebugRecorder] Capture started', { traceId, snapshotId });
}

// Stop capture
export function stopCapture(): void {
  if (!captureState?.active) return;

  captureState.active = false;
  restoreConsole();
  restoreErrorHandlers();

  originalConsole.log('[DebugRecorder] Capture stopped');
}

// Check if capture is active
export function isCapturing(): boolean {
  return captureState?.active ?? false;
}

// Get active trace ID
export function getActiveTraceId(): string | null {
  return captureState?.active ? captureState.traceId : null;
}

// Record a UI event
export function recordUI(subtype: DebugUIEvent['subtype'], data: Record<string, unknown>): void {
  if (!captureState?.active) return;

  const event: DebugUIEvent = {
    type: 'ui',
    subtype,
    timestamp: new Date().toISOString(),
    data,
  };
  captureState.ui.push(event);
}

// Record a network event (called by debugFetch)
export function recordNetwork(event: Omit<DebugNetworkEvent, 'type'>): void {
  if (!captureState?.active) return;

  captureState.network.push({
    type: 'network',
    ...event,
  });
}

// Set backend bundle (after fetching from server)
export function setBackendBundle(bundle: DebugBackendBundle): void {
  if (!captureState) return;
  captureState.backend = bundle;
}

// Export the current bundle
export function exportBundle(): DebugBundle | null {
  if (!captureState) return null;

  return {
    version: '1.0',
    traceId: captureState.traceId,
    sessionId: captureState.sessionId,
    snapshotId: captureState.snapshotId,
    captureStartedAt: captureState.startedAt,
    captureEndedAt: captureState.active ? null : new Date().toISOString(),
    frontend: {
      ui: [...captureState.ui],
      network: [...captureState.network],
      console: [...captureState.console],
    },
    backend: captureState.backend,
  };
}

// Get network events (for live display)
export function getNetworkEvents(): DebugNetworkEvent[] {
  return captureState?.network ?? [];
}

// Get the current snapshot ID
export function getCaptureSnapshotId(): string | null {
  return captureState?.snapshotId ?? null;
}

// Update snapshot ID (in case it wasn't available at start)
export function updateSnapshotId(snapshotId: string): void {
  if (captureState) {
    captureState.snapshotId = snapshotId;
  }
}

// Debug fetch wrapper that records network events
export async function debugFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const id = generateId();
  const startTime = Date.now();
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const method = init?.method || 'GET';

  // Extract headers for logging
  const requestHeaders: Record<string, string> = {};
  if (init?.headers) {
    const headers = new Headers(init.headers);
    headers.forEach((value, key) => {
      requestHeaders[key] = value;
    });
  }

  try {
    const response = await fetch(input, init);
    const duration = Date.now() - startTime;

    // Extract response headers
    const responseHeaders: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      responseHeaders[key] = value;
    });

    // Clone response to read body without consuming it
    const clonedResponse = response.clone();
    let responseBody: string | undefined;
    try {
      const text = await clonedResponse.text();
      responseBody = trimBody(text);
    } catch {
      responseBody = '[Unable to read response body]';
    }

    recordNetwork({
      id,
      timestamp: new Date(startTime).toISOString(),
      method,
      url,
      status: response.status,
      duration,
      requestHeaders,
      responseHeaders,
      responseBody,
    });

    return response;
  } catch (error) {
    const duration = Date.now() - startTime;

    recordNetwork({
      id,
      timestamp: new Date(startTime).toISOString(),
      method,
      url,
      status: null,
      duration,
      requestHeaders,
      error: error instanceof Error ? error.message : String(error),
    });

    throw error;
  }
}
