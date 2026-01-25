import { useState, useMemo } from 'react';
import type { FastCheckResult, RoundtableResult } from '../types';

type GateState = 'initial' | 'reviewing' | 'optional-prompt' | 'done';

interface FastCheckGateProps {
  fastCheck: FastCheckResult;
  reviews?: RoundtableResult; // Optional - for summary header after full roundtable
  onComplete: (answers: Record<string, string>) => void;
  onEscalate: () => void;
  loading?: boolean;
}

// Extract recommendation/summary from review content
// Looks for labeled sections first, falls back to first paragraph
function extractRecommendation(content: string): string {
  const lines = content.split('\n');

  // Look for recommendation sections (common patterns from the prompts)
  const recommendationPatterns = [
    /^#+\s*(?:4\)|recommended|recommendation|direction|approach|what.*do)/i,
    /^#+\s*(?:simplest|minimal|my recommendation)/i,
    /recommended direction/i,
    /what you should do/i,
  ];

  let inRecommendationSection = false;
  const recommendationLines: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Check if we hit a recommendation section header
    if (recommendationPatterns.some(p => p.test(line))) {
      inRecommendationSection = true;
      continue;
    }

    // If we're in a recommendation section, collect content
    if (inRecommendationSection) {
      // Stop at next header
      if (line.match(/^#+\s/)) {
        break;
      }
      // Collect non-empty lines
      if (line.trim() && !line.startsWith('-')) {
        recommendationLines.push(line.trim());
        if (recommendationLines.length >= 3) break;
      }
    }
  }

  // If we found recommendation content, use it
  if (recommendationLines.length > 0) {
    const excerpt = recommendationLines.join(' ');
    return excerpt.length > 250 ? excerpt.slice(0, 250) + '...' : excerpt;
  }

  // Fallback: first non-header, non-list paragraph
  const fallbackLines = lines.filter(l =>
    l.trim() &&
    !l.startsWith('#') &&
    !l.startsWith('-') &&
    !l.startsWith('*') &&
    !l.match(/^\d+[.)]/)
  );
  const excerpt = fallbackLines.slice(0, 2).join(' ');
  return excerpt.length > 250 ? excerpt.slice(0, 250) + '...' : excerpt;
}

// Determine provider from model name
function getProviderFromModel(model: string): 'OpenAI' | 'Anthropic' | 'Unknown' {
  if (model.includes('gpt') || model.includes('o1') || model.includes('o3')) {
    return 'OpenAI';
  }
  if (model.includes('claude')) {
    return 'Anthropic';
  }
  return 'Unknown';
}

