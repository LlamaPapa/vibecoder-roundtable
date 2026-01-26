/**
 * Claude Code Executor API Routes
 *
 * Endpoints for executing Claude Code CLI.
 */

import { Router, Request, Response } from 'express';
import {
  configure,
  getState,
  queueTask,
  executeNow,
  cancelCurrent,
  cancelAll,
  getTask,
  getProjectTasks,
  clearHistory,
  startProcessing,
  checkClaudeAvailable,
  executorEvents,
} from '../services/claudeExecutor/index.js';

const router = Router();

// Get executor state
router.get('/state', (req: Request, res: Response) => {
  res.json(getState());
});

// Check if Claude CLI is available
router.get('/check', async (req: Request, res: Response) => {
  const result = await checkClaudeAvailable();
  res.json(result);
});

// Configure executor
router.post('/configure', (req: Request, res: Response) => {
  try {
    configure(req.body);
    res.json({ success: true, config: req.body });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to configure' });
  }
});

// Queue a task
router.post('/queue', (req: Request, res: Response) => {
  try {
    const { projectId, prompt, workingDirectory, moduleId, config, priority } = req.body;

    if (!projectId || !prompt || !workingDirectory) {
      res.status(400).json({ error: 'Missing required fields: projectId, prompt, workingDirectory' });
      return;
    }

    const task = queueTask(projectId, prompt, workingDirectory, { moduleId, config, priority });
    res.json(task);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to queue task' });
  }
});

// Execute immediately (blocking)
router.post('/execute', async (req: Request, res: Response) => {
  try {
    const { projectId, prompt, workingDirectory, config } = req.body;

    if (!projectId || !prompt || !workingDirectory) {
      res.status(400).json({ error: 'Missing required fields: projectId, prompt, workingDirectory' });
      return;
    }

    const result = await executeNow(projectId, prompt, workingDirectory, config || {});
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to execute' });
  }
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

// Get tasks for a project
router.get('/projects/:projectId/tasks', (req: Request, res: Response) => {
  res.json(getProjectTasks(req.params.projectId));
});

// Cancel current task
router.post('/cancel-current', (req: Request, res: Response) => {
  const cancelled = cancelCurrent();
  res.json({ success: true, cancelled });
});

// Cancel all tasks
router.post('/cancel-all', (req: Request, res: Response) => {
  const count = cancelAll();
  res.json({ success: true, cancelledCount: count });
});

// Start processing
router.post('/start', (req: Request, res: Response) => {
  startProcessing();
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
    'configured', 'taskQueued', 'taskStarted', 'taskOutput', 'taskError',
    'taskCompleted', 'taskRetrying', 'taskCancelled', 'processingStarted',
    'processingComplete', 'allCancelled', 'historyCleared',
  ];

  const listeners: Array<{ event: string; handler: (...args: any[]) => void }> = [];

  for (const event of events) {
    const handler = (...args: any[]) => {
      res.write(`event: ${event}\n`);
      res.write(`data: ${JSON.stringify(args)}\n\n`);
    };
    executorEvents.on(event, handler);
    listeners.push({ event, handler });
  }

  req.on('close', () => {
    for (const { event, handler } of listeners) {
      executorEvents.off(event, handler);
    }
  });
});

export default router;
