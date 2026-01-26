/**
 * Sign-Off API Routes
 *
 * Endpoints for the project sign-off and approval process.
 */

import { Router, Request, Response } from 'express';
import {
  runSignOff,
  formatReportMarkdown,
  getDeploymentReadiness,
  getReport,
  getReports,
  signOffEvents,
} from '../services/signOff/index.js';

const router = Router();

// Run sign-off process
router.post('/run', async (req: Request, res: Response) => {
  try {
    const {
      projectId,
      projectName,
      projectRoot,
      testResults,
      moduleInfo,
      config,
    } = req.body;

    if (!projectId || !projectName || !projectRoot || !testResults || !moduleInfo) {
      res.status(400).json({
        error: 'Missing required fields: projectId, projectName, projectRoot, testResults, moduleInfo',
      });
      return;
    }

    const report = await runSignOff(
      projectId,
      projectName,
      projectRoot,
      testResults,
      moduleInfo,
      config || {}
    );
    res.json(report);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to run sign-off' });
  }
});

// Get all reports for a project
router.get('/reports', (req: Request, res: Response) => {
  const { projectId } = req.query;

  if (!projectId || typeof projectId !== 'string') {
    res.status(400).json({ error: 'Missing required query parameter: projectId' });
    return;
  }

  res.json(getReports(projectId));
});

// Get specific report
router.get('/reports/:reportId', (req: Request, res: Response) => {
  const report = getReport(req.params.reportId);

  if (!report) {
    res.status(404).json({ error: 'Report not found' });
    return;
  }

  res.json(report);
});

// Get report as markdown
router.get('/reports/:reportId/markdown', (req: Request, res: Response) => {
  const report = getReport(req.params.reportId);

  if (!report) {
    res.status(404).json({ error: 'Report not found' });
    return;
  }

  res.type('text/markdown').send(formatReportMarkdown(report));
});

// Get deployment readiness for a report
router.get('/reports/:reportId/readiness', (req: Request, res: Response) => {
  const report = getReport(req.params.reportId);

  if (!report) {
    res.status(404).json({ error: 'Report not found' });
    return;
  }

  res.json(getDeploymentReadiness(report));
});

// SSE for real-time events
router.get('/events', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const events = ['signOffStarted', 'signOffCompleted'];

  const listeners: Array<{ event: string; handler: (...args: any[]) => void }> = [];

  for (const event of events) {
    const handler = (...args: any[]) => {
      res.write(`event: ${event}\n`);
      res.write(`data: ${JSON.stringify(args)}\n\n`);
    };
    signOffEvents.on(event, handler);
    listeners.push({ event, handler });
  }

  req.on('close', () => {
    for (const { event, handler } of listeners) {
      signOffEvents.off(event, handler);
    }
  });
});

export default router;
