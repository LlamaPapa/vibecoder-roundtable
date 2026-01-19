# Vibecoder Roundtable - Context

This folder contains the living documentation for the Vibecoder Roundtable tool itself.

## Documents

| File | Purpose |
|------|---------|
| INTENT.md | Why this tool exists, who it's for, definition of done |
| CONSTRAINTS.md | Hard rules, safety boundaries, output requirements, Operator Decisions |
| ARCHITECTURE.md | System overview, components, data flow, API endpoints |
| PAIRINGS.md | Model roles (Architect, Implementer, Skeptic, Moderator, Synthesizer) |
| DEVLOG.md | Changelog with reasoning, risks, and verification steps |

## Current state (01/19)

**Working:**
- Full roundtable flow (brief → lock → fast check → roundtable → synthesize → refine)
- Layman/Technical two-pane output
- QUESTIONS_FOR_USER in all reviewer outputs
- Operator Decisions wiring (answers feed into Synthesize/Refine)
- Targeted follow-up ("Ask Architect" etc.)
- Cost tracking (token usage + estimated costs by provider/model, displayed in UI)

**Planned (next):**
- Moderator Summary panel (digest 3 reviews into 1 page + questions)

## How to use

When running the Roundtable tool against this project:
1. Point it at the `vibecoder-roundtable` folder
2. It will read these docs from `context/`
3. Use the roundtable to plan new features or changes to the tool itself

## Update protocol

After every implementation cycle:
1. Check DOC_UPDATES.md from the plan output
2. Update the relevant docs in this folder
3. Add entry to DEVLOG.md with:
   - What changed
   - Why
   - Risks
   - How to verify

**CRITICAL:** Always update these docs after making changes. The whole point of this tool is to keep docs in sync with reality.
