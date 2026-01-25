/**
 * CodebaseAnalysisPanel
 *
 * Displays codebase analysis results including:
 * - Project structure
 * - Naming conventions
 * - Existing services/components
 * - Tech stack
 * - Warnings
 * - Button to generate .claude-context.md
 */

import { useState } from 'react';
import type { CodebaseAnalysis } from '../types';
import './CodebaseAnalysisPanel.css';

interface CodebaseAnalysisPanelProps {
  analysis: CodebaseAnalysis | null;
  onAnalyze: () => void;
  onRefresh: () => void;
  onGenerateContext?: () => Promise<{ filePath: string } | null>;
  loading: boolean;
  projectRoot: string;
}

export function CodebaseAnalysisPanel({
  analysis,
  onAnalyze,
  onRefresh,
  onGenerateContext,
  loading,
  projectRoot,
}: CodebaseAnalysisPanelProps) {
  const [generatingContext, setGeneratingContext] = useState(false);
  const [contextGenerated, setContextGenerated] = useState<string | null>(null);

  const handleGenerateContext = async () => {
    if (!onGenerateContext) return;
    setGeneratingContext(true);
    setContextGenerated(null);
    const result = await onGenerateContext();
    if (result) {
      setContextGenerated(result.filePath);
      // Auto-dismiss after 5 seconds
      setTimeout(() => setContextGenerated(null), 5000);
    }
    setGeneratingContext(false);
  };

  if (!projectRoot) {
    return null;
  }

  return (
    <div className="codebase-analysis-panel">
      <div className="analysis-header">
        <h4>Codebase Analysis</h4>
        {!analysis ? (
          <button
            onClick={onAnalyze}
            disabled={loading}
            className="analyze-btn"
          >
            {loading ? 'Analyzing...' : 'Analyze Codebase'}
          </button>
        ) : (
          <button
            onClick={onRefresh}
            disabled={loading}
            className="refresh-btn"
          >
            {loading ? 'Refreshing...' : 'Refresh'}
          </button>
        )}
      </div>

      {analysis && (
        <div className="analysis-content">
          {/* Status badges */}
          <div className="status-badges">
            {analysis.fromCache && (
              <div className="status-badge cache-badge">
                Cached {analysis.cacheAge ? `(${Math.round(analysis.cacheAge / 1000)}s ago)` : ''}
              </div>
            )}
            {analysis.partial && (
              <div className="status-badge partial-badge" title={analysis.partialReason}>
                Partial Analysis
              </div>
            )}
            <div className="status-badge timing-badge">
              {analysis.analysisTimeMs}ms
            </div>
          </div>

          <div className="analysis-section">
            <h5>Project Overview</h5>
            <div className="analysis-grid">
              <div className="analysis-item">
                <span className="label">Files:</span>
                <span className="value">{analysis.fileCount}</span>
              </div>
              <div className="analysis-item">
                <span className="label">Depth:</span>
                <span className="value">{analysis.scannedDepth} levels</span>
              </div>
              <div className="analysis-item">
                <span className="label">Has Types:</span>
                <span className="value">{analysis.hasTypes ? 'Yes' : 'No'}</span>
              </div>
              <div className="analysis-item">
                <span className="label">Has Tests:</span>
                <span className="value">{analysis.hasTests ? 'Yes' : 'No'}</span>
              </div>
              <div className="analysis-item">
                <span className="label">Style:</span>
                <span className="value">{analysis.codeStyle}</span>
              </div>
            </div>
          </div>

          <div className="analysis-section">
            <h5>Tech Stack</h5>
            <div className="tag-list">
              {analysis.techStack.map((tech) => (
                <span key={tech} className="tag tech">{tech}</span>
              ))}
              {analysis.techStack.length === 0 && (
                <span className="no-data">Unknown</span>
              )}
            </div>
          </div>

          <div className="analysis-section">
            <h5>Naming Conventions</h5>
            <div className="conventions-grid">
              <div className="convention">
                <span className="label">Files:</span>
                <code>{analysis.namingPatterns.files}</code>
              </div>
              <div className="convention">
                <span className="label">Folders:</span>
                <code>{analysis.namingPatterns.folders}</code>
              </div>
              <div className="convention">
                <span className="label">Components:</span>
                <code>{analysis.namingPatterns.components}</code>
              </div>
              <div className="convention">
                <span className="label">Functions:</span>
                <code>{analysis.namingPatterns.functions}</code>
              </div>
            </div>
          </div>

          {analysis.existingServices.length > 0 && (
            <div className="analysis-section">
              <h5>Existing Services</h5>
              <div className="tag-list">
                {analysis.existingServices.map((svc) => (
                  <span key={svc} className="tag service">{svc}</span>
                ))}
              </div>
            </div>
          )}

          {analysis.existingComponents.length > 0 && (
            <div className="analysis-section">
              <h5>Existing Components</h5>
              <div className="tag-list">
                {analysis.existingComponents.slice(0, 15).map((comp) => (
                  <span key={comp} className="tag component">{comp}</span>
                ))}
                {analysis.existingComponents.length > 15 && (
                  <span className="more">+{analysis.existingComponents.length - 15} more</span>
                )}
              </div>
            </div>
          )}

          {analysis.existingUtils.length > 0 && (
            <div className="analysis-section">
              <h5>Existing Utilities</h5>
              <div className="tag-list">
                {analysis.existingUtils.map((util) => (
                  <span key={util} className="tag util">{util}</span>
                ))}
              </div>
            </div>
          )}

          {analysis.warnings.length > 0 && (
            <div className="analysis-section warnings">
              <h5>Warnings</h5>
              <ul>
                {analysis.warnings.map((warning, i) => (
                  <li key={i}>{warning}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="analysis-footer">
            <span className="timestamp">Analyzed: {new Date(analysis.analyzedAt).toLocaleString()}</span>
          </div>

          {/* Context File Generator */}
          {onGenerateContext && (
            <div className="context-generator">
              <div className="context-info">
                <h5>Claude Code Integration</h5>
                <p>Generate a <code>.claude-context.md</code> file that Claude Code reads automatically.</p>
              </div>
              <button
                onClick={handleGenerateContext}
                disabled={generatingContext || loading}
                className="generate-context-btn"
              >
                {generatingContext ? 'Generating...' : 'Generate .claude-context.md'}
              </button>
              {contextGenerated && (
                <div className="context-success">
                  Created: <code>{contextGenerated}</code>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
