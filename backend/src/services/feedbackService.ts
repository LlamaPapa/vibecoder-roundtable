/**
 * Feedback Service
 *
 * Tracks execution outcomes and learns from discrepancies:
 * - Store execution results (success/partial/failed)
 * - Compare planned vs actual file changes
 * - Identify drift patterns across executions
 * - Generate insights for future planning
 */

import * as fs from 'fs';
import * as path from 'path';

// ============ TYPES ============

export interface ExecutionOutcome {
  id: string;
  sessionId: string;
  projectRoot: string;
  planTitle: string;
  planSummary: string;
  startedAt: string;
  completedAt: string;
  status: 'success' | 'partial' | 'failed' | 'aborted';
  phases: PhaseOutcome[];
  plannedFiles: string[];
  actualFiles: FileChange[];
  driftEvents: DriftEvent[];
  metrics: ExecutionMetrics;
  userFeedback?: UserFeedback;
}

export interface PhaseOutcome {
  phaseNumber: number;
  title: string;
  status: 'approved' | 'rejected' | 'skipped';
  attempts: number;
  validationScore?: number;
  issues: string[];
  duration: number; // milliseconds
}

export interface FileChange {
  path: string;
  type: 'created' | 'modified' | 'deleted';
  wasPlanned: boolean;
  timestamp: string;
}

export interface DriftEvent {
  timestamp: string;
  type: 'unexpected_file' | 'missing_file' | 'wrong_content' | 'extra_changes';
  description: string;
  phaseNumber?: number;
  filePath?: string;
  severity: 'low' | 'medium' | 'high';
}

export interface ExecutionMetrics {
  totalPhases: number;
  completedPhases: number;
  skippedPhases: number;
  rejectedPhases: number;
  averageValidationScore: number;
  totalDuration: number;
  driftCount: number;
  filesPlanned: number;
  filesActual: number;
  fileAccuracy: number; // percentage of planned files that were created
}

export interface UserFeedback {
  rating: 1 | 2 | 3 | 4 | 5;
  planQuality: 'good' | 'needs_improvement' | 'poor';
  executionQuality: 'smooth' | 'some_issues' | 'problematic';
  driftCause?: string;
  notes?: string;
  submittedAt: string;
}

export interface DriftPattern {
  pattern: string;
  occurrences: number;
  commonPhases: number[];
  commonCauses: string[];
  suggestions: string[];
}

export interface ExecutionInsights {
  totalExecutions: number;
  successRate: number;
  averagePhaseCompletion: number;
  commonDriftPatterns: DriftPattern[];
  problematicPhaseTypes: { title: string; failureRate: number }[];
  recommendations: string[];
}

// ============ FEEDBACK SERVICE CLASS ============

export class FeedbackService {
  private outcomes: ExecutionOutcome[] = [];
  private currentOutcome: Partial<ExecutionOutcome> | null = null;
  private storagePath: string | null = null;

  /**
   * Initialize storage for persistent feedback data
   */
  initStorage(projectRoot: string): void {
    this.storagePath = path.join(projectRoot, '.vibecoder', 'feedback');

    // Create directory if needed
    if (!fs.existsSync(this.storagePath)) {
      fs.mkdirSync(this.storagePath, { recursive: true });
    }

    // Load existing outcomes
    this.loadOutcomes();
  }

  /**
   * Start tracking a new execution
   */
  startTracking(
    sessionId: string,
    projectRoot: string,
    planTitle: string,
    planSummary: string,
    plannedFiles: string[]
  ): void {
    this.currentOutcome = {
      id: this.generateId(),
      sessionId,
      projectRoot,
      planTitle,
      planSummary,
      startedAt: new Date().toISOString(),
      phases: [],
      plannedFiles,
      actualFiles: [],
      driftEvents: [],
    };
  }

  /**
   * Record a phase outcome
   */
  recordPhaseOutcome(outcome: PhaseOutcome): void {
    if (this.currentOutcome) {
      this.currentOutcome.phases = this.currentOutcome.phases || [];
      this.currentOutcome.phases.push(outcome);
    }
  }

