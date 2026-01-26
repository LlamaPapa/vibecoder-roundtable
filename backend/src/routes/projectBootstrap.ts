/**
 * Project Bootstrapper API Routes
 *
 * Endpoints for analyzing and bootstrapping projects.
 */

import { Router, Request, Response } from 'express';
import {
  analyzeProject,
  bootstrapProject,
  getAnalysis,
  getAllAnalyses,
  bootstrapEvents,
} from '../services/projectBootstrap/index.js';

const router = Router();

// Analyze a project
router.post('/analyze', async (req: Request, res: Response) => {
  try {
    const { projectRoot } = req.body;

    if (!projectRoot) {
      res.status(400).json({ error: 'Missing required field: projectRoot' });
      return;
    }

    const analysis = await analyzeProject(projectRoot);
    res.json(analysis);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Analysis failed' });
  }
});

// Bootstrap a project
router.post('/bootstrap', async (req: Request, res: Response) => {
  try {
    const { projectRoot, config } = req.body;

    if (!projectRoot) {
      res.status(400).json({ error: 'Missing required field: projectRoot' });
      return;
    }

    const result = await bootstrapProject(projectRoot, config || {});
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Bootstrap failed' });
  }
});

// Get all analyses
router.get('/analyses', (req: Request, res: Response) => {
  res.json(getAllAnalyses());
});

// Get specific analysis
router.get('/analyses/:analysisId', (req: Request, res: Response) => {
  const analysis = getAnalysis(req.params.analysisId);
  if (!analysis) {
    res.status(404).json({ error: 'Analysis not found' });
    return;
  }
  res.json(analysis);
});

// SSE for real-time events
router.get('/events', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const events = ['analysisStarted', 'analysisComplete', 'bootstrapStarted', 'bootstrapComplete'];

  const listeners: Array<{ event: string; handler: (...args: any[]) => void }> = [];

  for (const event of events) {
    const handler = (...args: any[]) => {
      res.write(`event: ${event}\n`);
      res.write(`data: ${JSON.stringify(args)}\n\n`);
    };
    bootstrapEvents.on(event, handler);
    listeners.push({ event, handler });
  }

  req.on('close', () => {
    for (const { event, handler } of listeners) {
      bootstrapEvents.off(event, handler);
    }
  });
});

export default router;
