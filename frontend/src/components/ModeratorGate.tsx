import type { ModeratorQuestion, RoundtableResult, FastCheckResult } from '../types';

interface ModeratorGateProps {
  fastCheck: FastCheckResult | null;
  reviews: RoundtableResult | null;
  questions: ModeratorQuestion[];
  onAnswerQuestion: (id: string, answer: string) => void;
  onProceedToPlan: () => void;
  onEscalateToFull: () => void;
  loading: boolean;
  hasFullLoop: boolean;
}

export function ModeratorGate({
  fastCheck,
  reviews,
  questions,
  onAnswerQuestion,
  onProceedToPlan,
  onEscalateToFull,
  loading,
  hasFullLoop,
}: ModeratorGateProps) {
  const unansweredCount = questions.filter(q => !q.answered).length;
  const allAnswered = unansweredCount === 0;

  // Generate summary from fast check or reviews
  const summary = fastCheck?.summary || (reviews ? generateSummaryFromReviews(reviews) : null);
  const concerns = fastCheck?.concerns || (reviews ? extractConcernsFromReviews(reviews) : []);

  return (
    <div className="moderator-gate">
      <div className="moderator-header">
        <h3>Moderator Summary</h3>
        {!hasFullLoop && fastCheck && (
          <span className="fast-check-badge">Fast Check</span>
        )}
        {hasFullLoop && (
          <span className="full-loop-badge">Full Loop</span>
        )}
      </div>

      {summary && (
        <div className="moderator-summary">
          <p>{summary}</p>
        </div>
      )}

      {concerns.length > 0 && (
        <div className="moderator-concerns">
          <h4>Key Concerns</h4>
          <ul>
            {concerns.slice(0, 5).map((concern, i) => (
              <li key={i}>{concern}</li>
            ))}
          </ul>
        </div>
      )}

      {questions.length > 0 && (
        <div className="moderator-questions">
          <h4>Questions Requiring Your Input ({unansweredCount} remaining)</h4>
          {questions.map(q => (
            <div key={q.id} className={`question-item ${q.answered ? 'answered' : ''}`}>
              <div className="question-source">{q.source}</div>
              <p className="question-text">{q.question}</p>
              {!q.answered ? (
                <div className="question-input">
                  <input
                    type="text"
                    placeholder="Your answer (or press Enter to skip)..."
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        const input = e.target as HTMLInputElement;
                        onAnswerQuestion(q.id, input.value || 'Skipped');
                      }
                    }}
                  />
                  <button
                    onClick={(e) => {
                      const input = (e.target as HTMLElement).previousElementSibling as HTMLInputElement;
                      onAnswerQuestion(q.id, input?.value || 'Skipped');
                    }}
                  >
                    Answer
                  </button>
                </div>
              ) : (
                <p className="question-answer">{q.answer}</p>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="moderator-actions">
        {!hasFullLoop && (
          <button
            onClick={onEscalateToFull}
            disabled={loading}
            className="action-btn escalate"
          >
            {loading ? 'Running Full Loop...' : 'Escalate to Full Loop'}
          </button>
        )}
        <button
          onClick={onProceedToPlan}
          disabled={loading || !allAnswered}
          className="action-btn proceed"
        >
          {loading ? 'Generating...' : 'Accept & Generate Plan'}
        </button>
      </div>

      {!allAnswered && (
        <p className="moderator-hint">Answer all questions or skip them to proceed</p>
      )}
    </div>
  );
}

function generateSummaryFromReviews(reviews: RoundtableResult): string {
  // Extract key points from each review to create a summary
  const points: string[] = [];

  // Look for agreement markers
  const architectGoal = extractFirstSentence(reviews.architect.content);
  if (architectGoal) points.push(`Goal: ${architectGoal}`);

  // Look for key concerns
  const skepticTop = extractTopConcern(reviews.skeptic.content);
  if (skepticTop) points.push(`Main risk: ${skepticTop}`);

  return points.length > 0
    ? points.join(' | ')
    : 'All roles have provided their analysis. Review their inputs below.';
}

function extractConcernsFromReviews(reviews: RoundtableResult): string[] {
  const concerns: string[] = [];

  // Extract from OPEN QUESTIONS sections
  const extractQuestions = (content: string): string[] => {
    const match = content.match(/OPEN QUESTIONS[\s\S]*?(?=##|ASSUMPTIONS|$)/i);
    if (!match) return [];
    return match[0]
      .split('\n')
      .filter(line => line.trim().startsWith('-') || line.trim().startsWith('*'))
      .map(line => line.replace(/^[-*]\s*/, '').trim())
      .filter(Boolean);
  };

  concerns.push(...extractQuestions(reviews.architect.content));
  concerns.push(...extractQuestions(reviews.implementer.content));
  concerns.push(...extractQuestions(reviews.skeptic.content));

  return [...new Set(concerns)].slice(0, 7);
}

function extractFirstSentence(content: string): string {
  // Look for restated goal
  const goalMatch = content.match(/(?:goal|objective|building|implement)[:\s]+([^.]+\.)/i);
  if (goalMatch) return goalMatch[1].trim();

  // Fallback: first sentence after LAYMAN WINDOW
  const laymanMatch = content.match(/## LAYMAN WINDOW[\s\S]*?([A-Z][^.]+\.)/i);
  if (laymanMatch) return laymanMatch[1].trim();

  return '';
}

function extractTopConcern(content: string): string {
  // Look for top risk/concern
  const riskMatch = content.match(/(?:top|main|biggest|primary)\s+(?:risk|concern|issue)[:\s]+([^.]+\.)/i);
  if (riskMatch) return riskMatch[1].trim();

  // Fallback: first bullet in technical window
  const techMatch = content.match(/## TECHNICAL WINDOW[\s\S]*?[-*]\s*([^.\n]+)/i);
  if (techMatch) return techMatch[1].trim();

  return '';
}

// Extract questions from review content
export function extractQuestionsFromContent(
  content: string,
  source: 'architect' | 'implementer' | 'skeptic'
): ModeratorQuestion[] {
  const questions: ModeratorQuestion[] = [];

  // Look for OPEN QUESTIONS section
  const openQuestionsMatch = content.match(/OPEN QUESTIONS[\s\S]*?(?=##|ASSUMPTIONS|$)/i);
  if (openQuestionsMatch) {
    const lines = openQuestionsMatch[0]
      .split('\n')
      .filter(line => line.trim().startsWith('-') || line.trim().startsWith('*') || line.includes('?'));

    lines.forEach((line, i) => {
      const cleaned = line.replace(/^[-*\d.)\s]+/, '').trim();
      if (cleaned.length > 10 && cleaned.includes('?')) {
        questions.push({
          id: `${source}-${i}`,
          question: cleaned,
          source,
          answered: false,
        });
      }
    });
  }

  // Also look for UNKNOWN markers
  const unknownMatches = content.match(/UNKNOWN[:\s]+([^\n]+)/gi);
  if (unknownMatches) {
    unknownMatches.forEach((match, i) => {
      const cleaned = match.replace(/^UNKNOWN[:\s]+/i, '').trim();
      if (cleaned.length > 5) {
        questions.push({
          id: `${source}-unknown-${i}`,
          question: `Clarify: ${cleaned}`,
          source,
          answered: false,
        });
      }
    });
  }

  return questions;
}
