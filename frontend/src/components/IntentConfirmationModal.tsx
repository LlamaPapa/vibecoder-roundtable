import { useState, useEffect } from 'react';
import type { IntentSchema, IntentParaphraseResult } from '../types';

interface IntentConfirmationModalProps {
  isOpen: boolean;
  originalText: string;
  paraphraseResult: IntentParaphraseResult | null;
  loading?: boolean;
  onAccept: (text: string) => void;
  onEdit: () => void;
  onReject: () => void;
}

export function IntentConfirmationModal({
  isOpen,
  originalText,
  paraphraseResult,
  loading = false,
  onAccept,
  onEdit,
  onReject,
}: IntentConfirmationModalProps) {
  const [editMode, setEditMode] = useState(false);
  const [editedText, setEditedText] = useState(originalText);

  // Reset edited text when original text changes
  useEffect(() => {
    setEditedText(originalText);
    setEditMode(false);
  }, [originalText]);

  if (!isOpen) return null;

  const { paraphraseOneLine, intentSchema, error } = paraphraseResult || {};

  // Handle clicking overlay or pressing Escape = Reject
  const handleOverlayClick = (e: React.MouseEvent) => {
    if (e.target === e.currentTarget) {
      onReject();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      onReject();
    }
  };

  const handleAccept = () => {
    onAccept(editMode ? editedText : originalText);
  };

  const handleEditClick = () => {
    if (editMode) {
      // Toggle off edit mode, discard changes
      setEditedText(originalText);
      setEditMode(false);
    } else {
      setEditMode(true);
    }
  };

  return (
    <div
      className="intent-modal-overlay"
      onClick={handleOverlayClick}
      onKeyDown={handleKeyDown}
      tabIndex={-1}
    >
      <div className="intent-modal" role="dialog" aria-modal="true">
        <div className="intent-modal-header">
          <h3>Confirm Your Intent</h3>
          <button className="intent-modal-close" onClick={onReject} aria-label="Close">
            &times;
          </button>
        </div>

        <div className="intent-modal-body">
          {loading ? (
            <div className="intent-modal-loading">
              <div className="loading-spinner" />
              <p>Analyzing your intent...</p>
            </div>
          ) : error ? (
            <div className="intent-modal-error">
              <p>Could not parse your intent. Please try rephrasing.</p>
              <p className="error-code">{error}</p>
            </div>
          ) : (
            <>
              {/* Paraphrase - big and prominent */}
              {paraphraseOneLine && (
                <div className="intent-paraphrase">
                  <label>We understood this as:</label>
                  <p className="paraphrase-text">{paraphraseOneLine}</p>
                </div>
              )}

              {/* Original text - always visible */}
              <div className="intent-original">
                <label>Your original text:</label>
                {editMode ? (
                  <textarea
                    className="intent-edit-textarea"
                    value={editedText}
                    onChange={(e) => setEditedText(e.target.value)}
                    rows={4}
                    autoFocus
                  />
                ) : (
                  <p className="original-text">{originalText}</p>
                )}
              </div>

              {/* Schema - collapsible/optional */}
              {intentSchema && hasSchemaContent(intentSchema) && (
                <details className="intent-schema">
                  <summary>Structured Details</summary>
                  <div className="schema-content">
                    {intentSchema.goal && (
                      <div className="schema-field">
                        <strong>Goal:</strong> {intentSchema.goal}
                      </div>
                    )}
                    {intentSchema.targetUser && (
                      <div className="schema-field">
                        <strong>Target User:</strong> {intentSchema.targetUser}
                      </div>
                    )}
                    {intentSchema.keyOutputs && intentSchema.keyOutputs.length > 0 && (
                      <div className="schema-field">
                        <strong>Key Outputs:</strong>
                        <ul>
                          {intentSchema.keyOutputs.map((output, i) => (
                            <li key={i}>{output}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {intentSchema.constraints && intentSchema.constraints.length > 0 && (
                      <div className="schema-field">
                        <strong>Constraints:</strong>
                        <ul>
                          {intentSchema.constraints.map((constraint, i) => (
                            <li key={i}>{constraint}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                </details>
              )}
            </>
          )}
        </div>

        <div className="intent-modal-footer">
          <button
            className="intent-btn reject"
            onClick={onReject}
            disabled={loading}
          >
            Reject
          </button>
          <button
            className="intent-btn edit"
            onClick={editMode ? onEdit : handleEditClick}
            disabled={loading}
          >
            {editMode ? 'Go Back to Edit' : 'Edit'}
          </button>
          <button
            className="intent-btn accept"
            onClick={handleAccept}
            disabled={loading || !!error}
          >
            Accept
          </button>
        </div>
      </div>
    </div>
  );
}

// Helper to check if schema has any content
function hasSchemaContent(schema: IntentSchema): boolean {
  return !!(
    schema.goal ||
    schema.targetUser ||
    (schema.keyOutputs && schema.keyOutputs.length > 0) ||
    (schema.constraints && schema.constraints.length > 0)
  );
}
