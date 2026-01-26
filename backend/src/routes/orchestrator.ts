/**
 * Orchestrator Routes
 *
 * Unified API for coordinated execution:
 * - POST /api/orchestrator/init - Initialize integrated execution
 * - POST /api/orchestrator/start - Start execution with watcher
 * - POST /api/orchestrator/pause - Pause execution
 * - POST /api/orchestrator/resume - Resume execution
 * - POST /api/orchestrator/approve - Approve phase (flows to feedback)
 * - POST /api/orchestrator/reject - Reject phase
 * - POST /api/orchestrator/skip - Skip phase
 * - POST /api/orchestrator/abort - Abort execution
 * - GET /api/orchestrator/state - Get current state
 * - GET /api/orchestrator/summary - Get execution summary
 * - GET /api/orchestrator/stream - SSE event stream
 */

import { Router, Request, Response } from 'express';
import { executionOrchestrator, ExecutionConfig, OrchestratorEvent } from '../services/executionOrchestrator.js';

const router = Router();

// Store SSE clients
const clients: Set<Response> = new Set();

// UI Debugger webhook URL (can be overridden via env)
const UI_DEBUGGER_URL = process.env.UI_DEBUGGER_URL || 'http://localhost:3002';

/**
 * Call UI Debugger webhook when execution completes
 */
async function notifyUIDebugger(event: OrchestratorEvent): Promise<void> {
  if (event.type !== 'execution_complete') return;

  const state = executionOrchestrator.getState();
  const config = executionOrchestrator.getConfig();

  if (!state || !config) return;

  // Get files that were created/modified during execution
  const filesCreated = state.fileChanges
    .filter(f => f.type === 'created')
    .map(f => f.path);
  const filesModified = state.fileChanges
    .filter(f => f.type === 'modified')
    .map(f => f.path);

  const payload = {
    projectRoot: config.projectRoot,
    plan: {
      brief: config.planTitle,
      intentText: config.planText,
    },
    filesCreated,
    filesModified,
    sessionId: state.sessionId,
    commitHash: 'HEAD', // Could be enhanced to get actual commit
  };

  try {
    const response = await fetch(`${UI_DEBUGGER_URL}/api/hook/implementation`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (response.ok) {
      const result = await response.json();
      console.log('[Orchestrator] UI Debugger notified:', result.verification || 'pending');
    } else {
      console.warn('[Orchestrator] UI Debugger returned:', response.status);
    }
  } catch (error) {
    // Don't fail execution if UI debugger is unavailable
    console.warn('[Orchestrator] Could not reach UI Debugger:', error instanceof Error ? error.message : error);
  }
}

// Forward orchestrator events to SSE clients
executionOrchestrator.on('event', (event: OrchestratorEvent) => {
  const data = `data: ${JSON.stringify(event)}\n\n`;
  clients.forEach(client => {
    try {
      client.write(data);
    } catch {
      clients.delete(client);
    }
  });

  // Notify UI Debugger on execution complete (fire and forget)
  if (event.type === 'execution_complete') {
    notifyUIDebugger(event).catch(() => {});
  }
});

/**
 * Initialize integrated execution
 */
router.post('/init', (req: Request, res: Response) => {
  const config = req.body as Partial<ExecutionConfig>;

  if (!config.projectRoot) {
    res.status(400).json({ error: 'projectRoot is required' });
    return;
  }

  if (!config.planText) {
    res.status(400).json({ error: 'planText is required' });
    return;
  }

  try {
    const state = executionOrchestrator.initialize({
      projectRoot: config.projectRoot,
      planText: config.planText,
      planTitle: config.planTitle || 'Execution',
      plannedFiles: config.plannedFiles || [],
      autoPauseOnDrift: config.autoPauseOnDrift ?? true,
      driftThreshold: config.driftThreshold || 'medium',
    });

    res.json({
      success: true,
      state,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: `Failed to initialize: ${message}` });
  }
});

/**
 * Start execution
 */
router.post('/start', (req: Request, res: Response) => {
  const state = executionOrchestrator.start();

  if (!state) {
    res.status(400).json({ error: 'No session initialized or failed to start' });
    return;
  }

  res.json({
    success: true,
    state,
  });
});

/**
 * Pause execution
 */
router.post('/pause', (req: Request, res: Response) => {
  const { reason } = req.body as { reason?: string };

  executionOrchestrator.pause(reason || 'Manual pause');

  res.json({
    success: true,
    state: executionOrchestrator.getState(),
  });
});

/**
 * Resume execution
 */
router.post('/resume', (req: Request, res: Response) => {
  executionOrchestrator.resume();

  res.json({
    success: true,
    state: executionOrchestrator.getState(),
  });
});

/**
 * Approve current phase
 */
router.post('/approve', (req: Request, res: Response) => {
  const result = executionOrchestrator.approvePhase();

  res.json({
    success: true,
    ...result,
    state: executionOrchestrator.getState(),
  });
});

/**
 * Reject current phase
 */
router.post('/reject', (req: Request, res: Response) => {
  const { reason } = req.body as { reason?: string };

  executionOrchestrator.rejectPhase(reason);

  res.json({
    success: true,
    state: executionOrchestrator.getState(),
  });
});

/**
 * Skip current phase
 */
router.post('/skip', (req: Request, res: Response) => {
  const result = executionOrchestrator.skipPhase();

  res.json({
    success: true,
    ...result,
    state: executionOrchestrator.getState(),
  });
});

/**
 * Abort execution
 */
router.post('/abort', (req: Request, res: Response) => {
  executionOrchestrator.abort();

  res.json({
    success: true,
    state: executionOrchestrator.getState(),
  });
});

/**
 * Record file change (called by watcher integration)
 */
router.post('/file-change', (req: Request, res: Response) => {
  const { type, filePath } = req.body as {
    type: 'created' | 'modified' | 'deleted';
    filePath: string;
  };

  if (!type || !filePath) {
    res.status(400).json({ error: 'type and filePath are required' });
    return;
  }

  executionOrchestrator.onFileChange(type, filePath);
  res.json({ success: true });
});

/**
 * Get current state
 */
router.get('/state', (req: Request, res: Response) => {
  const state = executionOrchestrator.getState();

  res.json({
    initialized: !!state,
    state,
  });
});

/**
 * Get execution summary
 */
router.get('/summary', (req: Request, res: Response) => {
  const summary = executionOrchestrator.getSummary();
  res.json(summary);
});

/**
 * Clear session
 */
router.post('/clear', (req: Request, res: Response) => {
  executionOrchestrator.clear();
  res.json({ success: true });
});

/**
 * SSE event stream
 */
router.get('/stream', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');

  // Send initial state
  const state = executionOrchestrator.getState();
  res.write(`data: ${JSON.stringify({ type: 'init', timestamp: new Date().toISOString(), data: state })}\n\n`);

  // Add to clients
  clients.add(res);

  // Heartbeat
  const heartbeat = setInterval(() => {
    try {
      res.write(`: heartbeat\n\n`);
    } catch {
      clearInterval(heartbeat);
      clients.delete(res);
    }
  }, 30000);

  // Cleanup on close
  req.on('close', () => {
    clearInterval(heartbeat);
    clients.delete(res);
  });
});

export default router;
