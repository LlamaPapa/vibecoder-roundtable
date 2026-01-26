/**
 * Batch Runner Routes
 *
 * API endpoints for the batch execution system.
 */

import { Router, Request, Response } from 'express';
import {
  createQueue,
  getQueue,
  getAllQueues,
  deleteQueue,
  getQueueProgress,
  parsePromptsFromText,
  resetQueue,
  startQueue,
  pauseExecution,
  resumeExecution,
  stopExecution,
  getRunnerState,
  configureRunner,
  skipToPrompt,
  retryPrompt,
  isClaudeAvailable,
  getClaudeVersion,
  runnerEvents,
} from '../services/batchRunner/index.js';

const router = Router();

/**
 * Check if Claude Code is available
 */
router.get('/status', async (req: Request, res: Response) => {
  try {
    const available = await isClaudeAvailable();
    const version = available ? await getClaudeVersion() : null;
    const state = getRunnerState();

    res.json({
      claudeAvailable: available,
      claudeVersion: version,
      runnerState: {
        isRunning: state.isRunning,
        isPaused: state.isPaused,
        currentQueueId: state.queue?.id || null,
      },
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to get status' });
  }
});

/**
 * Create a new queue from prompts
 */
router.post('/queue', async (req: Request, res: Response) => {
  try {
    const { name, projectRoot, prompts, rawText } = req.body;

    if (!name || !projectRoot) {
      return res.status(400).json({ error: 'name and projectRoot are required' });
    }

    // Parse prompts from raw text if provided
    let parsedPrompts = prompts;
    if (rawText && !prompts) {
      parsedPrompts = parsePromptsFromText(rawText);
    }

    if (!parsedPrompts || parsedPrompts.length === 0) {
      return res.status(400).json({ error: 'No prompts provided' });
    }

    const queue = createQueue(name, projectRoot, parsedPrompts);
    res.json({ queue });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: message });
  }
});

/**
 * Get all queues
 */
router.get('/queues', (req: Request, res: Response) => {
  try {
    const queues = getAllQueues();
    res.json({ queues });
  } catch (error) {
    res.status(500).json({ error: 'Failed to get queues' });
  }
});

/**
 * Get a specific queue
 */
router.get('/queue/:queueId', (req: Request, res: Response) => {
  try {
    const { queueId } = req.params;
    const queue = getQueue(queueId);

    if (!queue) {
      return res.status(404).json({ error: 'Queue not found' });
    }

    const progress = getQueueProgress(queueId);
    res.json({ queue, progress });
  } catch (error) {
    res.status(500).json({ error: 'Failed to get queue' });
  }
});

/**
 * Delete a queue
 */
router.delete('/queue/:queueId', (req: Request, res: Response) => {
  try {
    const { queueId } = req.params;
    const deleted = deleteQueue(queueId);

    if (!deleted) {
      return res.status(404).json({ error: 'Queue not found' });
    }

    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed to delete queue' });
  }
});

/**
 * Reset a queue
 */
router.post('/queue/:queueId/reset', (req: Request, res: Response) => {
  try {
    const { queueId } = req.params;
    const queue = resetQueue(queueId);

    if (!queue) {
      return res.status(404).json({ error: 'Queue not found' });
    }

    res.json({ queue });
  } catch (error) {
    res.status(500).json({ error: 'Failed to reset queue' });
  }
});

/**
 * Start executing a queue
 */
router.post('/queue/:queueId/start', async (req: Request, res: Response) => {
  try {
    const { queueId } = req.params;
    const { config } = req.body;

    // Apply config if provided
    if (config) {
      configureRunner(config);
    }

    // Start execution (non-blocking - returns immediately)
    startQueue(queueId).catch((error) => {
      console.error('Queue execution error:', error);
    });

    res.json({ success: true, message: 'Queue execution started' });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: message });
  }
});

/**
 * Pause execution
 */
router.post('/pause', (req: Request, res: Response) => {
  try {
    const { reason } = req.body;
    pauseExecution(reason);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed to pause execution' });
  }
});

