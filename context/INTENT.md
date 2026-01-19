# INTENT - Vibecoder Roundtable

## One sentence
A chat UI that reads a project's living documentation, gets multiple model perspectives, and outputs a single clear plan you can paste into Claude Code/Cursor to ship faster with less drift.

## What problem it solves (layman)
I waste time copy/pasting context between tools and models. This tool keeps context "always loaded," lets models disagree safely, and turns debate into one plan.

## Who it's for (now)
- Me, running 5+ planning prompts/day across active repos.

## What success looks like
- I select a project folder once and never upload docs.
- Every "feature sprint" produces:
  - a locked brief
  - roundtable critiques
  - [PLANNED] a moderator summary I actually read
  - answered questions that become Operator Decisions
  - a PLAN.md that reflects my decisions
  - a docs update checklist
- I catch workflow drift before it becomes a bug (wrong branch, wrong batch, wrong scope).
- I don't have to read 3 long reviewer outputs - I read one summary and answer questions.

## Non-goals
- No auto-executing code changes.
- Not a multi-user SaaS.
- Not a full agent swarm that loops forever.
- No complex validators or reprompt logic in v1.
- No database, accounts, or logins.

## Definition of done (for this tool MVP)
- I can point it at any project folder
- It shows which docs were loaded + timestamps
- I can chat, lock brief, run roundtable, synthesize PLAN.md, save artifacts to disk
- I can answer questions and see my answers reflected in the plan
- I can refine the plan with feedback without re-running roundtable

## Definition of done (Moderator Summary - next)
- After roundtable, I click "Generate Summary"
- I see a 1-page digest with 3-7 questions
- I answer questions
- Those answers feed into Synthesize/Refine
