# UI Debugger Specification

## Overview

The UI Debugger is a correlation tool that captures and bundles:
- **Frontend UI events** (errors, console logs)
- **Network requests** (method, path, status, duration, response body)
- **Backend logs** (request summaries, log entries)

All events are tied together with a shared `traceId`, enabling full-stack debugging from a single exported JSON bundle.

## Architecture

### Trace ID Propagation

1. **Frontend generates traceId** when capture starts
2. **All API calls include `X-Trace-ID` header** during capture
3. **Backend middleware** reads the header and:
   - Attaches `traceId` to the request object
   - Records request/response metadata
   - Logs with trace context
   - Echoes `X-Trace-ID` in response headers

### Data Flow

```
Frontend (capture)          Backend (trace)
┌─────────────────┐        ┌─────────────────┐
│ debugRecorder   │        │ debugTrace MW   │
│                 │        │                 │
│ - console hook  │───────▶│ - read X-Trace  │
│ - error handler │ fetch  │ - record req    │
│ - network wrap  │        │ - record logs   │
│                 │◀───────│ - echo header   │
└─────────────────┘        └─────────────────┘
         │                          │
         ▼                          ▼
┌─────────────────┐        ┌─────────────────┐
│ DebugBundle     │◀───────│ debugStore      │
│ (exported JSON) │  GET   │ (in-memory)     │
└─────────────────┘        └─────────────────┘
```

## Required Headers

| Header | Direction | Purpose |
|--------|-----------|---------|
| `X-Session-ID` | Frontend → Backend | Session identification |
| `X-Trace-ID` | Frontend → Backend | Debug trace correlation |
| `X-Trace-ID` | Backend → Frontend | Echo for confirmation |

## Debug Bundle Shape

```typescript
interface DebugBundle {
  version: '1.0';
  traceId: string;
  sessionId: string;
  snapshotId: string | null;
  captureStartedAt: string;  // ISO timestamp
  captureEndedAt: string | null;
  frontend: {
    ui: DebugUIEvent[];
    network: DebugNetworkEvent[];
    console: DebugConsoleEvent[];
  };
  backend: DebugBackendBundle | null;
}
```

### Frontend Event Types

```typescript
interface DebugUIEvent {
  type: 'ui';
  subtype: 'click' | 'input' | 'error' | 'unhandledrejection' | 'custom';
  timestamp: string;
  data: Record<string, unknown>;
}

interface DebugNetworkEvent {
  type: 'network';
  id: string;
  timestamp: string;
  method: string;
  url: string;
  status: number | null;  // null if request failed
  duration: number;       // ms
  requestHeaders?: Record<string, string>;
  responseHeaders?: Record<string, string>;
  responseBody?: string;  // capped at 5KB
  error?: string;
}

interface DebugConsoleEvent {
  type: 'console';
  level: 'log' | 'warn' | 'error' | 'info' | 'debug';
  timestamp: string;
  args: unknown[];
}
```

### Backend Bundle

```typescript
interface DebugBackendBundle {
  traceId: string;
  sessionId: string;
  requests: DebugRequestEntry[];
  logs: DebugLogEntry[];
  capturedAt: string;
}

interface DebugRequestEntry {
  id: string;
  timestamp: string;
  method: string;
  path: string;
  status: number;
  duration: number;  // ms
  traceId: string;
  sessionId: string;
}

interface DebugLogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'warn' | 'error' | 'debug';
  message: string;
  meta?: Record<string, unknown>;
  traceId: string;
  sessionId: string;
}
```

## API Endpoints

### GET /api/debug/bundle/:traceId

Retrieves the backend portion of the debug bundle.

**Headers:**
- `X-Session-ID` (required): Must match the session that created the trace

**Response (200):**
```json
{
  "traceId": "trace-1705678901234-abc123",
  "sessionId": "session-1705678900000-xyz789",
  "requests": [...],
  "logs": [...],
  "capturedAt": "2025-01-19T12:34:56.789Z"
}
```

**Response (404):**
```json
{
  "error": "Bundle not found or session mismatch",
  "hint": "The trace may have expired or belongs to a different session"
}
```

## Capture Limits

| Limit | Value | Purpose |
|-------|-------|---------|
| Response body cap | 5 KB | Prevent huge bundles |
| Max traces stored | 100 | Memory management |
| Max requests/trace | 200 | Memory management |
| Max logs/trace | 500 | Memory management |

## Frontend Components

### DebuggerPanel

Located at `frontend/src/components/DebuggerPanel.tsx`

**Props:**
```typescript
interface DebuggerPanelProps {
  snapshotId: string | null;
  planText: string | null;
  onFetchBackendBundle: (traceId: string) => Promise<DebugBackendBundle | null>;
}
```

**Features:**
- Start/Stop capture controls
- Live network events table
- Fetch server bundle button
- Export JSON / Copy to clipboard
- Shows trace ID and snapshot ID

### debugRecorder

Located at `frontend/src/debug/debugRecorder.ts`

**Exported functions:**
```typescript
startCapture(traceId: string, snapshotId: string | null): void
stopCapture(): void
isCapturing(): boolean
getActiveTraceId(): string | null
recordUI(subtype: string, data: object): void
recordNetwork(event: DebugNetworkEvent): void
setBackendBundle(bundle: DebugBackendBundle): void
exportBundle(): DebugBundle | null
getNetworkEvents(): DebugNetworkEvent[]
```

## Usage

### Capturing a Debug Bundle

1. Navigate to a plan (after synthesis)
2. Open the "UI Debugger" panel
3. Click "Start Capture"
4. Perform the actions you want to debug (e.g., run Future Pain Scan)
5. Click "Stop Capture"
6. Click "Fetch Server Bundle" to retrieve backend logs
7. Click "Download JSON" or "Copy to Clipboard" to export

### Reproducing from a Bundle

When someone reports a bug with a debug bundle:

1. Open the JSON file
2. Check `frontend.network` for failed requests
3. Check `frontend.console` for errors
4. Check `backend.requests` for timing issues
5. Check `backend.logs` for server-side errors
6. Use the `snapshotId` to locate related artifacts

## Security Considerations

- Backend bundles are session-scoped: only the session that created a trace can retrieve it
- Response bodies are capped to prevent sensitive data leakage
- Traces are stored in-memory and cleared on server restart
- No persistence to disk (MVP only)
