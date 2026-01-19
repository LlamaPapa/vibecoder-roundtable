import { useState } from 'react';
import type { RoundtableReview, FollowUpResponse } from '../types';

interface ReviewPanelProps {
  review: RoundtableReview | null;
  title: string;
  loading?: boolean;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  onAskFollowUp?: (question: string) => Promise<FollowUpResponse | null>;
  followUps?: FollowUpResponse[];
}

export function parseWindows(content: string): { layman: string; technical: string } {
  // Try to split by LAYMAN WINDOW and TECHNICAL WINDOW headers
  const laymanMatch = content.match(/##\s*LAYMAN WINDOW([\s\S]*?)(?=##\s*TECHNICAL WINDOW|$)/i);
  const technicalMatch = content.match(/##\s*TECHNICAL WINDOW([\s\S]*?)$/i);

  if (laymanMatch && technicalMatch) {
    return {
      layman: laymanMatch[1].trim(),
      technical: technicalMatch[1].trim(),
    };
  }

  // Fallback: show everything as technical
  return {
    layman: '',
    technical: content,
  };
}

export function ReviewPanel({ review, title, loading, collapsed, onToggleCollapse, onAskFollowUp, followUps = [] }: ReviewPanelProps) {
  // Technical is now the default
  const [activeTab, setActiveTab] = useState<'layman' | 'technical'>('technical');
  const [followUpQuestion, setFollowUpQuestion] = useState('');
  const [askingFollowUp, setAskingFollowUp] = useState(false);
  const [showFollowUpInput, setShowFollowUpInput] = useState(false);

  const windows = review ? parseWindows(review.content) : { layman: '', technical: '' };
  const hasLayman = windows.layman.length > 0;

  const handleAskFollowUp = async () => {
    if (!onAskFollowUp || !followUpQuestion.trim()) return;
    setAskingFollowUp(true);
    await onAskFollowUp(followUpQuestion.trim());
    setFollowUpQuestion('');
    setShowFollowUpInput(false);
    setAskingFollowUp(false);
  };

  const roleName = review?.role
    ? review.role.charAt(0).toUpperCase() + review.role.slice(1)
    : 'Role';

  return (
    <div className={`review-panel ${review?.role || ''} ${collapsed ? 'collapsed' : ''}`}>
      <div className="review-header" onClick={onToggleCollapse}>
        <div className="review-title-row">
          {onToggleCollapse && (
            <span className="collapse-icon">{collapsed ? '▶' : '▼'}</span>
          )}
          <h4>{title}</h4>
        </div>
        {review && (
          <span className="review-meta">
            {review.model} | {new Date(review.generatedAt).toLocaleTimeString()}
          </span>
        )}
      </div>

      {!collapsed && (
        <>
          {review && hasLayman && (
            <div className="review-tabs">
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

          <div className="review-content">
            {loading ? (
              <p className="loading">Running review...</p>
            ) : review ? (
              <pre>
                {hasLayman
                  ? (activeTab === 'technical' ? windows.technical : windows.layman)
                  : review.content}
              </pre>
            ) : (
              <p className="empty">Waiting for roundtable...</p>
            )}
          </div>

          {/* Follow-up responses */}
          {followUps.length > 0 && (
            <div className="follow-ups">
              {followUps.map((fu, i) => (
                <div key={i} className="follow-up-item">
                  <div className="follow-up-question">
                    <strong>Q:</strong> {fu.question}
                  </div>
                  <div className="follow-up-response">
                    <strong>A ({roleName}):</strong>
                    <pre>{fu.response}</pre>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="review-actions">
            {review && hasLayman && activeTab === 'technical' && (
              <button
                className="copy-layman-btn"
                onClick={() => navigator.clipboard.writeText(windows.layman)}
              >
                Copy Layman Summary
              </button>
            )}

            {review && onAskFollowUp && !showFollowUpInput && (
              <button
                className="ask-followup-btn"
                onClick={() => setShowFollowUpInput(true)}
              >
                Ask {roleName}
              </button>
            )}
          </div>

          {showFollowUpInput && (
            <div className="follow-up-input">
              <textarea
                value={followUpQuestion}
                onChange={(e) => setFollowUpQuestion(e.target.value)}
                placeholder={`Ask ${roleName} a follow-up question...`}
                rows={2}
                disabled={askingFollowUp}
              />
              <div className="follow-up-input-actions">
                <button
                  onClick={handleAskFollowUp}
                  disabled={askingFollowUp || !followUpQuestion.trim()}
                  className="send-followup-btn"
                >
                  {askingFollowUp ? 'Asking...' : 'Send'}
                </button>
                <button
                  onClick={() => {
                    setShowFollowUpInput(false);
                    setFollowUpQuestion('');
                  }}
                  disabled={askingFollowUp}
                  className="cancel-followup-btn"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
