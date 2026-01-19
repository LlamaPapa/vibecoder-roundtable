import { useState } from 'react';
import type { RefineMode, RefineDiff } from '../types';

interface RefineModeOption {
  mode: RefineMode;
  label: string;
  description: string;
}

const REFINE_MODES: RefineModeOption[] = [
  {
    mode: 'smaller',
    label: 'Make it smaller / faster',
    description: 'Cut non-essential features. Focus on shipping the core functionality.',
  },
  {
    mode: 'safer',
    label: 'Make it safer / more reliable',
    description: 'Add guardrails, validation, and handle edge cases.',
  },
  {
    mode: 'clearer',
    label: 'Make it clearer',
    description: 'Simplify structure and improve explanation.',
  },
  {
    mode: 'defer',
    label: 'Defer the hard parts',
    description: 'Split into Phase 1 (ship now) and Phase 2 (later).',
  },
  {
    mode: 'custom',
    label: 'Something else',
    description: 'Enter your own refinement instructions.',
  },
];

interface RefineMenuProps {
  onRefine: (mode: RefineMode, customText?: string) => void;
  onCancel: () => void;
  loading?: boolean;
}

export function RefineMenu({
  onRefine,
  onCancel,
  loading = false,
}: RefineMenuProps) {
  const [selected, setSelected] = useState<RefineMode | null>(null);
  const [customText, setCustomText] = useState('');

  const handleApply = () => {
    if (!selected) return;
    if (selected === 'custom' && !customText.trim()) return;
    onRefine(selected, selected === 'custom' ? customText : undefined);
  };

  const isValid = selected && (selected !== 'custom' || customText.trim());

  return (
    <div className="refine-menu">
      <div className="refine-menu-header">
        <h4>How do you want to refine?</h4>
        <button className="close-btn" onClick={onCancel} aria-label="Close">
          ×
        </button>
      </div>

      <div className="refine-modes">
        {REFINE_MODES.map((option) => (
          <label
            key={option.mode}
            className={`refine-mode ${selected === option.mode ? 'selected' : ''}`}
          >
            <input
              type="radio"
              name="refine-mode"
              value={option.mode}
              checked={selected === option.mode}
              onChange={() => setSelected(option.mode)}
            />
            <div className="refine-mode-content">
              <span className="refine-mode-label">{option.label}</span>
              <span className="refine-mode-desc">{option.description}</span>
            </div>
          </label>
        ))}
      </div>

      {selected === 'custom' && (
        <div className="custom-refine-input">
          <textarea
            placeholder="Describe what you want to change in one sentence..."
            value={customText}
            onChange={(e) => setCustomText(e.target.value)}
            rows={2}
          />
        </div>
      )}

      <div className="refine-menu-actions">
        <button
          className="action-btn secondary"
          onClick={onCancel}
          disabled={loading}
        >
          Cancel
        </button>
        <button
          className="action-btn proceed"
          onClick={handleApply}
          disabled={!isValid || loading}
        >
          {loading ? 'Applying...' : 'Apply Refinement'}
        </button>
      </div>
    </div>
  );
}

interface RefineDiffDisplayProps {
  diff: RefineDiff;
  onDismiss?: () => void;
}

export function RefineDiffDisplay({ diff, onDismiss }: RefineDiffDisplayProps) {
  const modeLabels: Record<RefineMode, string> = {
    smaller: 'Make it smaller',
    safer: 'Make it safer',
    clearer: 'Make it clearer',
    defer: 'Defer the hard parts',
    custom: 'Custom refinement',
  };

  return (
    <div className="refine-diff">
      <div className="refine-diff-header">
        <span className="diff-mode-label">Refine applied: "{modeLabels[diff.mode]}"</span>
        {onDismiss && (
          <button className="dismiss-btn" onClick={onDismiss} aria-label="Dismiss">
            ×
          </button>
        )}
      </div>

      <div className="refine-diff-content">
        {diff.removed.length > 0 && (
          <div className="diff-section diff-removed">
            <span className="diff-label">Removed:</span>
            <span className="diff-items">{diff.removed.join(', ')}</span>
          </div>
        )}

        {diff.changed.length > 0 && (
          <div className="diff-section diff-changed">
            <span className="diff-label">Changed:</span>
            <span className="diff-items">{diff.changed.join(', ')}</span>
          </div>
        )}

        {diff.kept.length > 0 && (
          <div className="diff-section diff-kept">
            <span className="diff-label">Kept:</span>
            <span className="diff-items">{diff.kept.join(', ')}</span>
          </div>
        )}
      </div>
    </div>
  );
}
