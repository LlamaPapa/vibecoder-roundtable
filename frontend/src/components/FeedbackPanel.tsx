import React, { useState, useEffect, useCallback } from 'react';

// ============ TYPES ============

interface ExecutionMetrics {
  totalPhases: number;
  completedPhases: number;
  skippedPhases: number;
  rejectedPhases: number;
  averageValidationScore: number;
  totalDuration: number;
  driftCount: number;
  filesPlanned: number;
  filesActual: number;
  fileAccuracy: number;
}

interface HistoryItem {
  id: string;
  planTitle: string;
  status: string;
  completedAt: string;
  metrics: ExecutionMetrics;
  hasUserFeedback: boolean;
}

interface DriftPattern {
  pattern: string;
  occurrences: number;
  commonPhases: number[];
  commonCauses: string[];
  suggestions: string[];
}

interface ExecutionInsights {
  totalExecutions: number;
  successRate: number;
  averagePhaseCompletion: number;
  commonDriftPatterns: DriftPattern[];
  problematicPhaseTypes: { title: string; failureRate: number }[];
  recommendations: string[];
}

interface Comparison {
  plannedFiles: string[];
  actualFiles: { path: string; type: string; wasPlanned: boolean }[];
  missing: string[];
  unexpected: string[];
  accuracy: number;
}

interface FeedbackPanelProps {
  projectRoot: string;
  lastExecutionId?: string;
  onRefresh?: () => void;
}

const API_BASE = 'http://localhost:3001/api';

// ============ COMPONENT ============

