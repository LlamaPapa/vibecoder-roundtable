/**
 * Adaptive Loop Routes
 *
 * API endpoints for the adaptive development loop.
 */

import { Router, Request, Response } from 'express';
import {
  getState,
  getProject,
  getAllProjects,
  createProject,
  startProject,
  pauseExecution,
  resumeExecution,
  stopExecution,
  retryModuleWithFix,
  loopEvents,
  quickCheck,
} from '../services/adaptiveLoop/index.js';

const router = Router();

/**
 * Get current loop state
 */
router.get('/state', (req: Request, res: Response) => {
  try {
    const state = getState();
    res.json(state);
  } catch (error) {
    res.status(500).json({ error: 'Failed to get state' });
  }
});

/**
 * Get all projects
 */
router.get('/projects', (req: Request, res: Response) => {
  try {
    const projects = getAllProjects();
    res.json({ projects });
  } catch (error) {
    res.status(500).json({ error: 'Failed to get projects' });
  }
});

/**
 * Get a specific project
 */
router.get('/project/:projectId', (req: Request, res: Response) => {
  try {
    const { projectId } = req.params;
    const project = getProject(projectId);

    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }

    res.json({ project });
  } catch (error) {
    res.status(500).json({ error: 'Failed to get project' });
  }
});

/**
 * Create a new project from an idea
 */
router.post('/project', async (req: Request, res: Response) => {
  try {
    const { idea, outcome, projectRoot, projectName } = req.body;

    if (!idea || !outcome || !projectRoot) {
      return res.status(400).json({
        error: 'idea, outcome, and projectRoot are required',
      });
    }

    const project = await createProject(idea, outcome, projectRoot, projectName);
    res.json({ project });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: message });
  }
});

/**
 * Start a project
 */
router.post('/project/:projectId/start', async (req: Request, res: Response) => {
  try {
    const { projectId } = req.params;

    // Start in background (non-blocking)
    startProject(projectId).catch((error) => {
      console.error('Project execution error:', error);
    });

    res.json({ success: true, message: 'Project started' });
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
    pauseExecution();
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed to pause' });
  }
});

/**
 * Resume execution
 */
router.post('/resume', async (req: Request, res: Response) => {
  try {
    // Resume in background
    resumeExecution().catch((error) => {
      console.error('Resume error:', error);
    });

    res.json({ success: true, message: 'Resumed' });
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
    res.status(500).json({ error: 'Failed to stop' });
  }
});

/**
 * Retry a failed module
 */
router.post('/project/:projectId/module/:moduleId/retry', async (req: Request, res: Response) => {
  try {
    const { projectId, moduleId } = req.params;

    await retryModuleWithFix(projectId, moduleId);
    res.json({ success: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: message });
  }
});

/**
 * Quick check a project root
 */
router.post('/quick-check', async (req: Request, res: Response) => {
  try {
    const { projectRoot } = req.body;

    if (!projectRoot) {
      return res.status(400).json({ error: 'projectRoot is required' });
    }

    const result = await quickCheck(projectRoot);
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: 'Quick check failed' });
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
  const state = getState();
  res.write(`data: ${JSON.stringify({ type: 'state', data: state })}\n\n`);

  // Event handlers
  const handlers: Record<string, (...args: unknown[]) => void> = {
    phaseChanged: (phase) => {
      res.write(`data: ${JSON.stringify({ type: 'phaseChanged', data: phase })}\n\n`);
    },
    projectCreated: (project) => {
      res.write(`data: ${JSON.stringify({ type: 'projectCreated', data: project })}\n\n`);
    },
    projectStarted: (project) => {
      res.write(`data: ${JSON.stringify({ type: 'projectStarted', data: project })}\n\n`);
    },
    projectPaused: (project) => {
      res.write(`data: ${JSON.stringify({ type: 'projectPaused', data: project })}\n\n`);
    },
    projectResumed: (project) => {
      res.write(`data: ${JSON.stringify({ type: 'projectResumed', data: project })}\n\n`);
    },
    projectStopped: (project) => {
      res.write(`data: ${JSON.stringify({ type: 'projectStopped', data: project })}\n\n`);
    },
    projectCompleted: (project) => {
      res.write(`data: ${JSON.stringify({ type: 'projectCompleted', data: project })}\n\n`);
    },
    projectFailed: (project, module) => {
      res.write(`data: ${JSON.stringify({ type: 'projectFailed', data: { project, module } })}\n\n`);
    },
    moduleStarted: (module) => {
      res.write(`data: ${JSON.stringify({ type: 'moduleStarted', data: module })}\n\n`);
    },
    promptGenerated: (module, plan) => {
      res.write(`data: ${JSON.stringify({ type: 'promptGenerated', data: { module, plan } })}\n\n`);
    },
    moduleExecuted: (module, execution) => {
      res.write(`data: ${JSON.stringify({ type: 'moduleExecuted', data: { module, execution } })}\n\n`);
    },
    proofGenerated: (module, proof) => {
      res.write(`data: ${JSON.stringify({ type: 'proofGenerated', data: { module, proof } })}\n\n`);
    },
    moduleValidated: (module, validation) => {
      res.write(`data: ${JSON.stringify({ type: 'moduleValidated', data: { module, validation } })}\n\n`);
    },
    moduleCompleted: (module) => {
      res.write(`data: ${JSON.stringify({ type: 'moduleCompleted', data: module })}\n\n`);
    },
    moduleError: (module, error) => {
      res.write(`data: ${JSON.stringify({ type: 'moduleError', data: { module, error: String(error) } })}\n\n`);
    },
    preflightFailed: (module, preflight) => {
      res.write(`data: ${JSON.stringify({ type: 'preflightFailed', data: { module, preflight } })}\n\n`);
    },
    testsFailed: (module, proof) => {
      res.write(`data: ${JSON.stringify({ type: 'testsFailed', data: { module, proof } })}\n\n`);
    },
  };

  // Register handlers
  for (const [event, handler] of Object.entries(handlers)) {
    loopEvents.on(event, handler);
  }

  // Cleanup on close
  req.on('close', () => {
    for (const [event, handler] of Object.entries(handlers)) {
      loopEvents.off(event, handler);
    }
  });
});

export default router;
