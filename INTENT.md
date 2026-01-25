# Vibecoder Roundtable - Intent

## Purpose

Vibecoder Roundtable is a tool for **aligning AI and human developers** before code is written.

## Problem Statement

When using AI coding assistants:
- Developers often dive straight into implementation
- AI lacks context about project constraints and conventions
- Miscommunication leads to wasted iterations
- No structured way to capture "what we're trying to build"

## Solution

A structured workflow that:
1. **Loads project context** (canonical docs, architecture, constraints)
2. **Aligns understanding** (human reviews what AI will see)
3. **Captures intent** (human writes a clear brief)
4. **Validates assumptions** (fast check before planning)
5. **Generates a plan** (AI creates implementation steps)

## Core Principles

### 1. Context First
AI should always have access to:
- ARCHITECTURE.md - how the system is built
- CONSTRAINTS.md - what we can't do
- PAIRINGS.md - what files work together
- INTENT.md - why we're building this

### 2. Human in the Loop
- Human writes the brief (not AI)
- Human reviews and locks before proceeding
- Human can always go back and revise

### 3. Traceable Debugging
- Every action has a trace ID
- Debug bundles capture full context
- Failures can be reproduced and analyzed

## Success Criteria

A session is successful when:
- [ ] Context is loaded and understood
- [ ] Brief clearly states what to build
- [ ] Fast check passes (no constraint violations)
- [ ] Plan is actionable and scoped

## Non-Goals

- This tool does NOT write code
- This tool does NOT replace human judgment
- This tool does NOT auto-execute plans
