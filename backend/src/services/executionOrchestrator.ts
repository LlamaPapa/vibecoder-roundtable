/**
 * Execution Orchestrator
 *
 * Wires together watcher, checkpoint, and feedback services into a cohesive system:
 * - Watcher events flow into checkpoint validation
 * - Checkpoint outcomes flow into feedback service
 * - Drift detection can pause/warn execution
 * - Unified event stream for frontend
 */

import { EventEmitter } from 'events';
import { checkpointService } from './checkpointService.js';
import { feedbackService } from './feedbackService.js';

// ============ TYPES ============

export interface ExecutionConfig {
  projectRoot: string;
  planText: string;
  planTitle: string;
  plannedFiles: string[];
  autoPauseOnDrift: boolean;
  driftThreshold: 'low' | 'medium' | 'high'; // pause sensitivity
}

export interface ExecutionState {
  sessionId: string;
  status: 'idle' | 'running' | 'paused' | 'completed' | 'aborted';
  currentPhase: number;
  totalPhases: number;
  driftCount: number;
  criticalDriftCount: number;
  isPaused: boolean;
  pauseReason?: string;
  fileChanges: FileChange[];
  driftEvents: DriftEvent[];
}

export interface FileChange {
  path: string;
  type: 'created' | 'modified' | 'deleted';
  timestamp: string;
  phaseNumber: number;
  wasExpected: boolean;
}

export interface DriftEvent {
  id: string;
  timestamp: string;
  type: 'unexpected_file' | 'missing_file' | 'wrong_content' | 'extra_changes';
  severity: 'low' | 'medium' | 'high';
  description: string;
  filePath?: string;
  phaseNumber: number;
  autoHandled: boolean;
}

export interface OrchestratorEvent {
  type: 'state_change' | 'drift_detected' | 'phase_complete' | 'execution_paused' |
        'execution_resumed' | 'execution_complete' | 'file_change';
  timestamp: string;
  data: unknown;
}

// ============ ORCHESTRATOR CLASS ============

class ExecutionOrchestrator extends EventEmitter {
  private state: ExecutionState | null = null;
  private config: ExecutionConfig | null = null;
  private expectedFilesForPhase: Map<number, Set<string>> = new Map();

  /**
   * Initialize a new execution session
   */
  initialize(config: ExecutionConfig): ExecutionState {
    // Initialize checkpoint service
    const session = checkpointService.initialize({
      projectRoot: config.projectRoot,
      planText: config.planText,
    });

    // Initialize feedback tracking
    feedbackService.initStorage(config.projectRoot);
    feedbackService.startTracking(
      session.sessionId,
      config.projectRoot,
      config.planTitle,
      config.planText.slice(0, 500),
      config.plannedFiles
    );

    // Parse expected files per phase
    this.parseExpectedFiles(session.phases, config.plannedFiles);

    this.config = config;
    this.state = {
      sessionId: session.sessionId,
      status: 'idle',
      currentPhase: 0,
      totalPhases: session.phases.length,
      driftCount: 0,
      criticalDriftCount: 0,
      isPaused: false,
      fileChanges: [],
      driftEvents: [],
    };

    this.emitEvent('state_change', this.state);
    return this.state;
  }

  /**
   * Start execution
   */
  start(): ExecutionState | null {
    if (!this.state || !this.config) return null;

    const phase = checkpointService.start();
    if (!phase) return null;

    this.state.status = 'running';
    this.state.currentPhase = phase.number;

    this.emitEvent('state_change', this.state);
    return this.state;
  }

  /**
   * Handle file change from watcher
   */
  onFileChange(type: 'created' | 'modified' | 'deleted', filePath: string): void {
    if (!this.state || this.state.status !== 'running') return;

    const phaseNumber = this.state.currentPhase;
    const expectedFiles = this.expectedFilesForPhase.get(phaseNumber) || new Set();
    const wasExpected = expectedFiles.has(filePath) || this.isFileInPlan(filePath);

    // Record file change
    const change: FileChange = {
      path: filePath,
      type,
      timestamp: new Date().toISOString(),
      phaseNumber,
      wasExpected,
    };
    this.state.fileChanges.push(change);

    // Feed to checkpoint service
    checkpointService.recordFileEvent(type, filePath);

    // Feed to feedback service
    feedbackService.recordFileChange({
      path: filePath,
      type,
      wasPlanned: wasExpected,
      timestamp: change.timestamp,
    });

    this.emitEvent('file_change', change);

    // Check for drift
    if (!wasExpected && type !== 'deleted') {
      this.detectDrift('unexpected_file', filePath, phaseNumber);
    }
  }

