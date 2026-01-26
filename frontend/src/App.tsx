import { useState, useCallback } from 'react';
import {
  ProjectSelector,
  DocStatusPanel,
  BriefEditor,
  ReviewPanel,
  PlanOutput,
  StageBar,
  ModeratorGate,
  extractQuestionsFromContent,
  FuturePainPanel,
  CodebaseAnalysisPanel,
  PlanValidationPanel,
  WatcherPanel,
  CheckpointPanel,
  FeedbackPanel,
  ExecutionDashboard,
  DebuggerPanel,
  MicroAgentValidationPanel,
} from './components';
import { BatchRunnerPanel } from './components/BatchRunnerPanel';
import { AdaptiveLoopPanel } from './components/AdaptiveLoopPanel';
import { DriftMonitorPanel } from './components/DriftMonitorPanel';
import { BriefBuilder, briefOptionToText } from './components/BriefBuilder';
import { FastCheckGate } from './components/FastCheckGate';
import { RefineMenu, RefineDiffDisplay } from './components/RefineMenu';
import { AlignChat } from './components/AlignChat';
import { IntentConfirmationModal } from './components/IntentConfirmationModal';
import { CostDisplay } from './components/CostDisplay';
import { useApi } from './hooks/useApi';
import type {
  ContextResponse,
  Snapshot,
  RoundtableResult,
  RoundtableReview,
  WorkflowStage,
  WorkflowMode,
  SavedArtifacts,
  FastCheckResult,
  ModeratorQuestion,
  RefinementEntry,
  FollowUpResponse,
  BriefOption,
  FastCheckQuestion,
  RefineMode,
  RefineDiff,
  AlignmentData,
  IntentParaphraseResult,
  CodebaseAnalysis,
  PlanValidationResult,
  ComplexityBudget,
} from './types';
import './App.css';

