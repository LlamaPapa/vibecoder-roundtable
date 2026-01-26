# Micro-Agent Validation Architecture

## Overview

The micro-agent system validates implementation plans BEFORE execution to catch issues early. Each agent specializes in detecting ONE category of problems.

## System Flow

```
┌─────────────────────────────────────────────────────────────────┐
│                        PLAN.md (Raw Text)                        │
└─────────────────────────────────────────────────────────────────┘
                                │
                                ▼
┌─────────────────────────────────────────────────────────────────┐
│                         Plan Parser                              │
│  - Extract phases & steps                                        │
│  - Extract file operations (create/modify/delete)                │
│  - Build dependency graph                                        │
│  - Identify imports/exports                                      │
└─────────────────────────────────────────────────────────────────┘
                                │
                                ▼
┌─────────────────────────────────────────────────────────────────┐
│                      Validation Context                          │
│  { plan, brief, codebase, projectRoot, complexityBudget }       │
└─────────────────────────────────────────────────────────────────┘
                                │
                                ▼
┌─────────────────────────────────────────────────────────────────┐
│                          Runner                                  │
│  - Runs all agents in parallel                                   │
│  - 30s timeout per agent                                         │
│  - Aggregates results                                            │
└─────────────────────────────────────────────────────────────────┘
                                │
            ┌───────────────────┼───────────────────┐
            ▼                   ▼                   ▼
    ┌───────────────┐   ┌───────────────┐   ┌───────────────┐
    │ Static Agents │   │  AI Agents    │   │ Hybrid Agents │
    │ (Instant)     │   │ (gpt-5-mini)  │   │ (Both)        │
    └───────────────┘   └───────────────┘   └───────────────┘
            │                   │                   │
            └───────────────────┼───────────────────┘
                                ▼
┌─────────────────────────────────────────────────────────────────┐
│                      Validation Result                           │
│  { issues[], summary, byAgent, byCategory, byFile }             │
└─────────────────────────────────────────────────────────────────┘
                                │
                    ┌───────────┴───────────┐
                    ▼                       ▼
            ┌───────────────┐       ┌───────────────┐
            │ Show in UI    │       │ Auto-Fix      │
            │ (Panel)       │       │ (Optional)    │
            └───────────────┘       └───────────────┘
```

## Micro-Agents

### Static Agents (No AI - Free & Instant)

| Agent | Purpose | Checks |
|-------|---------|--------|
| `file-reference-checker` | Validate file references | Files mentioned in plan exist or are being created |
| `naming-convention-checker` | Enforce naming patterns | camelCase, PascalCase, kebab-case based on file type |
| `existence-conflict-checker` | Prevent conflicts | Don't create files that already exist |
| `import-path-checker` | Validate imports | Import paths are valid, no circular dependencies |

### AI Agents (Use gpt-5-mini)

| Agent | Purpose | Checks |
|-------|---------|--------|
| `dependency-order-checker` | Validate execution order | Dependencies created before dependents |
| `scope-checker` | Detect overbuilding | Plan matches brief scope, no feature creep |

### Hybrid Agents (Static + AI)

| Agent | Purpose | Checks |
|-------|---------|--------|
| `security-checker` | Security vulnerabilities | Hardcoded secrets, injection, XSS, auth gaps |
| `pattern-consistency-checker` | Code style consistency | Patterns match existing codebase |

## Data Structures

### ParsedPlan
```typescript
interface ParsedPlan {
  title: string;
  phases: Phase[];
  files: FileOperation[];
  dependencies: DependencyGraph;
  rawText: string;
}
```

### MicroAgentIssue
```typescript
interface MicroAgentIssue {
  agent: string;           // Which agent found this
  severity: 'error' | 'warning';
  category: string;        // 'file-reference' | 'naming' | 'security' | etc.
  message: string;         // Human-readable description
  file?: string;           // Affected file if applicable
  line?: number;           // Line in plan if applicable
  fix?: string;            // Suggested fix
  autoFixable?: boolean;   // Can be auto-fixed
  context?: Record<string, unknown>;
}
```

## API Endpoints

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/api/micro-agents/validate` | POST | Run all agents |
| `/api/micro-agents/validate-quick` | POST | Run static agents only |
| `/api/micro-agents/fix` | POST | Auto-fix issues |
| `/api/micro-agents/validate-and-fix` | POST | Validate then auto-fix |

## Adding New Agents

1. Create agent file in `backend/src/services/microAgents/agents/`
2. Implement `MicroAgent` interface
3. Register in `backend/src/services/microAgents/index.ts`

```typescript
// Example: myNewChecker.ts
export const myNewChecker: MicroAgent = {
  name: 'my-new-checker',
  description: 'Checks for X issues',
  type: 'static', // or 'ai'

  async run(context: ValidationContext): Promise<MicroAgentIssue[]> {
    const issues: MicroAgentIssue[] = [];
    // ... validation logic
    return issues;
  }
};
```

## Cost Considerations

- Static agents: **Free** (no API calls)
- AI agents: **~$0.001-0.005** per validation (gpt-5-mini)
- Full validation with 4 AI agents: **~$0.02** per run
- Quick validation (static only): **Free**
