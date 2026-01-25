# Vibecoder Roundtable - Constraints

## Technical Constraints

### Frontend
- Must run on port 5180 (configured in vite.config.ts)
- React 18+ required
- TypeScript strict mode enabled
- No direct DOM manipulation (use React)

### Backend
- Must run on port 3010 (configured in .env)
- Express 4.x
- TypeScript strict mode enabled
- All routes must include trace ID middleware

### API
- All requests must include X-Session-ID header
- All requests should include X-Trace-ID for debugging
- Responses must be JSON
- Errors must return { error: string } format

## Architectural Constraints

### State Management
- Frontend state lives in App.tsx (no external state library)
- Backend is stateless except for debug store (session-scoped)
- No database - all state is ephemeral

### Security
- No secrets in frontend code
- API keys only in backend .env
- No authentication (local tool only)

### Performance
- LLM calls may take 10-30 seconds (show loading state)
- Debug bundles can be large (don't store in memory indefinitely)
- Playwright traces are compressed (trace.zip)

## Process Constraints

### Code Changes
- Backend changes must not modify frontend files
- Frontend changes must not modify backend files
- Shared types must be manually synchronized

### Testing
- E2E tests must capture debug bundles
- Tests must clean up after themselves
- No tests should depend on external services

### Documentation
- All canonical docs must be in repo root
- DEVLOG.md must be updated for significant changes
- ARCHITECTURE.md must reflect actual structure

## What NOT to Do

1. **Don't auto-commit** - Human reviews all changes
2. **Don't bypass fast check** - Constraints exist for a reason
3. **Don't hardcode paths** - Use config/env vars
4. **Don't mix concerns** - Keep frontend/backend separate
5. **Don't skip trace IDs** - Debugging depends on them
