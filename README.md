# Vibecoder Roundtable

A local planning console that reads a project's living documentation, runs a structured roundtable with multiple AI models, and outputs a single PLAN.md you can paste into Claude Code or Cursor.

## Quick Start

```bash
# 1. Install dependencies
npm run install:all

# 2. Set up API keys
cp .env.example .env
# Edit .env with your OpenAI and Anthropic API keys

# 3. Run both frontend and backend
npm run dev
```

Frontend: http://localhost:5180
Backend: http://localhost:3010

## How It Works

1. **Select a project folder** - Point to any project with a `context/` folder
2. **Docs are loaded** - Tool reads `context/*.md` files (DEVLOG, ARCHITECTURE, PAIRINGS, README, etc.)
3. **Draft a brief** - Describe what you want to build or change
4. **Lock the brief** - Creates an immutable snapshot with doc timestamps
5. **Run roundtable** - Three AI reviewers critique your brief:
   - **Architect** (GPT-4): Process audit, scope, alignment
   - **Implementer** (Claude): Feasibility, risks, edge cases
   - **Skeptic** (GPT-4): Challenges assumptions, finds holes
6. **Synthesize** - Combines reviews into:
   - **PLAN.md**: Step-by-step implementation plan
   - **DOC_UPDATES.md**: Required doc updates after implementation
7. **Save** - Writes artifacts to `/artifacts` folder
8. **Execute** - Paste PLAN.md into Claude Code or Cursor

## Project Context Structure

Your target projects need this structure:

```
your-project/
└── context/
    ├── DEVLOG.md        # Required
    ├── ARCHITECTURE.md  # Required
    ├── PAIRINGS.md      # Required
    ├── README.md        # Required
    ├── INTENT.md        # Optional
    └── CONSTRAINTS.md   # Optional
```

## API Endpoints

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/api/context?projectRoot=...` | GET | Load docs from project |
| `/api/brief/lock` | POST | Create immutable snapshot |
| `/api/roundtable/run` | POST | Run 3 reviewers in parallel |
| `/api/roundtable/synthesize` | POST | Combine reviews into plan |
| `/api/artifacts/save` | POST | Write artifacts to disk |

## Key Features

- **Sticky project root** - Always visible, prevents wrong-folder mistakes
- **Doc timestamps** - Know exactly when docs were last modified
- **Snapshot ID** - Every roundtable is traceable
- **Context header** - All artifacts include project root, snapshot ID, and doc list
- **Two outputs** - Always get both PLAN.md and DOC_UPDATES.md
- **Missing doc handling** - Shows warnings, allows proceeding, never hallucinates

## Constraints

- Local-only (no auth, no database)
- Never auto-executes git commands
- Only reads `context/*.md` (no recursive crawling)
- Outputs are copy/paste ready

## Phase 2 (planned)

- Gemini as dedicated Skeptic
- Optional repo map generation
- Post-execution drift detection
