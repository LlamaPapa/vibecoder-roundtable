/**
 * PlanValidationPanel
 *
 * Displays plan validation results including:
 * - Overall validation status
 * - Issues by type (drift, overbuilding, naming, existence)
 * - Suggestions for improvement
 */

import { useState } from 'react';
import type { PlanValidationResult, ComplexityBudget } from '../types';
import './PlanValidationPanel.css';

interface PlanValidationPanelProps {
  validation: PlanValidationResult | null;
  onValidate: (budget: ComplexityBudget, quick: boolean) => void;
  loading: boolean;
  hasPlan: boolean;
}

export function PlanValidationPanel({
  validation,
  onValidate,
  loading,
  hasPlan,
}: PlanValidationPanelProps) {
  const [selectedBudget, setSelectedBudget] = useState<ComplexityBudget>('mvp');
  const [useQuickMode, setUseQuickMode] = useState(false);

  if (!hasPlan) {
    return null;
  }

  const handleValidate = () => {
    onValidate(selectedBudget, useQuickMode);
  };

  const getSeverityIcon = (severity: string) => {
    switch (severity) {
      case 'error':
        return '🔴';
      case 'warning':
        return '🟡';
      case 'info':
        return '🔵';
      default:
        return '⚪';
    }
  };

  const getTypeLabel = (type: string) => {
    switch (type) {
      case 'drift':
        return 'Drift Risk';
      case 'overbuilding':
        return 'Overbuilding';
      case 'naming':
        return 'Naming';
      case 'existence':
        return 'Already Exists';
      case 'convention':
        return 'Convention';
      default:
        return type;
    }
  };

  return (
    <div className="plan-validation-panel">
      <div className="validation-header">
        <h4>Plan Validation</h4>
        <div className="validation-controls">
          <select
            value={selectedBudget}
            onChange={(e) => setSelectedBudget(e.target.value as ComplexityBudget)}
            disabled={loading}
            className="budget-select"
          >
            <option value="mvp">MVP Budget</option>
            <option value="standard">Standard Budget</option>
            <option value="production">Production Budget</option>
          </select>
          <label className="quick-mode-toggle">
            <input
              type="checkbox"
              checked={useQuickMode}
              onChange={(e) => setUseQuickMode(e.target.checked)}
              disabled={loading}
            />
            <span>Quick mode (free)</span>
          </label>
          <button
            onClick={handleValidate}
            disabled={loading}
            className="validate-btn"
          >
            {loading ? 'Validating...' : 'Validate Plan'}
          </button>
        </div>
      </div>

      {validation && (
        <div className="validation-content">
          <div className={`validation-status ${validation.valid ? 'valid' : 'invalid'}`}>
            <span className="status-icon">{validation.valid ? '✅' : '❌'}</span>
            <span className="status-text">
              {validation.valid ? 'Plan looks good!' : 'Issues found - review before executing'}
            </span>
          </div>

          {validation.issues.length > 0 && (
            <div className="validation-section issues-section">
              <h5>Issues ({validation.issues.length})</h5>
              <div className="issues-list">
                {validation.issues.map((issue, i) => (
                  <div key={i} className={`issue-item severity-${issue.severity}`}>
                    <div className="issue-header">
                      <span className="issue-icon">{getSeverityIcon(issue.severity)}</span>
                      <span className="issue-type">{getTypeLabel(issue.type)}</span>
                    </div>
                    <div className="issue-message">{issue.message}</div>
                    {issue.suggestion && (
                      <div className="issue-suggestion">
                        <span className="suggestion-arrow">→</span>
                        {issue.suggestion}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {validation.driftRisks.length > 0 && (
            <div className="validation-section">
              <h5>Drift Risks</h5>
              <ul className="risk-list">
                {validation.driftRisks.map((risk, i) => (
                  <li key={i}>{risk}</li>
                ))}
              </ul>
            </div>
          )}

          {validation.overbuildingWarnings.length > 0 && (
            <div className="validation-section">
              <h5>Overbuilding Warnings</h5>
              <ul className="warning-list">
                {validation.overbuildingWarnings.map((warning, i) => (
                  <li key={i}>{warning}</li>
                ))}
              </ul>
            </div>
          )}

          {validation.existenceConflicts.length > 0 && (
            <div className="validation-section">
              <h5>Already Exists (Don't Recreate)</h5>
              <ul className="conflict-list">
                {validation.existenceConflicts.map((conflict, i) => (
                  <li key={i}>{conflict}</li>
                ))}
              </ul>
            </div>
          )}

          {validation.suggestions.length > 0 && (
            <div className="validation-section suggestions-section">
              <h5>Suggestions</h5>
              <ul className="suggestion-list">
                {validation.suggestions.map((suggestion, i) => (
                  <li key={i}>{suggestion}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="validation-footer">
            <span className="budget-badge">Budget: {validation.complexityBudget?.toUpperCase()}</span>
            <span className="timestamp">Validated: {new Date(validation.validatedAt).toLocaleString()}</span>
          </div>
        </div>
      )}
    </div>
  );
}
