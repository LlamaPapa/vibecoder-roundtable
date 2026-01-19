import { useState } from 'react';
import type { AlignClarifyingQuestion, BriefOption, IntentParaphraseResult } from '../types';
import { IntentConfirmationModal } from './IntentConfirmationModal';

type AlignState = 'discussion' | 'confirming' | 'questions' | 'ready';

interface AlignChatProps {
  projectRoot: string;
  onComplete: (discussion: string, decisions: Record<string, string>, briefs?: BriefOption[]) => void;
  onGetQuestions: (discussion: string) => Promise<{
    questions: AlignClarifyingQuestion[];
    suggestedBriefs?: BriefOption[];
  } | null>;
  onParaphraseIntent: (text: string) => Promise<IntentParaphraseResult | null>;
  onConfirmIntent: (confirmed: boolean, text?: string) => Promise<boolean>;
  loading?: boolean;
}

export function AlignChat({
  projectRoot: _projectRoot, // Unused but required for interface
  onComplete,
  onGetQuestions,
  onParaphraseIntent,
  onConfirmIntent,
  loading = false,
}: AlignChatProps) {
  const [alignState, setAlignState] = useState<AlignState>('discussion');
  const [discussion, setDiscussion] = useState('');
  const [questions, setQuestions] = useState<AlignClarifyingQuestion[]>([]);
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [suggestedBriefs, setSuggestedBriefs] = useState<BriefOption[] | undefined>();

  // Intent confirmation state
  const [paraphraseResult, setParaphraseResult] = useState<IntentParaphraseResult | null>(null);
  const [paraphraseLoading, setParaphraseLoading] = useState(false);

  const currentQuestion = questions[currentQuestionIndex];
  const totalQuestions = questions.length;

  // Point A: Start intent confirmation flow
  const handleStartConfirmation = async () => {
    if (!discussion.trim()) return;

    setParaphraseLoading(true);
    setAlignState('confirming');

    const result = await onParaphraseIntent(discussion);
    setParaphraseResult(result);
    setParaphraseLoading(false);
  };

  // Point A: Accept intent - confirm and proceed to get questions
  const handleAcceptIntent = async (confirmedText: string) => {
    const success = await onConfirmIntent(true, confirmedText);
    if (success) {
      // Update discussion if user edited it
      if (confirmedText !== discussion) {
        setDiscussion(confirmedText);
      }
      // Now get questions (backend will allow since intent is confirmed)
      await handleGetQuestionsInternal(confirmedText);
    } else {
      // Failed to confirm - stay in confirming state
      setAlignState('discussion');
    }
  };

  // Point A: Edit intent - go back to discussion
  const handleEditIntent = async () => {
    await onConfirmIntent(false);
    setAlignState('discussion');
    setParaphraseResult(null);
  };

  // Point A: Reject intent - stay in discussion
  const handleRejectIntent = async () => {
    await onConfirmIntent(false);
    setAlignState('discussion');
    setParaphraseResult(null);
  };

  // Internal: Get questions after intent is confirmed
  const handleGetQuestionsInternal = async (text: string) => {
    const result = await onGetQuestions(text);
    if (result && result.questions.length > 0) {
      setQuestions(result.questions);
      setSuggestedBriefs(result.suggestedBriefs);
      setAlignState('questions');
      setCurrentQuestionIndex(0);
    } else {
      // No questions needed, go straight to ready
      setAlignState('ready');
    }
  };

  // Answer a question
  const handleAnswer = (questionId: string, value: string) => {
    setAnswers(prev => ({ ...prev, [questionId]: value }));
  };

  // Move to next question or finish
  const handleNext = () => {
    // If no answer selected, use recommended
    if (currentQuestion && !answers[currentQuestion.id]) {
      if (currentQuestion.recommended) {
        handleAnswer(currentQuestion.id, currentQuestion.recommended);
      }
    }

    if (currentQuestionIndex < totalQuestions - 1) {
      setCurrentQuestionIndex(prev => prev + 1);
    } else {
      // All questions answered
      setAlignState('ready');
    }
  };

  // Skip remaining questions with defaults
  const handleSkipToDefaults = () => {
    const defaults: Record<string, string> = { ...answers };
    questions.forEach(q => {
      if (!defaults[q.id] && q.recommended) {
        defaults[q.id] = q.recommended;
      }
    });
    setAnswers(defaults);
    setAlignState('ready');
  };

  // Go back to discussion
  const handleKeepDiscussing = () => {
    setAlignState('discussion');
    setQuestions([]);
    setCurrentQuestionIndex(0);
  };

  // Complete alignment and move to brief
  const handleReadyToReview = () => {
    onComplete(discussion, answers, suggestedBriefs);
  };

  // Render: Discussion phase
  if (alignState === 'discussion') {
    return (
      <div className="align-chat">
        <div className="align-header">
          <h3>What are you trying to build?</h3>
          <span className="mode-badge align">ALIGN MODE</span>
        </div>

        <div className="align-discussion">
          <textarea
            value={discussion}
            onChange={(e) => setDiscussion(e.target.value)}
            placeholder="Describe what you want to build. Be as detailed or vague as you like - we'll ask clarifying questions to fill in the gaps."
            rows={8}
            disabled={loading}
          />

          <div className="align-hints">
            <p>Examples of what to include:</p>
            <ul>
              <li>What problem are you solving?</li>
              <li>Who is this for?</li>
              <li>What does "done" look like?</li>
              <li>Any constraints or preferences?</li>
            </ul>
          </div>
        </div>

        <div className="align-actions">
          <button
            className="action-btn proceed"
            onClick={handleStartConfirmation}
            disabled={loading || paraphraseLoading || !discussion.trim()}
          >
            {loading || paraphraseLoading ? 'Thinking...' : 'Get Clarifying Questions'}
          </button>
        </div>
      </div>
    );
  }

  // Render: Confirming state (waiting for modal)
  if (alignState === 'confirming') {
    return (
      <div className="align-chat">
        <div className="align-header">
          <h3>Confirm Your Intent</h3>
          <span className="mode-badge align">ALIGN MODE</span>
        </div>

        <div className="align-discussion">
          <p className="confirming-message">
            Please review and confirm your intent to continue...
          </p>
        </div>

        {/* Intent Confirmation Modal (Point A) */}
        <IntentConfirmationModal
          isOpen={true}
          originalText={discussion}
          paraphraseResult={paraphraseResult}
          loading={paraphraseLoading}
          onAccept={handleAcceptIntent}
          onEdit={handleEditIntent}
          onReject={handleRejectIntent}
        />
      </div>
    );
  }

  // Render: Questions phase (wizard style)
  if (alignState === 'questions' && currentQuestion) {
    const selectedValue = answers[currentQuestion.id] || '';
    const questionNumber = currentQuestionIndex + 1;

    return (
      <div className="align-chat">
        <div className="align-header">
          <h3>Clarifying Question {questionNumber} of {totalQuestions}</h3>
          <span className="mode-badge align">ALIGN MODE</span>
        </div>

        <div className="align-question">
          <p className="question-text">{currentQuestion.question}</p>

          <div className="question-options">
            {currentQuestion.options.map((opt, i) => {
              const isRecommended = opt.value === currentQuestion.recommended;
              const isSelected = selectedValue === opt.value;
              const letter = String.fromCharCode(65 + i); // A, B, C, D

              return (
                <label
                  key={opt.value}
                  className={`align-option ${isSelected ? 'selected' : ''} ${isRecommended ? 'recommended' : ''}`}
                >
                  <input
                    type="radio"
                    name={`align-question-${currentQuestion.id}`}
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

        <div className="align-actions">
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
            {currentQuestionIndex === totalQuestions - 1 ? 'Finish' : 'Next'}
          </button>
        </div>
      </div>
    );
  }

  // Render: Ready phase (gate before locking brief)
  return (
    <div className="align-chat">
      <div className="align-header">
        <h3>Ready to Review</h3>
        <span className="mode-badge align">ALIGN MODE</span>
      </div>

      <div className="align-summary">
        <div className="summary-section">
          <h4>Your Discussion</h4>
          <p className="discussion-preview">
            {discussion.length > 200 ? discussion.slice(0, 200) + '...' : discussion}
          </p>
        </div>

        {Object.keys(answers).length > 0 && (
          <div className="summary-section">
            <h4>Decisions Made</h4>
            <ul className="decisions-list">
              {questions.map(q => {
                const answer = answers[q.id];
                if (!answer) return null;
                const option = q.options.find(o => o.value === answer);
                return (
                  <li key={q.id}>
                    <span className="decision-question">{q.question}</span>
                    <span className="decision-answer">{option?.label || answer}</span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>

      <div className="align-gate">
        <p className="gate-question">
          <strong>Ready to generate a brief?</strong> Or keep discussing to add more details.
        </p>

        <div className="gate-actions">
          <button
            className="action-btn secondary"
            onClick={handleKeepDiscussing}
            disabled={loading}
          >
            Keep discussing
          </button>
          <button
            className="action-btn proceed"
            onClick={handleReadyToReview}
            disabled={loading}
          >
            {loading ? 'Generating...' : 'Ready to Review'}
          </button>
        </div>
      </div>
    </div>
  );
}
