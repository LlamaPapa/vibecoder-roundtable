export interface DocMeta {
  name: string;
  path: string;
  content: string;
  lastModified: string;
  exists: boolean;
}

export interface ContextResponse {
  projectRoot: string;
  docs: DocMeta[];
  missing: string[];
  loadedAt: string;
}

export interface Snapshot {
  snapshotId: string;
  projectRoot: string;
  lockedAt: string;
  briefText: string;
  docs: DocMeta[];
  missing: string[];
}

export interface RoundtableReview {
  role: 'architect' | 'implementer' | 'skeptic';
  model: string;
  content: string;
  generatedAt: string;
}

export interface RoundtableResult {
  snapshotId: string;
  architect: RoundtableReview;
  implementer: RoundtableReview;
  skeptic: RoundtableReview;
}

export interface SynthesisResult {
  snapshotId: string;
  planText: string;
  docUpdatesText: string;
  generatedAt: string;
}

export interface SavedArtifacts {
  briefFile: string;
  roundtableFile: string;
  planFile: string;
  docUpdatesFile: string;
  savedAt: string;
}

// Moderator question extracted from reviews
export interface ModeratorQuestion {
  id: string;
  question: string;
  source: 'architect' | 'implementer' | 'skeptic';
  answered: boolean;
  answer?: string;
}

// Brief Builder option (A/B/C)
export interface BriefOption {
  id: 'A' | 'B' | 'C';
  label: 'MVP' | 'Balanced' | 'Hardened';
  goal: string;
  mustHave: string[];
  mustNot: string[];
  doneLooksLike: string;
  unblocks?: string;
}

// Structured question option for Fast Check
export interface FastCheckQuestionOption {
  label: string;
  value: string;
}

// Structured question for Fast Check (with options)
export interface FastCheckQuestion {
  id: string;
  question: string;
  options: FastCheckQuestionOption[];
  recommended: string;
  required: boolean;
  answer?: string;
}

// Fast check result (single model quick assessment)
export interface FastCheckResult {
  summary: string;
  concerns: string[];
  questions: FastCheckQuestion[];
  legacyQuestions?: ModeratorQuestion[];
  recommendation: 'proceed' | 'escalate' | 'clarify';
  generatedAt: string;
}

// Refine modes for structured refinement
export type RefineMode =
  | 'smaller'
  | 'safer'
  | 'clearer'
  | 'defer'
  | 'custom';

// Diff showing what changed after refinement
export interface RefineDiff {
  mode: RefineMode;
  removed: string[];
  changed: string[];
  kept: string[];
}

// Refinement entry for plan iteration
export interface RefinementEntry {
  text: string;
  timestamp: string;
  mode?: RefineMode;
}

// Refinement request for re-synthesizing plan
export interface RefinementRequest {
  snapshot: Snapshot;
  reviews: RoundtableResult;
  priorPlan: string;
  refinements: RefinementEntry[];
}

// Follow-up request for targeted question to a specific role
export interface FollowUpRequest {
  snapshot: Snapshot;
  review: RoundtableReview;
  question: string;
}

// Follow-up response
export interface FollowUpResponse {
  role: 'architect' | 'implementer' | 'skeptic';
  question: string;
  response: string;
  generatedAt: string;
}

export const CANONICAL_DOCS = [
  'DEVLOG.md',
  'ARCHITECTURE.md',
  'PAIRINGS.md',
  'README.md',
  'INTENT.md',
  'CONSTRAINTS.md',
] as const;

// Artifact docs (created by the system, not expected to exist beforehand)
export const ARTIFACT_DOCS = [
  'ALIGNMENT.md',
] as const;

// Clarifying question for ALIGN MODE (options-first, wizard style)
export interface AlignClarifyingQuestion {
  id: string;
  question: string;
  options: { label: string; value: string }[];
  recommended?: string;
  answer?: string;
}

// Alignment data collected during ALIGN MODE
export interface AlignmentData {
  discussion: string;
  clarifyingQuestions: AlignClarifyingQuestion[];
  decisions: Record<string, string>;
  generatedAt: string;
}

// Alignment result from the /align endpoint
export interface AlignResult {
  questions: AlignClarifyingQuestion[];
  suggestedBriefs?: BriefOption[]; // Optional A/B/C briefs based on discussion
  generatedAt: string;
}

export const REQUIRED_DOCS = [
  'DEVLOG.md',
  'ARCHITECTURE.md',
  'PAIRINGS.md',
  'README.md',
] as const;

