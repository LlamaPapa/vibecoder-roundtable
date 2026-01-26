/**
 * Pipeline Runner API Routes
 *
 * Endpoints to run and monitor the debugging pipeline.
 */

import { Router, Request, Response } from 'express';
import {
  runPipeline,
  stopPipeline,
  getState,
  getRun,
  getHistory,
  pipelineEvents,
} from '../services/pipelineRunner/index.js';

const router = Router();

// Get pipeline state
router.get('/state', (req: Request, res: Response) => {
  res.json(getState());
});

// Get run history
router.get('/history', (req: Request, res: Response) => {
  res.json(getHistory());
});

// Get specific run
router.get('/runs/:runId', (req: Request, res: Response) => {
  const run = getRun(req.params.runId);
  if (!run) {
    res.status(404).json({ error: 'Run not found' });
    return;
  }
  res.json(run);
});

// Start a pipeline run
router.post('/run', async (req: Request, res: Response) => {
  const state = getState();
  if (state.isRunning) {
    res.status(409).json({ error: 'Pipeline is already running', currentRun: state.currentRun });
    return;
  }

  const {
    projectRoot,
    projectId,
    buildCommand,
    testCommand,
    maxFixAttempts,
    autoFix,
    runTests,
    useClaudeCode,
    timeout,
  } = req.body;

  if (!projectRoot) {
    res.status(400).json({ error: 'projectRoot is required' });
    return;
  }

  // Start pipeline in background
  const run = runPipeline({
    projectRoot,
    projectId: projectId || projectRoot.split('/').pop() || 'unknown',
    buildCommand,
    testCommand,
    maxFixAttempts: maxFixAttempts ?? 3,
    autoFix: autoFix ?? true,
    runTests: runTests ?? true,
    useClaudeCode: useClaudeCode ?? true,
    timeout: timeout ?? 300000,
  });

  // Return immediately with run info
  res.json({
    message: 'Pipeline started',
    runId: (await run).id,
    status: 'running',
  });
});

// Stop current run
router.post('/stop', (req: Request, res: Response) => {
  const stopped = stopPipeline();
  if (!stopped) {
    res.status(404).json({ error: 'No pipeline running' });
    return;
  }
  res.json({ success: true, message: 'Pipeline stopped' });
});

// SSE endpoint for real-time updates
router.get('/events', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const sendEvent = (event: string, data: any) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  // Send current state
  sendEvent('state', getState());

  // Listen for events
  const onStart = (run: any) => sendEvent('start', run);
  const onStage = (data: any) => sendEvent('stage', data);
  const onLog = (data: any) => sendEvent('log', data);
  const onUpdate = (run: any) => sendEvent('update', run);
  const onComplete = (run: any) => sendEvent('complete', run);

  pipelineEvents.on('start', onStart);
  pipelineEvents.on('stage', onStage);
  pipelineEvents.on('log', onLog);
  pipelineEvents.on('update', onUpdate);
  pipelineEvents.on('complete', onComplete);

  // Cleanup on close
  req.on('close', () => {
    pipelineEvents.off('start', onStart);
    pipelineEvents.off('stage', onStage);
    pipelineEvents.off('log', onLog);
    pipelineEvents.off('update', onUpdate);
    pipelineEvents.off('complete', onComplete);
  });
});

// Quick run endpoint - minimal config
router.post('/quick-run', async (req: Request, res: Response) => {
  const state = getState();
  if (state.isRunning) {
    res.status(409).json({ error: 'Pipeline is already running' });
    return;
  }

  const { projectRoot } = req.body;

  if (!projectRoot) {
    res.status(400).json({ error: 'projectRoot is required' });
    return;
  }

  // Detect project type and set appropriate commands
  const fs = await import('fs');
  const path = await import('path');

  let buildCommand = 'npm run build';
  let testCommand = 'npm test';

  // Check for common project files
  const packageJsonPath = path.join(projectRoot, 'package.json');
  if (fs.existsSync(packageJsonPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(packageJsonPath, 'utf-8'));
      if (pkg.scripts?.build) buildCommand = 'npm run build';
      if (pkg.scripts?.test) testCommand = 'npm test';
      if (pkg.scripts?.['test:unit']) testCommand = 'npm run test:unit';
    } catch {}
  }

  const run = runPipeline({
    projectRoot,
    projectId: projectRoot.split('/').pop() || 'unknown',
    buildCommand,
    testCommand,
    maxFixAttempts: 3,
    autoFix: true,
    runTests: true,
    useClaudeCode: true,
    timeout: 300000,
  });

  res.json({
    message: 'Pipeline started',
    runId: (await run).id,
    config: { buildCommand, testCommand },
  });
});

export default router;
