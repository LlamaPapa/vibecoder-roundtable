import { useState, useEffect, useCallback, useRef } from 'react';

// ============ TYPES ============

interface ExecutionState {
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

interface FileChange {
  path: string;
  type: 'created' | 'modified' | 'deleted';
  timestamp: string;
  phaseNumber: number;
  wasExpected: boolean;
}

interface DriftEvent {
  id: string;
  timestamp: string;
  type: string;
  severity: 'low' | 'medium' | 'high';
  description: string;
  filePath?: string;
  phaseNumber: number;
}

interface OrchestratorEvent {
  type: string;
  timestamp: string;
  data: unknown;
}

interface ExecutionDashboardProps {
  projectRoot: string;
  planText: string | null;
  planTitle?: string;
  plannedFiles?: string[];
}

const API_BASE = 'http://localhost:3001/api';

// ============ COMPONENT ============

export function ExecutionDashboard({
  projectRoot,
  planText,
  planTitle,
  plannedFiles = [],
}: ExecutionDashboardProps) {
  const [state, setState] = useState<ExecutionState | null>(null);
  const [connected, setConnected] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [autoPause, setAutoPause] = useState(true);
  const [driftThreshold, setDriftThreshold] = useState<'low' | 'medium' | 'high'>('medium');
  const [recentEvents, setRecentEvents] = useState<OrchestratorEvent[]>([]);
  const eventSourceRef = useRef<EventSource | null>(null);

  // Connect to SSE stream
  const connectStream = useCallback(() => {
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
    }

    const es = new EventSource(`${API_BASE}/orchestrator/stream`);

    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);

    es.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data) as OrchestratorEvent;

        // Update state if state_change event
        if (data.type === 'state_change' || data.type === 'init') {
          setState(data.data as ExecutionState);
        }