function App() {
  // Project state
  const [projectRoot, setProjectRoot] = useState('');
  const [context, setContext] = useState<ContextResponse | null>(null);

  // Brief state
  const [briefText, setBriefText] = useState('');
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);

  // Fast check state
  const [fastCheck, setFastCheck] = useState<FastCheckResult | null>(null);

  // Roundtable state
  const [reviews, setReviews] = useState<RoundtableResult | null>(null);
  const [hasFullLoop, setHasFullLoop] = useState(false);

  // Moderator questions
  const [questions, setQuestions] = useState<ModeratorQuestion[]>([]);

  // Plan state
  const [planText, setPlanText] = useState<string | null>(null);
  const [docUpdatesText, setDocUpdatesText] = useState<string | null>(null);

  // Refinement state
  const [refinements, setRefinements] = useState<RefinementEntry[]>([]);
  const [refining, setRefining] = useState(false);
  const [lastRefineDiff, setLastRefineDiff] = useState<RefineDiff | null>(null);
  const [showRefineMenu, setShowRefineMenu] = useState(false);

  // Brief Builder state
  const [briefOptions, setBriefOptions] = useState<BriefOption[] | null>(null);
  const [showBriefBuilder, setShowBriefBuilder] = useState(false);
  const [generatingBriefs, setGeneratingBriefs] = useState(false);

  // Fast Check structured questions state
  const [structuredQuestions, setStructuredQuestions] = useState<FastCheckQuestion[]>([]);
  const [, setFastCheckAnswers] = useState<Record<string, string>>({});

  // Follow-up state (keyed by role)
  const [followUps, setFollowUps] = useState<Record<string, FollowUpResponse[]>>({
    architect: [],
    implementer: [],
    skeptic: [],
  });

  // Saved artifacts
  const [savedArtifacts, setSavedArtifacts] = useState<SavedArtifacts | null>(null);

  // Workflow stage and mode
  const [stage, setStage] = useState<WorkflowStage>('align');
  const workflowMode: WorkflowMode = stage === 'align' ? 'align' : 'plan';

  // Alignment state (ALIGN MODE)
  const [, setAlignmentData] = useState<AlignmentData | null>(null);
  const [, setAlignSuggestedBriefs] = useState<BriefOption[] | null>(null);
  const [alignmentDiscussion, setAlignmentDiscussion] = useState<string>('');

  // Intent confirmation Point B state (before synthesize)
  const [showPointBModal, setShowPointBModal] = useState(false);
  const [pointBParaphraseResult, setPointBParaphraseResult] = useState<IntentParaphraseResult | null>(null);
  const [pointBLoading, setPointBLoading] = useState(false);
  const [pendingSynthesizeReviews, setPendingSynthesizeReviews] = useState<RoundtableResult | null>(null);

  // Collapsed review panels
  const [collapsedPanels, setCollapsedPanels] = useState<Record<string, boolean>>({});

  // Codebase analysis state
  const [codebaseAnalysis, setCodebaseAnalysis] = useState<CodebaseAnalysis | null>(null);
  const [analyzingCodebase, setAnalyzingCodebase] = useState(false);

  // Plan validation state
  const [planValidation, setPlanValidation] = useState<PlanValidationResult | null>(null);
  const [validatingPlan, setValidatingPlan] = useState(false);

  // Export for Claude Code state
  const [exporting, setExporting] = useState(false);

  // Complexity budget state (default to MVP)
  const [selectedBudget, setSelectedBudget] = useState<ComplexityBudget>('mvp');

  const api = useApi();

  const handleLoadContext = async () => {
    const result = await api.loadContext(projectRoot);
    if (result) {
      setContext(result);
      // Stay in align stage after loading context
      setStage('align');
    }
  };

  // ALIGN MODE handlers
  const handleGetAlignQuestions = async (discussion: string) => {
    if (!context) return null;
    const projectDocs = context.docs
      .filter(d => d.exists)
      .map(d => ({ name: d.name, content: d.content }));
    return await api.getAlignQuestions(discussion, projectRoot, projectDocs);
  };

  // Intent confirmation handlers for Point A (AlignChat)
  const handleParaphraseIntent = async (text: string) => {
    return await api.paraphraseIntent(projectRoot, text, 'initial');
  };

  const handleConfirmIntentPointA = async (confirmed: boolean, text?: string) => {
    const result = await api.confirmIntent(projectRoot, confirmed, text);
    return result?.confirmedIntent === true;
  };

  const handleAlignComplete = async (
    discussion: string,
    decisions: Record<string, string>,
    briefs?: BriefOption[]
  ) => {
    if (!context) return;

    // Store the discussion for later brief generation
    setAlignmentDiscussion(discussion);

    // Create alignment data
    const alignment: AlignmentData = {
      discussion,
      clarifyingQuestions: [], // Will be set from the questions that were answered
      decisions,
      generatedAt: new Date().toISOString(),
    };
    setAlignmentData(alignment);

    // Save alignment artifact
    await api.saveAlignment(context.projectRoot, alignment);

    // If briefs were suggested and have actual content, use them
    const validBriefs = briefs?.filter(b => b.goal && b.goal.trim().length > 0);
    if (validBriefs && validBriefs.length > 0) {
      setAlignSuggestedBriefs(validBriefs);
      setBriefOptions(validBriefs);
      setShowBriefBuilder(true);
    } else {
      // Auto-generate briefs from the discussion if no valid briefs provided
      setGeneratingBriefs(true);
      const projectDocs = context.docs
        .filter(d => d.exists)
        .map(d => ({ name: d.name, content: d.content }));
      const generatedOptions = await api.generateBriefs(discussion, projectDocs);
      if (generatedOptions && generatedOptions.length > 0) {
        setBriefOptions(generatedOptions);
        setShowBriefBuilder(true);
      }
      setGeneratingBriefs(false);
    }

    // Transition to draft stage
    setStage('draft');
  };

  // Skip alignment and go straight to draft
  const handleSkipAlign = () => {
    setStage('draft');
  };

  const handleLockBrief = async () => {
    if (!context) return;
    const result = await api.lockBrief(context.projectRoot, briefText);
    if (result) {
      setSnapshot(result);
      setStage('locked');
    }
  };

  // Brief Builder handlers
  const handleGenerateBriefs = async () => {
    if (!context) return;
    setGeneratingBriefs(true);
    const projectDocs = context.docs
      .filter(d => d.exists)
      .map(d => ({ name: d.name, content: d.content }));
    // Use alignment discussion if available, then briefText, then fallback
    const contextForBriefs = alignmentDiscussion || briefText || 'Help me build a feature';
    const options = await api.generateBriefs(contextForBriefs, projectDocs);
    if (options) {
      setBriefOptions(options);
      setShowBriefBuilder(true);
    }
    setGeneratingBriefs(false);
  };

  const handleSelectBrief = (option: BriefOption) => {
    const text = briefOptionToText(option);
    setBriefText(text);
    setShowBriefBuilder(false);
    setBriefOptions(null);
  };

  const handleCloseBriefBuilder = () => {
    setShowBriefBuilder(false);
  };

  // Fast check - runs automatically after brief is locked
  const handleRunFastCheck = async () => {
    if (!snapshot) return;
    setStage('fast-check');
    const result = await api.runFastCheck(snapshot);
    if (result) {
      setFastCheck(result);
      // Set structured questions for FastCheckGate
      setStructuredQuestions(result.questions || []);
      // Also keep legacy questions for backwards compat with ModeratorGate
      if (result.legacyQuestions) {
        setQuestions(result.legacyQuestions);
      }
      setStage('review');
    } else {
      setStage('locked');
    }
  };

  // Handle structured fast check answers
  const handleFastCheckComplete = (answers: Record<string, string>) => {
    setFastCheckAnswers(answers);
    // Convert to ModeratorQuestion format for synthesis
    const answeredQuestions: ModeratorQuestion[] = structuredQuestions.map(q => ({
      id: q.id,
      question: q.question,
      source: 'architect' as const,
      answered: true,
      answer: answers[q.id] || q.recommended,
    }));
    setQuestions(answeredQuestions);
    // Auto-proceed to synthesis
    handleSynthesize();
  };

  // Escalate to full roundtable
  const handleEscalateToFull = async () => {
    if (!snapshot) return;
    setStage('full-loop');
    const result = await api.runRoundtable(snapshot, selectedBudget);
    if (result) {
      setReviews(result);
      setHasFullLoop(true);
      // Extract questions from all reviews
      const allQuestions: ModeratorQuestion[] = [
        ...extractQuestionsFromContent(result.architect.content, 'architect'),
        ...extractQuestionsFromContent(result.implementer.content, 'implementer'),
        ...extractQuestionsFromContent(result.skeptic.content, 'skeptic'),
      ];
      setQuestions(allQuestions);
      setStage('decision');
    } else {
      setStage('review');
    }
  };

  const handleAnswerQuestion = useCallback((id: string, answer: string) => {
    setQuestions(prev =>
      prev.map(q => (q.id === id ? { ...q, answered: true, answer } : q))
    );
  }, []);

  const handleSynthesize = async () => {
    if (!snapshot) return;

    const effectiveProjectRoot = snapshot.projectRoot || context?.projectRoot || projectRoot;

    // If we haven't run full loop, run it first then synthesize
    let reviewsToUse = reviews;
    if (!reviewsToUse) {
      setStage('full-loop');
      const roundtableResult = await api.runRoundtable(snapshot, selectedBudget);
      if (!roundtableResult) {
        setStage('review');
        return;
      }
      setReviews(roundtableResult);
      setHasFullLoop(true);
      reviewsToUse = roundtableResult;
    }

    setStage('plan');
    // Filter questions that have actual answers (not just marked answered)
    const answeredQuestions = questions.filter(q => q.answer?.trim());
    const result = await api.synthesizePlan(snapshot, reviewsToUse, answeredQuestions);

    // Check for INTENT_NOT_CONFIRMED - result will be { error: 'INTENT_NOT_CONFIRMED' }
    // This check is synchronous and doesn't depend on React state timing
    if (result && 'error' in result && result.error === 'INTENT_NOT_CONFIRMED') {
      // Store reviews so we can continue after confirmation
      setPendingSynthesizeReviews(reviewsToUse);
      // Show Point B confirmation modal
      setPointBLoading(true);
      setShowPointBModal(true);
      // Get paraphrase for the brief text - use snapshot.projectRoot as most reliable source
      const paraphrase = await api.paraphraseIntent(effectiveProjectRoot, snapshot.briefText, 'prePlan', snapshot.snapshotId);
      setPointBParaphraseResult(paraphrase);
      setPointBLoading(false);
      setStage('review'); // Go back to review while modal is shown
      return;
    }

    // Check for successful result (has planText property)
    if (result && 'planText' in result) {
      setPlanText(result.planText);
      setDocUpdatesText(result.docUpdatesText);
    }
  };

  // Point B modal handlers
  const handlePointBAccept = async (confirmedText: string) => {
    if (!snapshot) return;

    const effectiveProjectRoot = snapshot.projectRoot || context?.projectRoot || projectRoot;
    const confirmResult = await api.confirmIntent(effectiveProjectRoot, true, confirmedText, snapshot.snapshotId);
    if (confirmResult?.confirmedIntent) {
      setShowPointBModal(false);
      setPointBParaphraseResult(null);

      // Retry synthesize with confirmed intent
      if (pendingSynthesizeReviews) {
        setStage('plan');
        const answeredQuestions = questions.filter(q => q.answer?.trim());
        const result = await api.synthesizePlan(snapshot, pendingSynthesizeReviews, answeredQuestions);
        // Check for successful result (has planText property, not an error object)
        if (result && 'planText' in result) {
          setPlanText(result.planText);
          setDocUpdatesText(result.docUpdatesText);
        }
        setPendingSynthesizeReviews(null);
      }
    }
  };

  const handlePointBEdit = async () => {
    if (!snapshot) return;
    await api.confirmIntent(projectRoot, false, undefined, snapshot.snapshotId);
    setShowPointBModal(false);
    setPointBParaphraseResult(null);
    setPendingSynthesizeReviews(null);
    // Go back to brief editing
    setStage('draft');
    setSnapshot(null);
  };

  const handlePointBReject = async () => {
    if (!snapshot) return;
    await api.confirmIntent(projectRoot, false, undefined, snapshot.snapshotId);
    setShowPointBModal(false);
    setPointBParaphraseResult(null);
    setPendingSynthesizeReviews(null);
    // Stay in review stage
    setStage('review');
  };

  const handleSave = async () => {
    if (!snapshot || !reviews || !planText) return;
    const result = await api.saveArtifacts(snapshot, reviews, planText, docUpdatesText || '');
    if (result) {
      setSavedArtifacts(result);
      setStage('done');
    }
  };

  // Export plan + codebase rules to .claude-context.md for Claude Code
  const handleExportForClaudeCode = async () => {
    if (!planText || !projectRoot) return;
    setExporting(true);
    const result = await api.exportPlanForClaudeCode(projectRoot, planText, 'Implementation Plan');
    if (result?.success) {
      alert(`Exported to ${result.filePath}\n\nOpen this project in Claude Code to execute the plan.`);
    }
    setExporting(false);
  };

  const handleRefine = async (refinementText: string) => {
    if (!snapshot || !reviews || !planText) return;

    const newRefinement: RefinementEntry = {
      text: refinementText,
      timestamp: new Date().toISOString(),
    };
    const updatedRefinements = [...refinements, newRefinement];

    setRefining(true);
    // Include answered questions in refinement too
    const answeredQuestions = questions.filter(q => q.answer?.trim());
    const result = await api.refinePlan(snapshot, reviews, planText, updatedRefinements, answeredQuestions);
    if (result) {
      setPlanText(result.planText);
      setDocUpdatesText(result.docUpdatesText);
      setRefinements(updatedRefinements);
      if (result.diff) {
        setLastRefineDiff(result.diff);
      }
    }
    setRefining(false);
  };

  // Handle structured refine mode
  const handleRefineMode = async (mode: RefineMode, customText?: string) => {
    if (!snapshot || !reviews || !planText) return;

    const modeLabels: Record<RefineMode, string> = {
      smaller: 'Make it smaller/faster',
      safer: 'Make it safer/more reliable',
      clearer: 'Make it clearer',
      defer: 'Defer the hard parts',
      custom: customText || 'Custom refinement',
    };

    const newRefinement: RefinementEntry = {
      text: modeLabels[mode],
      timestamp: new Date().toISOString(),
      mode,
    };
    const updatedRefinements = [...refinements, newRefinement];

    setShowRefineMenu(false);
    setRefining(true);

    const answeredQuestions = questions.filter(q => q.answer?.trim());
    const result = await api.refinePlan(
      snapshot,
      reviews,
      planText,
      updatedRefinements,
      answeredQuestions,
      mode,
      customText
    );

    if (result) {
      setPlanText(result.planText);
      setDocUpdatesText(result.docUpdatesText);
      setRefinements(updatedRefinements);
      if (result.diff) {
        setLastRefineDiff(result.diff);
      }
    }
    setRefining(false);
  };

  const handleAskFollowUp = useCallback(async (review: RoundtableReview, question: string) => {
    if (!snapshot) return null;
    const result = await api.askFollowUp(snapshot, review, question);
    if (result) {
      setFollowUps(prev => ({
        ...prev,
        [result.role]: [...prev[result.role], result],
      }));
    }
    return result;
  }, [snapshot, api]);

  const handleReset = () => {
    setBriefText('');
    setSnapshot(null);
    setFastCheck(null);
    setReviews(null);
    setHasFullLoop(false);
    setQuestions([]);
    setPlanText(null);
    setDocUpdatesText(null);
    setRefinements([]);
    setFollowUps({ architect: [], implementer: [], skeptic: [] });
    setSavedArtifacts(null);
    setCollapsedPanels({});
    // Reset to align stage
    setStage('align');
    // Reset new state
    setBriefOptions(null);
    setShowBriefBuilder(false);
    setStructuredQuestions([]);
    setFastCheckAnswers({});
    setLastRefineDiff(null);
    setShowRefineMenu(false);
    // Reset alignment state
    setAlignmentData(null);
    setAlignSuggestedBriefs(null);
    setAlignmentDiscussion('');
    // Reset codebase analysis and validation
    setCodebaseAnalysis(null);
    setPlanValidation(null);
    // Reset budget to default
    setSelectedBudget('mvp');
  };

  const togglePanelCollapse = (panel: string) => {
    setCollapsedPanels(prev => ({ ...prev, [panel]: !prev[panel] }));
  };

  // Codebase analysis handlers
  const handleAnalyzeCodebase = async (forceRefresh = false) => {
    if (!context) return;
    setAnalyzingCodebase(true);
    const result = await api.analyzeCodebase(context.projectRoot, forceRefresh);
    if (result) {
      setCodebaseAnalysis(result);
    }
    setAnalyzingCodebase(false);
  };

  // Plan validation handler
  const handleValidatePlan = async (budget: ComplexityBudget, quick: boolean) => {
    if (!planText || !context) return;
    setValidatingPlan(true);
    const result = await api.validatePlan(planText, context.projectRoot, budget, quick);
    if (result) {
      setPlanValidation(result);
    }
    setValidatingPlan(false);
  };

  // Determine if we're in a loading state
  const isRunning = stage === 'fast-check' || stage === 'full-loop';

  return (
    <div className="app single-column">
      <header className="app-header">
        <div className="header-title">
          <h1>Vibecoder Roundtable</h1>
          <span className={`mode-badge ${workflowMode}`}>
            {workflowMode === 'align' ? 'ALIGN MODE' : 'PLAN MODE'}
          </span>
        </div>
        <StageBar stage={stage} />
      </header>

      <main className="app-main-progressive">
        {/* Section 1: Project Selection */}
        <section className="workflow-section project-section">
          <ProjectSelector
            projectRoot={projectRoot}
            onProjectChange={setProjectRoot}
            onLoad={handleLoadContext}
            disabled={api.loading || (stage !== 'draft' && stage !== 'align')}
          />

          {context && (
            <DocStatusPanel
              docs={context.docs}
              missing={context.missing}
              loadedAt={context.loadedAt}
              projectRoot={context.projectRoot}
            />
          )}

          {context && (
            <CodebaseAnalysisPanel
              analysis={codebaseAnalysis}
              onAnalyze={() => handleAnalyzeCodebase(false)}
              onRefresh={() => handleAnalyzeCodebase(true)}
              onGenerateContext={async () => {
                const result = await api.generateContextFile(context.projectRoot);
                return result ? { filePath: result.filePath } : null;
              }}
              loading={analyzingCodebase}
              projectRoot={context.projectRoot}
            />
          )}

          {/* Complexity Budget Selector */}
          {context && (
            <div className="budget-selector">
              <label htmlFor="budget-select">Complexity Budget:</label>
              <select
                id="budget-select"
                value={selectedBudget}
                onChange={(e) => setSelectedBudget(e.target.value as ComplexityBudget)}
                disabled={!!snapshot}
              >
                <option value="mvp">MVP - Minimal, ships fast</option>
                <option value="standard">Standard - Usable daily</option>
                <option value="production">Production - Full coverage</option>
              </select>
              {snapshot && (
                <span className="budget-locked">Locked for this session</span>
              )}
            </div>
          )}
        </section>

        {/* Section 2: ALIGN MODE - Discussion + Clarifying Questions */}
        {context && stage === 'align' && (
          <section className="workflow-section align-section">
            <AlignChat
              projectRoot={projectRoot}
              onComplete={handleAlignComplete}
              onGetQuestions={handleGetAlignQuestions}
              onParaphraseIntent={handleParaphraseIntent}
              onConfirmIntent={handleConfirmIntentPointA}
              loading={api.loading}
            />
            <button
              onClick={handleSkipAlign}
              className="skip-align-btn"
              disabled={api.loading}
            >
              Skip to Brief (I know what I want)
            </button>
          </section>
        )}

        {/* Section 3: Brief */}
        {context && stage !== 'align' && (
          <section className="workflow-section brief-section">
            <BriefEditor
              briefText={briefText}
              onBriefChange={setBriefText}
              onLockBrief={handleLockBrief}
              isLocked={!!snapshot}
              disabled={api.loading}
            />

            {/* Brief Builder - inline expansion */}
            {!snapshot && !showBriefBuilder && (
              <button
                onClick={handleGenerateBriefs}
                disabled={api.loading || generatingBriefs}
                className="brief-builder-trigger"
              >
                {generatingBriefs ? 'Generating options...' : "I don't know what to write"}
              </button>
            )}

            {showBriefBuilder && briefOptions && (
              <BriefBuilder
                options={briefOptions}
                onSelectBrief={handleSelectBrief}
                onClose={handleCloseBriefBuilder}
                loading={api.loading}
              />
            )}

            {snapshot && stage === 'locked' && (
              <button
                onClick={handleRunFastCheck}
                disabled={api.loading}
                className="primary-action-btn"
                data-testid="run-fast-check-btn"
              >
                Run Fast Check
              </button>
            )}
          </section>
        )}

        {/* Section 3: Fast Check Gate or Moderator Gate */}
        {stage === 'review' && fastCheck && structuredQuestions.length > 0 && !hasFullLoop && (
          <section className="workflow-section moderator-section">
            <FastCheckGate
              fastCheck={fastCheck}
              reviews={reviews || undefined}
              onComplete={handleFastCheckComplete}
              onEscalate={handleEscalateToFull}
              loading={api.loading || isRunning}
            />
          </section>
        )}

        {/* Fallback to ModeratorGate for full loop or legacy questions */}
        {(stage === 'decision' || (stage === 'review' && hasFullLoop)) && (
          <section className="workflow-section moderator-section">
            <ModeratorGate
              fastCheck={fastCheck}
              reviews={reviews}
              questions={questions}
              onAnswerQuestion={handleAnswerQuestion}
              onProceedToPlan={handleSynthesize}
              onEscalateToFull={handleEscalateToFull}
              loading={api.loading || isRunning}
              hasFullLoop={hasFullLoop}
            />
          </section>
        )}

        {/* Section 4: Full Reviews (collapsible, only after full loop) */}
        {hasFullLoop && reviews && (
          <section className="workflow-section reviews-section">
            <h3 className="section-title">Full Roundtable Reviews</h3>
            <div className="reviews-stack">
              <ReviewPanel
                review={reviews.architect}
                title={`Architect (${reviews.architect.model})`}
                collapsed={collapsedPanels['architect']}
                onToggleCollapse={() => togglePanelCollapse('architect')}
                onAskFollowUp={(q) => handleAskFollowUp(reviews.architect, q)}
                followUps={followUps.architect}
              />
              <ReviewPanel
                review={reviews.implementer}
                title={`Implementer (${reviews.implementer.model})`}
                collapsed={collapsedPanels['implementer']}
                onToggleCollapse={() => togglePanelCollapse('implementer')}
                onAskFollowUp={(q) => handleAskFollowUp(reviews.implementer, q)}
                followUps={followUps.implementer}
              />
              <ReviewPanel
                review={reviews.skeptic}
                title={`Skeptic (${reviews.skeptic.model})`}
                collapsed={collapsedPanels['skeptic']}
                onToggleCollapse={() => togglePanelCollapse('skeptic')}
                onAskFollowUp={(q) => handleAskFollowUp(reviews.skeptic, q)}
                followUps={followUps.skeptic}
              />
            </div>
          </section>
        )}

        {/* Section 5: Plan Output */}
        {(stage === 'plan' || stage === 'done') && (
          <section className="workflow-section plan-section">
            {/* Show diff from last refinement */}
            {lastRefineDiff && (
              <RefineDiffDisplay
                diff={lastRefineDiff}
                onDismiss={() => setLastRefineDiff(null)}
              />
            )}

            <PlanOutput
              planText={planText}
              docUpdatesText={docUpdatesText}
              loading={api.loading && stage === 'plan' && !refining}
              refinements={refinements}
              onRefine={stage === 'plan' ? handleRefine : undefined}
              refining={refining}
              onExportForClaudeCode={handleExportForClaudeCode}
              exporting={exporting}
            />

            {/* Refine Menu */}
            {showRefineMenu && stage === 'plan' && (
              <RefineMenu
                onRefine={handleRefineMode}
                onCancel={() => setShowRefineMenu(false)}
                loading={refining}
              />
            )}

            {planText && stage === 'plan' && !refining && !showRefineMenu && (
              <div className="plan-actions">
                <button
                  onClick={() => setShowRefineMenu(true)}
                  disabled={api.loading || refining}
                  className="action-btn refine-trigger"
                >
                  Refine Plan
                </button>
                <button
                  onClick={handleSave}
                  disabled={api.loading || refining}
                  className="primary-action-btn save"
                >
                  Save to /artifacts
                </button>
              </div>
            )}

            {/* Plan Validation - shown when plan exists */}
            {planText && context && (
              <PlanValidationPanel
                validation={planValidation}
                onValidate={handleValidatePlan}
                loading={validatingPlan}
                hasPlan={!!planText}
              />
            )}

            {/* Micro-Agent Validation - detailed pre-execution checks */}
            {planText && context && snapshot && (
              <MicroAgentValidationPanel
                planText={planText}
                brief={snapshot.briefText}
                projectRoot={context.projectRoot}
                complexityBudget="mvp"
              />
            )}

            {/* Future Pain Scan - shown when plan exists */}
            {planText && snapshot && (
              <FuturePainPanel
                snapshotId={snapshot.snapshotId}
                planMarkdown={planText}
                onRunScan={api.runFuturePainScan}
                loading={api.loading}
              />
            )}

            {/* Drift Monitor - shown when plan exists */}
            {planText && context && (
              <DriftMonitorPanel
                projectRoot={context.projectRoot}
                planText={planText}
                onDriftDetected={(event) => {
                  console.log('Drift detected:', event);
                }}
              />
            )}

            {/* Unified Execution Dashboard - integrated watcher/checkpoint/feedback */}
            {planText && context && (
              <ExecutionDashboard
                projectRoot={context.projectRoot}
                planText={planText}
                planTitle={snapshot?.briefText?.slice(0, 50) || 'Execution'}
                plannedFiles={[]}
              />
            )}

            {/* Execution History & Insights */}
            {planText && context && (
              <FeedbackPanel
                projectRoot={context.projectRoot}
              />
            )}

            {/* Individual panels (alternative views) */}
            {planText && context && (
              <details className="execution-details">
                <summary>Individual Execution Panels</summary>

                {/* Real-Time File Watcher */}
                <WatcherPanel
                  projectRoot={context.projectRoot}
                  planText={planText}
                  onDriftDetected={(event) => {
                    console.log('Real-time drift:', event);
                  }}
                />

                {/* Checkpoint Execution */}
                <CheckpointPanel
                  projectRoot={context.projectRoot}
                  planText={planText}
                  onPhaseChange={(phase) => {
                    console.log('Phase changed:', phase);
                  }}
                />
              </details>
            )}
            {/* UI Debugger - shown when plan exists */}
            {planText && snapshot && (
              <DebuggerPanel
                snapshotId={snapshot.snapshotId}
                planText={planText}
                onFetchBackendBundle={api.fetchDebugBundle}
              />
            )}

            {/* Batch Runner - for automated prompt execution */}
            {context && (
              <details className="batch-runner-details">
                <summary>Batch Runner (Automated Execution)</summary>
                <BatchRunnerPanel projectRoot={context.projectRoot} />
              </details>
            )}

            {/* Adaptive Loop - idea to modules to execution */}
            {context && (
              <details className="adaptive-loop-details">
                <summary>Adaptive Loop (Idea to Code)</summary>
                <AdaptiveLoopPanel projectRoot={context.projectRoot} />
              </details>
            )}
          </section>
        )}

        {/* Saved confirmation */}
        {savedArtifacts && (
          <section className="workflow-section saved-section">
            <div className="saved-banner">
              <h4>Saved to /artifacts</h4>
              <ul>
                <li>{savedArtifacts.briefFile}</li>
                <li>{savedArtifacts.roundtableFile}</li>
                <li>{savedArtifacts.planFile}</li>
                <li>{savedArtifacts.docUpdatesFile}</li>
              </ul>
            </div>
          </section>
        )}

        {/* Error display */}
        {api.error && (
          <div className="error-banner">{api.error}</div>
        )}

        {/* Reset button (always visible after project loaded, except in initial align) */}
        {context && stage !== 'align' && (
          <button
            onClick={handleReset}
            disabled={api.loading}
            className="reset-btn"
          >
            Start Over
          </button>
        )}
      </main>

      {/* Cost display - always visible in bottom-right */}
      <CostDisplay
        getCosts={api.getCosts}
        resetCosts={api.resetCosts}
        getConfig={api.getConfig}
      />

      {/* Intent Confirmation Modal (Point B - before synthesize) */}
      <IntentConfirmationModal
        isOpen={showPointBModal}
        originalText={snapshot?.briefText || ''}
        paraphraseResult={pointBParaphraseResult}
        loading={pointBLoading}
        onAccept={handlePointBAccept}
        onEdit={handlePointBEdit}
        onReject={handlePointBReject}
      />
    </div>
  );
}

export default App;
