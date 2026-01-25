/**
 * DriftMonitorPanel
 *
 * Real-time UI for monitoring agent execution and detecting drift.
 * Shows:
 * - Monitor status (active/paused/stopped)
 * - Live drift events with severity colors
 * - Summary stats (critical, warnings, info)
 * - File activity (created/modified/deleted)
 */

import { useState, useEffect, useCallback } from 'react';
import type { DriftEvent, DriftSeverity, DriftType, MonitorStatus } from '../types';
import './DriftMonitorPanel.css';

interface DriftMonitorPanelProps {
  projectRoot: string;
  planText: string;
  onDriftDetected?: (event: DriftEvent) => void;
}

export function DriftMonitorPanel({
  projectRoot,
  planText,
  onDriftDetected,
}: DriftMonitorPanelProps) {
  const [status, setStatus] = useState<MonitorStatus | null>(null);
  const [driftEvents, setDriftEvents] = useState<DriftEvent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Copy fix instruction to clipboard
  const copyFixInstruction = async (event: DriftEvent) => {
    if (!event.fixInstruction) return;

    try {
      await navigator.clipboard.writeText(event.fixInstruction);
      setCopiedId(event.id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch (err) {
      console.error('Failed to copy:', err);
    }
  };
  const [autoRefresh, setAutoRefresh] = useState(true);

  // Fetch current status
  const fetchStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/monitor/status');
      const data = await res.json();
      setStatus(data);

      // If active, also fetch drift events
      if (data.active) {
        const driftRes = await fetch('/api/monitor/drift');
        const driftData = await driftRes.json();

        // Check for new events
        if (driftData.events && driftData.events.length > driftEvents.length) {
          const newEvents = driftData.events.slice(driftEvents.length);
          newEvents.forEach((event: DriftEvent) => {
            onDriftDetected?.(event);
          });
        }

        setDriftEvents(driftData.events || []);
      }
      setError(null);
    } catch (err) {
      setError('Failed to fetch monitor status');
    }
  }, [driftEvents.length, onDriftDetected]);

  // Auto-refresh every 2 seconds when active
  useEffect(() => {
    if (autoRefresh && status?.active) {
      const interval = setInterval(fetchStatus, 2000);
      return () => clearInterval(interval);
    }
  }, [autoRefresh, status?.active, fetchStatus]);

  // Initial fetch
  useEffect(() => {
    fetchStatus();
  }, []);

  // Start monitoring
  const startMonitoring = async () => {
    if (!projectRoot || !planText) {
      setError('Project root and plan text are required');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const res = await fetch('/api/monitor/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectRoot, planText }),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to start monitor');
      }

      setDriftEvents([]);
      await fetchStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start monitor');
    } finally {
      setLoading(false);
    }
  };

  // Stop monitoring
  const stopMonitoring = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/monitor/stop', { method: 'POST' });
      const data = await res.json();

      if (data.driftEvents) {
        setDriftEvents(data.driftEvents);
      }

      await fetchStatus();
    } catch (err) {
      setError('Failed to stop monitor');
    } finally {
      setLoading(false);
    }
  };

  // Pause monitoring
  const pauseMonitoring = async () => {
    try {
      await fetch('/api/monitor/pause', { method: 'POST' });
      await fetchStatus();
    } catch (err) {
      setError('Failed to pause monitor');
    }
  };

  // Resume monitoring
  const resumeMonitoring = async () => {
    try {
      await fetch('/api/monitor/resume', { method: 'POST' });
      await fetchStatus();
    } catch (err) {
      setError('Failed to resume monitor');
    }
  };

  const getSeverityIcon = (severity: DriftSeverity) => {
    switch (severity) {
      case 'critical': return '🔴';
      case 'warning': return '🟡';
      case 'info': return '🔵';
    }
  };

  const getDriftTypeLabel = (type: DriftType) => {
    const labels: Record<DriftType, string> = {
      naming_violation: 'Naming',
      wrong_location: 'Location',
      resource_exists: 'Exists',
      scope_creep: 'Scope',
      convention_mismatch: 'Convention',
      unexpected_delete: 'Delete',
      plan_deviation: 'Deviation',
    };
    return labels[type] || type;
  };

  const isActive = status?.active;
  const isPaused = status?.session?.status === 'paused';

  return (
    <div className="drift-monitor-panel">
      <div className="monitor-header">
        <div className="monitor-title">
          <h4>Drift Monitor</h4>
          <div className={`status-indicator ${isActive ? 'active' : isPaused ? 'paused' : 'stopped'}`}>
            {isActive ? 'WATCHING' : isPaused ? 'PAUSED' : 'STOPPED'}
          </div>
        </div>

        <div className="monitor-controls">
          {!isActive && !isPaused && (
            <button
              onClick={startMonitoring}
              disabled={loading || !projectRoot || !planText}
              className="control-btn start"
            >
              {loading ? 'Starting...' : 'Start Monitor'}
            </button>
          )}

          {isActive && (
            <>
              <button onClick={pauseMonitoring} className="control-btn pause">
                Pause
              </button>
              <button onClick={stopMonitoring} className="control-btn stop">
                Stop
              </button>
            </>
          )}

          {isPaused && (
            <>
              <button onClick={resumeMonitoring} className="control-btn resume">
                Resume
              </button>
              <button onClick={stopMonitoring} className="control-btn stop">
                Stop
              </button>
            </>
          )}

          <label className="auto-refresh-toggle">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
            />
            Auto-refresh
          </label>
        </div>
      </div>

      {error && (
        <div className="monitor-error">
          {error}
        </div>
      )}

      {/* Summary Stats */}
      {status?.summary && (
        <div className="drift-summary">
          <div className="summary-item total">
            <span className="count">{status.summary.total}</span>
            <span className="label">Total</span>
          </div>
          <div className="summary-item critical">
            <span className="count">{status.summary.critical}</span>
            <span className="label">Critical</span>
          </div>
          <div className="summary-item warning">
            <span className="count">{status.summary.warnings}</span>
            <span className="label">Warnings</span>
          </div>
          <div className="summary-item info">
            <span className="count">{status.summary.info}</span>
            <span className="label">Info</span>
          </div>
        </div>
      )}

      {/* File Activity */}
      {status?.session && (
        <div className="file-activity">
          <span className="activity-item">
            <span className="activity-icon">📄</span>
            {status.session.filesCreated} created
          </span>
          <span className="activity-item">
            <span className="activity-icon">✏️</span>
            {status.session.filesModified} modified
          </span>
          <span className="activity-item">
            <span className="activity-icon">🗑️</span>
            {status.session.filesDeleted} deleted
          </span>
        </div>
      )}

      {/* Drift Events List */}
      <div className="drift-events">
        {driftEvents.length === 0 ? (
          <div className="no-events">
            {isActive ? (
              <>
                <span className="watching-icon">👁️</span>
                <span>Watching for drift...</span>
              </>
            ) : (
              <span>No drift events</span>
            )}
          </div>
        ) : (
          <div className="events-list">
            {driftEvents.slice().reverse().map((event) => (
              <div key={event.id} className={`drift-event severity-${event.severity}`}>
                <div className="event-header">
                  <span className="event-icon">{getSeverityIcon(event.severity)}</span>
                  <span className="event-type">{getDriftTypeLabel(event.type)}</span>
                  <span className="event-time">
                    {new Date(event.timestamp).toLocaleTimeString()}
                  </span>
                </div>
                <div className="event-message">{event.message}</div>
                <div className="event-file">
                  <code>{event.filePath}</code>
                </div>
                {event.suggestion && (
                  <div className="event-suggestion">
                    💡 {event.suggestion}
                  </div>
                )}
                {event.fixInstruction && (
                  <div className="event-fix">
                    <button
                      onClick={() => copyFixInstruction(event)}
                      className={`copy-fix-btn ${copiedId === event.id ? 'copied' : ''}`}
                    >
                      {copiedId === event.id ? '✓ Copied!' : '📋 Copy Fix for Agent'}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Session Info */}
      {status?.session && (
        <div className="session-info">
          <span>Session: {status.session.sessionId}</span>
          <span>Started: {new Date(status.session.startedAt).toLocaleTimeString()}</span>
        </div>
      )}
    </div>
  );
}
