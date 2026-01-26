# Naming Conventions

Consistent naming prevents "database heartache" and makes the codebase predictable.

## Files & Directories

| Type | Convention | Example |
|------|------------|---------|
| React Components | PascalCase | `MicroAgentValidationPanel.tsx` |
| TypeScript modules | camelCase | `planParser.ts`, `costTracker.ts` |
| Route files | camelCase | `microAgents.ts`, `roundtable.ts` |
| Test files | `*.test.ts` or `*.spec.ts` | `planParser.test.ts` |
| Config files | kebab-case or dot notation | `.env`, `tsconfig.json` |
| Documentation | UPPER_SNAKE_CASE.md | `NAMING_CONVENTIONS.md` |
| Directories | camelCase | `microAgents/`, `services/` |

## Code

### Variables & Functions
```typescript
// camelCase for variables and functions
const planText = 'raw text';
const validationResult = await runValidation(context);

function parsePlan(text: string): ParsedPlan { }
async function runAICheck(context: ValidationContext): Promise<Issue[]> { }
```

### Constants
```typescript
// UPPER_SNAKE_CASE for true constants
const MAX_TIMEOUT_MS = 30000;
const DEFAULT_MODEL = 'gpt-5-mini';
const SECURITY_PATTERNS = { ... };
```

### Types & Interfaces
```typescript
// PascalCase for types and interfaces
interface MicroAgent { }
interface ValidationContext { }
type Severity = 'error' | 'warning';

// Prefix interfaces with 'I' is NOT used in this codebase
// ❌ interface IMicroAgent
// ✅ interface MicroAgent
```

### Classes
```typescript
// PascalCase for classes
class PlanValidator { }
class DebugRecorder { }
```

### React Components
```typescript
// PascalCase for components
function MicroAgentValidationPanel(): JSX.Element { }
function DocStatusPanel(): JSX.Element { }

// Props interfaces named with Props suffix
interface MicroAgentValidationPanelProps { }
```

## API & Routes

| Type | Convention | Example |
|------|------------|---------|
| Route paths | kebab-case | `/api/micro-agents/validate` |
| Query params | camelCase | `?projectRoot=/path` |
| Request/Response keys | camelCase | `{ planText, brief }` |

## Database (if applicable)

| Type | Convention | Example |
|------|------------|---------|
| Table names | snake_case, plural | `validation_results` |
| Column names | snake_case | `created_at`, `agent_name` |
| Foreign keys | `<table>_id` | `project_id` |

## Agent Naming

| Type | Convention | Example |
|------|------------|---------|
| Agent name (identifier) | kebab-case | `security-checker`, `scope-checker` |
| Agent export | camelCase | `securityChecker`, `scopeChecker` |
| Agent file | camelCase.ts | `securityChecker.ts` |

## Categories & Severities

```typescript
// Categories are kebab-case strings
type Category =
  | 'file-reference'
  | 'naming-convention'
  | 'existence-conflict'
  | 'import-path'
  | 'dependency-order'
  | 'scope'
  | 'security'
  | 'pattern-consistency';

// Severities are lowercase
type Severity = 'error' | 'warning';
```

## Checklist for New Features

When adding new code, verify:

- [ ] File name follows convention for its type
- [ ] Exported functions/classes are camelCase/PascalCase
- [ ] Constants are UPPER_SNAKE_CASE
- [ ] API routes use kebab-case
- [ ] Agent names use kebab-case
- [ ] No Hungarian notation (no `strName`, `iCount`)
- [ ] No `I` prefix on interfaces
- [ ] Props interfaces end with `Props`

## Common Mistakes to Avoid

```typescript
// ❌ Wrong
const APIKey = 'xxx';              // Use camelCase: apiKey
const plan_text = 'xxx';           // Use camelCase: planText
interface IAgent { }               // No I prefix: Agent
app.use('/api/microAgents');       // Use kebab: /api/micro-agents
const securitychecker = {};        // Use camelCase: securityChecker

// ✅ Correct
const apiKey = 'xxx';
const planText = 'xxx';
interface Agent { }
app.use('/api/micro-agents');
const securityChecker = {};
```