        // Add to recent events
        setRecentEvents(prev => [...prev.slice(-19), data]);
      } catch {
        // Ignore parse errors
      }
    };

    eventSourceRef.current = es;
  }, []);

  // Fetch current state
  const fetchState = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/orchestrator/state`);
      const data = await res.json();
      if (data.state) {
        setState(data.state);
      }
    } catch {
      // Ignore
    }
  }, []);

  // Initialize on mount
  useEffect(() => {
    fetchState();
    connectStream();

    return () => {
      eventSourceRef.current?.close();
    };
  }, [fetchState, connectStream]);

  // Initialize execution
  const handleInitialize = async () => {
    if (!planText) {
      setError('Plan text is required');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const res = await fetch(`${API_BASE}/orchestrator/init`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectRoot,
          planText,
          planTitle: planTitle || 'Execution',
          plannedFiles,
          autoPauseOnDrift: autoPause,
          driftThreshold,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      setState(data.state);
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
      // Also start the watcher
      await fetch(`${API_BASE}/watcher/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectRoot, planText }),
      });

      const res = await fetch(`${API_BASE}/orchestrator/start`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);

      setState(data.state);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to start');
    } finally {
      setLoading(false);
    }
  };

  // Pause/Resume
  const handlePause = async () => {
    const endpoint = state?.isPaused ? 'resume' : 'pause';
    try {
      const res = await fetch(`${API_BASE}/orchestrator/${endpoint}`, { method: 'POST' });
      const data = await res.json();
      if (res.ok) setState(data.state);
    } catch {
      // Ignore
    }
  };

  // Approve phase
  const handleApprove = async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API_BASE}/orchestrator/approve`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setState(data.state);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to approve');
    } finally {
      setLoading(false);
    }
  };

  // Reject phase
  const handleReject = async () => {
    try {
      const res = await fetch(`${API_BASE}/orchestrator/reject`, { method: 'POST' });
      const data = await res.json();
      if (res.ok) setState(data.state);
    } catch {
      // Ignore
    }
  };

  // Skip phase
  const handleSkip = async () => {
    try {
      const res = await fetch(`${API_BASE}/orchestrator/skip`, { method: 'POST' });
      const data = await res.json();
      if (res.ok) setState(data.state);
    } catch {
      // Ignore
    }
  };

  // Abort
  const handleAbort = async () => {
    try {
      await fetch(`${API_BASE}/watcher/stop`, { method: 'POST' });
      const res = await fetch(`${API_BASE}/orchestrator/abort`, { method: 'POST' });
      const data = await res.json();
      if (res.ok) setState(data.state);
    } catch {
      // Ignore
    }
  };

  // Clear and start fresh
  const handleClear = async () => {
    try {
      await fetch(`${API_BASE}/watcher/stop`, { method: 'POST' });
      await fetch(`${API_BASE}/orchestrator/clear`, { method: 'POST' });
      setState(null);
      setRecentEvents([]);
    } catch {
      // Ignore
    }
  };

  const getStatusColor = () => {
    if (!state) return '#6b7280';
    switch (state.status) {
      case 'running': return state.isPaused ? '#f59e0b' : '#10b981';
      case 'completed': return '#3b82f6';
      case 'aborted': return '#ef4444';
      default: return '#6b7280';
    }
  };

  const getSeverityColor = (severity: string) => {
    switch (severity) {
      case 'high': return '#ef4444';
      case 'medium': return '#f59e0b';
      case 'low': return '#3b82f6';
      default: return '#6b7280';
    }
  };

  return (
    <div className="execution-dashboard">
      {/* Header */}
      <div className="dashboard-header">
        <div className="header-left">
          <h3>Execution Dashboard</h3>
          <span
            className="connection-indicator"
            style={{ background: connected ? '#10b981' : '#ef4444' }}
          />
        </div>
        {state && (
          <div
            className="status-indicator"
            style={{ background: getStatusColor() }}
          >
            {state.isPaused ? 'PAUSED' : state.status.toUpperCase()}
          </div>
        )}
      </div>

      {error && <div className="dashboard-error">{error}</div>}

      {/* Not initialized */}
      {!state && (
        <div className="dashboard-init">
          <p>Initialize integrated execution with automatic drift detection and feedback tracking.</p>

          <div className="init-options">
            <label className="option-toggle">
              <input
                type="checkbox"
                checked={autoPause}
                onChange={(e) => setAutoPause(e.target.checked)}
              />
              <span>Auto-pause on drift</span>
            </label>

            <div className="threshold-select">
              <label>Drift sensitivity:</label>
              <select
                value={driftThreshold}
                onChange={(e) => setDriftThreshold(e.target.value as 'low' | 'medium' | 'high')}
              >
                <option value="low">Low (pause on medium/high)</option>
                <option value="medium">Medium (pause on high only)</option>
                <option value="high">High (never auto-pause)</option>
              </select>
            </div>
          </div>

          <button
            onClick={handleInitialize}
            disabled={loading || !planText}
            className="init-btn"
          >
            {loading ? 'Initializing...' : 'Initialize Execution'}
          </button>
          {!planText && <span className="hint">Generate a plan first</span>}
        </div>
      )}

      {/* Initialized - show dashboard */}
      {state && (
        <>
          {/* Progress Section */}
          <div className="dashboard-progress">
            <div className="progress-bar">
              <div
                className="progress-fill"
                style={{
                  width: `${state.totalPhases > 0
                    ? (state.currentPhase / state.totalPhases) * 100
                    : 0}%`
                }}
              />
            </div>
            <div className="progress-text">
              Phase {state.currentPhase} of {state.totalPhases}
            </div>
          </div>

          {/* Stats Row */}
          <div className="dashboard-stats">
            <div className="stat">
              <span className="stat-value">{state.fileChanges.length}</span>
              <span className="stat-label">File Changes</span>
            </div>
            <div className="stat">
              <span className="stat-value" style={{ color: state.driftCount > 0 ? '#f59e0b' : '#10b981' }}>
                {state.driftCount}
              </span>
              <span className="stat-label">Drift Events</span>
            </div>
            <div className="stat">
              <span className="stat-value" style={{ color: state.criticalDriftCount > 0 ? '#ef4444' : '#10b981' }}>
                {state.criticalDriftCount}
              </span>
              <span className="stat-label">Critical</span>
            </div>
          </div>

          {/* Pause Banner */}
          {state.isPaused && (
            <div className="pause-banner">
              <span className="pause-icon">⚠</span>
              <span className="pause-reason">{state.pauseReason || 'Execution paused'}</span>
              <button onClick={handlePause} className="resume-btn">
                Resume
              </button>
            </div>
          )}

          {/* Controls */}
          {state.status === 'idle' && (
            <div className="dashboard-controls">
              <button onClick={handleStart} disabled={loading} className="start-btn">
                {loading ? 'Starting...' : 'Start Execution'}
              </button>
            </div>
          )}

          {state.status === 'running' && (
            <div className="dashboard-controls">
              <button onClick={handleApprove} disabled={loading || state.isPaused} className="approve-btn">
                Approve Phase
              </button>
              <button onClick={handleReject} disabled={state.isPaused} className="reject-btn">
                Reject
              </button>
              <button onClick={handleSkip} disabled={state.isPaused} className="skip-btn">
                Skip
              </button>
              <button onClick={handlePause} className="pause-btn">
                {state.isPaused ? 'Resume' : 'Pause'}
              </button>
              <button onClick={handleAbort} className="abort-btn">
                Abort
              </button>
            </div>
          )}

          {(state.status === 'completed' || state.status === 'aborted') && (
            <div className="dashboard-complete">
              <div className="complete-icon">
                {state.status === 'completed' ? '✓' : '✕'}
              </div>
              <h4>{state.status === 'completed' ? 'Execution Complete' : 'Execution Aborted'}</h4>
              <p>
                {state.fileChanges.length} files changed, {state.driftCount} drift events
              </p>
              <button onClick={handleClear} className="new-session-btn">
                New Session
              </button>
            </div>
          )}

          {/* Drift Events List */}
          {state.driftEvents.length > 0 && (
            <div className="drift-events-section">
              <h4>Drift Events</h4>
              <div className="drift-list">
                {state.driftEvents.slice(-10).reverse().map((drift) => (
                  <div
                    key={drift.id}
                    className={`drift-item severity-${drift.severity}`}
                  >
                    <span
                      className="drift-severity"
                      style={{ background: getSeverityColor(drift.severity) }}
                    >
                      {drift.severity}
                    </span>
                    <span className="drift-description">{drift.description}</span>
                    <span className="drift-phase">Phase {drift.phaseNumber}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Recent File Changes */}
          {state.fileChanges.length > 0 && (
            <div className="file-changes-section">
              <h4>Recent File Changes</h4>
              <div className="file-list">
                {state.fileChanges.slice(-10).reverse().map((change, i) => (
                  <div
                    key={i}
                    className={`file-item ${change.wasExpected ? 'expected' : 'unexpected'}`}
                  >
                    <span className={`file-type type-${change.type}`}>
                      {change.type === 'created' ? '+' : change.type === 'deleted' ? '-' : '~'}
                    </span>
                    <span className="file-path">{change.path}</span>
                    {!change.wasExpected && (
                      <span className="unexpected-badge">unexpected</span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Live Event Feed */}
          {recentEvents.length > 0 && (
            <div className="event-feed-section">
              <h4>Live Events</h4>
              <div className="event-feed">
                {recentEvents.slice(-5).reverse().map((event, i) => (
                  <div key={i} className="event-item">
                    <span className="event-type">{event.type}</span>
                    <span className="event-time">
                      {new Date(event.timestamp).toLocaleTimeString()}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
