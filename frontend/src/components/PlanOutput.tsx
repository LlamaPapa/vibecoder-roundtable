import { useState } from 'react';
import { parseWindows } from './ReviewPanel';
import type { RefinementEntry } from '../types';

interface PlanOutputProps {
  planText: string | null;
  docUpdatesText: string | null;
  loading?: boolean;
  refinements?: RefinementEntry[];
  onRefine?: (refinementText: string) => void;
  refining?: boolean;
  onExportForClaudeCode?: () => void;
  exporting?: boolean;
}

export function PlanOutput({ planText, docUpdatesText, loading, refinements = [], onRefine, refining, onExportForClaudeCode, exporting }: PlanOutputProps) {
  // Technical is now the default
  const [activeTab, setActiveTab] = useState<'layman' | 'technical'>('technical');
  const [refinementText, setRefinementText] = useState('');

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
  };

  const handleRefine = () => {
    if (onRefine && refinementText.trim()) {
      onRefine(refinementText.trim());
      setRefinementText('');
    }
  };

  const windows = planText ? parseWindows(planText) : { layman: '', technical: '' };
  const hasLayman = windows.layman.length > 0;

  // For copy, use the technical window (the paste-ready version)
  const copyableContent = hasLayman ? windows.technical : (planText || '');

  return (
    <div className="plan-output">
      <div className="plan-section plan-main">
        <div className="plan-header">
          <h4>PLAN.md {refinements.length > 0 && <span className="refinement-count">(v{refinements.length + 1})</span>}</h4>
          <div className="plan-header-actions">
            {planText && hasLayman && (
              <div className="plan-tabs">
                <button
                  className={`tab-btn ${activeTab === 'technical' ? 'active' : ''}`}
                  onClick={() => setActiveTab('technical')}
                >
                  Technical
                </button>
                <button
                  className={`tab-btn ${activeTab === 'layman' ? 'active' : ''}`}
                  onClick={() => setActiveTab('layman')}
                >
                  Layman
                </button>
              </div>
            )}
            {planText && (
              <>
                <button onClick={() => copyToClipboard(copyableContent)} className="copy-btn">
                  Copy to Clipboard
                </button>
                {onExportForClaudeCode && (
                  <button
                    onClick={onExportForClaudeCode}
                    className="export-btn"
                    disabled={exporting}
                    title="Export plan with codebase rules to .claude-context.md"
                  >
                    {exporting ? 'Exporting...' : 'Export for Claude Code'}
                  </button>
                )}
              </>
            )}
          </div>
        </div>
        <div className="plan-content">
          {loading || refining ? (
            <p className="loading">{refining ? 'Refining plan...' : 'Synthesizing plan...'}</p>
          ) : planText ? (
            <pre>
              {hasLayman
                ? (activeTab === 'technical' ? windows.technical : windows.layman)
                : planText}
            </pre>
          ) : (
            <p className="empty">Plan will appear here after synthesis</p>
          )}
        </div>
      </div>

      {/* Refinement history */}
      {refinements.length > 0 && (
        <div className="plan-section refinement-history">
          <div className="plan-header">
            <h4>Refinement History</h4>
          </div>
          <div className="refinement-list">
            {refinements.map((r, i) => (
              <div key={i} className="refinement-item">
                <span className="refinement-number">#{i + 1}</span>
                <span className="refinement-text">{r.text}</span>
                <span className="refinement-time">{new Date(r.timestamp).toLocaleTimeString()}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Refinement input */}
      {planText && onRefine && (
        <div className="plan-section refinement-input-section">
          <div className="plan-header">
            <h4>Refine Plan</h4>
          </div>
          <div className="refinement-input">
            <textarea
              value={refinementText}
              onChange={(e) => setRefinementText(e.target.value)}
              placeholder="Enter refinement instructions (e.g., 'Use PostgreSQL instead of SQLite', 'Add error handling for network failures')..."
              rows={3}
              disabled={refining}
            />
            <button
              onClick={handleRefine}
              disabled={refining || !refinementText.trim()}
              className="refine-btn"
            >
              {refining ? 'Refining...' : 'Regenerate Plan'}
            </button>
          </div>
        </div>
      )}

      <div className="plan-section doc-updates">
        <div className="plan-header">
          <h4>DOC_UPDATES.md</h4>
          {docUpdatesText && (
            <button onClick={() => copyToClipboard(docUpdatesText)} className="copy-btn">
              Copy
            </button>
          )}
        </div>
        <div className="plan-content">
          {loading || refining ? (
            <p className="loading">...</p>
          ) : docUpdatesText ? (
            <pre>{docUpdatesText}</pre>
          ) : (
            <p className="empty">Generated with plan</p>
          )}
        </div>
      </div>
    </div>
  );
}
