/**
 * Multi-Project Orchestrator API Routes
 *
 * Endpoints for managing the debugging pipeline orchestrator.
 */

import { Router, Request, Response } from 'express';
import {
  configure,
  getState,
  registerProject,
  getProject,
  getAllProjects,
  removeProject,
  queueWork,
  start,
  stop,
  pause,
  resume,
  reportTestResults,
  completeProject,
  failProject,
  getWork,
  cancelWork,
  clearQueue,
  orchestratorEvents,
} from '../services/orchestrator/index.js';

const router = Router();

// Get orchestrator state
router.get('/state', (req: Request, res: Response) => {
  res.json(getState());
});

// Configure orchestrator
router.post('/configure', (req: Request, res: Response) => {
  try {
    configure(req.body);
    res.json({ success: true, config: req.body });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to configure' });
  }
});

// Start orchestrator
router.post('/start', (req: Request, res: Response) => {
  start();
  res.json({ success: true, state: getState() });
});

// Stop orchestrator
router.post('/stop', async (req: Request, res: Response) => {
  await stop();
  res.json({ success: true, state: getState() });
});

// Pause orchestrator
router.post('/pause', (req: Request, res: Response) => {
  pause();
  res.json({ success: true, state: getState() });
});

// Resume orchestrator
router.post('/resume', (req: Request, res: Response) => {
  resume();
  res.json({ success: true, state: getState() });
});

// Get all projects
router.get('/projects', (req: Request, res: Response) => {
  res.json(getAllProjects());
});

// Register a project
router.post('/projects', async (req: Request, res: Response) => {
  try {
    const { name, projectRoot, config } = req.body;

    if (!name || !projectRoot) {
      res.status(400).json({ error: 'Missing required fields: name, projectRoot' });
      return;
    }

    const project = await registerProject(name, projectRoot, config || {});
    res.json(project);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to register project' });
  }
});

// Get specific project
router.get('/projects/:projectId', (req: Request, res: Response) => {
  const project = getProject(req.params.projectId);
  if (!project) {
    res.status(404).json({ error: 'Project not found' });
    return;
  }
  res.json(project);
});

// Remove a project
router.delete('/projects/:projectId', async (req: Request, res: Response) => {
  try {
    const success = await removeProject(req.params.projectId);
    res.json({ success });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to remove project' });
  }
});

// Queue work for a project
router.post('/projects/:projectId/work', (req: Request, res: Response) => {
  try {
    const { type, data, priority } = req.body;

    if (!type) {
      res.status(400).json({ error: 'Missing required field: type' });
      return;
    }

    const work = queueWork(req.params.projectId, type, data || {}, priority);
    res.json(work);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to queue work' });
  }
});

// Report test results
router.post('/projects/:projectId/test-results', (req: Request, res: Response) => {
  try {
    const { passed, failed, failures } = req.body;
    reportTestResults(req.params.projectId, passed || 0, failed || 0, failures);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to report results' });
  }
});

// Complete a project
router.post('/projects/:projectId/complete', (req: Request, res: Response) => {
  completeProject(req.params.projectId);
  res.json({ success: true });
});

// Fail a project
router.post('/projects/:projectId/fail', (req: Request, res: Response) => {
  const { error } = req.body;
  failProject(req.params.projectId, error || 'Unknown error');
  res.json({ success: true });
});

// Get work item
router.get('/work/:workId', (req: Request, res: Response) => {
  const work = getWork(req.params.workId);
  if (!work) {
    res.status(404).json({ error: 'Work not found' });
    return;
  }
  res.json(work);
});

// Cancel work item
router.delete('/work/:workId', (req: Request, res: Response) => {
  const success = cancelWork(req.params.workId);
  res.json({ success });
});

// Clear work queue
router.post('/queue/clear', (req: Request, res: Response) => {
  const count = clearQueue();
  res.json({ success: true, clearedCount: count });
});

// SSE for real-time events
router.get('/events', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const events = [
    'configured', 'orchestratorStarted', 'orchestratorStopped', 'orchestratorPaused', 'orchestratorResumed',
    'projectRegistered', 'projectUpdated', 'projectRemoved', 'projectPaused', 'projectCompleted', 'projectFailed',
    'workQueued', 'workStarted', 'workCompleted', 'workCancelled', 'queueCleared',
    'testsRequested', 'uiTestsRequested', 'integrationTestsRequested', 'signOffRequested',
    'testResultsReceived',
  ];

  const listeners: Array<{ event: string; handler: (...args: any[]) => void }> = [];

  for (const event of events) {
    const handler = (...args: any[]) => {
      res.write(`event: ${event}\n`);
      res.write(`data: ${JSON.stringify(args)}\n\n`);
    };
    orchestratorEvents.on(event, handler);
    listeners.push({ event, handler });
  }

  req.on('close', () => {
    for (const { event, handler } of listeners) {
      orchestratorEvents.off(event, handler);
    }
  });
});

export default router;
