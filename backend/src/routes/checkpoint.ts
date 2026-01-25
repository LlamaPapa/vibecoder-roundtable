/**
 * Checkpoint Routes
 *
 * API for checkpoint-based execution:
 * - POST /api/checkpoint/init - Initialize checkpoint session from plan
 * - POST /api/checkpoint/start - Start execution (move to phase 1)
 * - POST /api/checkpoint/validate - Validate current phase
 * - POST /api/checkpoint/approve - Approve and advance
 * - POST /api/checkpoint/reject - Reject current phase
 * - POST /api/checkpoint/retry - Retry current phase
 * - POST /api/checkpoint/skip - Skip current phase
 * - POST /api/checkpoint/abort - Abort execution
 * - GET /api/checkpoint/status - Get current status
 * - GET /api/checkpoint/phase/:index - Get specific phase
 * - GET /api/checkpoint/instructions - Get current phase instructions
 */

import { Router, Request, Response } from 'express';
import {
  checkpointService,
  getPhaseInstructions,
  formatCheckpointReport,
  CheckpointConfig,
} from '../services/checkpointService.js';

const router = Router();

/**
 * Initialize checkpoint session from plan
 */
router.post('/init', (req: Request, res: Response) => {
  const { projectRoot, planText, autoAdvance, strictMode, minScore } = req.body as CheckpointConfig;

  if (!projectRoot) {
    res.status(400).json({ error: 'projectRoot is required' });
    return;
  }

  if (!planText) {
    res.status(400).json({ error: 'planText is required' });
    return;
  }

  try {
    const session = checkpointService.initialize({
      projectRoot,
      planText,
      autoAdvance,
      strictMode,
      minScore,
    });

    res.json({
      success: true,
      session: {
        sessionId: session.sessionId,
        projectRoot: session.projectRoot,
        status: session.status,
        phases: session.phases.map(p => ({
          id: p.id,
          number: p.number,
          title: p.title,
          status: p.status,
          expectedFiles: p.expectedFiles,
          expectedActions: p.expectedActions,
        })),
        totalPhases: session.phases.length,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: `Failed to initialize checkpoint session: ${message}` });
  }
});

/**
 * Start execution - move to first phase
 */
router.post('/start', (req: Request, res: Response) => {
  const phase = checkpointService.start();

  if (!phase) {
    res.status(400).json({ error: 'No session initialized or no phases to execute' });
    return;
  }

  res.json({
    success: true,
    message: 'Execution started',
    currentPhase: {
      id: phase.id,
      number: phase.number,
      title: phase.title,
      status: phase.status,
      content: phase.content,
      expectedFiles: phase.expectedFiles,
      expectedActions: phase.expectedActions,
    },
    instructions: getPhaseInstructions(phase),
    progress: checkpointService.getProgress(),
  });
});

/**
 * Validate current phase
 */
router.post('/validate', (req: Request, res: Response) => {
  const validation = checkpointService.validateCurrentPhase();

  if (!validation) {
    res.status(400).json({ error: 'No phase to validate' });
    return;
  }

  const phase = checkpointService.getCurrentPhase();

  res.json({
    success: true,
    phase: phase ? {
      id: phase.id,
      number: phase.number,
      title: phase.title,
      status: phase.status,
    } : null,
    validation,
    progress: checkpointService.getProgress(),
  });
});

/**
 * Approve current phase and advance
 */
router.post('/approve', (req: Request, res: Response) => {
  const nextPhase = checkpointService.approvePhase();
  const session = checkpointService.getSession();

  if (nextPhase) {
    // More phases to go
    res.json({
      success: true,
      message: `Phase approved. Now on Phase ${nextPhase.number}`,
      nextPhase: {
        id: nextPhase.id,
        number: nextPhase.number,
        title: nextPhase.title,
        status: nextPhase.status,
        content: nextPhase.content,
        expectedFiles: nextPhase.expectedFiles,
      },
      instructions: getPhaseInstructions(nextPhase),
      progress: checkpointService.getProgress(),
      completed: false,
    });
  } else if (session?.status === 'completed') {
    // All phases complete
    res.json({
      success: true,
      message: 'All phases completed!',
      completed: true,
      overallScore: session.overallScore,
      report: formatCheckpointReport(session),
      progress: checkpointService.getProgress(),
    });
  } else {
    res.status(400).json({ error: 'No phase to approve' });
  }
});

/**
 * Reject current phase
 */
router.post('/reject', (req: Request, res: Response) => {
  const { reason } = req.body as { reason?: string };

  const phase = checkpointService.rejectPhase(reason);

  if (!phase) {
    res.status(400).json({ error: 'No phase to reject' });
    return;
  }

  res.json({
    success: true,
    message: 'Phase rejected. Fix issues and retry.',
    phase: {
      id: phase.id,
      number: phase.number,
      title: phase.title,
      status: phase.status,
      validation: phase.validation,
    },
    reason,
  });
});

/**
 * Retry current phase
 */
router.post('/retry', (req: Request, res: Response) => {
  const phase = checkpointService.retryPhase();

  if (!phase) {
    res.status(400).json({ error: 'No phase to retry' });
    return;
  }

  res.json({
    success: true,
    message: `Retrying Phase ${phase.number}`,
    phase: {
      id: phase.id,
      number: phase.number,
      title: phase.title,
      status: phase.status,
      content: phase.content,
      expectedFiles: phase.expectedFiles,
    },
    instructions: getPhaseInstructions(phase),
    progress: checkpointService.getProgress(),
  });
});

/**
 * Skip current phase
 */
router.post('/skip', (req: Request, res: Response) => {
  const nextPhase = checkpointService.skipPhase();
  const session = checkpointService.getSession();

  if (nextPhase) {
    res.json({
      success: true,
      message: `Phase skipped. Now on Phase ${nextPhase.number}`,
      nextPhase: {
        id: nextPhase.id,
        number: nextPhase.number,
        title: nextPhase.title,
        status: nextPhase.status,
        content: nextPhase.content,
        expectedFiles: nextPhase.expectedFiles,
      },
      instructions: getPhaseInstructions(nextPhase),
      progress: checkpointService.getProgress(),
      completed: false,
    });
  } else if (session?.status === 'completed') {
    res.json({
      success: true,
      message: 'All phases completed!',
      completed: true,
      overallScore: session.overallScore,
      report: formatCheckpointReport(session),
      progress: checkpointService.getProgress(),
    });
  } else {
    res.status(400).json({ error: 'No phase to skip' });
  }
});

/**
 * Abort execution
 */
router.post('/abort', (req: Request, res: Response) => {
  const session = checkpointService.abort();

  if (!session) {
    res.status(400).json({ error: 'No session to abort' });
    return;
  }

  res.json({
    success: true,
    message: 'Execution aborted',
    session: {
      sessionId: session.sessionId,
      status: session.status,
      completedAt: session.completedAt,
    },
    report: formatCheckpointReport(session),
    progress: checkpointService.getProgress(),
  });
});

/**
 * Record file event (called by watcher integration)
 */
router.post('/record-file', (req: Request, res: Response) => {
  const { type, filePath } = req.body as {
    type: 'created' | 'modified' | 'deleted';
    filePath: string;
  };

  if (!type || !filePath) {
    res.status(400).json({ error: 'type and filePath are required' });
    return;
  }

  checkpointService.recordFileEvent(type, filePath);
  res.json({ success: true });
});

/**
 * Get current status
 */
router.get('/status', (req: Request, res: Response) => {
  const session = checkpointService.getSession();

  if (!session) {
    res.json({
      initialized: false,
      session: null,
    });
    return;
  }

  const currentPhase = checkpointService.getCurrentPhase();

  res.json({
    initialized: true,
    session: {
      sessionId: session.sessionId,
      projectRoot: session.projectRoot,
      status: session.status,
      currentPhase: session.currentPhase,
      totalPhases: session.phases.length,
      overallScore: session.overallScore,
      startedAt: session.startedAt,
      completedAt: session.completedAt,
    },
    currentPhase: currentPhase ? {
      id: currentPhase.id,
      number: currentPhase.number,
      title: currentPhase.title,
      status: currentPhase.status,
      validation: currentPhase.validation,
    } : null,
    phases: session.phases.map(p => ({
      id: p.id,
      number: p.number,
      title: p.title,
      status: p.status,
      validation: p.validation ? {
        score: p.validation.score,
        passed: p.validation.passed,
        issues: p.validation.issues,
      } : null,
    })),
    progress: checkpointService.getProgress(),
  });
});

/**
 * Get specific phase
 */
router.get('/phase/:index', (req: Request, res: Response) => {
  const index = parseInt(req.params.index, 10);
  const phase = checkpointService.getPhase(index);

  if (!phase) {
    res.status(404).json({ error: 'Phase not found' });
    return;
  }

  res.json({
    phase: {
      id: phase.id,
      number: phase.number,
      title: phase.title,
      status: phase.status,
      content: phase.content,
      expectedFiles: phase.expectedFiles,
      expectedActions: phase.expectedActions,
      validation: phase.validation,
      startedAt: phase.startedAt,
      completedAt: phase.completedAt,
    },
    instructions: getPhaseInstructions(phase),
  });
});

/**
 * Get current phase instructions
 */
router.get('/instructions', (req: Request, res: Response) => {
  const phase = checkpointService.getCurrentPhase();

  if (!phase) {
    res.status(400).json({ error: 'No current phase' });
    return;
  }

  res.json({
    phase: {
      id: phase.id,
      number: phase.number,
      title: phase.title,
    },
    instructions: getPhaseInstructions(phase),
    expectedFiles: phase.expectedFiles,
    expectedActions: phase.expectedActions,
  });
});

export default router;
