/**
 * Continuous Watcher API Routes
 *
 * Endpoints for file watching and pipeline triggering.
 */

import { Router, Request, Response } from 'express';
import {
  configure,
  getState,
  startWatching,
  stopWatching,
  stopAll,
  pauseWatching,
  resumeWatching,
  getWatcher,
  getAllWatchers,
  getTrigger,
  getRecentTriggers,
  manualTrigger,
  completeTrigger,
  watcherEvents,
} from '../services/continuousWatcher/index.js';

const router = Router();

// Get watcher state
router.get('/state', (req: Request, res: Response) => {
  res.json(getState());
});

// Configure global settings
router.post('/configure', (req: Request, res: Response) => {
  try {
    configure(req.body);
    res.json({ success: true, config: req.body });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to configure' });
  }
});

// Get all watchers
router.get('/watchers', (req: Request, res: Response) => {
  res.json(getAllWatchers());
});

// Get specific watcher
router.get('/watchers/:watcherId', (req: Request, res: Response) => {
  const watcher = getWatcher(req.params.watcherId);
  if (!watcher) {
    res.status(404).json({ error: 'Watcher not found' });
    return;
  }
  res.json(watcher);
});

// Start watching a project
router.post('/start', async (req: Request, res: Response) => {
  try {
    const { projectId, projectRoot, config } = req.body;

    if (!projectId || !projectRoot) {
      res.status(400).json({ error: 'Missing required fields: projectId, projectRoot' });
      return;
    }

    const watcher = await startWatching(projectId, projectRoot, config || {});
    res.json(watcher);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to start watcher' });
  }
});

// Stop a watcher
router.post('/watchers/:watcherId/stop', async (req: Request, res: Response) => {
  try {
    const success = await stopWatching(req.params.watcherId);
    res.json({ success });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to stop watcher' });
  }
});

// Pause a watcher
router.post('/watchers/:watcherId/pause', (req: Request, res: Response) => {
  const success = pauseWatching(req.params.watcherId);
  res.json({ success });
});

// Resume a watcher
router.post('/watchers/:watcherId/resume', (req: Request, res: Response) => {
  const success = resumeWatching(req.params.watcherId);
  res.json({ success });
});

// Stop all watchers
router.post('/stop-all', async (req: Request, res: Response) => {
  try {
    const count = await stopAll();
    res.json({ success: true, stoppedCount: count });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to stop watchers' });
  }
});

// Manual trigger
router.post('/trigger', (req: Request, res: Response) => {
  try {
    const { projectId, action } = req.body;

    if (!projectId || !action) {
      res.status(400).json({ error: 'Missing required fields: projectId, action' });
      return;
    }

    if (action !== 'test' && action !== 'pipeline') {
      res.status(400).json({ error: 'Action must be "test" or "pipeline"' });
      return;
    }

    const trigger = manualTrigger(projectId, action);
    res.json(trigger);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to trigger' });
  }
});

// Get recent triggers
router.get('/triggers', (req: Request, res: Response) => {
  const limit = parseInt(req.query.limit as string) || 50;
  res.json(getRecentTriggers(limit));
});

// Get specific trigger
router.get('/triggers/:triggerId', (req: Request, res: Response) => {
  const trigger = getTrigger(req.params.triggerId);
  if (!trigger) {
    res.status(404).json({ error: 'Trigger not found' });
    return;
  }
  res.json(trigger);
});

// Complete a trigger (called by external handlers)
router.post('/triggers/:triggerId/complete', (req: Request, res: Response) => {
  try {
    const { result } = req.body;
    if (!result) {
      res.status(400).json({ error: 'Missing required field: result' });
      return;
    }

    completeTrigger(req.params.triggerId, result);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to complete trigger' });
  }
});

// SSE for real-time events
router.get('/events', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const events = [
    'configured', 'watcherStarted', 'watcherStopped', 'watcherPaused', 'watcherResumed',
    'watcherError', 'fileChanged', 'triggerCreated', 'triggerStarted', 'triggerCompleted',
    'triggerAction', 'changesIgnored',
  ];

  const listeners: Array<{ event: string; handler: (...args: any[]) => void }> = [];

  for (const event of events) {
    const handler = (...args: any[]) => {
      res.write(`event: ${event}\n`);
      res.write(`data: ${JSON.stringify(args)}\n\n`);
    };
    watcherEvents.on(event, handler);
    listeners.push({ event, handler });
  }

  req.on('close', () => {
    for (const { event, handler } of listeners) {
      watcherEvents.off(event, handler);
    }
  });
});

export default router;
