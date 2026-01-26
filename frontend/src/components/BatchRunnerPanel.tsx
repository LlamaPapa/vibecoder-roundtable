/**
 * Batch Runner Panel
 *
 * UI for managing prompt queues and batch execution via Claude Code.
 */

import { useState, useEffect, useCallback } from 'react';
import type {
  PromptQueue,
  QueuedPrompt,
  QueueProgress,
  BatchRunnerStatus,
} from '../types';

const API_BASE = 'http://localhost:3001/api/batch-runner';

interface BatchRunnerPanelProps {
  projectRoot: string;
}

export function BatchRunnerPanel({ projectRoot }: BatchRunnerPanelProps): JSX.Element {
  // State
  const [status, setStatus] = useState<BatchRunnerStatus | null>(null);
  const [queues, setQueues] = useState<PromptQueue[]>([]);
  const [activeQueue, setActiveQueue] = useState<PromptQueue | null>(null);
  const [progress, setProgress] = useState<QueueProgress | null>(null);
  const [rawPromptText, setRawPromptText] = useState('');
  const [queueName, setQueueName] = useState('');
  const [parsedPrompts, setParsedPrompts] = useState<Array<{ prompt: string; description?: string }>>([]);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Fetch status on mount
  useEffect(() => {
    fetchStatus();
    fetchQueues();
  }, []);

  // SSE for real-time updates when running
  useEffect(() => {
    if (!status?.runnerState.isRunning) return;

    const eventSource = new EventSource(`${API_BASE}/events`);

    eventSource.onmessage = (event) => {
      const data = JSON.parse(event.data);
      handleSSEEvent(data);
    };

    eventSource.onerror = () => {
      eventSource.close();
    };

    return () => eventSource.close();
  }, [status?.runnerState.isRunning]);

  const handleSSEEvent = useCallback((event: { type: string; data: unknown }) => {
    switch (event.type) {
      case 'promptStarted':
      case 'promptCompleted':
      case 'promptFailed':
      case 'validationComplete':
        fetchActiveQueue();
        break;
      case 'queueCompleted':
      case 'queuePaused':
      case 'queueStopped':
        fetchStatus();
        fetchActiveQueue();
        break;
    }
  }, []);

  const fetchStatus = async () => {
    try {
      const res = await fetch(`${API_BASE}/status`);
      const data = await res.json();
      setStatus(data);
    } catch (err) {
      setError('Failed to fetch status');
    }
  };

  const fetchQueues = async () => {
    try {
      const res = await fetch(`${API_BASE}/queues`);
      const data = await res.json();
      setQueues(data.queues || []);
    } catch (err) {
      setError('Failed to fetch queues');
    }
  };

  const fetchActiveQueue = async () => {
    if (!activeQueue) return;
    try {
      const res = await fetch(`${API_BASE}/queue/${activeQueue.id}`);
      const data = await res.json();
      setActiveQueue(data.queue);
      setProgress(data.progress);
    } catch (err) {
      // Queue might have been deleted
    }
  };

  const parsePrompts = async () => {
    if (!rawPromptText.trim()) return;
    try {
      const res = await fetch(`${API_BASE}/parse-prompts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: rawPromptText }),
      });
      const data = await res.json();
      setParsedPrompts(data.prompts || []);
    } catch (err) {
      setError('Failed to parse prompts');
    }
  };

  const createQueue = async () => {
    if (!queueName.trim() || parsedPrompts.length === 0) return;
    try {
      const res = await fetch(`${API_BASE}/queue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: queueName,
          projectRoot,
          prompts: parsedPrompts,
        }),
      });
      const data = await res.json();
      if (data.queue) {
        setQueues([...queues, data.queue]);
        setActiveQueue(data.queue);
        setShowCreateForm(false);
        setRawPromptText('');
        setQueueName('');
        setParsedPrompts([]);
      }
    } catch (err) {
      setError('Failed to create queue');
    }
  };

  const startQueue = async (queueId: string) => {
    try {
      await fetch(`${API_BASE}/queue/${queueId}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          config: {
            validateAfterEach: true,
            stopOnError: true,
            stopOnValidationFailure: true,
          },
        }),
      });
      fetchStatus();
    } catch (err) {
      setError('Failed to start queue');
    }
  };

  const pauseExecution = async () => {
    try {
      await fetch(`${API_BASE}/pause`, { method: 'POST' });
      fetchStatus();
    } catch (err) {
      setError('Failed to pause');
    }
  };

  const resumeExecution = async () => {
    try {
      await fetch(`${API_BASE}/resume`, { method: 'POST' });
      fetchStatus();
    } catch (err) {
      setError('Failed to resume');
    }
  };

  const stopExecution = async () => {
    try {
      await fetch(`${API_BASE}/stop`, { method: 'POST' });
      fetchStatus();
      fetchActiveQueue();
    } catch (err) {
      setError('Failed to stop');
    }
  };

  const retryPrompt = async (promptId: string) => {
    if (!activeQueue) return;
    try {
      await fetch(`${API_BASE}/queue/${activeQueue.id}/retry/${promptId}`, {
        method: 'POST',
      });
      fetchActiveQueue();
    } catch (err) {
      setError('Failed to retry prompt');
    }
  };

  const getStatusIcon = (promptStatus: QueuedPrompt['status']) => {
    switch (promptStatus) {
      case 'completed': return '✓';
      case 'failed': return '✗';
      case 'running': return '▶';
      case 'paused': return '⏸';
      default: return '○';
    }
  };

  const getStatusColor = (promptStatus: QueuedPrompt['status']) => {
    switch (promptStatus) {
      case 'completed': return '#10b981';
      case 'failed': return '#ef4444';
      case 'running': return '#3b82f6';
      case 'paused': return '#f59e0b';
      default: return '#6b7280';
    }
  };

  return (
    <div style={{ padding: '16px', fontFamily: 'system-ui, sans-serif' }}>
      <h2 style={{ margin: '0 0 16px 0' }}>Batch Runner</h2>

      {/* Error display */}
      {error && (
        <div style={{
          padding: '8px 12px',
          background: '#fef2f2',
          border: '1px solid #ef4444',
          borderRadius: '4px',
          marginBottom: '16px',
          color: '#dc2626',
        }}>
          {error}
          <button
            onClick={() => setError(null)}
            style={{ marginLeft: '8px', cursor: 'pointer' }}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Status bar */}
      <div style={{
        padding: '12px',
        background: '#f3f4f6',
        borderRadius: '8px',
        marginBottom: '16px',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
      }}>
        <div>
          <strong>Claude Code:</strong>{' '}
          {status?.claudeAvailable ? (
            <span style={{ color: '#10b981' }}>Available ({status.claudeVersion})</span>
          ) : (
            <span style={{ color: '#ef4444' }}>Not available</span>
          )}
        </div>
        <div>
          <strong>Status:</strong>{' '}
          {status?.runnerState.isRunning ? (
            status.runnerState.isPaused ? (
              <span style={{ color: '#f59e0b' }}>Paused</span>
            ) : (
              <span style={{ color: '#3b82f6' }}>Running</span>
            )
          ) : (
            <span style={{ color: '#6b7280' }}>Idle</span>
          )}
        </div>
      </div>

      {/* Controls */}
      <div style={{ marginBottom: '16px', display: 'flex', gap: '8px' }}>
        <button
          onClick={() => setShowCreateForm(!showCreateForm)}
          style={{
            padding: '8px 16px',
            background: '#3b82f6',
            color: 'white',
            border: 'none',
            borderRadius: '4px',
            cursor: 'pointer',
          }}
        >
          {showCreateForm ? 'Cancel' : 'New Queue'}
        </button>

        {status?.runnerState.isRunning && !status.runnerState.isPaused && (
          <button
            onClick={pauseExecution}
            style={{
              padding: '8px 16px',
              background: '#f59e0b',
              color: 'white',
              border: 'none',
              borderRadius: '4px',
              cursor: 'pointer',
            }}
          >
            Pause
          </button>
        )}

        {status?.runnerState.isPaused && (
          <button
            onClick={resumeExecution}
            style={{
              padding: '8px 16px',
              background: '#10b981',
              color: 'white',
              border: 'none',
              borderRadius: '4px',
              cursor: 'pointer',
            }}
          >
            Resume
          </button>
        )}

        {status?.runnerState.isRunning && (
          <button
            onClick={stopExecution}
            style={{
              padding: '8px 16px',
              background: '#ef4444',
              color: 'white',
              border: 'none',
              borderRadius: '4px',
              cursor: 'pointer',
            }}
          >
            Stop
          </button>
        )}
      </div>

      {/* Create queue form */}
      {showCreateForm && (
        <div style={{
          padding: '16px',
          background: '#f9fafb',
          borderRadius: '8px',
          marginBottom: '16px',
          border: '1px solid #e5e7eb',
        }}>
          <h3 style={{ margin: '0 0 12px 0' }}>Create New Queue</h3>

          <div style={{ marginBottom: '12px' }}>
            <label style={{ display: 'block', marginBottom: '4px', fontWeight: 500 }}>
              Queue Name
            </label>
            <input
              type="text"
              value={queueName}
              onChange={(e) => setQueueName(e.target.value)}
              placeholder="e.g., Build Auth Feature"
              style={{
                width: '100%',
                padding: '8px',
                border: '1px solid #d1d5db',
                borderRadius: '4px',
              }}
            />
          </div>

          <div style={{ marginBottom: '12px' }}>
            <label style={{ display: 'block', marginBottom: '4px', fontWeight: 500 }}>
              Paste prompts from GPT (will auto-parse sections)
            </label>
            <textarea
              value={rawPromptText}
              onChange={(e) => setRawPromptText(e.target.value)}
              placeholder="## Prompt 1: Set up database schema&#10;Create the database models...&#10;&#10;## Prompt 2: Create API routes&#10;Build the REST endpoints..."
              rows={8}
              style={{
                width: '100%',
                padding: '8px',
                border: '1px solid #d1d5db',
                borderRadius: '4px',
                fontFamily: 'monospace',
                fontSize: '13px',
              }}
            />
          </div>

          <div style={{ display: 'flex', gap: '8px', marginBottom: '12px' }}>
            <button
              onClick={parsePrompts}
              style={{
                padding: '8px 16px',
                background: '#6b7280',
                color: 'white',
                border: 'none',
                borderRadius: '4px',
                cursor: 'pointer',
              }}
            >
              Parse Prompts
            </button>
            <span style={{ color: '#6b7280', alignSelf: 'center' }}>
              {parsedPrompts.length > 0 && `${parsedPrompts.length} prompts detected`}
            </span>
          </div>

          {parsedPrompts.length > 0 && (
            <div style={{ marginBottom: '12px' }}>
              <label style={{ display: 'block', marginBottom: '4px', fontWeight: 500 }}>
                Parsed Prompts Preview
              </label>
              <div style={{
                maxHeight: '200px',
                overflow: 'auto',
                border: '1px solid #d1d5db',
                borderRadius: '4px',
              }}>
                {parsedPrompts.map((p, i) => (
                  <div
                    key={i}
                    style={{
                      padding: '8px',
                      borderBottom: '1px solid #e5e7eb',
                      background: i % 2 === 0 ? '#fff' : '#f9fafb',
                    }}
                  >
                    <strong>Prompt {i + 1}:</strong> {p.description || '(no description)'}
                    <div style={{
                      fontSize: '12px',
                      color: '#6b7280',
                      marginTop: '4px',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}>
                      {p.prompt.slice(0, 100)}...
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <button
            onClick={createQueue}
            disabled={!queueName.trim() || parsedPrompts.length === 0}
            style={{
              padding: '8px 16px',
              background: queueName.trim() && parsedPrompts.length > 0 ? '#10b981' : '#d1d5db',
              color: 'white',
              border: 'none',
              borderRadius: '4px',
              cursor: queueName.trim() && parsedPrompts.length > 0 ? 'pointer' : 'not-allowed',
            }}
          >
            Create Queue
          </button>
        </div>
      )}

      {/* Queue list */}
      {queues.length > 0 && !activeQueue && (
        <div style={{ marginBottom: '16px' }}>
          <h3 style={{ margin: '0 0 12px 0' }}>Queues</h3>
          {queues.map((queue) => (
            <div
              key={queue.id}
              onClick={() => setActiveQueue(queue)}
              style={{
                padding: '12px',
                background: '#fff',
                border: '1px solid #e5e7eb',
                borderRadius: '4px',
                marginBottom: '8px',
                cursor: 'pointer',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <strong>{queue.name}</strong>
                <span style={{ color: '#6b7280' }}>
                  {queue.prompts.filter((p) => p.status === 'completed').length}/{queue.prompts.length} complete
                </span>
              </div>
              <div style={{ fontSize: '12px', color: '#6b7280', marginTop: '4px' }}>
                Status: {queue.status}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Active queue detail */}
      {activeQueue && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
            <h3 style={{ margin: 0 }}>{activeQueue.name}</h3>
            <button
              onClick={() => setActiveQueue(null)}
              style={{
                padding: '4px 8px',
                background: '#f3f4f6',
                border: '1px solid #d1d5db',
                borderRadius: '4px',
                cursor: 'pointer',
              }}
            >
              Back to list
            </button>
          </div>

          {/* Progress bar */}
          {progress && (
            <div style={{ marginBottom: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                <span>{progress.percentComplete}% complete</span>
                <span>
                  {progress.completed} done, {progress.failed} failed, {progress.pending} pending
                </span>
              </div>
              <div style={{
                height: '8px',
                background: '#e5e7eb',
                borderRadius: '4px',
                overflow: 'hidden',
              }}>
                <div style={{
                  height: '100%',
                  width: `${progress.percentComplete}%`,
                  background: progress.failed > 0 ? '#f59e0b' : '#10b981',
                  transition: 'width 0.3s',
                }} />
              </div>
            </div>
          )}

          {/* Start button */}
          {activeQueue.status === 'idle' && !status?.runnerState.isRunning && (
            <button
              onClick={() => startQueue(activeQueue.id)}
              disabled={!status?.claudeAvailable}
              style={{
                padding: '8px 16px',
                background: status?.claudeAvailable ? '#10b981' : '#d1d5db',
                color: 'white',
                border: 'none',
                borderRadius: '4px',
                cursor: status?.claudeAvailable ? 'pointer' : 'not-allowed',
                marginBottom: '16px',
              }}
            >
              Start Execution
            </button>
          )}

          {/* Prompt list */}
          <div>
            {activeQueue.prompts.map((prompt) => (
              <div
                key={prompt.id}
                style={{
                  padding: '12px',
                  background: prompt.status === 'running' ? '#eff6ff' : '#fff',
                  border: `1px solid ${prompt.status === 'running' ? '#3b82f6' : '#e5e7eb'}`,
                  borderRadius: '4px',
                  marginBottom: '8px',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                    <span style={{ color: getStatusColor(prompt.status), fontWeight: 'bold' }}>
                      {getStatusIcon(prompt.status)}
                    </span>
                    <span>
                      <strong>Prompt {prompt.index + 1}:</strong>{' '}
                      {prompt.description || 'No description'}
                    </span>
                  </div>
                  {prompt.status === 'failed' && (
                    <button
                      onClick={() => retryPrompt(prompt.id)}
                      style={{
                        padding: '4px 8px',
                        background: '#f59e0b',
                        color: 'white',
                        border: 'none',
                        borderRadius: '4px',
                        cursor: 'pointer',
                        fontSize: '12px',
                      }}
                    >
                      Retry
                    </button>
                  )}
                </div>

                {/* Show prompt text collapsed */}
                <details style={{ marginTop: '8px' }}>
                  <summary style={{ cursor: 'pointer', color: '#6b7280', fontSize: '12px' }}>
                    View prompt
                  </summary>
                  <pre style={{
                    background: '#f3f4f6',
                    padding: '8px',
                    borderRadius: '4px',
                    fontSize: '12px',
                    overflow: 'auto',
                    maxHeight: '150px',
                    marginTop: '8px',
                  }}>
                    {prompt.prompt}
                  </pre>
                </details>

                {/* Show output if completed */}
                {prompt.output && (
                  <details style={{ marginTop: '8px' }}>
                    <summary style={{ cursor: 'pointer', color: '#10b981', fontSize: '12px' }}>
                      View output
                    </summary>
                    <pre style={{
                      background: '#f0fdf4',
                      padding: '8px',
                      borderRadius: '4px',
                      fontSize: '12px',
                      overflow: 'auto',
                      maxHeight: '200px',
                      marginTop: '8px',
                    }}>
                      {prompt.output}
                    </pre>
                  </details>
                )}

                {/* Show error if failed */}
                {prompt.error && (
                  <div style={{
                    marginTop: '8px',
                    padding: '8px',
                    background: '#fef2f2',
                    borderRadius: '4px',
                    color: '#dc2626',
                    fontSize: '12px',
                  }}>
                    Error: {prompt.error}
                  </div>
                )}

                {/* Show validation result */}
                {prompt.validationResult && (
                  <div style={{
                    marginTop: '8px',
                    padding: '8px',
                    background: prompt.validationResult.passed ? '#f0fdf4' : '#fef2f2',
                    borderRadius: '4px',
                    fontSize: '12px',
                  }}>
                    Validation: {prompt.validationResult.passed ? 'Passed' : 'Failed'}
                    {prompt.validationResult.errors > 0 && ` (${prompt.validationResult.errors} errors)`}
                    {prompt.validationResult.warnings > 0 && ` (${prompt.validationResult.warnings} warnings)`}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default BatchRunnerPanel;
