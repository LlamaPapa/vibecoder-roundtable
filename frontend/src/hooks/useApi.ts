import { useState, useCallback } from 'react';
import type {
  ContextResponse,
  Snapshot,
  RoundtableResult,
  RoundtableReview,
  SynthesisResult,
  SavedArtifacts,
  FastCheckResult,
  RefinementEntry,
  FollowUpResponse,
  ModeratorQuestion,
  SessionCosts,
  BriefOption,
  RefineMode,
  RefineDiff,
  AlignClarifyingQuestion,
  AlignmentData,
  IntentParaphraseResult,
  IntentConfirmResponse,
  IntentStatusResponse,
  RuntimeConfig,
  FuturePainModelPreset,
  FuturePainResponse,
  CodebaseAnalysis,
  PlanValidationResult,
  ComplexityBudget,
  DebugBackendBundle,
  MicroAgentValidationResponse,
} from '../types';
import {
  debugFetch,
  isCapturing,
  getActiveTraceId as getRecorderTraceId,
  startCapture,
  stopCapture,
} from '../debug/debugRecorder';

// Alignment result from the /align endpoint
interface AlignResult {
  questions: AlignClarifyingQuestion[];
  suggestedBriefs?: BriefOption[];
  generatedAt: string;
}

// Save alignment result
interface SaveAlignmentResult {
  alignmentFile: string;
  savedAt: string;
}

// Extended synthesis result with diff for refinement
interface RefineResult extends SynthesisResult {
  diff?: RefineDiff;
}

const API_BASE = '/api';

