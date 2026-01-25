/**
 * Feedback Routes
 *
 * API for execution feedback and learning:
 * - POST /api/feedback/start - Start tracking execution
 * - POST /api/feedback/phase - Record phase outcome
 * - POST /api/feedback/file - Record file change
 * - POST /api/feedback/drift - Record drift event
 * - POST /api/feedback/complete - Complete tracking
 * - POST /api/feedback/user - Submit user feedback
 * - GET /api/feedback/compare/:id - Compare planned vs actual
 * - GET /api/feedback/insights - Get execution insights
 * - GET /api/feedback/history - Get execution history
 * - GET /api/feedback/outcome/:id - Get specific outcome
 */

import { Router, Request, Response } from 'express';
import { feedbackService, UserFeedback, PhaseOutcome, FileChange, DriftEvent } from '../services/feedbackService.js';

const router = Router();

/**
 * Initialize storage for a project
 */
router.post('/init', (req: Request, res: Response) => {
  const { projectRoot } = req.body as { projectRoot: string };

  if (!projectRoot) {
    res.status(400).json({ error: 'projectRoot is required' });
    return;
  }

  try {
    feedbackService.initStorage(projectRoot);
    res.json({ success: true, message: 'Feedback storage initialized' });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: `Failed to initialize storage: ${message}` });
  }
});

/**
 * Start tracking an execution
 */
router.post('/start', (req: Request, res: Response) => {
  const { sessionId, projectRoot, planTitle, planSummary, plannedFiles } = req.body as {
    sessionId: string;
    projectRoot: string;
    planTitle: string;
    planSummary: string;
    plannedFiles: string[];
  };

  if (!sessionId || !projectRoot || !planTitle) {
    res.status(400).json({ error: 'sessionId, projectRoot, and planTitle are required' });
    return;
  }

  try {
    feedbackService.startTracking(
      sessionId,
      projectRoot,
      planTitle,
      planSummary || '',
      plannedFiles || []
    );

    res.json({
      success: true,
      message: 'Tracking started',
      tracking: feedbackService.getCurrentOutcome(),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: `Failed to start tracking: ${message}` });
  }
});

/**
 * Record a phase outcome
 */
router.post('/phase', (req: Request, res: Response) => {
  const outcome = req.body as PhaseOutcome;

  if (outcome.phaseNumber === undefined || !outcome.title || !outcome.status) {
    res.status(400).json({ error: 'phaseNumber, title, and status are required' });
    return;
  }

  try {
    feedbackService.recordPhaseOutcome(outcome);
    res.json({ success: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: `Failed to record phase: ${message}` });
  }
});

/**
 * Record a file change
 */
router.post('/file', (req: Request, res: Response) => {
  const change = req.body as FileChange;

  if (!change.path || !change.type) {
    res.status(400).json({ error: 'path and type are required' });
    return;
  }

  try {
    feedbackService.recordFileChange({
      ...change,
      timestamp: change.timestamp || new Date().toISOString(),
    });
    res.json({ success: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: `Failed to record file: ${message}` });
  }
});

/**
 * Record a drift event
 */
router.post('/drift', (req: Request, res: Response) => {
  const event = req.body as Omit<DriftEvent, 'timestamp'>;

  if (!event.type || !event.description) {
    res.status(400).json({ error: 'type and description are required' });
    return;
  }

  try {
    feedbackService.recordDrift(event);
    res.json({ success: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: `Failed to record drift: ${message}` });
  }
});

/**
 * Complete tracking
 */
router.post('/complete', (req: Request, res: Response) => {
  const { status } = req.body as { status: 'success' | 'partial' | 'failed' | 'aborted' };

  if (!status) {
    res.status(400).json({ error: 'status is required' });
    return;
  }

  try {
    const outcome = feedbackService.completeTracking(status);

    if (!outcome) {
      res.status(400).json({ error: 'No active tracking to complete' });
      return;
    }

    res.json({
      success: true,
      outcome: {
        id: outcome.id,
        status: outcome.status,
        metrics: outcome.metrics,
        completedAt: outcome.completedAt,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: `Failed to complete tracking: ${message}` });
  }
});

/**
 * Submit user feedback
 */
router.post('/user', (req: Request, res: Response) => {
  const { executionId, rating, planQuality, executionQuality, driftCause, notes } = req.body as {
    executionId: string;
    rating: 1 | 2 | 3 | 4 | 5;
    planQuality: UserFeedback['planQuality'];
    executionQuality: UserFeedback['executionQuality'];
    driftCause?: string;
    notes?: string;
  };

  if (!executionId || !rating || !planQuality || !executionQuality) {
    res.status(400).json({ error: 'executionId, rating, planQuality, and executionQuality are required' });
    return;
  }

  try {
    const success = feedbackService.addUserFeedback(executionId, {
      rating,
      planQuality,
      executionQuality,
      driftCause,
      notes,
    });

    if (!success) {
      res.status(404).json({ error: 'Execution not found' });
      return;
    }

    res.json({ success: true, message: 'Feedback recorded' });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: `Failed to record feedback: ${message}` });
  }
});

/**
 * Compare planned vs actual state
 */
router.get('/compare/:id', (req: Request, res: Response) => {
  const { id } = req.params;

  const comparison = feedbackService.compareStates(id);

  if (!comparison) {
    res.status(404).json({ error: 'Execution not found' });
    return;
  }

  res.json(comparison);
});

/**
 * Get execution insights
 */
router.get('/insights', (req: Request, res: Response) => {
  const insights = feedbackService.generateInsights();
  res.json(insights);
});

/**
 * Get execution history
 */
router.get('/history', (req: Request, res: Response) => {
  const limit = parseInt(req.query.limit as string, 10) || 10;
  const history = feedbackService.getHistorySummary(limit);
  res.json(history);
});

/**
 * Get specific outcome
 */
router.get('/outcome/:id', (req: Request, res: Response) => {
  const { id } = req.params;
  const outcome = feedbackService.getOutcome(id);

  if (!outcome) {
    res.status(404).json({ error: 'Execution not found' });
    return;
  }

  res.json(outcome);
});

/**
 * Get current tracking state
 */
router.get('/current', (req: Request, res: Response) => {
  const current = feedbackService.getCurrentOutcome();
  res.json({
    tracking: !!current,
    outcome: current,
  });
});

export default router;