/**
 * Resume execution
 */
router.post('/resume', async (req: Request, res: Response) => {
  try {
    // Resume execution (non-blocking)
    resumeExecution().catch((error) => {
      console.error('Resume error:', error);
    });

    res.json({ success: true, message: 'Execution resumed' });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: message });
  }
});

/**
 * Stop execution
 */
router.post('/stop', (req: Request, res: Response) => {
  try {
    stopExecution();
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed to stop execution' });
  }
});

/**
 * Skip to a specific prompt
 */
router.post('/queue/:queueId/skip/:promptId', (req: Request, res: Response) => {
  try {
    const { queueId, promptId } = req.params;
    skipToPrompt(queueId, promptId);
    res.json({ success: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: message });
  }
});

/**
 * Retry a failed prompt
 */
router.post('/queue/:queueId/retry/:promptId', (req: Request, res: Response) => {
  try {
    const { queueId, promptId } = req.params;
    retryPrompt(queueId, promptId);
    res.json({ success: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: message });
  }
});

/**
 * Get current runner state
 */
router.get('/state', (req: Request, res: Response) => {
  try {
    const state = getRunnerState();
    const progress = state.queue ? getQueueProgress(state.queue.id) : null;

    res.json({
      ...state,
      progress,
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to get state' });
  }
});

/**
 * Parse prompts from text (preview)
 */
router.post('/parse-prompts', (req: Request, res: Response) => {
  try {
    const { text } = req.body;

    if (!text) {
      return res.status(400).json({ error: 'text is required' });
    }

    const prompts = parsePromptsFromText(text);
    res.json({ prompts, count: prompts.length });
  } catch (error) {
    res.status(500).json({ error: 'Failed to parse prompts' });
  }
});

/**
 * SSE endpoint for real-time updates
 */
router.get('/events', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  // Send initial state
  const state = getRunnerState();
  res.write(`data: ${JSON.stringify({ type: 'state', data: state })}\n\n`);

  // Listen for events
  const handlers = {
    queueStarted: (queue: unknown) => {
      res.write(`data: ${JSON.stringify({ type: 'queueStarted', data: queue })}\n\n`);
    },
    queuePaused: (queue: unknown, reason: string) => {
      res.write(`data: ${JSON.stringify({ type: 'queuePaused', data: { queue, reason } })}\n\n`);
    },
    queueResumed: (queue: unknown) => {
      res.write(`data: ${JSON.stringify({ type: 'queueResumed', data: queue })}\n\n`);
    },
    queueStopped: (queue: unknown) => {
      res.write(`data: ${JSON.stringify({ type: 'queueStopped', data: queue })}\n\n`);
    },
    queueCompleted: (queue: unknown) => {
      res.write(`data: ${JSON.stringify({ type: 'queueCompleted', data: queue })}\n\n`);
    },
    promptStarted: (prompt: unknown) => {
      res.write(`data: ${JSON.stringify({ type: 'promptStarted', data: prompt })}\n\n`);
    },
    promptCompleted: (prompt: unknown, result: unknown) => {
      res.write(`data: ${JSON.stringify({ type: 'promptCompleted', data: { prompt, result } })}\n\n`);
    },
    promptFailed: (prompt: unknown, error: unknown) => {
      res.write(`data: ${JSON.stringify({ type: 'promptFailed', data: { prompt, error } })}\n\n`);
    },
    validationComplete: (prompt: unknown, result: unknown) => {
      res.write(`data: ${JSON.stringify({ type: 'validationComplete', data: { prompt, result } })}\n\n`);
    },
  };

  // Register all handlers
  for (const [event, handler] of Object.entries(handlers)) {
    runnerEvents.on(event, handler);
  }

  // Cleanup on close
  req.on('close', () => {
    for (const [event, handler] of Object.entries(handlers)) {
      runnerEvents.off(event, handler);
    }
  });
});

export default router;