export const OPTIONAL_DOCS = [
  'INTENT.md',
  'CONSTRAINTS.md',
] as const;

// Cost tracking types
export type Provider = 'openai' | 'anthropic' | 'gemini';

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface ApiCallResult {
  content: string;
  usage: TokenUsage;
  model: string;
  provider: Provider;
}

export interface CostEntry {
  id: string;
  timestamp: string;
  provider: Provider;
  model: string;
  endpoint: string;
  inputTokens: number;
  outputTokens: number;
  inputCost: number;
  outputCost: number;
  totalCost: number;
}

export interface SessionCosts {
  entries: CostEntry[];
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCost: number;
  byProvider: Record<Provider, { tokens: number; cost: number }>;
  byModel: Record<string, { tokens: number; cost: number }>;
  sessionStart: string;
}

// Intent Confirmation types for the two-point confirmation gate

// Confirmation record stored in server session (keyed by projectRoot or snapshotId)
export interface IntentConfirmation {
  confirmedIntent: boolean;
  confirmedIntentText: string | null;
  confirmedTextHash?: string;       // optional hash for quick comparison
  updatedAt: number;
  projectRoot?: string;             // optional extra scoping
}

// Intent schema extracted from paraphrase call
export interface IntentSchema {
  goal?: string;
  targetUser?: string;
  keyOutputs?: string[];
  constraints?: string[];
}

// Paraphrase request body
export interface IntentParaphraseRequest {
  snapshotId?: string;              // optional - may not exist at Point A
  projectRoot: string;              // always required
  text: string;                     // raw user intent
  point: 'initial' | 'prePlan';     // which confirmation point
}

// Paraphrase response from single composite model call
export interface IntentParaphraseResult {
  paraphraseOneLine: string | null;
  intentSchema: IntentSchema | null;
  error?: 'PARAPHRASE_INVALID' | 'EMPTY_TEXT' | 'TEXT_TOO_LONG';
}

// Confirm request body
export interface IntentConfirmRequest {
  snapshotId?: string;              // optional - may not exist at Point A
  projectRoot: string;              // always required
  confirmedIntent: boolean;
  text?: string;                    // required when confirmedIntent=true
}

// Confirm response
export interface IntentConfirmResponse {
  projectRoot: string;
  snapshotId?: string;
  confirmedIntent: boolean;
  confirmedIntentTextPresent: boolean;
}

// Status check response (optional endpoint)
export interface IntentStatusResponse {
  projectRoot: string;
  snapshotId?: string;
  isConfirmed: boolean;
  confirmedTextHash?: string;
}

// Server session shape for intent confirmation
export interface IntentConfirmationSession {
  // Keyed by projectRoot (before snapshot exists)
  intentConfirmationByProjectRoot: Record<string, IntentConfirmation>;
  // Keyed by snapshotId (after snapshot is locked)
  intentConfirmationBySnapshot: Record<string, IntentConfirmation>;
  // Optional: cache last paraphrase per projectRoot for UX reuse
  lastParaphraseByProjectRoot?: Record<string, {
    paraphraseOneLine: string;
    intentSchema: IntentSchema;
    updatedAt: number;
  }>;
}

// Constants
export const INTENT_MAX_CHARS = 4000;
export const PARAPHRASE_MAX_CHARS = 120;

// Future Pain Scan types

export type FuturePainModelPreset = 'cheap' | 'upgrade';

export interface FuturePainRequest {
  snapshotId: string;
  planMarkdown: string;
  modelPreset?: FuturePainModelPreset;
  shipMode?: boolean;
}

export interface FuturePainCritiqueResult {
  role: 'riskAnalyst' | 'pragmatist';
  model: string;
  content: string;
  status: 'fulfilled' | 'rejected';
  error?: string;
}

export interface FuturePainArtifact {
  filename: string;
  path: string;
}

export interface FuturePainOutput {
  markdown: string;
  wordCount: number;
  didTruncateOutput: boolean;
  formatWarning: boolean;
}

export interface FuturePainModels {
  riskAnalyst: string;
  pragmatist: string;
  synthesizer: string;
}

export interface FuturePainUsage {
  inputTokens: number;
  outputTokens: number;
  estimatedCost: number;
}

export interface FuturePainFlags {
  didTruncateContext: boolean;
  partialResults: boolean;
  failedCritiques: string[];
}

