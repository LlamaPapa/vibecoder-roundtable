# Vibecoder Roundtable - Pairings

## File Pairings

These files work together and should be considered as a unit when making changes.

### Frontend Core
- `frontend/src/App.tsx` ↔ `frontend/src/hooks/useApi.ts`
  - App orchestrates state, useApi handles all backend communication

### Debug System
- `frontend/src/debug/debugRecorder.ts` ↔ `backend/src/services/debugStore.ts`
  - Frontend captures events, backend stores them by traceId
- `frontend/src/hooks/useApi.ts` ↔ `backend/src/middleware/debugTrace.ts`
  - API client sends X-Trace-ID, middleware extracts and propagates it

### API Routes
- `frontend/src/hooks/useApi.ts` ↔ `backend/src/routes/*.ts`
  - Each useApi method corresponds to a backend route

### Types
- `frontend/src/types/index.ts` ↔ `backend/src/types/index.ts`
  - Shared type definitions (keep in sync manually)

## Component Dependencies

### ProjectSelector
- Depends on: `useApi.loadContext()`
- Affects: App state (projectRoot, contextDocs)

### BriefEditor
- Depends on: App state (contextDocs)
- Affects: App state (brief, briefLocked)

### FastCheckGate
- Depends on: `useApi.runFastCheck()`, App state (brief)
- Affects: App state (fastCheckResult)

### DebuggerPanel
- Depends on: `debugRecorder`, `useApi.fetchDebugBundle()`
- Affects: Debug bundle export

## Testing Pairings

- `e2e/smoke.spec.ts` ↔ `e2e/fixtures.ts`
  - Tests use fixtures for debug capture
- `e2e/helpers/debug-trace.ts` ↔ `frontend/src/debug/debugRecorder.ts`
  - E2E helpers interact with frontend debug system
