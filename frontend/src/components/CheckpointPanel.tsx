import { useState, useEffect, useCallback } from 'react';

// ============ TYPES ============

interface PhaseValidation {
  filesCreated: string[];
  filesModified: string[];
  filesDeleted: string[];
  score: number;
  passed: boolean;
  issues: string[];
}

interface Phase {
  id: string;
  number: number;
  title: string;
  status: 'pending' | 'in_progress' | 'validating' | 'approved' | 'rejected' | 'skipped';
  content?: string;
  expectedFiles?: string[];
  expectedActions?: string[];
  validation?: PhaseValidation;
}

interface Progress {
  total: number;
  completed: number;
  current: number;
  approved: number;
  rejected: number;
  skipped: number;
  percentage: number;
}

interface GitSession {
  sessionId: string;
  originalBranch: string;
  featureBranch: string;
  commits: Array<{
    hash: string;
    phase: number;
    message: string;
  }>;
  status: 'active' | 'completed' | 'aborted';
}

interface CheckpointPanelProps {
  projectRoot: string;
  planText: string | null;
  planTitle?: string;
  onPhaseChange?: (phase: Phase | null) => void;
}

// ============ COMPONENT ============

export function CheckpointPanel({ projectRoot, planText, planTitle, onPhaseChange }: CheckpointPanelProps) {
  const [initialized, setInitialized] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [status, setStatus] = useState<string>('idle');
  const [phases, setPhases] = useState<Phase[]>([]);
  const [currentPhase, setCurrentPhase] = useState<Phase | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [instructions, setInstructions] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [overallScore, setOverallScore] = useState<number | null>(null);
  const [completed, setCompleted] = useState(false);
  const [expandedPhase, setExpandedPhase] = useState<number | null>(null);

  // Git integration state
  const [gitEnabled, setGitEnabled] = useState(false);
  const [gitSession, setGitSession] = useState<GitSession | null>(null);
  const [isGitRepo, setIsGitRepo] = useState(false);
  const [prUrl, setPrUrl] = useState<string | null>(null);

  // Fetch current status
  const fetchStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/checkpoint/status');
      const data = await res.json();

      setInitialized(data.initialized);
      if (data.session) {
        setSessionId(data.session.sessionId);
        setStatus(data.session.status);
        setOverallScore(data.session.overallScore);
      }
      if (data.phases) {
        setPhases(data.phases);
      }
      if (data.currentPhase) {
        setCurrentPhase(data.currentPhase);
      }
      if (data.progress) {
        setProgress(data.progress);
      }
      setCompleted(data.session?.status === 'completed');
    } catch {
      // Ignore fetch errors on status check
    }
  }, []);

  // Check if git repo on mount
  const checkGitStatus = useCallback(async () => {
    try {
      const res = await fetch(`/api/git/status?projectRoot=${encodeURIComponent(projectRoot)}`);
      const data = await res.json();
      setIsGitRepo(data.isRepo);
    } catch {
      setIsGitRepo(false);
    }
  }, [projectRoot]);

  // Initialize on mount
  useEffect(() => {
    fetchStatus();
    checkGitStatus();
  }, [fetchStatus, checkGitStatus]);

  // Initialize git session when starting with git enabled
  const initGitSession = async (checkpointSessionId: string) => {
    try {
      const res = await fetch('/api/git/init-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectRoot,
          planTitle: planTitle || 'Implementation',
          sessionId: checkpointSessionId,
        }),
      });
      const data = await res.json();
      if (res.ok && data.session) {
        setGitSession(data.session);
      }
    } catch {
      // Git init failed, continue without git
      setGitEnabled(false);
    }
  };

  // Commit phase changes
  const commitPhase = async (phase: Phase) => {
    if (!gitEnabled || !gitSession) return;

    try {
      await fetch('/api/git/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectRoot,
          phaseNumber: phase.number,
          phaseTitle: phase.title,
          phaseContent: phase.content,
        }),
      });
      // Refresh git session to get updated commits
      const res = await fetch('/api/git/session');
      const data = await res.json();
      if (data.session) {
        setGitSession(data.session);
      }
    } catch {
      // Commit failed, continue
    }
  };

  // Create PR
  const handleCreatePR = async () => {
    if (!gitSession) return;

    setLoading(true);
    setError(null);

    try {
      const res = await fetch('/api/git/create-pr', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectRoot,
          planTitle: planTitle || 'Implementation',
          planSummary: planText?.slice(0, 500) || 'Plan implementation',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      if (data.url) {
        setPrUrl(data.url);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to create PR');
    } finally {
      setLoading(false);
    }
  };

  // Initialize checkpoint session
  const handleInitialize = async () => {
    if (!planText) {
      setError('Plan text is required');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const res = await fetch('/api/checkpoint/init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectRoot, planText }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      setInitialized(true);
      setSessionId(data.session.sessionId);
      setPhases(data.session.phases);
      setStatus('idle');
      setCompleted(false);
      setOverallScore(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to initialize');
    } finally {
      setLoading(false);
    }
  };

  // Start execution
  const handleStart = async () => {
    setLoading(true);
    setError(null);

    try {
      // Init git session if enabled
      if (gitEnabled && sessionId) {
        await initGitSession(sessionId);
      }

      const res = await fetch('/api/checkpoint/start', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      setStatus('running');
      setCurrentPhase(data.currentPhase);
      setInstructions(data.instructions);
      setProgress(data.progress);
      await fetchStatus();
      onPhaseChange?.(data.currentPhase);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to start');
    } finally {
      setLoading(false);
    }
  };

  // Validate current phase
  const handleValidate = async () => {
    setLoading(true);
    setError(null);

    try {
      const res = await fetch('/api/checkpoint/validate', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      setCurrentPhase(data.phase);
      setProgress(data.progress);
      await fetchStatus();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to validate');
    } finally {
      setLoading(false);
    }
  };

  // Approve and advance
  const handleApprove = async () => {
    setLoading(true);
    setError(null);

    // Store current phase for commit before it changes
    const phaseToCommit = currentPhase;

    try {
      const res = await fetch('/api/checkpoint/approve', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      // Commit the approved phase if git is enabled
      if (gitEnabled && phaseToCommit) {
        await commitPhase(phaseToCommit);
      }

      if (data.completed) {
        setCompleted(true);
        setStatus('completed');
        setOverallScore(data.overallScore);
        setCurrentPhase(null);
        onPhaseChange?.(null);
      } else {
        setCurrentPhase(data.nextPhase);
        setInstructions(data.instructions);
        onPhaseChange?.(data.nextPhase);
      }
      setProgress(data.progress);
      await fetchStatus();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to approve');
    } finally {
      setLoading(false);
    }
  };

  // Reject phase
  const handleReject = async () => {
    setLoading(true);
    setError(null);

    try {
      const res = await fetch('/api/checkpoint/reject', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Manual rejection' }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      setCurrentPhase(data.phase);
      await fetchStatus();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to reject');
    } finally {
      setLoading(false);
    }
  };

  // Retry phase
  const handleRetry = async () => {
    setLoading(true);
    setError(null);

    try {
      const res = await fetch('/api/checkpoint/retry', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      setCurrentPhase(data.phase);
      setInstructions(data.instructions);
      setProgress(data.progress);
      await fetchStatus();
      onPhaseChange?.(data.phase);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to retry');
    } finally {
      setLoading(false);
    }
  };

  // Skip phase
  const handleSkip = async () => {
    setLoading(true);
    setError(null);

    try {
      const res = await fetch('/api/checkpoint/skip', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      if (data.completed) {
        setCompleted(true);
        setStatus('completed');
        setOverallScore(data.overallScore);
        setCurrentPhase(null);
        onPhaseChange?.(null);
      } else {
        setCurrentPhase(data.nextPhase);
        setInstructions(data.instructions);
        onPhaseChange?.(data.nextPhase);
      }
      setProgress(data.progress);
      await fetchStatus();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to skip');
    } finally {
      setLoading(false);
    }
  };

  // Abort execution
  const handleAbort = async () => {
    if (!confirm('Are you sure you want to abort execution?')) return;

    setLoading(true);
    setError(null);

    try {
      const res = await fetch('/api/checkpoint/abort', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      setStatus('aborted');
      setCurrentPhase(null);
      await fetchStatus();
      onPhaseChange?.(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to abort');
    } finally {
      setLoading(false);
    }
  };

  // Copy instructions to clipboard
  const copyInstructions = () => {
    navigator.clipboard.writeText(instructions);
  };

  // Get status icon
  const getStatusIcon = (phaseStatus: string): string => {
    switch (phaseStatus) {
      case 'pending': return '⏳';
      case 'in_progress': return '🔄';
      case 'validating': return '🔍';
      case 'approved': return '✅';
      case 'rejected': return '❌';
      case 'skipped': return '⏭️';
      default: return '•';
    }
  };

  // Get score color class
  const getScoreClass = (score: number): string => {
    if (score >= 90) return 'score-excellent';
    if (score >= 70) return 'score-good';
    if (score >= 50) return 'score-fair';
    return 'score-poor';
  };

  return (
    <div className="checkpoint-panel">
      <div className="checkpoint-header">
        <h4>
          Checkpoint Execution
          {sessionId && <span className="session-id">#{sessionId.slice(-6)}</span>}
        </h4>
        <div className="checkpoint-status">
          <span className={`status-badge status-${status}`}>{status}</span>
        </div>
      </div>

      {error && <div className="checkpoint-error">{error}</div>}

      {/* Not initialized - show init button */}
      {!initialized && (
        <div className="checkpoint-init">
          <p>Break your plan into phases with verification gates.</p>
          {isGitRepo && (
            <label className="git-toggle">
              <input
                type="checkbox"
                checked={gitEnabled}
                onChange={(e) => setGitEnabled(e.target.checked)}
              />
              <span className="git-toggle-label">
                Enable Git Integration
                <span className="git-hint">(auto-branch, commit per phase)</span>
              </span>
            </label>
          )}
          <button
            onClick={handleInitialize}
            disabled={loading || !planText}
            className="init-btn"
          >
            {loading ? 'Initializing...' : 'Initialize Checkpoints'}
          </button>
          {!planText && <span className="hint">Generate a plan first</span>}
        </div>
      )}

      {/* Initialized - show phases and controls */}
      {initialized && (
        <>
          {/* Git info bar */}
          {gitEnabled && gitSession && (
            <div className="git-info-bar">
              <span className="git-branch">
                <span className="git-icon">⎇</span>
                {gitSession.featureBranch}
              </span>
              {gitSession.commits.length > 0 && (
                <span className="git-commits">
                  {gitSession.commits.length} commit{gitSession.commits.length !== 1 ? 's' : ''}
                </span>
              )}
            </div>
          )}

          {/* Progress bar */}
          {progress && (
            <div className="checkpoint-progress">
              <div className="progress-bar">
                <div
                  className="progress-fill"
                  style={{ width: `${progress.percentage}%` }}
                />
              </div>
              <div className="progress-text">
                {progress.completed} / {progress.total} phases
                {progress.percentage > 0 && ` (${progress.percentage}%)`}
              </div>
            </div>
          )}

          {/* Phase list */}
          <div className="checkpoint-phases">
            {phases.map((phase, index) => (
              <div
                key={phase.id}
                className={`checkpoint-phase ${phase.status} ${currentPhase?.id === phase.id ? 'current' : ''}`}
                onClick={() => setExpandedPhase(expandedPhase === index ? null : index)}
              >
                <div className="phase-header">
                  <span className="phase-icon">{getStatusIcon(phase.status)}</span>
                  <span className="phase-number">Phase {phase.number}</span>
                  <span className="phase-title">{phase.title}</span>
                  {phase.validation && (
                    <span className={`phase-score ${getScoreClass(phase.validation.score)}`}>
                      {phase.validation.score}%
                    </span>
                  )}
                </div>

                {/* Expanded details */}
                {expandedPhase === index && phase.validation && (
                  <div className="phase-details">
                    <div className="validation-summary">
                      <span>Files: +{phase.validation.filesCreated.length} ~{phase.validation.filesModified.length} -{phase.validation.filesDeleted.length}</span>
                      <span className={phase.validation.passed ? 'passed' : 'failed'}>
                        {phase.validation.passed ? 'PASSED' : 'FAILED'}
                      </span>
                    </div>
                    {phase.validation.issues.length > 0 && (
                      <ul className="validation-issues">
                        {phase.validation.issues.map((issue, i) => (
                          <li key={i}>{issue}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Current phase controls */}
          {currentPhase && status === 'running' && (
            <div className="checkpoint-controls">
              <div className="current-phase-info">
                <h5>Current: Phase {currentPhase.number} - {currentPhase.title}</h5>
                <span className={`phase-status-badge ${currentPhase.status}`}>
                  {currentPhase.status}
                </span>
              </div>

              {/* Instructions */}
              {instructions && (
                <div className="phase-instructions">
                  <div className="instructions-header">
                    <span>Instructions</span>
                    <button onClick={copyInstructions} className="copy-btn">
                      Copy
                    </button>
                  </div>
                  <pre className="instructions-content">{instructions}</pre>
                </div>
              )}

              {/* Action buttons */}
              <div className="phase-actions">
                {currentPhase.status === 'in_progress' && (
                  <button
                    onClick={handleValidate}
                    disabled={loading}
                    className="validate-btn"
                  >
                    {loading ? 'Validating...' : 'Validate Phase'}
                  </button>
                )}

                {currentPhase.status === 'validating' && currentPhase.validation && (
                  <>
                    {currentPhase.validation.passed ? (
                      <button
                        onClick={handleApprove}
                        disabled={loading}
                        className="approve-btn"
                      >
                        Approve & Continue
                      </button>
                    ) : (
                      <>
                        <button
                          onClick={handleApprove}
                          disabled={loading}
                          className="approve-btn warning"
                        >
                          Approve Anyway
                        </button>
                        <button
                          onClick={handleReject}
                          disabled={loading}
                          className="reject-btn"
                        >
                          Reject & Fix
                        </button>
                      </>
                    )}
                  </>
                )}

                {currentPhase.status === 'rejected' && (
                  <button
                    onClick={handleRetry}
                    disabled={loading}
                    className="retry-btn"
                  >
                    Retry Phase
                  </button>
                )}

                <button
                  onClick={handleSkip}
                  disabled={loading}
                  className="skip-btn"
                >
                  Skip
                </button>

                <button
                  onClick={handleAbort}
                  disabled={loading}
                  className="abort-btn"
                >
                  Abort
                </button>
              </div>
            </div>
          )}

          {/* Idle - show start button */}
          {status === 'idle' && (
            <div className="checkpoint-start">
              <button
                onClick={handleStart}
                disabled={loading}
                className="start-btn"
              >
                {loading ? 'Starting...' : 'Start Execution'}
              </button>
            </div>
          )}

          {/* Completed */}
          {completed && (
            <div className="checkpoint-complete">
              <div className="complete-icon">🎉</div>
              <h5>Execution Complete!</h5>
              {overallScore !== null && (
                <div className={`overall-score ${getScoreClass(overallScore)}`}>
                  Overall Score: {overallScore}%
                </div>
              )}

              {/* Git summary and PR creation */}
              {gitEnabled && gitSession && (
                <div className="git-complete-section">
                  <div className="git-summary">
                    <span className="git-icon">⎇</span>
                    <span>{gitSession.featureBranch}</span>
                    <span className="commit-count">
                      {gitSession.commits.length} commit{gitSession.commits.length !== 1 ? 's' : ''}
                    </span>
                  </div>

                  {!prUrl ? (
                    <button
                      onClick={handleCreatePR}
                      disabled={loading}
                      className="create-pr-btn"
                    >
                      {loading ? 'Creating PR...' : 'Create Pull Request'}
                    </button>
                  ) : (
                    <div className="pr-created">
                      <span className="pr-icon">✓</span>
                      <a href={prUrl} target="_blank" rel="noopener noreferrer">
                        View Pull Request
                      </a>
                    </div>
                  )}
                </div>
              )}

              <button onClick={handleInitialize} className="restart-btn">
                Start New Session
              </button>
            </div>
          )}

          {/* Aborted */}
          {status === 'aborted' && (
            <div className="checkpoint-aborted">
              <div className="aborted-icon">⛔</div>
              <h5>Execution Aborted</h5>
              <button onClick={handleInitialize} className="restart-btn">
                Start New Session
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