export function FastCheckGate({
  fastCheck,
  reviews,
  onComplete,
  onEscalate,
  loading = false,
}: FastCheckGateProps) {
  const [gateState, setGateState] = useState<GateState>('initial');
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [showSkeptic, setShowSkeptic] = useState(false);

  const { questions, summary, recommendation } = fastCheck;

  // Split into required and optional
  const requiredQuestions = useMemo(
    () => questions.filter(q => q.required),
    [questions]
  );
  const optionalQuestions = useMemo(
    () => questions.filter(q => !q.required),
    [questions]
  );

  const totalRequired = requiredQuestions.length;
  const totalOptional = optionalQuestions.length;

  // Get all recommended defaults
  const getDefaults = (): Record<string, string> => {
    const defaults: Record<string, string> = {};
    questions.forEach(q => {
      defaults[q.id] = q.recommended;
    });
    return defaults;
  };

  // Handle "Use defaults for all"
  const handleUseAllDefaults = () => {
    const defaults = getDefaults();
    setAnswers(defaults);
    onComplete(defaults);
  };

  // Handle answering a single question
  const handleAnswer = (questionId: string, value: string) => {
    setAnswers(prev => ({ ...prev, [questionId]: value }));
  };

  // Handle moving to next question
  const handleNext = () => {
    const isReviewingRequired = currentIndex < totalRequired;
    const currentList = isReviewingRequired ? requiredQuestions : optionalQuestions;
    const adjustedIndex = isReviewingRequired ? currentIndex : currentIndex - totalRequired;
    const currentQuestion = currentList[adjustedIndex];

    // If no answer selected, use recommended
    if (!answers[currentQuestion.id]) {
      handleAnswer(currentQuestion.id, currentQuestion.recommended);
    }

    // Move to next
    if (isReviewingRequired && currentIndex === totalRequired - 1) {
      // Done with required, check if there are optional
      if (totalOptional > 0) {
        setGateState('optional-prompt');
      } else {
        // No optional, complete
        const finalAnswers = { ...answers };
        if (!finalAnswers[currentQuestion.id]) {
          finalAnswers[currentQuestion.id] = currentQuestion.recommended;
        }
        onComplete(finalAnswers);
      }
    } else if (!isReviewingRequired && adjustedIndex === totalOptional - 1) {
      // Done with optional
      const finalAnswers = { ...answers };
      if (!finalAnswers[currentQuestion.id]) {
        finalAnswers[currentQuestion.id] = currentQuestion.recommended;
      }
      onComplete(finalAnswers);
    } else {
      setCurrentIndex(prev => prev + 1);
    }
  };

  // Handle "Skip to defaults" - fill remaining with defaults and complete
  const handleSkipToDefaults = () => {
    const defaults = getDefaults();
    const merged = { ...defaults, ...answers };
    onComplete(merged);
  };

  // Handle optional prompt responses
  const handleOptionalDefaults = () => {
    // Use defaults for optional, complete
    const defaults = getDefaults();
    const merged = { ...defaults, ...answers };
    onComplete(merged);
  };

  const handleReviewOptional = () => {
    setCurrentIndex(totalRequired);
    setGateState('reviewing');
  };

  // Render: Initial gate
  if (gateState === 'initial') {
    // Compute ready status (honest - based on completion, not "agreement")
    const readyStatus = questions.length > 0 ? 'ready' : 'incomplete';

    return (
      <div className="fast-check-gate" data-testid="fast-check-gate">
        {/* Summary header with side-by-side model perspectives */}
        {reviews && (
          <div className="moderator-summary-header">
            <div className="summary-title-row">
              <h4>Model Perspectives</h4>
              <span className={`ready-status ${readyStatus}`}>
                {readyStatus === 'ready' ? 'READY FOR REVIEW' : 'INCOMPLETE'}
              </span>
            </div>

            <div className="summary-columns">
              {/* Architect (typically OpenAI) */}
              <div className={`summary-column ${getProviderFromModel(reviews.architect.model).toLowerCase()}`}>
                <div className="model-badge">
                  <span className="provider">{getProviderFromModel(reviews.architect.model)}</span>
                  <span className="model-id">{reviews.architect.model}</span>
                  <span className="role-label">Architect</span>
                </div>
                <div className="summary-excerpt">
                  {extractRecommendation(reviews.architect.content)}
                </div>
              </div>

              {/* Implementer (typically Anthropic) */}
              <div className={`summary-column ${getProviderFromModel(reviews.implementer.model).toLowerCase()}`}>
                <div className="model-badge">
                  <span className="provider">{getProviderFromModel(reviews.implementer.model)}</span>
                  <span className="model-id">{reviews.implementer.model}</span>
                  <span className="role-label">Implementer</span>
                </div>
                <div className="summary-excerpt">
                  {extractRecommendation(reviews.implementer.content)}
                </div>
              </div>
            </div>

            {/* Skeptic as collapsible risk notes */}
            <div className="skeptic-section">
              <button
                className="skeptic-toggle"
                onClick={() => setShowSkeptic(!showSkeptic)}
              >
                <span className="toggle-icon">{showSkeptic ? '▼' : '▶'}</span>
                <span className="skeptic-label">
                  Risk Notes — {getProviderFromModel(reviews.skeptic.model)} ({reviews.skeptic.model})
                </span>
              </button>
              {showSkeptic && (
                <div className="skeptic-content">
                  {extractRecommendation(reviews.skeptic.content)}
                </div>
              )}
            </div>
          </div>
        )}

        <div className="fast-check-header">
          <h3>Fast Check Complete</h3>
          <span className={`recommendation-badge ${recommendation}`}>
            {recommendation === 'proceed' && 'Ready to proceed'}
            {recommendation === 'escalate' && 'Consider full review'}
            {recommendation === 'clarify' && 'Needs clarification'}
          </span>
        </div>

        {summary && (
          <div className="fast-check-summary">
            <p>{summary}</p>
          </div>
        )}

        <div className="fast-check-prompt">
          <p className="gate-question">
            <strong>{questions.length} questions ready.</strong> Use recommended defaults for all?
          </p>

          <div className="gate-actions">
            <button
              className="action-btn proceed"
              onClick={handleUseAllDefaults}
              disabled={loading}
              data-testid="use-defaults-btn"
            >
              Yes, use defaults
            </button>
            <button
              className="action-btn review"
              onClick={() => {
                setGateState('reviewing');
                setCurrentIndex(0);
              }}
              disabled={loading}
              data-testid="review-each-btn"
            >
              Review each
            </button>
          </div>
        </div>

        {recommendation === 'escalate' && (
          <div className="escalate-hint">
            <button
              className="action-btn escalate"
              onClick={onEscalate}
              disabled={loading}
            >
              Escalate to Full Loop
            </button>
          </div>
        )}
      </div>
    );
  }

  // Render: Optional prompt
  if (gateState === 'optional-prompt') {
    return (
      <div className="fast-check-gate">
        <div className="fast-check-header">
          <h3>Required Questions Complete</h3>
        </div>

        <div className="fast-check-prompt">
          <p className="gate-question">
            <strong>{totalOptional} optional questions.</strong> Use recommended defaults?
          </p>

          <div className="gate-actions">
            <button
              className="action-btn proceed"
              onClick={handleOptionalDefaults}
              disabled={loading}
            >
              Yes, use defaults
            </button>
            <button
              className="action-btn review"
              onClick={handleReviewOptional}
              disabled={loading}
            >
              Review optional
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Render: Reviewing questions one by one
  const isReviewingRequired = currentIndex < totalRequired;
  const currentList = isReviewingRequired ? requiredQuestions : optionalQuestions;
  const adjustedIndex = isReviewingRequired ? currentIndex : currentIndex - totalRequired;
  const currentQuestion = currentList[adjustedIndex];

  if (!currentQuestion) {
    // Shouldn't happen, but safety
    onComplete(answers);
    return null;
  }

  const selectedValue = answers[currentQuestion.id] || '';
  const questionNumber = currentIndex + 1;
  const totalQuestions = gateState === 'reviewing' && currentIndex < totalRequired
    ? totalRequired
    : totalRequired + totalOptional;

  return (
    <div className="fast-check-gate">
      <div className="fast-check-header">
        <h3>
          Q{questionNumber} of {totalQuestions}
          {!currentQuestion.required && <span className="optional-badge">Optional</span>}
        </h3>
      </div>

      <div className="fast-check-question">
        <p className="question-text">{currentQuestion.question}</p>

        <div className="question-options">
          {currentQuestion.options.map((opt, i) => {
            const isRecommended = opt.value === currentQuestion.recommended;
            const isSelected = selectedValue === opt.value;
            const letter = String.fromCharCode(65 + i); // A, B, C, D

            return (
              <label
                key={opt.value}
                className={`fast-check-option ${isSelected ? 'selected' : ''} ${isRecommended ? 'recommended' : ''}`}
              >
                <input
                  type="radio"
                  name={`question-${currentQuestion.id}`}
                  value={opt.value}
                  checked={isSelected}
                  onChange={() => handleAnswer(currentQuestion.id, opt.value)}
                />
                <span className="option-letter">{letter})</span>
                <span className="option-label">{opt.label}</span>
                {isRecommended && (
                  <span className="recommended-tag">Recommended</span>
                )}
              </label>
            );
          })}
        </div>
      </div>

      <div className="fast-check-actions">
        <button
          className="action-btn secondary"
          onClick={handleSkipToDefaults}
          disabled={loading}
        >
          Skip to defaults
        </button>
        <button
          className="action-btn proceed"
          onClick={handleNext}
          disabled={loading}
        >
          {currentIndex === totalQuestions - 1 ? 'Finish' : 'Next'}
        </button>
      </div>
    </div>
  );
}
