/**
 * Execution Monitor Routes
 *
 * API endpoints for controlling the drift detection monitor:
 * - POST /start - Start monitoring with a plan
 * - POST /stop - Stop monitoring and get final report
 * - GET /status - Get current session status
 * - GET /drift - Get drift events
 * - POST /pause - Pause monitoring
 * - POST /resume - Resume monitoring
 */

import { Router, Request, Response } from 'express';
import {
  executionMonitor,
  formatDriftReport,
  MonitorConfig,
  DriftEvent,
} from '../services/executionMonitor.js';
import { analyzeCodebase } from '../services/codebaseAnalyzer.js';

const router = Router();

/**
 * Start monitoring a project
 *
 * Body:
 * - projectRoot: string (required)
 * - planText: string (required)
 * - strictMode?: boolean (default: false) - block on critical drift
 * - ignorePaths?: string[] - additional paths to ignore
 */
router.post('/start', async (req: Request, res: Response) => {
  const { projectRoot, planText, strictMode, ignorePaths } = req.body as {
    projectRoot: string;
    planText: string;
    strictMode?: boolean;
    ignorePaths?: string[];
  };

  if (!projectRoot) {
    res.status(400).json({ error: 'projectRoot is required' });
    return;
  }

  if (!planText) {
    res.status(400).json({ error: 'planText is required' });
    return;
  }

  try {
    // First, analyze the codebase
    const codebaseAnalysis = await analyzeCodebase(projectRoot);

    // Configure and start the monitor
    const config: MonitorConfig = {
      projectRoot,
      planText,
      codebaseAnalysis,
      strictMode: strictMode ?? false,
      ignorePaths,
    };

    const session = await executionMonitor.start(config);

    res.json({
      success: true,
      message: 'Monitoring started',
      session: {
        sessionId: session.sessionId,
        projectRoot: session.projectRoot,
        startedAt: session.startedAt,
        status: session.status,
      },
      codebaseAnalysis: {
        fileCount: codebaseAnalysis.fileCount,
        techStack: codebaseAnalysis.techStack,
        namingPatterns: codebaseAnalysis.namingPatterns,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: `Failed to start monitor: ${message}` });
  }
});

/**
 * Stop monitoring and get final report
 */
router.post('/stop', (req: Request, res: Response) => {
  const session = executionMonitor.stop();

  if (!session) {
    res.status(400).json({ error: 'No active monitoring session' });
    return;
  }

  const report = formatDriftReport(session);
  const summary = executionMonitor.getDriftSummary();

  res.json({
    success: true,
    message: 'Monitoring stopped',
    session: {
      sessionId: session.sessionId,
      startedAt: session.startedAt,
      status: session.status,
      filesCreated: session.filesCreated,
      filesModified: session.filesModified,
      filesDeleted: session.filesDeleted,
    },
    driftEvents: session.driftEvents,
    summary,
    report,
  });
});

/**
 * Get current monitoring status
 */
router.get('/status', (req: Request, res: Response) => {
  const session = executionMonitor.getSession();

  if (!session) {
    res.json({
      active: false,
      message: 'No monitoring session',
    });
    return;
  }

  const summary = executionMonitor.getDriftSummary();

  res.json({
    active: session.status === 'active',
    session: {
      sessionId: session.sessionId,
      projectRoot: session.projectRoot,
      startedAt: session.startedAt,
      status: session.status,
      filesCreated: session.filesCreated.length,
      filesModified: session.filesModified.length,
      filesDeleted: session.filesDeleted.length,
      driftCount: session.driftEvents.length,
    },
    summary,
  });
});

/**
 * Get all drift events
 */
router.get('/drift', (req: Request, res: Response) => {
  const session = executionMonitor.getSession();

  if (!session) {
    res.status(400).json({ error: 'No monitoring session' });
    return;
  }

  const { severity, type } = req.query as {
    severity?: string;
    type?: string;
  };

  let events = session.driftEvents;

  // Filter by severity if specified
  if (severity) {
    events = events.filter(e => e.severity === severity);
  }

  // Filter by type if specified
  if (type) {
    events = events.filter(e => e.type === type);
  }

  res.json({
    total: events.length,
    events,
  });
});

/**
 * Pause monitoring
 */
router.post('/pause', (req: Request, res: Response) => {
  executionMonitor.pause();
  const session = executionMonitor.getSession();

  res.json({
    success: true,
    message: 'Monitoring paused',
    status: session?.status || 'unknown',
  });
});

/**
 * Resume monitoring
 */
router.post('/resume', async (req: Request, res: Response) => {
  try {
    await executionMonitor.resume();
    const session = executionMonitor.getSession();

    res.json({
      success: true,
      message: 'Monitoring resumed',
      status: session?.status || 'unknown',
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: `Failed to resume: ${message}` });
  }
});

/**
 * Get formatted drift report
 */
router.get('/report', (req: Request, res: Response) => {
  const session = executionMonitor.getSession();

  if (!session) {
    res.status(400).json({ error: 'No monitoring session' });
    return;
  }

  const report = formatDriftReport(session);

  res.json({
    sessionId: session.sessionId,
    status: session.status,
    report,
  });
});

/**
 * Check a specific file against the plan (manual check)
 */
router.post('/check-file', async (req: Request, res: Response) => {
  const { filePath, projectRoot } = req.body as {
    filePath: string;
    projectRoot: string;
  };

  if (!filePath || !projectRoot) {
    res.status(400).json({ error: 'filePath and projectRoot are required' });
    return;
  }

  // Get current session or create temporary analysis
  const session = executionMonitor.getSession();

  if (!session) {
    res.status(400).json({
      error: 'No active monitoring session. Start monitoring first.',
    });
    return;
  }

  // Check if file has any drift events
  const fileEvents = session.driftEvents.filter(e =>
    e.filePath === filePath || e.filePath.endsWith(filePath)
  );

  res.json({
    filePath,
    hasIssues: fileEvents.length > 0,
    issues: fileEvents,
  });
});

export default router;
