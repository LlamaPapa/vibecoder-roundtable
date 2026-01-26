/**
 * Recovery System API Routes
 *
 * Endpoints for failure handling and recovery.
 */

import { Router, Request, Response } from 'express';
import {
  configure,
  getState,
  initProject,
  getProjectState,
  reportFailure,
  enterSafeMode,
  exitSafeMode,
  createCheckpoint,
  getCheckpoints,
  manualRollback,
  reportSuccess,
  getProjectFailures,
  clearProjectState,
  recoveryEvents,
} from '../services/recovery/index.js';

const router = Router();

// Get recovery state
router.get('/state', (req: Request, res: Response) => {
  res.json(getState());
});

// Configure recovery system
router.post('/configure', (req: Request, res: Response) => {
  try {
    configure(req.body);
    res.json({ success: true, config: req.body });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to configure' });
  }
});

// Initialize project recovery
router.post('/projects/:projectId/init', (req: Request, res: Response) => {
  const state = initProject(req.params.projectId);
  res.json(state);
});

// Get project recovery state
router.get('/projects/:projectId', (req: Request, res: Response) => {
  const state = getProjectState(req.params.projectId);
  if (!state) {
    res.status(404).json({ error: 'Project not found' });
    return;
  }
  res.json(state);
});

// Report a failure
router.post('/projects/:projectId/failures', async (req: Request, res: Response) => {
  try {
    const { type, message, stack, context, recoverable } = req.body;

    if (!type || !message) {
      res.status(400).json({ error: 'Missing required fields: type, message' });
      return;
    }

    const failure = await reportFailure(req.params.projectId, type, message, {
      stack,
      context,
      recoverable,
    });
    res.json(failure);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to report failure' });
  }
});

// Get project failures
router.get('/projects/:projectId/failures', (req: Request, res: Response) => {
  res.json(getProjectFailures(req.params.projectId));
});

// Report success (reset counters)
router.post('/projects/:projectId/success', (req: Request, res: Response) => {
  reportSuccess(req.params.projectId);
  res.json({ success: true });
});

// Enter safe mode
router.post('/projects/:projectId/safe-mode', async (req: Request, res: Response) => {
  try {
    const { reason } = req.body;
    await enterSafeMode(req.params.projectId, reason || 'Manual safe mode');
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to enter safe mode' });
  }
});

// Exit safe mode
router.delete('/projects/:projectId/safe-mode', (req: Request, res: Response) => {
  const success = exitSafeMode(req.params.projectId);
  res.json({ success });
});

// Create checkpoint
router.post('/projects/:projectId/checkpoints', async (req: Request, res: Response) => {
  try {
    const { projectRoot, description } = req.body;

    if (!projectRoot || !description) {
      res.status(400).json({ error: 'Missing required fields: projectRoot, description' });
      return;
    }

    const checkpoint = await createCheckpoint(req.params.projectId, projectRoot, description, false);
    res.json(checkpoint);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to create checkpoint' });
  }
});

// Get project checkpoints
router.get('/projects/:projectId/checkpoints', (req: Request, res: Response) => {
  res.json(getCheckpoints(req.params.projectId));
});

// Manual rollback
router.post('/projects/:projectId/rollback', async (req: Request, res: Response) => {
  try {
    const { checkpointId, reason } = req.body;

    if (!checkpointId) {
      res.status(400).json({ error: 'Missing required field: checkpointId' });
      return;
    }

    const rollback = await manualRollback(req.params.projectId, checkpointId, reason || 'Manual rollback');
    res.json(rollback);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to rollback' });
  }
});

// Clear project state
router.delete('/projects/:projectId/state', (req: Request, res: Response) => {
  clearProjectState(req.params.projectId);
  res.json({ success: true });
});

// SSE for real-time events
router.get('/events', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const events = [
    'configured', 'projectInitialized', 'failureReported',
    'recoveryStarted', 'recoveryActionStarted', 'recoveryActionCompleted', 'recoveryActionFailed',
    'recoverySucceeded', 'recoveryFailed', 'humanInterventionRequired',
    'rollbackStarted', 'rollbackCompleted', 'rollbackFailed',
    'safeModeEntered', 'safeModeExited', 'checkpointCreated',
    'restartRequested', 'pauseRequested', 'escalated',
    'systemFailed', 'healthCheckRun', 'projectStateCleared',
  ];

  const listeners: Array<{ event: string; handler: (...args: any[]) => void }> = [];

  for (const event of events) {
    const handler = (...args: any[]) => {
      res.write(`event: ${event}\n`);
      res.write(`data: ${JSON.stringify(args)}\n\n`);
    };
    recoveryEvents.on(event, handler);
    listeners.push({ event, handler });
  }

  req.on('close', () => {
    for (const { event, handler } of listeners) {
      recoveryEvents.off(event, handler);
    }
  });
});

export default router;
