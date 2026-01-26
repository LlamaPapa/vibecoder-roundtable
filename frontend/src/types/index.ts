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

// Workflow stages for the progressive single-column UI
export type WorkflowStage =
  | 'align'        // ALIGN MODE: Discussion + clarifying questions
  | 'draft'        // Writing brief (after alignment)
  | 'locked'       // Brief locked, ready to run
  | 'fast-check'   // Running fast check (single model)
  | 'review'       // Moderator questions shown
  | 'full-loop'    // Running full roundtable (escalated)
  | 'decision'     // All reviews done, waiting for decision
  | 'plan'         // Plan generated
  | 'done';        // Saved to artifacts

// Mode indicator for the UI
export type WorkflowMode = 'align' | 'plan';

// Clarifying question for ALIGN MODE (options-first, wizard style)
export interface AlignClarifyingQuestion {
  id: string;
  question: string;
  options: { label: string; value: string }[];
  recommended?: string; // value of recommended option
  answer?: string;
}

// Alignment data collected during ALIGN MODE
export interface AlignmentData {
  discussion: string;           // User's initial description/discussion
  clarifyingQuestions: AlignClarifyingQuestion[];
  decisions: Record<string, string>; // questionId -> answer value
  generatedAt: string;
}

// Keep old type for backwards compat
export type WorkflowStep =
  | 'select-project'
  | 'draft-brief'
  | 'brief-locked'
  | 'roundtable-running'
  | 'roundtable-complete'
  | 'synthesizing'
  | 'plan-ready'
  | 'saved';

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
  recommended: string; // value of the recommended option
  required: boolean;
  answer?: string;
}

// Fast check result (single model quick assessment)
export interface FastCheckResult {
  summary: string;
  concerns: string[];
  questions: FastCheckQuestion[];
  legacyQuestions?: ModeratorQuestion[]; // backwards compat
  recommendation: 'proceed' | 'escalate' | 'clarify';
  generatedAt: string;
}

// Refinement entry for plan iteration
export interface RefinementEntry {
  text: string;
  timestamp: string;
  mode?: RefineMode; // which refine mode was used
}

// Refine modes for structured refinement
export type RefineMode =
  | 'smaller'   // Make it smaller / faster
  | 'safer'     // Make it safer / more reliable
  | 'clearer'   // Make it clearer
  | 'defer'     // Defer the hard parts
  | 'custom';   // Something else (free text)

// Diff showing what changed after refinement
export interface RefineDiff {
  mode: RefineMode;
  removed: string[];
  changed: string[];
  kept: string[];
}

// Follow-up response from targeted question
export interface FollowUpResponse {
  role: 'architect' | 'implementer' | 'skeptic';
  question: string;
  response: string;
  generatedAt: string;
}

// Cost tracking types
export type Provider = 'openai' | 'anthropic' | 'gemini';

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

// Intent schema extracted from paraphrase call
export interface IntentSchema {
  goal?: string;
  targetUser?: string;
  keyOutputs?: string[];
  constraints?: string[];
}

// Paraphrase response from single composite model call
export interface IntentParaphraseResult {
  paraphraseOneLine: string | null;
  intentSchema: IntentSchema | null;
  error?: 'PARAPHRASE_INVALID' | 'EMPTY_TEXT' | 'TEXT_TOO_LONG';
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

// Runtime config from /api/config
export interface RuntimeConfig {
  tokenHardCap: number;
  outputTokenReserve: number;
}

// Future Pain Scan types

export type FuturePainModelPreset = 'cheap' | 'upgrade';

export interface FuturePainRequest {
  snapshotId: string;
  planMarkdown: string;
  modelPreset?: FuturePainModelPreset;
  shipMode?: boolean;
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

// Codebase Analysis types
export interface NamingPatterns {
  files: string;
  folders: string;
  components: string;
  functions: string;
}

export interface CodebaseAnalysis {
  projectRoot: string;
  analyzedAt: string;
  fileCount: number;
  folderStructure: string[];
  existingFiles: string[];
  namingPatterns: NamingPatterns;
  techStack: string[];
  existingServices: string[];
  existingComponents: string[];
  existingUtils: string[];
  codeStyle: string;
  usesClasses: boolean;
  usesFunctions: boolean;
  hasTests: boolean;
  hasTypes: boolean;
  warnings: string[];
  // Stability metadata
  partial: boolean;
  partialReason?: string;
  analysisTimeMs: number;
  scannedDepth: number;
  // Cache metadata
  fromCache?: boolean;
  cacheAge?: number;
}

// Complexity Budget types
export type ComplexityBudget = 'mvp' | 'standard' | 'production';

export interface ComplexityConstraints {
  budget: ComplexityBudget;
  allowed: string[];
  notAllowed: string[];
  description: string;
}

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
  codebaseAnalysis?: CodebaseAnalysis;
  complexityBudget?: ComplexityBudget;
  displayText?: string;
}

// Execution Monitor types
export type DriftSeverity = 'critical' | 'warning' | 'info';
export type DriftType =
  | 'naming_violation'
  | 'wrong_location'
  | 'resource_exists'
  | 'scope_creep'
  | 'convention_mismatch'
  | 'unexpected_delete'
  | 'plan_deviation';

export interface DriftEvent {
  id: string;
  timestamp: string;
  type: DriftType;
  severity: DriftSeverity;
  filePath: string;
  message: string;
  expected?: string;
  actual?: string;
  suggestion?: string;
  planReference?: string;
  fixInstruction?: string;
}

export interface MonitorSession {
  sessionId: string;
  projectRoot: string;
  startedAt: string;
  status: 'active' | 'paused' | 'stopped';
  driftEvents: DriftEvent[];
  filesCreated: string[];
  filesModified: string[];
  filesDeleted: string[];
}

export interface MonitorStatus {
  active: boolean;
  session?: {
    sessionId: string;
    projectRoot: string;
    startedAt: string;
    status: string;
    filesCreated: number;
    filesModified: number;
    filesDeleted: number;
    driftCount: number;
  };
  summary?: {
    total: number;
    critical: number;
    warnings: number;
    info: number;
    byType: Record<DriftType, number>;
  };
}

// UI Debugger types

export interface DebugUIEvent {
  type: 'ui';
  subtype: 'click' | 'input' | 'error' | 'unhandledrejection' | 'custom';
  timestamp: string;
  data: Record<string, unknown>;
}

export interface DebugNetworkEvent {
  type: 'network';
  id: string;
  timestamp: string;
  method: string;
  url: string;
  status: number | null;
  duration: number;
  requestHeaders?: Record<string, string>;
  responseHeaders?: Record<string, string>;
  responseBody?: string; // Trimmed to cap
  error?: string;
}

export interface DebugConsoleEvent {
  type: 'console';
  level: 'log' | 'warn' | 'error' | 'info' | 'debug';
  timestamp: string;
  args: unknown[];
}

export type DebugEvent = DebugUIEvent | DebugNetworkEvent | DebugConsoleEvent;

export interface DebugBackendRequestEntry {
  id: string;
  timestamp: string;
  method: string;
  path: string;
  status: number;
  duration: number;
  traceId: string;
  sessionId: string;
}

export interface DebugBackendLogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'warn' | 'error' | 'debug';
  message: string;
  meta?: Record<string, unknown>;
  traceId: string;
  sessionId: string;
}

