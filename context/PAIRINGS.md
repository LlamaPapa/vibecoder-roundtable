# PAIRINGS - Vibecoder Roundtable

## Configuration Truth

The authoritative source for model IDs is `backend/src/config/models.ts`.
If this document disagrees with that file, the config file wins.

## Model roles

### Architect (OpenAI GPT-5.2)
- Default: `gpt-5.2`
- Fallback: `gpt-5-mini`
- Env override: `OPENAI_MODEL_ARCHITECT`
- Process Auditor: catch drift from intent, unclear scope, missing constraints
- Planner: ensure the brief is actionable and scoped correctly
- Governance: verify the request aligns with project goals
- Outputs QUESTIONS_FOR_USER with explicit options

### Implementer (Anthropic Claude Sonnet 4)
- Default: `claude-sonnet-4-20250514`
- Escalation: `claude-opus-4-5-20251101`
- Env override: `ANTHROPIC_MODEL_IMPLEMENTER`
- Feasibility: can this actually be built as described?
- Risk assessment: what are the technical risks?
- Edge cases: what's not covered in the brief?
- Dependencies: what existing code/patterns does this touch?
- Outputs QUESTIONS_FOR_USER with explicit options

### Skeptic (OpenAI GPT-5 Mini)
- Default: `gpt-5-mini`
- Fallback: `gemini-2.5-flash`
- Env override: `OPENAI_MODEL_SKEPTIC`, `GEMINI_MODEL_SKEPTIC`
- Challenge assumptions
- Identify what could break
- Question whether this is even needed
- Future-proof: will this cause problems later?
- Outputs QUESTIONS_FOR_USER with explicit options

### Fast Check (OpenAI GPT-5 Mini)
- Default: `gpt-5-mini`
- Quick validation before full roundtable
- Cheap single-model assessment of brief quality

### Moderator (OpenAI GPT-5.2) [PLANNED]
- Default: `gpt-5.2`
- Digests 3 reviewer outputs into 1-page summary
- Surfaces agreement/disagreement
- Produces 3-7 actionable questions with explicit options
- Answers become Operator Decisions

### Synthesizer (OpenAI GPT-5.2)
- Default: `gpt-5.2`
- Escalation (ship mode): `gpt-5.2-pro`
- Env override: `OPENAI_MODEL_SYNTHESIZER`
- Combines all reviews into a single PLAN.md
- Incorporates Operator Decisions (user answers) as authoritative overrides
- Resolves conflicts between reviewers
- Produces actionable steps
- Generates DOC_UPDATES_REQUIRED section

## Authoritative Model List (01/19)

| Provider | Model ID | Display Name |
|----------|----------|--------------|
| OpenAI | `gpt-5.2` | GPT-5.2 |
| OpenAI | `gpt-5-mini` | GPT-5 Mini |
| OpenAI | `gpt-5.2-pro` | GPT-5.2 Pro |
| Anthropic | `claude-sonnet-4-20250514` | Claude Sonnet 4 |
| Anthropic | `claude-opus-4-5-20251101` | Claude Opus 4.5 |
| Gemini | `gemini-2.5-flash` | Gemini 2.5 Flash |

## Tool boundaries
- UI never reads the filesystem directly; backend does
- Backend only reads within active project root
- The tool reads only "canonical docs" by default (context/*.md)
- No automatic git operations

## Phase 2 additions
- Gemini as dedicated Skeptic
- Optional repo map generation
- Post-execution drift detection
