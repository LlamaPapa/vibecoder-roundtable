# Vibecoder Roundtable - Architecture

## Overview

Vibecoder Roundtable is a collaborative AI planning tool that helps developers align on project intent before writing code.

## System Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                        Frontend (React)                      │
│                         Port: 5180                           │
├─────────────────────────────────────────────────────────────┤
│  Components:                                                 │
│  - ProjectSelector: Load project context                     │
│  - DocStatusPanel: Show canonical docs status                │
│  - BriefEditor: Write and lock the brief                     │
│  - FastCheckGate: Pre-flight validation                      │
│  - PlanViewer: Display generated plan                        │
│  - DebuggerPanel: Capture and export debug bundles           │
└─────────────────────────────────────────────────────────────┘
                              │
                              │ HTTP API (X-Trace-ID header)
                              ▼
┌─────────────────────────────────────────────────────────────┐
│                        Backend (Express)                     │
│                         Port: 3010                           │
├─────────────────────────────────────────────────────────────┤
│  Routes:                                                     │
│  - POST /api/load-context: Load project files                │
│  - POST /api/fast-check: Run pre-flight validation           │
│  - POST /api/generate-plan: Generate implementation plan     │
│  - GET  /api/debug/bundle/:traceId: Export debug bundle      │
│  - GET  /api/health: Health check                            │
├─────────────────────────────────────────────────────────────┤
│  Services:                                                   │
│  - contextLoader: Read project files                         │
│  - llmService: OpenRouter API integration                    │
│  - debugStore: In-memory trace storage                       │
└─────────────────────────────────────────────────────────────┘
                              │
                              │ OpenRouter API
                              ▼
┌─────────────────────────────────────────────────────────────┐
│                     LLM (Claude/GPT)                         │
└─────────────────────────────────────────────────────────────┘
```

## Data Flow

1. **Load Context**: User selects project path → backend reads canonical docs
2. **Align Mode**: User reviews/edits docs alignment
3. **Brief Mode**: User writes implementation brief → locks it
4. **Fast Check**: Backend validates brief against constraints
5. **Plan Mode**: Backend generates implementation plan via LLM

## Key Files

### Frontend
- `src/App.tsx` - Main application shell
- `src/hooks/useApi.ts` - API client with trace propagation
- `src/debug/debugRecorder.ts` - Debug event capture
- `src/components/` - UI components

### Backend
- `src/index.ts` - Express server entry
- `src/routes/` - API route handlers
- `src/services/` - Business logic
- `src/middleware/debugTrace.ts` - Trace ID middleware

## Debug System

The debug system captures:
- UI events (clicks, navigation)
- Network requests/responses
- Console logs
- Backend request/response pairs

All events are correlated by `traceId` for end-to-end debugging.
