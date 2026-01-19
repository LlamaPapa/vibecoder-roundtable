# DEVLOG - Vibecoder Roundtable

## 01/18 - Initial scaffold

### Changes
- Created full project structure: frontend (Vite + React + TS), backend (Express + TS)
- Implemented all MVP API endpoints: context, brief, roundtable, artifacts
- Built complete UI: project selector, doc panel, brief editor, review panels, plan output
- Added provider adapters for OpenAI and Anthropic
- Created context/ docs for this tool itself

### Why
- Make the system "self-describing" and reduce drift
- Enable rapid planning sessions with multiple model perspectives
- Produce copy/paste-ready plans for Claude Code/Cursor

### Key decisions
- Snapshot-based architecture: brief is immutable once locked
- Context header on all artifacts for traceability
- Two outputs always: PLAN.md + DOC_UPDATES.md
- Strict canonical doc reading (no recursive crawling)
- Skeptic uses OpenAI v1 (Gemini phase 2)

### Risks
- Docs can become stale if not updated after implementation
- API costs could add up with frequent roundtables

### Verify
- Tool UI shows doc timestamps
- DOC_UPDATES.md enforces update checklist after each cycle

## 01/18 - Layman/Technical two-pane output

### Changes
- Updated all role prompts (Architect, Implementer, Skeptic, Synthesizer) to enforce LAYMAN WINDOW + TECHNICAL WINDOW format
- Added tab UI to review panels and plan output for switching between layman/technical views
- "Copy Technical" button copies only the implementation-ready content

### Why
- Every technical instruction should have a plain-English explanation
- Reduces cognitive load: understand first (layman), then implement (technical)
- Prevents "what does this even mean?" moments

### Key decisions
- Prompts enforce format via FORMAT_CONTRACT shared constant
- Frontend parses `## LAYMAN WINDOW` and `## TECHNICAL WINDOW` headers
- Fallback: if headers not found, show entire content as technical

### Verify
- Run a roundtable; each review should show Layman/Technical tabs
- Synthesized plan should have both views
- "Copy Technical" should copy only the implementation section

## 01/18 - Refinement loop + targeted follow-up

### Changes
- Added refinement input to request changes after synthesize
- Added targeted follow-up: click "Ask [Reviewer]" to get clarification from specific model
- Each reviewer now outputs QUESTIONS_FOR_USER section with actionable questions
- Added FastCheck step: quick validation before full roundtable
- Questions surfaced in UI with answer fields

### Why
- Users need to iterate on plans without re-running full roundtable
- Questions were buried in prose; now they're explicit and answerable
- FastCheck avoids wasting API calls on obviously broken briefs

### Key decisions
- Refinement uses prior plan + refinement history as context
- Follow-up calls same model with same role prompt + specific question
- Questions must have explicit options (A/B or short list)

### Verify
- After synthesize, refinement input appears
- "Ask Architect" button works and returns follow-up response
- QUESTIONS_FOR_USER appears in review output

## 01/19 - Operator Decisions wiring

### Changes
- Answered questions now feed into Synthesize/Refine endpoints
- Added `formatOperatorDecisions()` helper in backend
- Operator Decisions appear in prompts as "AUTHORITATIVE - OVERRIDE conflicting recommendations"
- Answers capped at 1000 chars to prevent prompt bloat
- Filter on `answer?.trim()` not just `answered: true`

### Why
- Users were answering questions but answers weren't used in plan generation
- The gap broke the "moderated conversation" workflow

### Key decisions
- Operator Decisions formatted as Q/A pairs in prompt
- Override language ensures models respect user choices
- Both synthesize and refine endpoints accept answeredQuestions

### Verify
- Answer a question in the UI
- Run Synthesize
- Check that plan references the decision

## 01/19 - Moderator Summary (PLANNED)

### Changes (not yet implemented)
- New panel that digests 3 reviews into 1-page summary
- Shows: Claude recommendation, ChatGPT recommendation, agreement/disagreement, recommended direction
- Ends with 3-7 actionable questions with explicit options
- Answers become Operator Decisions

### Why
- Reading 3 long reviewer outputs is too much
- Need a "meeting facilitator" that summarizes and asks the right questions

### Key decisions (v1 scope)
- Single model call (GPT) to generate summary
- ~25 lines max output
- No validators/reprompt logic in v1
- Additive only - doesn't change existing roundtable outputs

### Risks
- Summary quality depends on prompt tuning
- Model mismatch: need to confirm which model runs this (probably GPT-4)

## 01/19 - Centralized model config

### Changes
- Created `backend/src/config/models.ts` as single source of truth for all model IDs
- Updated `roundtable.ts` to use `getRoleModel()` instead of hardcoded strings
- Updated provider defaults: Anthropic now defaults to Sonnet, not Opus
- Updated UI to show actual model from API response (not hardcoded titles)
- Updated PAIRINGS.md to match config, with "config wins" note at top

### Why
- Model IDs were scattered across code, docs, and UI
- PAIRINGS.md said GPT-4o but code said gpt-5.2
- No way to change models without hunting through multiple files

### Key decisions
- Config file is authoritative - if docs disagree, config wins
- Implementer defaults to Sonnet, with Opus as escalation option
- Skeptic uses gpt-5-mini (cheaper) with Gemini fallback
- Env var overrides for each role: `OPENAI_MODEL_ARCHITECT`, etc.
- UI dynamically shows model from response, never hardcoded

### Model assignments
| Role | Default | Escalation/Fallback |
|------|---------|---------------------|
| Architect | gpt-5.2 | gpt-5-mini |
| Implementer | claude-sonnet-4-20250514 | claude-opus-4-5-20251101 |
| Skeptic | gpt-5-mini | gemini-2.5-flash |
| Fast Check | gpt-5-mini | - |
| Synthesizer | gpt-5.2 | gpt-5.2-pro |
| Moderator | gpt-5.2 | - |

### Verify
- Run roundtable, check that review panel titles show actual model IDs
- Check cost display shows correct model breakdown
- Change env var, verify model changes

---

## 01/19 - Cost tracking

### Changes
- Added `ApiCallResult` type that includes token usage (input/output tokens)
- Updated `chatCompletionWithUsage` and `messageCompletionWithUsage` in providers
- Created `costTracker.ts` service that accumulates session costs
- Added `MODEL_PRICING` config with per-1M-token rates for OpenAI, Anthropic, Gemini
- Added `GET /api/costs` and `POST /api/costs/reset` endpoints
- All roundtable routes now track costs via `trackApiCall()`
- Added `CostDisplay` component (fixed bottom-right) showing running totals

### Why
- No visibility into how much each roundtable session costs
- Need to know if Opus is burning money vs cheaper models

### Key decisions
- In-memory session tracking (resets on server restart)
- Pricing config hardcoded but easy to update
- UI shows totals by provider and by model
- Expandable details show recent API calls
- Costs poll every 5 seconds

### Verify
- Run a roundtable
- Cost display should show increasing values
- Click to expand, see breakdown by model
- Reset button clears session costs
