import { useState, useEffect, useRef, useCallback } from 'react';

interface WatcherEvent {
  id: string;
  timestamp: string;
  type: 'file_created' | 'file_modified' | 'file_deleted' | 'drift_detected' | 'watcher_started' | 'watcher_stopped';
  filePath?: string;
  drift?: {
    type: string;
    severity: 'critical' | 'warning' | 'info';
    expected?: string;
    actual?: string;
    fixInstruction: string;
  };
  message: string;
}

interface WatcherStats {
  filesCreated: number;
  filesModified: number;
  filesDeleted: number;
  driftCount: number;
  criticalDrifts: number;
}

interface WatcherPanelProps {
  projectRoot: string;
  planText: string | null;
  onDriftDetected?: (event: WatcherEvent) => void;
}

export function WatcherPanel({ projectRoot, planText, onDriftDetected }: WatcherPanelProps) {
  const [isWatching, setIsWatching] = useState(false);
  const [isConnected, setIsConnected] = useState(false);
  const [events, setEvents] = useState<WatcherEvent[]>([]);
  const [stats, setStats] = useState<WatcherStats>({
    filesCreated: 0,
    filesModified: 0,
    filesDeleted: 0,
    driftCount: 0,
    criticalDrifts: 0,
  });
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [selectedEvent, setSelectedEvent] = useState<WatcherEvent | null>(null);

  const eventSourceRef = useRef<EventSource | null>(null);
  const eventsContainerRef = useRef<HTMLDivElement>(null);

  // Auto-scroll to bottom on new events
  useEffect(() => {
    if (eventsContainerRef.current) {
      eventsContainerRef.current.scrollTop = eventsContainerRef.current.scrollHeight;
    }
  }, [events]);

  // Connect to SSE stream
  const connectSSE = useCallback(() => {
    if (eventSourceRef.current) {
      eventSourceRef.current.close();
    }

    const es = new EventSource('/api/watcher/stream');
    eventSourceRef.current = es;

    es.onopen = () => {
      setIsConnected(true);
      setError(null);
    };

    es.onerror = () => {
      setIsConnected(false);
      // Don't show error for normal disconnects
    };

    es.addEventListener('connected', () => {
      setIsConnected(true);
    });

    es.addEventListener('status', (e) => {
      const data = JSON.parse(e.data);
      setIsWatching(data.active);
      if (data.stats) {
        setStats(data.stats);
      }
    });

    es.addEventListener('file_created', (e) => {
      const event = JSON.parse(e.data) as WatcherEvent;
      setEvents(prev => [...prev.slice(-99), event]);
      setStats(prev => ({ ...prev, filesCreated: prev.filesCreated + 1 }));
    });

    es.addEventListener('file_modified', (e) => {
      const event = JSON.parse(e.data) as WatcherEvent;
      setEvents(prev => [...prev.slice(-99), event]);
      setStats(prev => ({ ...prev, filesModified: prev.filesModified + 1 }));
    });

    es.addEventListener('file_deleted', (e) => {
      const event = JSON.parse(e.data) as WatcherEvent;
      setEvents(prev => [...prev.slice(-99), event]);
      setStats(prev => ({ ...prev, filesDeleted: prev.filesDeleted + 1 }));
    });

    es.addEventListener('drift_detected', (e) => {
      const event = JSON.parse(e.data) as WatcherEvent;
      setEvents(prev => [...prev.slice(-99), event]);
      setStats(prev => ({
        ...prev,
        driftCount: prev.driftCount + 1,
        criticalDrifts: event.drift?.severity === 'critical'
          ? prev.criticalDrifts + 1
          : prev.criticalDrifts,
      }));
      if (onDriftDetected) {
        onDriftDetected(event);
      }
    });

    es.addEventListener('watcher_started', (e) => {
      const event = JSON.parse(e.data) as WatcherEvent;
      setEvents(prev => [...prev.slice(-99), event]);
      setIsWatching(true);
    });

    es.addEventListener('watcher_stopped', (e) => {
      const event = JSON.parse(e.data) as WatcherEvent;
      setEvents(prev => [...prev.slice(-99), event]);
      setIsWatching(false);
    });

    es.addEventListener('ping', () => {
      // Keep-alive ping, do nothing
    });

    return es;
  }, [onDriftDetected]);

  // Connect on mount
  useEffect(() => {
    const es = connectSSE();
    return () => {
      es.close();
    };
  }, [connectSSE]);

  // Start watching
  const startWatching = async () => {
    if (!planText) {
      setError('Plan text is required to start watching');
      return;
    }

    setStarting(true);
    setError(null);

    try {
      const res = await fetch('/api/watcher/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectRoot, planText }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to start watcher');
      }

      setIsWatching(true);
      setEvents([]);
      setStats({
        filesCreated: 0,
        filesModified: 0,
        filesDeleted: 0,
        driftCount: 0,
        criticalDrifts: 0,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unknown error');
    } finally {
      setStarting(false);
    }
  };

  // Stop watching
  const stopWatching = async () => {
    try {
      const res = await fetch('/api/watcher/stop', {
        method: 'POST',
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to stop watcher');
      }

      setIsWatching(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unknown error');
    }
  };

  // Clear events
  const clearEvents = async () => {
    try {
      await fetch('/api/watcher/clear', { method: 'POST' });
      setEvents([]);
      setStats({
        filesCreated: 0,
        filesModified: 0,
        filesDeleted: 0,
        driftCount: 0,
        criticalDrifts: 0,
      });
    } catch {
      // Ignore errors
    }
  };

  // Copy fix instruction to clipboard
  const copyFixInstruction = (instruction: string) => {
    navigator.clipboard.writeText(instruction);
  };

  const getEventIcon = (event: WatcherEvent): string => {
    if (event.drift) {
      switch (event.drift.severity) {
        case 'critical': return '🚨';
        case 'warning': return '⚠️';
        case 'info': return 'ℹ️';
      }
    }
    switch (event.type) {
      case 'file_created': return '📄';
      case 'file_modified': return '✏️';
      case 'file_deleted': return '🗑️';
      case 'watcher_started': return '👁️';
      case 'watcher_stopped': return '⏹️';
      default: return '•';
    }
  };

  const getEventClass = (event: WatcherEvent): string => {
    if (event.drift) {
      return `event-drift event-${event.drift.severity}`;
    }
    return `event-${event.type.replace('_', '-')}`;
  };

  return (
    <div className="watcher-panel">
      <div className="watcher-header">
        <h4>
          Real-Time File Watcher
          <span className={`connection-status ${isConnected ? 'connected' : 'disconnected'}`}>
            {isConnected ? '●' : '○'}
          </span>
        </h4>
        <div className="watcher-controls">
          {!isWatching ? (
            <button
              onClick={startWatching}
              disabled={starting || !planText}
              className="start-btn"
              title={!planText ? 'Generate a plan first' : 'Start watching for file changes'}
            >
              {starting ? 'Starting...' : '▶ Start Watching'}
            </button>
          ) : (
            <button onClick={stopWatching} className="stop-btn">
              ⏹ Stop
            </button>
          )}
          {events.length > 0 && (
            <button onClick={clearEvents} className="clear-btn">
              Clear
            </button>
          )}
        </div>
      </div>

      {error && <div className="watcher-error">{error}</div>}

      {isWatching && (
        <div className="watcher-stats">
          <span className="stat">
            <span className="stat-icon">📄</span>
            <span className="stat-value">{stats.filesCreated}</span>
            <span className="stat-label">created</span>
          </span>
          <span className="stat">
            <span className="stat-icon">✏️</span>
            <span className="stat-value">{stats.filesModified}</span>
            <span className="stat-label">modified</span>
          </span>
          <span className="stat">
            <span className="stat-icon">🗑️</span>
            <span className="stat-value">{stats.filesDeleted}</span>
            <span className="stat-label">deleted</span>
          </span>
          <span className={`stat ${stats.driftCount > 0 ? 'has-drift' : ''}`}>
            <span className="stat-icon">⚠️</span>
            <span className="stat-value">{stats.driftCount}</span>
            <span className="stat-label">drift</span>
          </span>
          {stats.criticalDrifts > 0 && (
            <span className="stat critical">
              <span className="stat-icon">🚨</span>
              <span className="stat-value">{stats.criticalDrifts}</span>
              <span className="stat-label">critical</span>
            </span>
          )}
        </div>
      )}

      <div className="watcher-events" ref={eventsContainerRef}>
        {events.length === 0 ? (
          <div className="watcher-empty">
            {isWatching
              ? 'Watching for file changes...'
              : 'Click "Start Watching" to monitor file changes during execution'}
          </div>
        ) : (
          events.map((event) => (
            <div
              key={event.id}
              className={`watcher-event ${getEventClass(event)} ${selectedEvent?.id === event.id ? 'selected' : ''}`}
              onClick={() => setSelectedEvent(selectedEvent?.id === event.id ? null : event)}
            >
              <span className="event-icon">{getEventIcon(event)}</span>
              <span className="event-time">
                {new Date(event.timestamp).toLocaleTimeString()}
              </span>
              <span className="event-message">
                {event.filePath ? (
                  <>
                    <code>{event.filePath}</code>
                    {event.drift && (
                      <span className={`drift-badge ${event.drift.severity}`}>
                        {event.drift.type.replace('_', ' ')}
                      </span>
                    )}
                  </>
                ) : (
                  event.message
                )}
              </span>
            </div>
          ))
        )}
      </div>

      {/* Drift detail panel */}
      {selectedEvent?.drift && (
        <div className="drift-detail">
          <div className="drift-detail-header">
            <span className={`severity-badge ${selectedEvent.drift.severity}`}>
              {selectedEvent.drift.severity.toUpperCase()}
            </span>
            <span className="drift-type">{selectedEvent.drift.type.replace('_', ' ')}</span>
          </div>
          <div className="drift-detail-body">
            {selectedEvent.drift.expected && (
              <div className="drift-field">
                <span className="field-label">Expected:</span>
                <span className="field-value">{selectedEvent.drift.expected}</span>
              </div>
            )}
            {selectedEvent.drift.actual && (
              <div className="drift-field">
                <span className="field-label">Actual:</span>
                <span className="field-value">{selectedEvent.drift.actual}</span>
              </div>
            )}
            <div className="drift-fix">
              <div className="fix-label">Fix Instruction:</div>
              <pre className="fix-instruction">{selectedEvent.drift.fixInstruction}</pre>
              <button
                onClick={() => copyFixInstruction(selectedEvent.drift!.fixInstruction)}
                className="copy-fix-btn"
              >
                Copy to Clipboard
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
