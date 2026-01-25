/**
 * Micro-Agent Types
 *
 * Shared interfaces for the micro-agent validation pipeline.
 * Each micro-agent is a specialist that catches ONE type of issue.
 */

import { CodebaseAnalysis } from '../codebaseAnalyzer.js';

// ============================================================================
// PARSED PLAN STRUCTURES
// ============================================================================

export interface ParsedPlan {
  title: string;
  phases: Phase[];
  files: PlannedFile[];
  dependencies: Dependency[];
  rawText: string;
}

export interface Phase {
  number: number;
  name: string;
  files: string[];
  description: string;
  steps: string[];
}

export interface PlannedFile {
  path: string;
  action: 'create' | 'modify' | 'delete';
  phase: number;
  description: string;
}

export interface Dependency {
  file: string;           // The file that has dependencies
  dependsOn: string[];    // Files it depends on
  phase: number;          // Which phase this file is in
}

// ============================================================================
// VALIDATION CONTEXT (Input to all agents)
// ============================================================================

export interface ValidationContext {
  plan: ParsedPlan;
  brief: string;
  codebase: CodebaseAnalysis;
  projectRoot: string;
  complexityBudget?: 'mvp' | 'standard' | 'production';
}

// ============================================================================
// VALIDATION ISSUES (Output from agents)
// ============================================================================

export type IssueSeverity = 'error' | 'warning' | 'suggestion';

export type IssueCategory =
  | 'file-reference'      // References non-existent file
  | 'naming-convention'   // Name doesn't match codebase patterns
  | 'existence-conflict'  // Creates something that already exists
  | 'dependency-order'    // Wrong execution order
  | 'scope-creep'         // Exceeds brief scope
  | 'pattern-mismatch'    // Uses patterns inconsistent with codebase
  | 'security'            // Security issue detected
  | 'missing-step';       // Plan is missing a required step

export interface MicroAgentIssue {
  agent: string;                    // Which agent found this
  severity: IssueSeverity;
  category: IssueCategory;
  message: string;                  // Human-readable description
  file?: string;                    // Which file is affected
  phase?: number;                   // Which phase
  location?: string;                // Specific location in plan
  fix?: string;                     // Suggested fix
  context?: Record<string, unknown>; // Additional context for debugging
}

// ============================================================================
// MICRO-AGENT INTERFACE
// ============================================================================

export type AgentType = 'static' | 'ai';

export interface MicroAgent {
  name: string;
  description: string;
  type: AgentType;

  /**
   * Run the validation check
   * @returns Array of issues found (empty = all good)
   */
  run(context: ValidationContext): Promise<MicroAgentIssue[]>;
}

// ============================================================================
// VALIDATION RESULT (Aggregated output)
// ============================================================================

export interface ValidationResult {
  passed: boolean;                  // True if no errors (warnings OK)
  issues: MicroAgentIssue[];        // All issues from all agents
  summary: ValidationSummary;
  agentResults: AgentResult[];      // Per-agent breakdown
  validatedAt: string;
}

export interface ValidationSummary {
  totalIssues: number;
  errors: number;
  warnings: number;
  suggestions: number;
  passedAgents: string[];
  failedAgents: string[];
}

export interface AgentResult {
  agent: string;
  type: AgentType;
  passed: boolean;
  issueCount: number;
  durationMs: number;
  error?: string;                   // If agent itself failed
}

// ============================================================================
// FIX REQUEST/RESPONSE
// ============================================================================

export interface FixRequest {
  planText: string;
  issues: MicroAgentIssue[];
  brief: string;
}

export interface FixResult {
  fixedPlan: string;
  changesApplied: string[];
  issuesAddressed: number;
  fixedAt: string;
}