  /**
   * Record a file change
   */
  recordFileChange(change: FileChange): void {
    if (this.currentOutcome) {
      this.currentOutcome.actualFiles = this.currentOutcome.actualFiles || [];
      this.currentOutcome.actualFiles.push(change);
    }
  }

  /**
   * Record a drift event
   */
  recordDrift(event: Omit<DriftEvent, 'timestamp'>): void {
    if (this.currentOutcome) {
      this.currentOutcome.driftEvents = this.currentOutcome.driftEvents || [];
      this.currentOutcome.driftEvents.push({
        ...event,
        timestamp: new Date().toISOString(),
      });
    }
  }

  /**
   * Complete tracking and calculate metrics
   */
  completeTracking(status: ExecutionOutcome['status']): ExecutionOutcome | null {
    if (!this.currentOutcome) return null;

    const outcome = this.currentOutcome as ExecutionOutcome;
    outcome.completedAt = new Date().toISOString();
    outcome.status = status;
    outcome.metrics = this.calculateMetrics(outcome);

    this.outcomes.push(outcome);
    this.saveOutcome(outcome);
    this.currentOutcome = null;

    return outcome;
  }

  /**
   * Add user feedback to an execution
   */
  addUserFeedback(executionId: string, feedback: Omit<UserFeedback, 'submittedAt'>): boolean {
    const outcome = this.outcomes.find(o => o.id === executionId);
    if (!outcome) return false;

    outcome.userFeedback = {
      ...feedback,
      submittedAt: new Date().toISOString(),
    };

    this.saveOutcome(outcome);
    return true;
  }

  /**
   * Get current tracking state
   */
  getCurrentOutcome(): Partial<ExecutionOutcome> | null {
    return this.currentOutcome;
  }

  /**
   * Get all outcomes
   */
  getOutcomes(): ExecutionOutcome[] {
    return this.outcomes;
  }

  /**
   * Get specific outcome
   */
  getOutcome(id: string): ExecutionOutcome | undefined {
    return this.outcomes.find(o => o.id === id);
  }

  /**
   * Compare planned vs actual state
   */
  compareStates(executionId: string): {
    plannedFiles: string[];
    actualFiles: FileChange[];
    missing: string[];
    unexpected: string[];
    accuracy: number;
  } | null {
    const outcome = this.outcomes.find(o => o.id === executionId);
    if (!outcome) return null;

    const actualPaths = outcome.actualFiles
      .filter(f => f.type !== 'deleted')
      .map(f => f.path);

    const missing = outcome.plannedFiles.filter(p => !actualPaths.includes(p));
    const unexpected = actualPaths.filter(p => !outcome.plannedFiles.includes(p));

    const accuracy = outcome.plannedFiles.length > 0
      ? ((outcome.plannedFiles.length - missing.length) / outcome.plannedFiles.length) * 100
      : 100;

    return {
      plannedFiles: outcome.plannedFiles,
      actualFiles: outcome.actualFiles,
      missing,
      unexpected,
      accuracy,
    };
  }

  /**
   * Generate insights from execution history
   */
  generateInsights(): ExecutionInsights {
    if (this.outcomes.length === 0) {
      return {
        totalExecutions: 0,
        successRate: 0,
        averagePhaseCompletion: 0,
        commonDriftPatterns: [],
        problematicPhaseTypes: [],
        recommendations: ['No execution history yet. Complete some executions to see insights.'],
      };
    }

    // Calculate success rate
    const successCount = this.outcomes.filter(o => o.status === 'success').length;
    const successRate = (successCount / this.outcomes.length) * 100;

    // Calculate average phase completion
    const totalCompletion = this.outcomes.reduce((sum, o) => {
      return sum + (o.metrics?.completedPhases || 0) / (o.metrics?.totalPhases || 1);
    }, 0);
    const averagePhaseCompletion = (totalCompletion / this.outcomes.length) * 100;

    // Analyze drift patterns
    const driftPatterns = this.analyzeDriftPatterns();

    // Find problematic phase types
    const problematicPhaseTypes = this.findProblematicPhases();

    // Generate recommendations
    const recommendations = this.generateRecommendations(driftPatterns, problematicPhaseTypes);

    return {
      totalExecutions: this.outcomes.length,
      successRate,
      averagePhaseCompletion,
      commonDriftPatterns: driftPatterns,
      problematicPhaseTypes,
      recommendations,
    };
  }