export interface DebugBackendBundle {
  traceId: string;
  sessionId: string;
  requests: DebugBackendRequestEntry[];
  logs: DebugBackendLogEntry[];
  capturedAt: string;
}

export interface DebugBundle {
  version: '1.0';
  traceId: string;
  sessionId: string;
  snapshotId: string | null;
  captureStartedAt: string;
  captureEndedAt: string | null;
  frontend: {
    ui: DebugUIEvent[];
    network: DebugNetworkEvent[];
    console: DebugConsoleEvent[];
  };
  backend: DebugBackendBundle | null;
}

// =============================================================================
// MICRO-AGENT VALIDATION TYPES
// =============================================================================

export type MicroAgentIssueSeverity = 'error' | 'warning' | 'suggestion';

export type MicroAgentIssueCategory =
  | 'file-reference'
  | 'naming-convention'
  | 'existence-conflict'
  | 'dependency-order'
  | 'scope-creep'
  | 'pattern-mismatch'
  | 'security'
  | 'missing-step';

export interface MicroAgentIssue {
  agent: string;
  severity: MicroAgentIssueSeverity;
  category: MicroAgentIssueCategory;
  message: string;
  file?: string;
  phase?: number;
  location?: string;
  fix?: string;
  context?: Record<string, unknown>;
}

export interface MicroAgentResult {
  agent: string;
  type: 'static' | 'ai';
  passed: boolean;
  issueCount: number;
  durationMs: number;
  error?: string;
}

export interface MicroAgentValidationSummary {
  totalIssues: number;
  errors: number;
  warnings: number;
  suggestions: number;
  passedAgents: string[];
  failedAgents: string[];
}

export interface MicroAgentValidationResult {
  passed: boolean;
  issues: MicroAgentIssue[];
  summary: MicroAgentValidationSummary;
  agentResults: MicroAgentResult[];
  validatedAt: string;
}

export interface MicroAgentValidationResponse {
  success: boolean;
  result: MicroAgentValidationResult;
  formatted: string;
  byCategory: Record<string, MicroAgentIssue[]>;
  byFile: Record<string, MicroAgentIssue[]>;
}

// =============================================================================
// BATCH RUNNER TYPES
// =============================================================================

export type PromptStatus = 'pending' | 'running' | 'completed' | 'failed' | 'paused';

export interface QueuedPrompt {
  id: string;
  index: number;
  prompt: string;
  description?: string;
  status: PromptStatus;
  output?: string;
  error?: string;
  startedAt?: string;
  completedAt?: string;
  validationResult?: BatchValidationGateResult;
}

export interface PromptQueue {
  id: string;
  name: string;
  projectRoot: string;
  prompts: QueuedPrompt[];
  currentIndex: number;
  status: 'idle' | 'running' | 'paused' | 'completed' | 'failed';
  createdAt: string;
  updatedAt: string;
}

export interface BatchValidationGateResult {
  passed: boolean;
  errors: number;
  warnings: number;
  issues: Array<{
    severity: 'error' | 'warning';
    message: string;
    file?: string;
  }>;
}

export interface BatchRunnerConfig {
  projectRoot: string;
  validateAfterEach: boolean;
  stopOnError: boolean;
  stopOnValidationFailure: boolean;
  timeoutMs: number;
}

export interface BatchRunnerState {
  queue: PromptQueue | null;
  config: BatchRunnerConfig;
  isRunning: boolean;
  isPaused: boolean;
}

export interface QueueProgress {
  total: number;
  completed: number;
  failed: number;
  pending: number;
  running: number;
  percentComplete: number;
}

export interface BatchRunnerStatus {
  claudeAvailable: boolean;
  claudeVersion: string | null;
  runnerState: {
    isRunning: boolean;
    isPaused: boolean;
    currentQueueId: string | null;
  };
}