export interface FuturePainResponse {
  success: boolean;
  artifact: FuturePainArtifact;
  output: FuturePainOutput;
  models: FuturePainModels;
  usage: FuturePainUsage;
  flags: FuturePainFlags;
}

// Complexity Budget types for MVP-focused planning
export type ComplexityBudget = 'mvp' | 'standard' | 'production';

export interface ComplexityConstraints {
  budget: ComplexityBudget;
  allowed: string[];
  notAllowed: string[];
  description: string;
}

export const COMPLEXITY_BUDGETS: Record<ComplexityBudget, ComplexityConstraints> = {
  mvp: {
    budget: 'mvp',
    description: 'Minimal viable - ships fast, works, nothing more',
    allowed: [
      'Happy path implementation only',
      'Basic error handling (try/catch, dont crash)',
      'Console.log for debugging',
      'Hardcoded config values',
      'Simple validation on inputs',
      'Inline styles if faster',
    ],
    notAllowed: [
      'Abstraction layers',
      'Dependency injection',
      'Comprehensive error handling',
      'Logging frameworks',
      'Feature flags',
      'Future-proofing code',
      'Creating new patterns (use existing)',
      'Unit tests (unless critical path)',
      'Documentation beyond inline comments',
      'Performance optimization',
    ],
  },
  standard: {
    budget: 'standard',
    description: 'Production-lite - usable daily, reasonable defaults',
    allowed: [
      'Full happy path + common error cases',
      'Structured error handling',
      'Basic logging',
      'Environment-based config',
      'Input validation',
      'Basic tests for critical paths',
    ],
    notAllowed: [
      'Over-abstraction',
      'Premature optimization',
      'Comprehensive test coverage',
      'Advanced caching',
      'Complex state management',
    ],
  },
  production: {
    budget: 'production',
    description: 'Production-ready - handles edge cases, monitored, tested',
    allowed: [
      'Comprehensive error handling',
      'Full test coverage',
      'Logging and monitoring',
      'Performance optimization',
      'Security hardening',
      'Documentation',
    ],
    notAllowed: [
      'Unnecessary complexity',
      'Premature optimization without data',
    ],
  },
};

// Plan Validation types
export interface ValidationIssue {
  type: 'drift' | 'overbuilding' | 'naming' | 'existence' | 'convention';
  severity: 'error' | 'warning' | 'info';
  message: string;
  suggestion?: string;
  lineReference?: string;
}

export interface PlanValidationResult {
  valid: boolean;
  issues: ValidationIssue[];
  driftRisks: string[];
  overbuildingWarnings: string[];
  namingIssues: string[];
  existenceConflicts: string[];
  suggestions: string[];
  validatedAt: string;
}

// Pricing per 1M tokens (as of Jan 2025)
export const MODEL_PRICING: Record<string, { input: number; output: number }> = {
  // OpenAI
  'gpt-5.2': { input: 2.50, output: 10.00 },
  'gpt-4o': { input: 2.50, output: 10.00 },
  'gpt-4o-mini': { input: 0.15, output: 0.60 },
  'gpt-4-turbo': { input: 10.00, output: 30.00 },
  'gpt-4': { input: 30.00, output: 60.00 },
  // Anthropic
  'claude-opus-4-5-20251101': { input: 15.00, output: 75.00 },
  'claude-sonnet-4-20250514': { input: 3.00, output: 15.00 },
  'claude-3-5-sonnet-20241022': { input: 3.00, output: 15.00 },
  'claude-3-haiku-20240307': { input: 0.25, output: 1.25 },
  // Gemini (for future)
  'gemini-1.5-pro': { input: 1.25, output: 5.00 },
  'gemini-1.5-flash': { input: 0.075, output: 0.30 },
};

// Debug Store types for UI Debugger

export interface DebugRequestEntry {
  id: string;
  timestamp: string;
  method: string;
  path: string;
  status: number;
  duration: number;
  traceId: string;
  sessionId: string;
}

export interface DebugLogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'warn' | 'error' | 'debug';
  message: string;
  meta?: Record<string, unknown>;
  traceId: string;
  sessionId: string;
}

export interface DebugTraceData {
  traceId: string;
  sessionId: string;
  requests: DebugRequestEntry[];
  logs: DebugLogEntry[];
  createdAt: string;
}

export interface DebugBackendBundle {
  traceId: string;
  sessionId: string;
  requests: DebugRequestEntry[];
  logs: DebugLogEntry[];
  capturedAt: string;
}
