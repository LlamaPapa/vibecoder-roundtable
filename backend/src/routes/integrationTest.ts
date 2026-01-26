/**
 * Integration Test API Routes
 *
 * Endpoints for running E2E integration tests.
 */

import { Router, Request, Response } from 'express';
import {
  generateJourneys,
  createSuite,
  runSuite,
  getResults,
  getResult,
  formatResultMarkdown,
  integrationTestEvents,
} from '../services/integrationTest/index.js';

const router = Router();

// Generate user journeys for a project
router.post('/journeys', async (req: Request, res: Response) => {
  try {
    const { projectId, projectDescription, modules, pages } = req.body;

    if (!projectId || !projectDescription || !modules || !pages) {
      res.status(400).json({
        error: 'Missing required fields: projectId, projectDescription, modules, pages',
      });
      return;
    }

    const journeys = await generateJourneys(projectId, projectDescription, modules, pages);
    res.json(journeys);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to generate journeys' });
  }
});

// Create a test suite
router.post('/suites', async (req: Request, res: Response) => {
  try {
    const { projectId, journeys } = req.body;

    if (!projectId || !journeys) {
      res.status(400).json({ error: 'Missing required fields: projectId, journeys' });
      return;
    }

    const suite = await createSuite(projectId, journeys);
    res.json(suite);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to create suite' });
  }
});

// Run a test suite
router.post('/suites/:suiteId/run', async (req: Request, res: Response) => {
  try {
    const { suiteId } = req.params;
    const { projectRoot, config } = req.body;

    if (!projectRoot) {
      res.status(400).json({ error: 'Missing required field: projectRoot' });
      return;
    }

    const result = await runSuite(suiteId, projectRoot, config || {});
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to run suite' });
  }
});

// Get all results for a project
router.get('/results', (req: Request, res: Response) => {
  const { projectId } = req.query;

  if (!projectId || typeof projectId !== 'string') {
    res.status(400).json({ error: 'Missing required query parameter: projectId' });
    return;
  }

  res.json(getResults(projectId));
});

// Get specific result
router.get('/results/:resultId', (req: Request, res: Response) => {
  const result = getResult(req.params.resultId);

  if (!result) {
    res.status(404).json({ error: 'Result not found' });
    return;
  }

  res.json(result);
});

// Get result as markdown
router.get('/results/:resultId/markdown', (req: Request, res: Response) => {
  const result = getResult(req.params.resultId);

  if (!result) {
    res.status(404).json({ error: 'Result not found' });
    return;
  }

  res.type('text/markdown').send(formatResultMarkdown(result));
});

// SSE for real-time events
router.get('/events', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const events = [
    'suiteCreated', 'suiteStarted', 'suiteCompleted',
    'journeyStarted', 'journeyCompleted',
  ];

  const listeners: Array<{ event: string; handler: (...args: any[]) => void }> = [];

  for (const event of events) {
    const handler = (...args: any[]) => {
      res.write(`event: ${event}\n`);
      res.write(`data: ${JSON.stringify(args)}\n\n`);
    };
    integrationTestEvents.on(event, handler);
    listeners.push({ event, handler });
  }

  req.on('close', () => {
    for (const { event, handler } of listeners) {
      integrationTestEvents.off(event, handler);
    }
  });
});

export default router;
