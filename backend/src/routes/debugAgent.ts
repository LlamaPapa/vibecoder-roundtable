/**
 * Debug Agent API Routes
 *
 * Endpoints for the central debugging coordinator.
 */

import { Router, Request, Response } from 'express';
import {
  getState,
  configure,
  queueTask,
  startProcessing,
  stopProcessing,
  getTask,
  getAllTasks,
  getQueue,
  clearHistory,
  debugAgentEvents,
} from '../services/debugAgent/index.js';

const router = Router();

// Get agent state
router.get('/state', (req: Request, res: Response) => {
  res.json(getState());
});

// Get queue
router.get('/queue', (req: Request, res: Response) => {
  res.json(getQueue());
});

// Get all tasks
router.get('/tasks', (req: Request, res: Response) => {
  res.json(getAllTasks());
});

// Get specific task
router.get('/tasks/:taskId', (req: Request, res: Response) => {
  const task = getTask(req.params.taskId);
  if (!task) {
    res.status(404).json({ error: 'Task not found' });
    return;
  }
  res.json(task);
});

// Queue a new task
router.post('/tasks', async (req: Request, res: Response) => {
  try {
    const { projectId, source, failure, moduleId, priority } = req.body;

    if (!projectId || !source || !failure) {
      res.status(400).json({ error: 'Missing required fields: projectId, source, failure' });
      return;
    }

    const task = queueTask(projectId, source, failure, { moduleId, priority });
    res.json(task);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to queue task' });
  }
});

// Configure agent
router.post('/configure', (req: Request, res: Response) => {
  try {
    configure(req.body);
    res.json({ success: true, config: req.body });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to configure' });
  }
});

// Start processing
router.post('/start', (req: Request, res: Response) => {
  startProcessing();
  res.json({ success: true, state: getState() });
});

// Stop processing
router.post('/stop', (req: Request, res: Response) => {
  stopProcessing();
  res.json({ success: true, state: getState() });
});

// Clear history
router.post('/clear-history', (req: Request, res: Response) => {
  clearHistory();
  res.json({ success: true });
});

// SSE for real-time events
router.get('/events', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const events = [
    'taskQueued', 'taskStarted', 'taskAnalyzing', 'analysisComplete',
    'fixAttempt', 'taskResolved', 'taskFailed', 'taskEscalated',
    'agentStarted', 'agentStopped',
  ];

  const listeners: Array<{ event: string; handler: (...args: any[]) => void }> = [];

  for (const event of events) {
    const handler = (...args: any[]) => {
      res.write(`event: ${event}\n`);
      res.write(`data: ${JSON.stringify(args)}\n\n`);
    };
    debugAgentEvents.on(event, handler);
    listeners.push({ event, handler });
  }

  req.on('close', () => {
    for (const { event, handler } of listeners) {
      debugAgentEvents.off(event, handler);
    }
  });
});

export default router;