  /**
   * Detect and handle drift
   */
  private detectDrift(
    type: DriftEvent['type'],
    filePath: string | undefined,
    phaseNumber: number
  ): void {
    if (!this.state || !this.config) return;

    const severity = this.calculateSeverity(type, filePath);
    const drift: DriftEvent = {
      id: `drift-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      type,
      severity,
      description: this.getDriftDescription(type, filePath),
      filePath,
      phaseNumber,
      autoHandled: false,
    };

    this.state.driftEvents.push(drift);
    this.state.driftCount++;
    if (severity === 'high') {
      this.state.criticalDriftCount++;
    }

    // Feed to feedback service
    feedbackService.recordDrift({
      type,
      description: drift.description,
      severity,
      phaseNumber,
      filePath,
    });

    this.emitEvent('drift_detected', drift);

    // Auto-pause if configured and threshold met
    if (this.config.autoPauseOnDrift && this.shouldPause(severity)) {
      this.pause(`Drift detected: ${drift.description}`);
    }
  }

  /**
   * Calculate drift severity
   */
  private calculateSeverity(type: DriftEvent['type'], filePath?: string): DriftEvent['severity'] {
    // High severity for critical files
    if (filePath) {
      const criticalPatterns = [
        /package\.json$/,
        /\.env/,
        /config\./,
        /\.lock$/,
        /schema\./,
        /migration/,
      ];
      if (criticalPatterns.some(p => p.test(filePath))) {
        return 'high';
      }
    }

    // Medium for unexpected files in src
    if (type === 'unexpected_file' && filePath?.includes('/src/')) {
      return 'medium';
    }

    // Low for everything else
    return 'low';
  }

  /**
   * Check if should pause based on threshold
   */
  private shouldPause(severity: DriftEvent['severity']): boolean {
    if (!this.config) return false;

    switch (this.config.driftThreshold) {
      case 'low':
        return severity !== 'low'; // pause on medium or high
      case 'medium':
        return severity === 'high'; // only pause on high
      case 'high':
        return false; // never auto-pause
      default:
        return severity === 'high';
    }
  }

  /**
   * Pause execution
   */
  pause(reason: string): void {
    if (!this.state || this.state.status !== 'running') return;

    this.state.isPaused = true;
    this.state.pauseReason = reason;

    this.emitEvent('execution_paused', { reason });
  }

  /**
   * Resume execution
   */
  resume(): void {
    if (!this.state || !this.state.isPaused) return;

    this.state.isPaused = false;
    this.state.pauseReason = undefined;

    this.emitEvent('execution_resumed', {});
  }

  /**
   * Approve current phase and advance
   */
  approvePhase(): { next: boolean; completed: boolean } {
    if (!this.state) return { next: false, completed: false };

    const currentPhase = checkpointService.getCurrentPhase();

    // Record phase outcome in feedback
    if (currentPhase) {
      const validation = currentPhase.validation;
      feedbackService.recordPhaseOutcome({
        phaseNumber: currentPhase.number,
        title: currentPhase.title,
        status: 'approved',
        attempts: 1, // TODO: track actual attempts
        validationScore: validation?.score,
        issues: validation?.issues || [],
        duration: currentPhase.startedAt
          ? Date.now() - new Date(currentPhase.startedAt).getTime()
          : 0,
      });
    }

    const nextPhase = checkpointService.approvePhase();

    if (nextPhase) {
      this.state.currentPhase = nextPhase.number;
      this.emitEvent('phase_complete', {
        phase: currentPhase?.number,
        next: nextPhase.number,
      });
      return { next: true, completed: false };
    } else {
      // Execution complete
      this.state.status = 'completed';

      // Complete feedback tracking
      const outcome = feedbackService.completeTracking('success');

      this.emitEvent('execution_complete', {
        outcome,
        driftCount: this.state.driftCount,
      });
      return { next: false, completed: true };
    }
  }

  /**
   * Reject current phase
   */
  rejectPhase(reason?: string): void {
    if (!this.state) return;

    const currentPhase = checkpointService.getCurrentPhase();
    checkpointService.rejectPhase(reason);

    if (currentPhase) {
      feedbackService.recordPhaseOutcome({
        phaseNumber: currentPhase.number,
        title: currentPhase.title,
        status: 'rejected',
        attempts: 1,
        validationScore: currentPhase.validation?.score,
        issues: [reason || 'Rejected by user', ...(currentPhase.validation?.issues || [])],
        duration: currentPhase.startedAt
          ? Date.now() - new Date(currentPhase.startedAt).getTime()
          : 0,
      });
    }
  }

  /**
   * Skip current phase
   */
  skipPhase(): { next: boolean; completed: boolean } {
    if (!this.state) return { next: false, completed: false };

    const currentPhase = checkpointService.getCurrentPhase();

    if (currentPhase) {
      feedbackService.recordPhaseOutcome({
        phaseNumber: currentPhase.number,
        title: currentPhase.title,
        status: 'skipped',
        attempts: 0,
        issues: ['Skipped by user'],
        duration: 0,
      });
    }

    const nextPhase = checkpointService.skipPhase();

    if (nextPhase) {
      this.state.currentPhase = nextPhase.number;
      return { next: true, completed: false };
    } else {
      this.state.status = 'completed';
      feedbackService.completeTracking('partial');
      return { next: false, completed: true };
    }
  }

  /**
   * Abort execution
   */
  abort(): void {
    if (!this.state) return;

    checkpointService.abort();
    feedbackService.completeTracking('aborted');

    this.state.status = 'aborted';
    this.emitEvent('state_change', this.state);
  }

  /**
   * Get current state
   */
  getState(): ExecutionState | null {
    return this.state;
  }

  /**
   * Get execution config (for webhooks/integrations)
   */
  getConfig(): { projectRoot: string; planTitle: string; planText: string; plannedFiles: string[] } | null {
    if (!this.config) return null;
    return {
      projectRoot: this.config.projectRoot,
      planTitle: this.config.planTitle,
      planText: this.config.planText,
      plannedFiles: this.config.plannedFiles,
    };
  }

  /**
   * Get execution summary for feedback
   */
  getSummary(): {
    state: ExecutionState | null;
    checkpointProgress: ReturnType<typeof checkpointService.getProgress>;
    comparison: ReturnType<typeof feedbackService.compareStates> | null;
  } {
    const currentOutcome = feedbackService.getCurrentOutcome();
    return {
      state: this.state,
      checkpointProgress: checkpointService.getProgress(),
      comparison: currentOutcome?.id
        ? feedbackService.compareStates(currentOutcome.id)
        : null,
    };
  }

  /**
   * Clear session
   */
  clear(): void {
    this.state = null;
    this.config = null;
    this.expectedFilesForPhase.clear();
    checkpointService.abort();
  }

  // ============ PRIVATE HELPERS ============

  private parseExpectedFiles(
    phases: Array<{ number: number; expectedFiles: string[] }>,
    globalPlannedFiles: string[]
  ): void {
    this.expectedFilesForPhase.clear();

    for (const phase of phases) {
      const files = new Set<string>(phase.expectedFiles);
      // Also add global planned files
      globalPlannedFiles.forEach(f => files.add(f));
      this.expectedFilesForPhase.set(phase.number, files);
    }
  }

  private isFileInPlan(filePath: string): boolean {
    if (!this.config) return false;

    // Check if file matches any planned file pattern
    return this.config.plannedFiles.some(planned => {
      // Exact match
      if (planned === filePath) return true;
      // Pattern match (e.g., src/components/*.tsx)
      if (planned.includes('*')) {
        const regex = new RegExp(planned.replace(/\*/g, '.*'));
        return regex.test(filePath);
      }
      return false;
    });
  }

  private getDriftDescription(type: DriftEvent['type'], filePath?: string): string {
    switch (type) {
      case 'unexpected_file':
        return `Unexpected file created: ${filePath}`;
      case 'missing_file':
        return `Expected file not created: ${filePath}`;
      case 'wrong_content':
        return `File has wrong content: ${filePath}`;
      case 'extra_changes':
        return `Extra changes detected outside plan scope`;
      default:
        return `Drift detected: ${type}`;
    }
  }

  private emitEvent(type: OrchestratorEvent['type'], data: unknown): void {
    const event: OrchestratorEvent = {
      type,
      timestamp: new Date().toISOString(),
      data,
    };
    this.emit('event', event);
    this.emit(type, data);
  }
}

// ============ SINGLETON INSTANCE ============

export const executionOrchestrator = new ExecutionOrchestrator();
