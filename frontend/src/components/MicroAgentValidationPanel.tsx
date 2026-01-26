/**
 * MicroAgentValidationPanel
 *
 * Displays validation results from the micro-agent pipeline.
 * Shows issues grouped by severity, agent results, and overall status.
 */

import { useState } from 'react';
import type {
  MicroAgentValidationResponse,
  MicroAgentIssue,
  MicroAgentResult,
  ComplexityBudget,
} from '../types';
import { useApi } from '../hooks/useApi';

interface MicroAgentValidationPanelProps {
  planText: string;
  brief: string;
  projectRoot: string;
  complexityBudget?: ComplexityBudget;
  autoValidate?: boolean;
  onValidationComplete?: (result: MicroAgentValidationResponse) => void;
}

export function MicroAgentValidationPanel({
  planText,
  brief,
  projectRoot,
  complexityBudget = 'mvp',
  autoValidate = false,
  onValidationComplete,
}: MicroAgentValidationPanelProps) {
  const { validatePlanWithMicroAgents, loading } = useApi();
  const [validationResult, setValidationResult] = useState<MicroAgentValidationResponse | null>(null);
  const [isQuickMode, setIsQuickMode] = useState(false);
  const [expanded, setExpanded] = useState(true);

  const runValidation = async (quickOnly = false) => {
    setIsQuickMode(quickOnly);
    const result = await validatePlanWithMicroAgents(planText, brief, projectRoot, {
      complexityBudget,
      quickOnly,
    });
    if (result) {
      setValidationResult(result);
      onValidationComplete?.(result);
    }
  };

  // Auto-validate on mount if requested
  useState(() => {
    if (autoValidate && planText && brief && projectRoot) {
      runValidation(true); // Start with quick validation
    }
  });

  const getSeverityIcon = (severity: MicroAgentIssue['severity']) => {
    switch (severity) {
      case 'error': return '❌';
      case 'warning': return '⚠️';
      case 'suggestion': return '💡';
    }
  };

  const getAgentStatusIcon = (result: MicroAgentResult) => {
    if (result.error) return '💥';
    return result.passed ? '✅' : '❌';
  };

  const renderIssue = (issue: MicroAgentIssue, index: number) => (
    <div key={index} className="validation-issue" data-severity={issue.severity}>
      <div className="issue-header">
        <span className="issue-icon">{getSeverityIcon(issue.severity)}</span>
        <span className="issue-agent">[{issue.agent}]</span>
        <span className="issue-message">{issue.message}</span>
      </div>
      {issue.file && (
        <div className="issue-detail">
          <strong>File:</strong> {issue.file}
          {issue.phase && <span className="issue-phase"> (Phase {issue.phase})</span>}
        </div>
      )}
      {issue.fix && (
        <div className="issue-fix">
          <strong>Fix:</strong> {issue.fix}
        </div>
      )}
    </div>
  );

  const renderAgentResult = (result: MicroAgentResult) => (
    <div key={result.agent} className="agent-result" data-passed={result.passed}>
      <span className="agent-icon">{getAgentStatusIcon(result)}</span>
      <span className="agent-name">{result.agent}</span>
      <span className="agent-type">[{result.type}]</span>
      <span className="agent-duration">{result.durationMs}ms</span>
      {result.issueCount > 0 && (
        <span className="agent-issues">({result.issueCount} issues)</span>
      )}
      {result.error && (
        <span className="agent-error"> - ERROR: {result.error}</span>
      )}
    </div>
  );

  return (
    <div className="micro-agent-validation-panel">
      <div className="validation-header" onClick={() => setExpanded(!expanded)}>
        <h3>
          {expanded ? '▼' : '▶'} Pre-Execution Validation
          {validationResult && (
            <span className={`validation-status ${validationResult.result.passed ? 'passed' : 'failed'}`}>
              {validationResult.result.passed ? '✅ PASSED' : '❌ FAILED'}
            </span>
          )}
        </h3>
      </div>

      {expanded && (
        <div className="validation-content">
          <div className="validation-actions">
            <button
              onClick={() => runValidation(true)}
              disabled={loading || !planText}
              className="btn-quick"
            >
              {loading && isQuickMode ? 'Validating...' : 'Quick Check (Static)'}
            </button>
            <button
              onClick={() => runValidation(false)}
              disabled={loading || !planText}
              className="btn-full"
            >
              {loading && !isQuickMode ? 'Validating...' : 'Full Validation (AI)'}
            </button>
          </div>

          {validationResult && (
            <>
              {/* Summary */}
              <div className="validation-summary">
                <div className="summary-stats">
                  <span className="stat errors">
                    {validationResult.result.summary.errors} errors
                  </span>
                  <span className="stat warnings">
                    {validationResult.result.summary.warnings} warnings
                  </span>
                  <span className="stat suggestions">
                    {validationResult.result.summary.suggestions} suggestions
                  </span>
                </div>
              </div>

              {/* Issues */}
              {validationResult.result.issues.length > 0 ? (
                <div className="validation-issues">
                  <h4>Issues Found:</h4>

                  {/* Errors first */}
                  {validationResult.result.issues
                    .filter(i => i.severity === 'error')
                    .map((issue, idx) => renderIssue(issue, idx))}

                  {/* Warnings */}
                  {validationResult.result.issues
                    .filter(i => i.severity === 'warning')
                    .map((issue, idx) => renderIssue(issue, 100 + idx))}

                  {/* Suggestions (collapsed by default) */}
                  {validationResult.result.issues.filter(i => i.severity === 'suggestion').length > 0 && (
                    <details className="suggestions-section">
                      <summary>
                        {validationResult.result.issues.filter(i => i.severity === 'suggestion').length} Suggestions
                      </summary>
                      {validationResult.result.issues
                        .filter(i => i.severity === 'suggestion')
                        .map((issue, idx) => renderIssue(issue, 200 + idx))}
                    </details>
                  )}
                </div>
              ) : (
                <div className="validation-success">
                  <p>✅ All checks passed! Plan is ready to execute.</p>
                </div>
              )}

              {/* Agent Results */}
              <details className="agent-results-section">
                <summary>Agent Results ({validationResult.result.agentResults.length} agents)</summary>
                <div className="agent-results">
                  {validationResult.result.agentResults.map(renderAgentResult)}
                </div>
              </details>
            </>
          )}

          {!validationResult && !loading && (
            <div className="validation-hint">
              <p>Run validation to check your plan before execution.</p>
              <ul>
                <li><strong>Quick Check:</strong> Static analysis only (instant, free)</li>
                <li><strong>Full Validation:</strong> Includes AI-powered checks (dependency order, scope creep)</li>
              </ul>
            </div>
          )}
        </div>
      )}

      <style>{`
        .micro-agent-validation-panel {
          background: #f8f9fa;
          border: 1px solid #dee2e6;
          border-radius: 8px;
          margin: 16px 0;
          overflow: hidden;
        }

        .validation-header {
          padding: 12px 16px;
          background: #e9ecef;
          cursor: pointer;
          user-select: none;
        }

        .validation-header h3 {
          margin: 0;
          font-size: 14px;
          display: flex;
          align-items: center;
          gap: 12px;
        }

        .validation-status {
          padding: 2px 8px;
          border-radius: 4px;
          font-size: 12px;
          font-weight: bold;
        }

        .validation-status.passed {
          background: #d4edda;
          color: #155724;
        }

        .validation-status.failed {
          background: #f8d7da;
          color: #721c24;
        }

        .validation-content {
          padding: 16px;
        }

        .validation-actions {
          display: flex;
          gap: 8px;
          margin-bottom: 16px;
        }

        .validation-actions button {
          padding: 8px 16px;
          border: none;
          border-radius: 4px;
          cursor: pointer;
          font-size: 13px;
        }

        .validation-actions button:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }

        .btn-quick {
          background: #17a2b8;
          color: white;
        }

        .btn-full {
          background: #007bff;
          color: white;
        }

        .validation-summary {
          margin-bottom: 16px;
        }

        .summary-stats {
          display: flex;
          gap: 16px;
        }

        .stat {
          padding: 4px 8px;
          border-radius: 4px;
          font-size: 13px;
          font-weight: bold;
        }

        .stat.errors {
          background: #f8d7da;
          color: #721c24;
        }

        .stat.warnings {
          background: #fff3cd;
          color: #856404;
        }

        .stat.suggestions {
          background: #d1ecf1;
          color: #0c5460;
        }

        .validation-issues h4 {
          margin: 0 0 12px 0;
          font-size: 13px;
        }

        .validation-issue {
          background: white;
          border: 1px solid #dee2e6;
          border-radius: 4px;
          padding: 12px;
          margin-bottom: 8px;
        }

        .validation-issue[data-severity="error"] {
          border-left: 4px solid #dc3545;
        }

        .validation-issue[data-severity="warning"] {
          border-left: 4px solid #ffc107;
        }

        .validation-issue[data-severity="suggestion"] {
          border-left: 4px solid #17a2b8;
        }

        .issue-header {
          display: flex;
          gap: 8px;
          align-items: flex-start;
        }

        .issue-icon {
          flex-shrink: 0;
        }

        .issue-agent {
          font-size: 11px;
          color: #6c757d;
          flex-shrink: 0;
        }

        .issue-message {
          flex: 1;
        }

        .issue-detail, .issue-fix {
          margin-top: 8px;
          font-size: 12px;
          color: #495057;
          padding-left: 24px;
        }

        .issue-phase {
          color: #6c757d;
        }

        .issue-fix {
          background: #f8f9fa;
          padding: 8px 12px;
          border-radius: 4px;
          margin-left: 24px;
        }

        .validation-success {
          background: #d4edda;
          color: #155724;
          padding: 16px;
          border-radius: 4px;
          text-align: center;
        }

        .validation-success p {
          margin: 0;
        }

        .suggestions-section, .agent-results-section {
          margin-top: 12px;
        }

        .suggestions-section summary, .agent-results-section summary {
          cursor: pointer;
          font-size: 13px;
          color: #6c757d;
          padding: 8px 0;
        }

        .agent-results {
          margin-top: 8px;
        }

        .agent-result {
          display: flex;
          gap: 8px;
          align-items: center;
          padding: 8px;
          background: white;
          border: 1px solid #dee2e6;
          border-radius: 4px;
          margin-bottom: 4px;
          font-size: 12px;
        }

        .agent-result[data-passed="false"] {
          background: #fff5f5;
        }

        .agent-name {
          font-weight: bold;
        }

        .agent-type {
          color: #6c757d;
          font-size: 11px;
        }

        .agent-duration {
          color: #6c757d;
        }

        .agent-issues {
          color: #dc3545;
        }

        .agent-error {
          color: #dc3545;
        }

        .validation-hint {
          color: #6c757d;
          font-size: 13px;
        }

        .validation-hint p {
          margin: 0 0 8px 0;
        }

        .validation-hint ul {
          margin: 0;
          padding-left: 20px;
        }

        .validation-hint li {
          margin-bottom: 4px;
        }
      `}</style>
    </div>
  );
}