export const FeedbackPanel: React.FC<FeedbackPanelProps> = ({
  projectRoot,
  lastExecutionId: _lastExecutionId,
  onRefresh,
}) => {
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [insights, setInsights] = useState<ExecutionInsights | null>(null);
  const [selectedExecution, setSelectedExecution] = useState<string | null>(null);
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [showFeedbackForm, setShowFeedbackForm] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Feedback form state
  const [rating, setRating] = useState<number>(3);
  const [planQuality, setPlanQuality] = useState<string>('good');
  const [executionQuality, setExecutionQuality] = useState<string>('smooth');
  const [driftCause, setDriftCause] = useState('');
  const [notes, setNotes] = useState('');

  // Initialize storage when projectRoot changes
  useEffect(() => {
    if (projectRoot) {
      fetch(`${API_BASE}/feedback/init`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectRoot }),
      }).catch(() => {});
    }
  }, [projectRoot]);

  // Load data
  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      const [historyRes, insightsRes] = await Promise.all([
        fetch(`${API_BASE}/feedback/history?limit=10`),
        fetch(`${API_BASE}/feedback/insights`),
      ]);

      if (historyRes.ok) {
        setHistory(await historyRes.json());
      }
      if (insightsRes.ok) {
        setInsights(await insightsRes.json());
      }
    } catch (err) {
      setError('Failed to load feedback data');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Load comparison when execution is selected
  const loadComparison = async (executionId: string) => {
    try {
      const res = await fetch(`${API_BASE}/feedback/compare/${executionId}`);
      if (res.ok) {
        setComparison(await res.json());
      }
    } catch {
      setComparison(null);
    }
  };

  const handleSelectExecution = (id: string) => {
    if (selectedExecution === id) {
      setSelectedExecution(null);
      setComparison(null);
    } else {
      setSelectedExecution(id);
      loadComparison(id);
    }
  };

  const handleSubmitFeedback = async () => {
    if (!selectedExecution) return;

    try {
      const res = await fetch(`${API_BASE}/feedback/user`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          executionId: selectedExecution,
          rating,
          planQuality,
          executionQuality,
          driftCause: driftCause || undefined,
          notes: notes || undefined,
        }),
      });

      if (res.ok) {
        setShowFeedbackForm(false);
        setDriftCause('');
        setNotes('');
        loadData();
        onRefresh?.();
      }
    } catch {
      setError('Failed to submit feedback');
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'success': return '#10b981';
      case 'partial': return '#f59e0b';
      case 'failed': return '#ef4444';
      case 'aborted': return '#6b7280';
      default: return '#6b7280';
    }
  };

  const formatDuration = (ms: number) => {
    if (ms < 1000) return `${ms}ms`;
    if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
    return `${(ms / 60000).toFixed(1)}m`;
  };

  const formatDate = (iso: string) => {
    const date = new Date(iso);
    return date.toLocaleDateString() + ' ' + date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  return (
    <div className="feedback-panel">
      <div className="feedback-header">
        <h3>Execution Feedback</h3>
        <button onClick={loadData} disabled={loading} className="refresh-btn">
          {loading ? 'Loading...' : 'Refresh'}
        </button>
      </div>

      {error && <div className="feedback-error">{error}</div>}

      {/* Insights Section */}
      {insights && insights.totalExecutions > 0 && (
        <div className="insights-section">
          <h4>Insights</h4>
          <div className="insights-stats">
            <div className="stat">
              <span className="stat-value">{insights.totalExecutions}</span>
              <span className="stat-label">Executions</span>
            </div>
            <div className="stat">
              <span className="stat-value">{insights.successRate.toFixed(0)}%</span>
              <span className="stat-label">Success Rate</span>
            </div>
            <div className="stat">
              <span className="stat-value">{insights.averagePhaseCompletion.toFixed(0)}%</span>
              <span className="stat-label">Avg Completion</span>
            </div>
          </div>

          {/* Recommendations */}
          {insights.recommendations.length > 0 && (
            <div className="recommendations">
              <h5>Recommendations</h5>
              <ul>
                {insights.recommendations.map((rec, i) => (
                  <li key={i}>{rec}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Drift Patterns */}
          {insights.commonDriftPatterns.length > 0 && (
            <div className="drift-patterns">
              <h5>Common Drift Patterns</h5>
              {insights.commonDriftPatterns.slice(0, 3).map((pattern, i) => (
                <div key={i} className="pattern-item">
                  <span className="pattern-name">{pattern.pattern.replace(/_/g, ' ')}</span>
                  <span className="pattern-count">{pattern.occurrences}x</span>
                  {pattern.suggestions.length > 0 && (
                    <div className="pattern-suggestion">{pattern.suggestions[0]}</div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Problematic Phases */}
          {insights.problematicPhaseTypes.length > 0 && (
            <div className="problematic-phases">
              <h5>Problematic Phase Types</h5>
              {insights.problematicPhaseTypes.map((phase, i) => (
                <div key={i} className="phase-warning">
                  <span>{phase.title}</span>
                  <span className="failure-rate">{phase.failureRate.toFixed(0)}% failure</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* History Section */}
      <div className="history-section">
        <h4>Execution History</h4>
        {history.length === 0 ? (
          <p className="no-history">No execution history yet. Complete an execution to see results here.</p>
        ) : (
          <div className="history-list">
            {history.map((item) => (
              <div
                key={item.id}
                className={`history-item ${selectedExecution === item.id ? 'selected' : ''}`}
                onClick={() => handleSelectExecution(item.id)}
              >
                <div className="history-main">
                  <span
                    className="status-dot"
                    style={{ backgroundColor: getStatusColor(item.status) }}
                  />
                  <span className="history-title">{item.planTitle}</span>
                  <span className="history-status">{item.status}</span>
                </div>
                <div className="history-meta">
                  <span>{formatDate(item.completedAt)}</span>
                  <span>{item.metrics.completedPhases}/{item.metrics.totalPhases} phases</span>
                  <span>{item.metrics.fileAccuracy.toFixed(0)}% file accuracy</span>
                  {item.hasUserFeedback && <span className="has-feedback">Has feedback</span>}
                </div>

                {/* Expanded Details */}
                {selectedExecution === item.id && (
                  <div className="history-details">
                    <div className="details-grid">
                      <div>
                        <strong>Duration:</strong> {formatDuration(item.metrics.totalDuration)}
                      </div>
                      <div>
                        <strong>Drift Events:</strong> {item.metrics.driftCount}
                      </div>
                      <div>
                        <strong>Validation Score:</strong> {item.metrics.averageValidationScore.toFixed(1)}
                      </div>
                      <div>
                        <strong>Files:</strong> {item.metrics.filesActual}/{item.metrics.filesPlanned} planned
                      </div>
                    </div>

                    {/* Comparison */}
                    {comparison && (
                      <div className="comparison-section">
                        <h5>Planned vs Actual</h5>
                        <div className="comparison-stats">
                          <span className="accuracy">
                            {comparison.accuracy.toFixed(0)}% accuracy
                          </span>
                        </div>

                        {comparison.missing.length > 0 && (
                          <div className="comparison-list missing">
                            <strong>Missing Files ({comparison.missing.length}):</strong>
                            <ul>
                              {comparison.missing.slice(0, 5).map((f, i) => (
                                <li key={i}>{f}</li>
                              ))}
                              {comparison.missing.length > 5 && (
                                <li className="more">+{comparison.missing.length - 5} more</li>
                              )}
                            </ul>
                          </div>
                        )}

                        {comparison.unexpected.length > 0 && (
                          <div className="comparison-list unexpected">
                            <strong>Unexpected Files ({comparison.unexpected.length}):</strong>
                            <ul>
                              {comparison.unexpected.slice(0, 5).map((f, i) => (
                                <li key={i}>{f}</li>
                              ))}
                              {comparison.unexpected.length > 5 && (
                                <li className="more">+{comparison.unexpected.length - 5} more</li>
                              )}
                            </ul>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Feedback Button */}
                    {!item.hasUserFeedback && (
                      <button
                        className="add-feedback-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          setShowFeedbackForm(true);
                        }}
                      >
                        Add Feedback
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Feedback Form Modal */}
      {showFeedbackForm && selectedExecution && (
        <div className="feedback-modal-overlay" onClick={() => setShowFeedbackForm(false)}>
          <div className="feedback-modal" onClick={(e) => e.stopPropagation()}>
            <h4>Provide Feedback</h4>

            <div className="form-group">
              <label>Overall Rating</label>
              <div className="rating-stars">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    className={`star ${rating >= star ? 'filled' : ''}`}
                    onClick={() => setRating(star)}
                  >
                    {rating >= star ? '★' : '☆'}
                  </button>
                ))}
              </div>
            </div>

            <div className="form-group">
              <label>Plan Quality</label>
              <select value={planQuality} onChange={(e) => setPlanQuality(e.target.value)}>
                <option value="good">Good - Clear and actionable</option>
                <option value="needs_improvement">Needs Improvement - Some ambiguity</option>
                <option value="poor">Poor - Unclear or incomplete</option>
              </select>
            </div>

            <div className="form-group">
              <label>Execution Quality</label>
              <select value={executionQuality} onChange={(e) => setExecutionQuality(e.target.value)}>
                <option value="smooth">Smooth - No major issues</option>
                <option value="some_issues">Some Issues - Required corrections</option>
                <option value="problematic">Problematic - Significant drift</option>
              </select>
            </div>

            <div className="form-group">
              <label>What caused drift? (optional)</label>
              <input
                type="text"
                value={driftCause}
                onChange={(e) => setDriftCause(e.target.value)}
                placeholder="e.g., Unclear requirements, missing context..."
              />
            </div>

            <div className="form-group">
              <label>Additional Notes (optional)</label>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Any other observations..."
                rows={3}
              />
            </div>

            <div className="modal-actions">
              <button className="cancel-btn" onClick={() => setShowFeedbackForm(false)}>
                Cancel
              </button>
              <button className="submit-btn" onClick={handleSubmitFeedback}>
                Submit Feedback
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
