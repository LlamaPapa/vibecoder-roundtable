import { useState } from 'react';
import type { BriefOption } from '../types';

interface BriefBuilderProps {
  options: BriefOption[];
  onSelectBrief: (brief: BriefOption) => void;
  onClose: () => void;
  loading?: boolean;
}

export function BriefBuilder({
  options,
  onSelectBrief,
  onClose,
  loading = false,
}: BriefBuilderProps) {
  const [selected, setSelected] = useState<'A' | 'B' | 'C' | null>(null);

  const selectedOption = options.find(o => o.id === selected);

  const handleUseSelected = () => {
    if (selectedOption) {
      onSelectBrief(selectedOption);
    }
  };

  return (
    <div className="brief-builder">
      <div className="brief-builder-header">
        <h4>Brief Builder</h4>
        <button className="close-btn" onClick={onClose} aria-label="Close">
          ×
        </button>
      </div>

      <p className="brief-builder-hint">
        Pick the option closest to what you want. You can refine it later.
      </p>

      <div className="brief-options">
        {options.map((option) => (
          <div
            key={option.id}
            className={`brief-option ${selected === option.id ? 'selected' : ''}`}
            onClick={() => setSelected(option.id)}
          >
            <div className="brief-option-header">
              <input
                type="radio"
                name="brief-option"
                checked={selected === option.id}
                onChange={() => setSelected(option.id)}
              />
              <span className="brief-option-id">{option.id})</span>
              <span className="brief-option-label">{option.label}</span>
              {option.id === 'B' && (
                <span className="recommended-badge">Recommended</span>
              )}
            </div>

            <div className="brief-option-content">
              <div className="brief-field">
                <span className="brief-field-label">Goal:</span>
                <span className="brief-field-value">{option.goal}</span>
              </div>

              <div className="brief-field">
                <span className="brief-field-label">Must have:</span>
                <ul className="brief-field-list">
                  {option.mustHave.map((item, i) => (
                    <li key={i}>{item}</li>
                  ))}
                </ul>
              </div>

              <div className="brief-field">
                <span className="brief-field-label">Must not:</span>
                <ul className="brief-field-list">
                  {option.mustNot.map((item, i) => (
                    <li key={i}>{item}</li>
                  ))}
                </ul>
              </div>

              <div className="brief-field">
                <span className="brief-field-label">Done looks like:</span>
                <span className="brief-field-value">{option.doneLooksLike}</span>
              </div>

              {option.unblocks && (
                <div className="brief-field">
                  <span className="brief-field-label">Unblocks:</span>
                  <span className="brief-field-value">{option.unblocks}</span>
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      <div className="brief-builder-actions">
        <button
          className="action-btn proceed"
          onClick={handleUseSelected}
          disabled={!selected || loading}
        >
          {loading ? 'Applying...' : 'Use Selected Brief'}
        </button>
      </div>
    </div>
  );
}

// Convert a BriefOption to markdown text for the brief textarea
export function briefOptionToText(option: BriefOption): string {
  const lines: string[] = [];

  lines.push(`## Goal`);
  lines.push(option.goal);
  lines.push('');

  lines.push(`## Must Have`);
  option.mustHave.forEach(item => lines.push(`- ${item}`));
  lines.push('');

  lines.push(`## Must Not`);
  option.mustNot.forEach(item => lines.push(`- ${item}`));
  lines.push('');

  lines.push(`## Done Looks Like`);
  lines.push(option.doneLooksLike);

  if (option.unblocks) {
    lines.push('');
    lines.push(`## Unblocks`);
    lines.push(option.unblocks);
  }

  return lines.join('\n');
}