// Session ID for intent confirmation (stored in sessionStorage)
function getSessionId(): string {
  let sessionId = sessionStorage.getItem('roundtable-session-id');
  if (!sessionId) {
    sessionId = `session-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    sessionStorage.setItem('roundtable-session-id', sessionId);
  }
  return sessionId;
}

// Generate a trace ID for debug capture
function generateTraceId(): string {
  return `trace-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

// Debug trace helpers - exported for use by components
export function startDebugTrace(snapshotId: string | null = null): string {
  const traceId = generateTraceId();
  startCapture(traceId, snapshotId);
  return traceId;
}

export function stopDebugTrace(): void {
  stopCapture();
}

export function getActiveTraceId(): string | null {
  return getRecorderTraceId();
}

// Wrapper around fetch that uses debugFetch when capturing and adds trace headers
function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const traceId = getRecorderTraceId();
  const capturing = isCapturing();

  // Add X-Trace-ID header if capturing
  if (traceId && capturing) {
    const headers = new Headers(init?.headers);
    headers.set('X-Trace-ID', traceId);
    init = { ...init, headers };
    return debugFetch(input, init);
  }

  return fetch(input, init);
}

export function useApi() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadContext = useCallback(async (projectRoot: string): Promise<ContextResponse | null> => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch(`${API_BASE}/context?projectRoot=${encodeURIComponent(projectRoot)}`);
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to load context');
      }
      return await res.json();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unknown error');
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const lockBrief = useCallback(async (projectRoot: string, briefText: string): Promise<Snapshot | null> => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch(`${API_BASE}/brief/lock`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Session-ID': getSessionId(),
        },
        body: JSON.stringify({ projectRoot, briefText }),
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to lock brief');
      }
      return await res.json();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unknown error');
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const generateBriefs = useCallback(async (
    context: string,
    projectDocs?: { name: string; content: string }[]
  ): Promise<BriefOption[] | null> => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch(`${API_BASE}/roundtable/generate-briefs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ context, projectDocs }),
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to generate briefs');
      }
      const data = await res.json();
      return data.options || null;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unknown error');
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const runFastCheck = useCallback(async (snapshot: Snapshot): Promise<FastCheckResult | null> => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch(`${API_BASE}/roundtable/fast-check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ snapshot }),
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to run fast check');
      }
      return await res.json();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unknown error');
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const runRoundtable = useCallback(async (
    snapshot: Snapshot,
    complexityBudget?: ComplexityBudget
  ): Promise<RoundtableResult | null> => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch(`${API_BASE}/roundtable/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ snapshot, complexityBudget }),
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to run roundtable');
      }
      return await res.json();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unknown error');
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const synthesizePlan = useCallback(async (
    snapshot: Snapshot,
    reviews: RoundtableResult,
    answeredQuestions?: ModeratorQuestion[]
  ): Promise<SynthesisResult | { error: string } | null> => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch(`${API_BASE}/roundtable/synthesize`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Session-ID': getSessionId(),
        },
        body: JSON.stringify({ snapshot, reviews, answeredQuestions }),
      });
      if (!res.ok) {
        const data = await res.json();
        // Special handling for INTENT_NOT_CONFIRMED - return error object instead of throwing
        // This allows the caller to check synchronously without waiting for React state
        if (data.error === 'INTENT_NOT_CONFIRMED') {
          setError('INTENT_NOT_CONFIRMED');
          return { error: 'INTENT_NOT_CONFIRMED' };
        }
        throw new Error(data.error || 'Failed to synthesize plan');
      }
      return await res.json();
    } catch (e) {
      const errMsg = e instanceof Error ? e.message : 'Unknown error';
      setError(errMsg);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const saveArtifacts = useCallback(async (
    snapshot: Snapshot,
    reviews: RoundtableResult,
    planText: string,
    docUpdatesText: string
  ): Promise<SavedArtifacts | null> => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch(`${API_BASE}/artifacts/save`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ snapshot, reviews, planText, docUpdatesText }),
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to save artifacts');
      }
      return await res.json();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unknown error');
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const refinePlan = useCallback(async (
    snapshot: Snapshot,
    reviews: RoundtableResult,
    priorPlan: string,
    refinements: RefinementEntry[],
    answeredQuestions?: ModeratorQuestion[],
    refineMode?: RefineMode,
    customRefinement?: string
  ): Promise<RefineResult | null> => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch(`${API_BASE}/roundtable/refine`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          snapshot,
          reviews,
          priorPlan,
          refinements,
          answeredQuestions,
          refineMode,
          customRefinement,
        }),
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to refine plan');
      }
      return await res.json();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unknown error');
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const askFollowUp = useCallback(async (
    snapshot: Snapshot,
    review: RoundtableReview,
    question: string
  ): Promise<FollowUpResponse | null> => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch(`${API_BASE}/roundtable/follow-up`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ snapshot, review, question }),
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to get follow-up');
      }
      return await res.json();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unknown error');
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const getCosts = useCallback(async (): Promise<SessionCosts | null> => {
    try {
      const res = await apiFetch(`${API_BASE}/costs`);
      if (!res.ok) {
        return null;
      }
      return await res.json();
    } catch {
      return null;
    }
  }, []);

  const resetCosts = useCallback(async (): Promise<void> => {
    try {
      await apiFetch(`${API_BASE}/costs/reset`, { method: 'POST' });
    } catch {
      // Ignore errors
    }
  }, []);

  // ALIGN MODE: Get clarifying questions from discussion
  // Now requires projectRoot for intent confirmation gating
  const getAlignQuestions = useCallback(async (
    discussion: string,
    projectRoot: string,
    projectDocs?: { name: string; content: string }[]
  ): Promise<AlignResult | null> => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch(`${API_BASE}/roundtable/align`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Session-ID': getSessionId(),
        },
        body: JSON.stringify({ discussion, projectRoot, projectDocs }),
      });
      if (!res.ok) {
        const data = await res.json();
        // Special handling for INTENT_NOT_CONFIRMED
        if (data.error === 'INTENT_NOT_CONFIRMED') {
          throw new Error('INTENT_NOT_CONFIRMED');
        }
        throw new Error(data.error || 'Failed to get align questions');
      }
      return await res.json();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unknown error');
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  // Save alignment artifact
  const saveAlignment = useCallback(async (
    projectRoot: string,
    alignment: AlignmentData
  ): Promise<SaveAlignmentResult | null> => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch(`${API_BASE}/artifacts/save-alignment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectRoot, alignment }),
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to save alignment');
      }
      return await res.json();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unknown error');
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  // INTENT CONFIRMATION: Paraphrase user's intent (single composite call)
  const paraphraseIntent = useCallback(async (
    projectRoot: string,
    text: string,
    point: 'initial' | 'prePlan',
    snapshotId?: string
  ): Promise<IntentParaphraseResult | null> => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch(`${API_BASE}/intent/paraphrase`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Session-ID': getSessionId(),
        },
        body: JSON.stringify({ projectRoot, text, point, snapshotId }),
      });
      // Even 400 responses return valid IntentParaphraseResult with error field
      const data = await res.json();
      return data as IntentParaphraseResult;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unknown error');
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  // INTENT CONFIRMATION: Confirm or reject intent
  const confirmIntent = useCallback(async (
    projectRoot: string,
    confirmedIntent: boolean,
    text?: string,
    snapshotId?: string
  ): Promise<IntentConfirmResponse | null> => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch(`${API_BASE}/intent/confirm`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Session-ID': getSessionId(),
        },
        body: JSON.stringify({ projectRoot, confirmedIntent, text, snapshotId }),
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to confirm intent');
      }
      return await res.json();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unknown error');
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  // INTENT CONFIRMATION: Check status (optional)
  const getIntentStatus = useCallback(async (
    projectRoot: string,
    snapshotId?: string
  ): Promise<IntentStatusResponse | null> => {
    try {
      const params = new URLSearchParams({ projectRoot });
      if (snapshotId) {
        params.append('snapshotId', snapshotId);
      }
      const res = await apiFetch(`${API_BASE}/intent/status?${params.toString()}`, {
        headers: {
          'X-Session-ID': getSessionId(),
        },
      });
      if (!res.ok) {
        return null;
      }
      return await res.json();
    } catch {
      return null;
    }
  }, []);

  // RUNTIME CONFIG: Get token cap and other config
  const getConfig = useCallback(async (): Promise<RuntimeConfig | null> => {
    try {
      const res = await apiFetch(`${API_BASE}/config`);
      if (!res.ok) {
        return null;
      }
      return await res.json();
    } catch {
      return null;
    }
  }, []);

  // FUTURE PAIN SCAN: Run future pain analysis on a plan
  const runFuturePainScan = useCallback(async (
    snapshotId: string,
    planMarkdown: string,
    modelPreset: FuturePainModelPreset = 'cheap',
    shipMode?: boolean
  ): Promise<FuturePainResponse | { error: string } | null> => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch(`${API_BASE}/future-pain/run`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Session-ID': getSessionId(),
        },
        body: JSON.stringify({ snapshotId, planMarkdown, modelPreset, shipMode }),
      });

      const data = await res.json();

      if (!res.ok) {
        // Handle specific errors
        if (data.error === 'scan_already_running') {
          setError('A scan is already running for this snapshot');
          return { error: 'scan_already_running' };
        }
        throw new Error(data.error || 'Failed to run future pain scan');
      }

      return data as FuturePainResponse;
    } catch (e) {
      const errMsg = e instanceof Error ? e.message : 'Unknown error';
      setError(errMsg);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  // CODEBASE ANALYSIS: Analyze project structure and patterns
  const analyzeCodebase = useCallback(async (
    projectRoot: string,
    forceRefresh?: boolean
  ): Promise<CodebaseAnalysis | null> => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/codebase/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectRoot, forceRefresh }),
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to analyze codebase');
      }
      return await res.json();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unknown error');
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  // PLAN VALIDATION: Validate plan against codebase analysis
  const validatePlan = useCallback(async (
    planText: string,
    projectRoot: string,
    complexityBudget?: ComplexityBudget,
    useQuickValidation?: boolean
  ): Promise<PlanValidationResult | null> => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/roundtable/validate-plan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ planText, projectRoot, complexityBudget, useQuickValidation }),
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to validate plan');
      }
      return await res.json();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unknown error');
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  // MICRO-AGENT VALIDATION: Validate plan with specialized micro-agents
  const validatePlanWithMicroAgents = useCallback(async (
    planText: string,
    brief: string,
    projectRoot: string,
    options?: {
      complexityBudget?: ComplexityBudget;
      quickOnly?: boolean;
    }
  ): Promise<MicroAgentValidationResponse | null> => {
    setLoading(true);
    setError(null);
    try {
      const endpoint = options?.quickOnly
        ? `${API_BASE}/micro-agents/validate-quick`
        : `${API_BASE}/micro-agents/validate`;

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          planText,
          brief,
          projectRoot,
          complexityBudget: options?.complexityBudget || 'mvp',
        }),
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to validate plan with micro-agents');
      }
      return await res.json();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unknown error');
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  // CONTEXT GENERATOR: Generate .claude-context.md file
  const generateContextFile = useCallback(async (
    projectRoot: string,
    options?: {
      includeExamples?: boolean;
      includeDriftRules?: boolean;
      customRules?: string[];
      forceRefresh?: boolean;
    }
  ): Promise<{
    success: boolean;
    filePath: string;
    generatedAt: string;
    analysis: CodebaseAnalysis;
  } | null> => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/context/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectRoot, ...options }),
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to generate context file');
      }
      return await res.json();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unknown error');
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  // Check if context file exists
  const checkContextFile = useCallback(async (
    projectRoot: string
  ): Promise<{ exists: boolean; filePath: string } | null> => {
    try {
      const res = await fetch(`${API_BASE}/context/file-exists?projectRoot=${encodeURIComponent(projectRoot)}`);
      if (!res.ok) {
        return null;
      }
      return await res.json();
    } catch {
      return null;
    }
  }, []);

  // EXPORT FOR CLAUDE CODE: Export plan with context file
  const exportPlanForClaudeCode = useCallback(async (
    projectRoot: string,
    planText: string,
    planTitle?: string
  ): Promise<{
    success: boolean;
    filePath: string;
    generatedAt: string;
    message: string;
  } | null> => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/context/export`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectRoot, planText, planTitle }),
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Failed to export plan for Claude Code');
      }
      return await res.json();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unknown error');
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  // DEBUG: Fetch backend debug bundle for a trace ID
  const fetchDebugBundle = useCallback(async (
    traceId: string
  ): Promise<DebugBackendBundle | null> => {
    try {
      const res = await apiFetch(`${API_BASE}/debug/bundle/${encodeURIComponent(traceId)}`, {
        headers: {
          'X-Session-ID': getSessionId(),
        },
      });
      if (!res.ok) {
        const data = await res.json();
        console.error('[fetchDebugBundle] Error:', data.error);
        return null;
      }
      return await res.json();
    } catch (e) {
      console.error('[fetchDebugBundle] Error:', e);
      return null;
    }
  }, []);

  return {
    loading,
    error,
    loadContext,
    lockBrief,
    generateBriefs,
    runFastCheck,
    runRoundtable,
    synthesizePlan,
    saveArtifacts,
    refinePlan,
    askFollowUp,
    getCosts,
    resetCosts,
    getAlignQuestions,
    saveAlignment,
    // Intent confirmation
    paraphraseIntent,
    confirmIntent,
    getIntentStatus,
    // Runtime config
    getConfig,
    // Future Pain Scan
    runFuturePainScan,
    // Codebase Analysis & Validation
    analyzeCodebase,
    validatePlan,
    validatePlanWithMicroAgents,
    // Context File Generator
    generateContextFile,
    checkContextFile,
    // Export for Claude Code
    exportPlanForClaudeCode,
    // Debug bundle
    fetchDebugBundle,
  };
}
