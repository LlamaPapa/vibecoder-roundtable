# ARCHITECTURE - Vibecoder Roundtable

## Layman overview
This is a planning console:
- You pick a project folder
- It loads the project's key docs every time
- You chat to clarify what to do next
- It runs a structured "roundtable"
- It outputs a single PLAN.md

## Components

### Frontend (Vite + React + TypeScript)
- Project selector with recent projects list
- Doc status panel (shows found/missing docs + timestamps)
- Brief editor (draft -> lock)
- Fast Check panel (quick validation questions)
- Review panels (Architect, Implementer, Skeptic) with Layman/Technical tabs
- "Ask [Reviewer]" buttons for targeted follow-up
- Questions panel (QUESTIONS_FOR_USER from reviews, with answer fields)
- Plan output panel with copy buttons + refinement input
- Action buttons (Lock Brief, Fast Check, Run Roundtable, Synthesize, Refine, Save)
- Cost display (fixed bottom-right) showing session token usage and estimated costs

### Backend (Node + Express + TypeScript)
- Reads docs from disk within active project root
- Calls model APIs (OpenAI, Anthropic)
- Tracks token usage and costs per API call (in-memory session)
- Writes artifacts to /artifacts folder

### Artifacts
Markdown files saved to disk:
- BRIEF_*.md
- ROUNDTABLE_*.md
- PLAN_*.md
- DOC_UPDATES_*.md
- [PLANNED] MODERATOR_SUMMARY_*.md

## Data flow
```
Select folder
    -> read context/*.md docs
    -> chat builds brief
    -> lock brief (creates immutable snapshot)
    -> fast check (quick validation, optional)
    -> roundtable (3 parallel model calls)
    -> [PLANNED] moderator summary (digest + questions)
    -> answer questions (Operator Decisions)
    -> synthesize (combine reviews + decisions into plan)
    -> refine (iterate on plan with feedback)
    -> PLAN.md + DOC_UPDATES.md
    -> paste into Claude Code
    -> post-check
    -> docs update checklist
```

## API Endpoints

- `GET /api/context?projectRoot=...` - Load docs from project
- `POST /api/brief/lock` - Create immutable snapshot
- `POST /api/roundtable/fast-check` - Quick validation before full roundtable
- `POST /api/roundtable/run` - Run 3 reviewers in parallel
- `POST /api/roundtable/follow-up` - Ask specific reviewer a follow-up question
- `POST /api/roundtable/synthesize` - Combine reviews + Operator Decisions into plan
- `POST /api/roundtable/refine` - Iterate on plan with refinement feedback
- `POST /api/artifacts/save` - Write all artifacts to disk
- `GET /api/costs` - Get session cost breakdown (tokens, costs by provider/model)
- `POST /api/costs/reset` - Reset session cost accumulator

## File structure
```
vibecoder-roundtable/
├── frontend/           # Vite + React app
│   └── src/
│       ├── components/ # UI components
│       ├── hooks/      # useApi hook
│       └── types/      # TypeScript types
├── backend/            # Express server
│   └── src/
│       ├── routes/     # API endpoints
│       ├── providers/  # OpenAI, Anthropic adapters
│       └── types/      # Shared types
├── artifacts/          # Saved output files
├── context/            # This tool's own docs
└── .env                # API keys
```
