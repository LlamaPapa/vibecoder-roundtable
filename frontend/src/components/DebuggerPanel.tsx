import { useState, useEffect, useCallback } from 'react';
import type { DebugNetworkEvent, DebugBackendBundle } from '../types';
import {
  startCapture,
  stopCapture,
  isCapturing,
  getActiveTraceId,
  getNetworkEvents,
  getCaptureSnapshotId,
  updateSnapshotId,
  exportBundle,
  setBackendBundle,
} from '../debug/debugRecorder';
import './DebuggerPanel.css';

interface DebuggerPanelProps {
  snapshotId: string | null;
  planText: string | null;
  onFetchBackendBundle: (traceId: string) => Promise<DebugBackendBundle | null>;
}

export function DebuggerPanel({
  snapshotId,
  planText,
  onFetchBackendBundle,
}: DebuggerPanelProps) {
  const [capturing, setCapturing] = useState(isCapturing());
  const [traceId, setTraceId] = useState<string | null>(getActiveTraceId());
  const [networkEvents, setNetworkEvents] = useState<DebugNetworkEvent[]>([]);
  const [backendFetched, setBackendFetched] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Update snapshot ID when it becomes available
  useEffect(() => {
    if (snapshotId && capturing) {
      const currentSnapshotId = getCaptureSnapshotId();
      if (!currentSnapshotId) {
        updateSnapshotId(snapshotId);
      }
    }
  }, [snapshotId, capturing]);

  // Periodically refresh network events when capturing
  useEffect(() => {
    if (!capturing) return;

    const interval = setInterval(() => {
      setNetworkEvents([...getNetworkEvents()]);
    }, 500);

    return () => clearInterval(interval);
  }, [capturing]);

  // Generate a trace ID
  const generateTraceId = useCallback((): string => {
    return `trace-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }, []);

  const handleStartCapture = useCallback(() => {
    const newTraceId = generateTraceId();
    startCapture(newTraceId, snapshotId);
    setTraceId(newTraceId);
    setCapturing(true);
    setNetworkEvents([]);
    setBackendFetched(false);
    setError(null);
  }, [snapshotId, generateTraceId]);

  const handleStopCapture = useCallback(() => {
    stopCapture();
    setCapturing(false);
    setNetworkEvents([...getNetworkEvents()]);
  }, []);

  const handleFetchBackendBundle = useCallback(async () => {
    if (!traceId) return;

    setError(null);
    const bundle = await onFetchBackendBundle(traceId);
    if (bundle) {
      setBackendBundle(bundle);
      setBackendFetched(true);
    } else {
      setError('Failed to fetch backend bundle. It may not exist yet.');
    }
  }, [traceId, onFetchBackendBundle]);

  const handleExportBundle = useCallback(() => {
    const bundle = exportBundle();
    if (!bundle) {
      setError('No bundle to export');
      return;
    }

    // Create downloadable JSON
    const json = JSON.stringify(bundle, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = `debug-bundle-${bundle.traceId}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, []);

  const handleCopyBundle = useCallback(async () => {
    const bundle = exportBundle();
    if (!bundle) {
      setError('No bundle to copy');
      return;
    }

    try {
      const json = JSON.stringify(bundle, null, 2);
      await navigator.clipboard.writeText(json);
      setError(null);
      // Brief success feedback
      const btn = document.querySelector('.copy-bundle-btn');
      if (btn) {
        btn.textContent = 'Copied!';
        setTimeout(() => {
          btn.textContent = 'Copy to Clipboard';
        }, 1500);
      }
    } catch {
      setError('Failed to copy to clipboard');
    }
  }, []);

  // Only show when plan exists (similar to FuturePainPanel)
  if (!snapshotId || !planText) {
    return null;
  }

  return (
    <div className="debugger-panel">
      <div className="debugger-header" onClick={() => setCollapsed(!collapsed)}>
        <h3>
          <span className="collapse-icon">{collapsed ? '▶' : '▼'}</span>
          UI Debugger
        </h3>
        {capturing && (
          <span className="capture-status recording">Recording...</span>
        )}
        {!capturing && traceId && (
          <span className="capture-status stopped">Stopped</span>
        )}
      </div>

      {!collapsed && (
        <div className="debugger-content">
          {/* Controls */}
          <div className="debugger-controls">
            {!capturing ? (
              <button onClick={handleStartCapture} className="start-capture-btn" data-testid="start-capture-btn">
                Start Capture
              </button>
            ) : (
              <button onClick={handleStopCapture} className="stop-capture-btn" data-testid="stop-capture-btn">
                Stop Capture
              </button>
            )}

            {traceId && !capturing && (
              <>
                <button
                  onClick={handleFetchBackendBundle}
                  className="fetch-bundle-btn"
                  disabled={backendFetched}
                  data-testid="fetch-bundle-btn"
                >
                  {backendFetched ? 'Backend Fetched' : 'Fetch Server Bundle'}
                </button>
                <button onClick={handleExportBundle} className="export-bundle-btn" data-testid="export-bundle-btn">
                  Download JSON
                </button>
                <button onClick={handleCopyBundle} className="copy-bundle-btn" data-testid="copy-bundle-btn">
                  Copy to Clipboard
                </button>
              </>
            )}
          </div>

          {/* Trace info */}
          {traceId && (
            <div className="trace-info">
              <div className="info-row">
                <span className="label">Trace ID:</span>
                <span className="value mono">{traceId}</span>
              </div>
              <div className="info-row">
                <span className="label">Snapshot ID:</span>
                <span className="value mono">{snapshotId || 'N/A'}</span>
              </div>
            </div>
          )}

          {/* Error display */}
          {error && <div className="debugger-error">{error}</div>}

          {/* Network events table */}
          {networkEvents.length > 0 && (
            <div className="network-events">
              <h4>Network Requests ({networkEvents.length})</h4>
              <table className="events-table">
                <thead>
                  <tr>
                    <th>Status</th>
                    <th>Method</th>
                    <th>Path</th>
                    <th>Duration</th>
                  </tr>
                </thead>
                <tbody>
                  {networkEvents.map((event) => (
                    <tr
                      key={event.id}
                      className={
                        event.status === null
                          ? 'error'
                          : event.status >= 400
                          ? 'error'
                          : ''
                      }
                    >
                      <td className="status">
                        {event.status ?? 'ERR'}
                      </td>
                      <td className="method">{event.method}</td>
                      <td className="path">{event.url.replace(/^\/api/, '')}</td>
                      <td className="duration">{event.duration}ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Empty state */}
          {!traceId && (
            <div className="debugger-placeholder">
              <p>
                Start a debug capture to record UI events, network requests, and
                console logs. Export as a Debug Bundle for bug reports.
              </p>
            </div>
          )}

          {traceId && networkEvents.length === 0 && capturing && (
            <div className="debugger-placeholder">
              <p>Capturing... Perform some actions to see network events here.</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
