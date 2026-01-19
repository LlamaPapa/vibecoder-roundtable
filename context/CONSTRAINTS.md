# CONSTRAINTS - Vibecoder Roundtable

## Hard rules
- Reads docs live from disk on each run (no manual uploads in the normal flow).
- Outputs must be copy/paste ready for Claude Code/Cursor.
- Always explain in:
  1) layman terms
  2) technical terms

## Safety
- Never run git commands automatically (no surprise branches/commits).
- Never read outside the selected project folder.
- Never hallucinate missing doc content (treat as absent).

## MVP scope
- Local-only
- Single user
- OpenAI + Anthropic keys via .env (Gemini optional later)
- No DB; save artifacts to /artifacts

## Context reading
- Only read canonical docs from `<projectRoot>/context/*.md`
- No recursive folder crawling
- Optional "Repo Map" can be added later (not v1)

## Output requirements
- Every roundtable produces TWO artifacts:
  - PLAN.md (paste-ready for Claude Code/Cursor)
  - DOC_UPDATES.md (required doc changes after execution)
- All artifacts include "Context Used" header with:
  - Project root
  - Snapshot ID
  - Docs included + timestamps
  - Docs missing
- All model outputs use LAYMAN WINDOW + TECHNICAL WINDOW format
- All reviewers output QUESTIONS_FOR_USER section with explicit options

## Operator Decisions
- User answers to QUESTIONS_FOR_USER become Operator Decisions
- Operator Decisions are authoritative - they OVERRIDE conflicting reviewer recommendations
- Answers are capped at 1000 chars to prevent prompt bloat
- Filter on actual answer content (`answer?.trim()`), not just `answered` flag

## Moderator Summary (PLANNED)
- Must be single screenful (~25 lines max)
- Must end with 3-7 questions with explicit options
- Additive only - does not change existing roundtable outputs
- v1 scope: no validators, no reprompt logic, just generate and display
