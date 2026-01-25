/**
 * Checkpoint Service
 *
 * Breaks execution plans into phases with verification gates:
 * - Parse plan into discrete phases
 * - Track progress through phases
 * - Validate completion of each phase
 * - Allow approve/reject before continuing
 * - Integrate with file watcher for real-time validation
 */

import { EventEmitter } from 'events';

// ============ TYPES ============

export interface PlanPhase {
  id: string;
  number: number;
  title: string;
  content: string;
  expectedFiles: string[];      // Files mentioned in this phase
  expectedActions: string[];    // Actions to perform (create, modify, delete)
  status: 'pending' | 'in_progress' | 'validating' | 'approved' | 'rejected' | 'skipped';
  startedAt?: string;
  completedAt?: string;
  validation?: PhaseValidation;
}

export interface PhaseValidation {
  filesCreated: string[];
  filesModified: string[];
  filesDeleted: string[];
  driftEvents: DriftSummary[];
  score: number;              // 0-100
  passed: boolean;
  issues: string[];
}

export interface DriftSummary {
  type: string;
  severity: 'critical' | 'warning' | 'info';
  filePath: string;
  message: string;
}

export interface CheckpointSession {
  sessionId: string;
  projectRoot: string;
  planText: string;
  phases: PlanPhase[];
  currentPhase: number;       // 0-indexed, -1 if not started
  status: 'idle' | 'running' | 'paused' | 'completed' | 'aborted';
  startedAt?: string;
  completedAt?: string;
  overallScore: number;
}

export interface CheckpointConfig {
  projectRoot: string;
  planText: string;
  autoAdvance?: boolean;      // Auto-advance on pass (default: false)
  strictMode?: boolean;       // Require 100% score to pass (default: false)
  minScore?: number;          // Minimum score to pass (default: 70)
}

// ============ CHECKPOINT SERVICE ============

export class CheckpointService extends EventEmitter {
  private session: CheckpointSession | null = null;
  private config: CheckpointConfig | null = null;
  private phaseFileTracker: Map<number, { created: string[]; modified: string[]; deleted: string[] }> = new Map();