  /**
   * Get execution history summary
   */
  getHistorySummary(limit: number = 10): Array<{
    id: string;
    planTitle: string;
    status: string;
    completedAt: string;
    metrics: ExecutionMetrics;
    hasUserFeedback: boolean;
  }> {
    return this.outcomes
      .slice(-limit)
      .reverse()
      .map(o => ({
        id: o.id,
        planTitle: o.planTitle,
        status: o.status,
        completedAt: o.completedAt,
        metrics: o.metrics,
        hasUserFeedback: !!o.userFeedback,
      }));
  }

  // ============ PRIVATE HELPERS ============

  private generateId(): string {
    return `exec-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  private calculateMetrics(outcome: ExecutionOutcome): ExecutionMetrics {
    const phases = outcome.phases || [];
    const completedPhases = phases.filter(p => p.status === 'approved').length;
    const skippedPhases = phases.filter(p => p.status === 'skipped').length;
    const rejectedPhases = phases.filter(p => p.status === 'rejected').length;

    const validationScores = phases
      .filter(p => p.validationScore !== undefined)
      .map(p => p.validationScore!);
    const averageValidationScore = validationScores.length > 0
      ? validationScores.reduce((a, b) => a + b, 0) / validationScores.length
      : 0;

    const totalDuration = phases.reduce((sum, p) => sum + p.duration, 0);

    const plannedSet = new Set(outcome.plannedFiles);
    const actualCreated = outcome.actualFiles
      .filter(f => f.type !== 'deleted')
      .map(f => f.path);
    const matchingFiles = actualCreated.filter(f => plannedSet.has(f)).length;
    const fileAccuracy = outcome.plannedFiles.length > 0
      ? (matchingFiles / outcome.plannedFiles.length) * 100
      : 100;

    return {
      totalPhases: phases.length,
      completedPhases,
      skippedPhases,
      rejectedPhases,
      averageValidationScore,
      totalDuration,
      driftCount: outcome.driftEvents?.length || 0,
      filesPlanned: outcome.plannedFiles.length,
      filesActual: actualCreated.length,
      fileAccuracy,
    };
  }

  private analyzeDriftPatterns(): DriftPattern[] {
    const patterns: Map<string, { count: number; phases: number[]; causes: string[] }> = new Map();

    for (const outcome of this.outcomes) {
      for (const drift of outcome.driftEvents || []) {
        const key = drift.type;
        const existing = patterns.get(key) || { count: 0, phases: [], causes: [] };
        existing.count++;
        if (drift.phaseNumber) existing.phases.push(drift.phaseNumber);
        patterns.set(key, existing);
      }

      // Extract causes from user feedback
      if (outcome.userFeedback?.driftCause) {
        for (const [key, data] of patterns) {
          if (!data.causes.includes(outcome.userFeedback.driftCause)) {
            data.causes.push(outcome.userFeedback.driftCause);
          }
        }
      }
    }

    return Array.from(patterns.entries())
      .map(([pattern, data]) => ({
        pattern,
        occurrences: data.count,
        commonPhases: [...new Set(data.phases)].sort((a, b) => a - b),
        commonCauses: data.causes,
        suggestions: this.getSuggestionsForPattern(pattern),
      }))
      .sort((a, b) => b.occurrences - a.occurrences);
  }

  private getSuggestionsForPattern(pattern: string): string[] {
    const suggestions: Record<string, string[]> = {
      unexpected_file: [
        'Add file to plan or verify it\'s needed',
        'Check for auto-generated files that should be excluded',
        'Review agent\'s understanding of scope',
      ],
      missing_file: [
        'Verify file path in plan is correct',
        'Check if file creation was blocked',
        'Ensure prerequisites are met',
      ],
      wrong_content: [
        'Add more specific content requirements to plan',
        'Include code examples in plan',
        'Break into smaller, clearer phases',
      ],
      extra_changes: [
        'Define scope boundaries more clearly',
        'Specify which files should NOT be modified',
        'Review agent\'s interpretation of requirements',
      ],
    };

    return suggestions[pattern] || ['Review plan specificity'];
  }

  private findProblematicPhases(): { title: string; failureRate: number }[] {
    const phaseStats: Map<string, { total: number; failed: number }> = new Map();

    for (const outcome of this.outcomes) {
      for (const phase of outcome.phases || []) {
        // Normalize title for grouping
        const normalizedTitle = phase.title.toLowerCase().replace(/\d+/g, 'N');
        const stats = phaseStats.get(normalizedTitle) || { total: 0, failed: 0 };
        stats.total++;
        if (phase.status === 'rejected' || phase.attempts > 1) {
          stats.failed++;
        }
        phaseStats.set(normalizedTitle, stats);
      }
    }

    return Array.from(phaseStats.entries())
      .map(([title, stats]) => ({
        title,
        failureRate: (stats.failed / stats.total) * 100,
      }))
      .filter(p => p.failureRate > 20) // Only show phases with >20% failure
      .sort((a, b) => b.failureRate - a.failureRate)
      .slice(0, 5);
  }

  private generateRecommendations(
    driftPatterns: DriftPattern[],
    problematicPhases: { title: string; failureRate: number }[]
  ): string[] {
    const recommendations: string[] = [];

    // Based on success rate
    const successRate = this.outcomes.filter(o => o.status === 'success').length / this.outcomes.length;
    if (successRate < 0.5) {
      recommendations.push('Consider breaking plans into smaller, more focused phases');
    }

    // Based on drift patterns
    const topDrift = driftPatterns[0];
    if (topDrift && topDrift.occurrences > 2) {
      recommendations.push(`Address recurring "${topDrift.pattern}" drift - occurs in ${topDrift.occurrences} executions`);
    }

    // Based on problematic phases
    if (problematicPhases.length > 0) {
      recommendations.push(`Review phases like "${problematicPhases[0].title}" - ${problematicPhases[0].failureRate.toFixed(0)}% failure rate`);
    }

    // Based on file accuracy
    const avgFileAccuracy = this.outcomes.reduce((sum, o) => sum + (o.metrics?.fileAccuracy || 0), 0) / this.outcomes.length;
    if (avgFileAccuracy < 80) {
      recommendations.push('Improve file path specificity in plans - current accuracy is low');
    }

    // General recommendations
    if (recommendations.length === 0) {
      recommendations.push('Execution history looks good! Continue monitoring for patterns.');
    }

    return recommendations;
  }

  private loadOutcomes(): void {
    if (!this.storagePath) return;

    const indexPath = path.join(this.storagePath, 'index.json');
    if (!fs.existsSync(indexPath)) {
      this.outcomes = [];
      return;
    }

    try {
      const data = fs.readFileSync(indexPath, 'utf-8');
      this.outcomes = JSON.parse(data);
    } catch {
      this.outcomes = [];
    }
  }

  private saveOutcome(outcome: ExecutionOutcome): void {
    if (!this.storagePath) return;

    // Save individual outcome
    const outcomePath = path.join(this.storagePath, `${outcome.id}.json`);
    fs.writeFileSync(outcomePath, JSON.stringify(outcome, null, 2));

    // Update index
    const indexPath = path.join(this.storagePath, 'index.json');
    fs.writeFileSync(indexPath, JSON.stringify(this.outcomes, null, 2));
  }
}

// ============ SINGLETON INSTANCE ============

export const feedbackService = new FeedbackService();