  /**
   * Initialize a checkpoint session from a plan
   */
  initialize(config: CheckpointConfig): CheckpointSession {
    this.config = {
      autoAdvance: false,
      strictMode: false,
      minScore: 70,
      ...config,
    };

    const phases = this.parsePlanIntoPhases(config.planText);

    this.session = {
      sessionId: `ckpt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      projectRoot: config.projectRoot,
      planText: config.planText,
      phases,
      currentPhase: -1,
      status: 'idle',
      overallScore: 0,
    };

    this.phaseFileTracker.clear();

    this.emit('initialized', this.session);
    return this.session;
  }

  /**
   * Start execution - move to first phase
   */
  start(): PlanPhase | null {
    if (!this.session) return null;

    this.session.status = 'running';
    this.session.startedAt = new Date().toISOString();
    this.session.currentPhase = 0;

    if (this.session.phases.length > 0) {
      const phase = this.session.phases[0];
      phase.status = 'in_progress';
      phase.startedAt = new Date().toISOString();

      // Initialize file tracker for this phase
      this.phaseFileTracker.set(0, { created: [], modified: [], deleted: [] });

      this.emit('phaseStarted', phase);
      return phase;
    }

    return null;
  }

  /**
   * Record a file event for the current phase
   */
  recordFileEvent(type: 'created' | 'modified' | 'deleted', filePath: string): void {
    if (!this.session || this.session.currentPhase < 0) return;

    const tracker = this.phaseFileTracker.get(this.session.currentPhase);
    if (tracker) {
      tracker[type].push(filePath);
    }
  }

  /**
   * Record a drift event for the current phase
   */
  recordDrift(drift: DriftSummary): void {
    if (!this.session || this.session.currentPhase < 0) return;

    const phase = this.session.phases[this.session.currentPhase];
    if (phase && phase.validation) {
      phase.validation.driftEvents.push(drift);
    }
  }

  /**
   * Request validation of current phase (user clicks "Validate Phase")
   */
  validateCurrentPhase(): PhaseValidation | null {
    if (!this.session || this.session.currentPhase < 0) return null;

    const phase = this.session.phases[this.session.currentPhase];
    if (!phase) return null;

    phase.status = 'validating';

    const tracker = this.phaseFileTracker.get(this.session.currentPhase) || {
      created: [],
      modified: [],
      deleted: [],
    };

    // Calculate validation
    const validation = this.calculateValidation(phase, tracker);
    phase.validation = validation;

    this.emit('phaseValidated', { phase, validation });
    return validation;
  }

  /**
   * Approve current phase and move to next
   */
  approvePhase(): PlanPhase | null {
    if (!this.session || this.session.currentPhase < 0) return null;

    const phase = this.session.phases[this.session.currentPhase];
    if (!phase) return null;

    phase.status = 'approved';
    phase.completedAt = new Date().toISOString();

    this.emit('phaseApproved', phase);

    // Move to next phase
    return this.advanceToNextPhase();
  }

  /**
   * Reject current phase (requires manual fix)
   */
  rejectPhase(reason?: string): PlanPhase | null {
    if (!this.session || this.session.currentPhase < 0) return null;

    const phase = this.session.phases[this.session.currentPhase];
    if (!phase) return null;

    phase.status = 'rejected';

    this.emit('phaseRejected', { phase, reason });
    return phase;
  }

  /**
   * Retry current phase (after fixing issues)
   */
  retryPhase(): PlanPhase | null {
    if (!this.session || this.session.currentPhase < 0) return null;

    const phase = this.session.phases[this.session.currentPhase];
    if (!phase) return null;

    // Reset phase state
    phase.status = 'in_progress';
    phase.validation = undefined;

    // Reset file tracker
    this.phaseFileTracker.set(this.session.currentPhase, {
      created: [],
      modified: [],
      deleted: [],
    });

    this.emit('phaseRetried', phase);
    return phase;
  }

  /**
   * Skip current phase
   */
  skipPhase(): PlanPhase | null {
    if (!this.session || this.session.currentPhase < 0) return null;

    const phase = this.session.phases[this.session.currentPhase];
    if (!phase) return null;

    phase.status = 'skipped';
    phase.completedAt = new Date().toISOString();

    this.emit('phaseSkipped', phase);
    return this.advanceToNextPhase();
  }

  /**
   * Abort entire execution
   */
  abort(): CheckpointSession | null {
    if (!this.session) return null;

    this.session.status = 'aborted';
    this.session.completedAt = new Date().toISOString();

    // Mark current phase as rejected
    if (this.session.currentPhase >= 0) {
      const phase = this.session.phases[this.session.currentPhase];
      if (phase && phase.status === 'in_progress') {
        phase.status = 'rejected';
      }
    }

    this.emit('aborted', this.session);
    return this.session;
  }

  /**
   * Get current session
   */
  getSession(): CheckpointSession | null {
    return this.session;
  }

  /**
   * Get current phase
   */
  getCurrentPhase(): PlanPhase | null {
    if (!this.session || this.session.currentPhase < 0) return null;
    return this.session.phases[this.session.currentPhase] || null;
  }

  /**
   * Get phase by index
   */
  getPhase(index: number): PlanPhase | null {
    if (!this.session) return null;
    return this.session.phases[index] || null;
  }

  /**
   * Get progress summary
   */
  getProgress(): {
    total: number;
    completed: number;
    current: number;
    approved: number;
    rejected: number;
    skipped: number;
    percentage: number;
  } | null {
    if (!this.session) return null;

    const phases = this.session.phases;
    const approved = phases.filter(p => p.status === 'approved').length;
    const rejected = phases.filter(p => p.status === 'rejected').length;
    const skipped = phases.filter(p => p.status === 'skipped').length;
    const completed = approved + skipped;

    return {
      total: phases.length,
      completed,
      current: this.session.currentPhase + 1,
      approved,
      rejected,
      skipped,
      percentage: phases.length > 0 ? Math.round((completed / phases.length) * 100) : 0,
    };
  }

  // ============ PRIVATE METHODS ============

  private advanceToNextPhase(): PlanPhase | null {
    if (!this.session) return null;

    const nextIndex = this.session.currentPhase + 1;

    if (nextIndex >= this.session.phases.length) {
      // All phases complete
      this.session.status = 'completed';
      this.session.completedAt = new Date().toISOString();
      this.calculateOverallScore();
      this.emit('completed', this.session);
      return null;
    }

    // Move to next phase
    this.session.currentPhase = nextIndex;
    const nextPhase = this.session.phases[nextIndex];
    nextPhase.status = 'in_progress';
    nextPhase.startedAt = new Date().toISOString();

    // Initialize file tracker
    this.phaseFileTracker.set(nextIndex, { created: [], modified: [], deleted: [] });

    this.emit('phaseStarted', nextPhase);
    return nextPhase;
  }

  private parsePlanIntoPhases(planText: string): PlanPhase[] {
    const phases: PlanPhase[] = [];

    // Split by common phase headers
    // Matches: ## Phase 1, ## Step 1, ## 1., ### Phase 1: Title, etc.
    const phasePattern = /^#{2,3}\s*(?:Phase|Step|Part)?\s*(\d+)[.:\s]*(.*)$/gim;
    const matches = [...planText.matchAll(phasePattern)];

    if (matches.length === 0) {
      // No phases found, treat entire plan as single phase
      phases.push({
        id: `phase-1`,
        number: 1,
        title: 'Implementation',
        content: planText,
        expectedFiles: this.extractExpectedFiles(planText),
        expectedActions: this.extractExpectedActions(planText),
        status: 'pending',
      });
      return phases;
    }

    // Extract content between phase headers
    for (let i = 0; i < matches.length; i++) {
      const match = matches[i];
      const phaseNumber = parseInt(match[1], 10);
      const phaseTitle = match[2]?.trim() || `Phase ${phaseNumber}`;
      const startIndex = match.index! + match[0].length;
      const endIndex = matches[i + 1]?.index ?? planText.length;
      const content = planText.slice(startIndex, endIndex).trim();

      phases.push({
        id: `phase-${phaseNumber}`,
        number: phaseNumber,
        title: phaseTitle,
        content,
        expectedFiles: this.extractExpectedFiles(content),
        expectedActions: this.extractExpectedActions(content),
        status: 'pending',
      });
    }

    return phases;
  }

  private extractExpectedFiles(content: string): string[] {
    const files: string[] = [];

    // Match file paths in backticks
    const backtickPattern = /`([^`]+\.[a-zA-Z]+)`/g;
    const backtickMatches = content.matchAll(backtickPattern);
    for (const match of backtickMatches) {
      if (!match[1].includes(' ')) {
        files.push(match[1]);
      }
    }

    // Match paths in quotes
    const quotePattern = /["']([^"']+\.[a-zA-Z]+)["']/g;
    const quoteMatches = content.matchAll(quotePattern);
    for (const match of quoteMatches) {
      if (!match[1].includes(' ') && !files.includes(match[1])) {
        files.push(match[1]);
      }
    }

    // Match common path patterns
    const pathPattern = /(?:src|lib|components|services|utils|hooks)\/[\w\-\/]+\.[a-zA-Z]+/g;
    const pathMatches = content.matchAll(pathPattern);
    for (const match of pathMatches) {
      if (!files.includes(match[0])) {
        files.push(match[0]);
      }
    }

    return files;
  }

  private extractExpectedActions(content: string): string[] {
    const actions: string[] = [];
    const lowerContent = content.toLowerCase();

    // Common action verbs
    const actionPatterns = [
      { pattern: /\bcreate\s+(?:a\s+)?(?:new\s+)?(\w+)/gi, action: 'create' },
      { pattern: /\badd\s+(?:a\s+)?(?:new\s+)?(\w+)/gi, action: 'add' },
      { pattern: /\bmodify\s+(\w+)/gi, action: 'modify' },
      { pattern: /\bupdate\s+(\w+)/gi, action: 'update' },
      { pattern: /\bdelete\s+(\w+)/gi, action: 'delete' },
      { pattern: /\bremove\s+(\w+)/gi, action: 'remove' },
      { pattern: /\binstall\s+(\w+)/gi, action: 'install' },
      { pattern: /\bimplement\s+(\w+)/gi, action: 'implement' },
      { pattern: /\brefactor\s+(\w+)/gi, action: 'refactor' },
    ];

    for (const { pattern, action } of actionPatterns) {
      const matches = content.matchAll(pattern);
      for (const match of matches) {
        actions.push(`${action} ${match[1]}`);
      }
    }

    return actions;
  }

  private calculateValidation(
    phase: PlanPhase,
    tracker: { created: string[]; modified: string[]; deleted: string[] }
  ): PhaseValidation {
    const issues: string[] = [];
    let score = 100;

    // Check expected files were created
    const expectedCreates = phase.expectedFiles.filter(f =>
      phase.content.toLowerCase().includes('create') ||
      phase.content.toLowerCase().includes('add')
    );

    for (const expected of expectedCreates) {
      const found = tracker.created.some(f =>
        f.includes(expected) || expected.includes(f.split('/').pop() || '')
      );
      if (!found) {
        issues.push(`Expected file not created: ${expected}`);
        score -= 10;
      }
    }

    // Check for drift events (if validation was populated)
    const validation: PhaseValidation = {
      filesCreated: tracker.created,
      filesModified: tracker.modified,
      filesDeleted: tracker.deleted,
      driftEvents: [],
      score: Math.max(0, score),
      passed: score >= (this.config?.minScore || 70),
      issues,
    };

    // Extra files created (potential scope creep)
    const unexpectedFiles = tracker.created.filter(f =>
      !phase.expectedFiles.some(exp =>
        f.includes(exp) || exp.includes(f.split('/').pop() || '')
      )
    );

    if (unexpectedFiles.length > 0 && phase.expectedFiles.length > 0) {
      for (const file of unexpectedFiles) {
        issues.push(`Unexpected file created: ${file}`);
      }
      validation.score = Math.max(0, validation.score - unexpectedFiles.length * 5);
    }

    validation.passed = validation.score >= (this.config?.minScore || 70);
    return validation;
  }

  private calculateOverallScore(): void {
    if (!this.session) return;

    const validatedPhases = this.session.phases.filter(p => p.validation);
    if (validatedPhases.length === 0) {
      this.session.overallScore = 0;
      return;
    }

    const totalScore = validatedPhases.reduce((sum, p) => sum + (p.validation?.score || 0), 0);
    this.session.overallScore = Math.round(totalScore / validatedPhases.length);
  }
}

// ============ SINGLETON INSTANCE ============

export const checkpointService = new CheckpointService();

// ============ HELPER FUNCTIONS ============

/**
 * Format checkpoint session for display
 */
export function formatCheckpointReport(session: CheckpointSession): string {
  const lines: string[] = [
    `## Checkpoint Execution Report`,
    ``,
    `**Session:** ${session.sessionId}`,
    `**Status:** ${session.status}`,
    `**Overall Score:** ${session.overallScore}%`,
    ``,
    `### Phases (${session.phases.length})`,
    ``,
  ];

  for (const phase of session.phases) {
    const statusIcon = {
      pending: '⏳',
      in_progress: '🔄',
      validating: '🔍',
      approved: '✅',
      rejected: '❌',
      skipped: '⏭️',
    }[phase.status];

    lines.push(`${statusIcon} **Phase ${phase.number}: ${phase.title}** - ${phase.status}`);

    if (phase.validation) {
      lines.push(`   - Score: ${phase.validation.score}%`);
      lines.push(`   - Files created: ${phase.validation.filesCreated.length}`);
      if (phase.validation.issues.length > 0) {
        lines.push(`   - Issues: ${phase.validation.issues.join(', ')}`);
      }
    }
  }

  return lines.join('\n');
}

/**
 * Get copyable instructions for current phase
 */
export function getPhaseInstructions(phase: PlanPhase): string {
  return `## Execute Phase ${phase.number}: ${phase.title}

${phase.content}

---
When done, click "Validate Phase" to check your work.`;
}
