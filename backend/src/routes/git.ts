/**
 * Git Routes
 *
 * API for git operations during checkpoint execution:
 * - GET /api/git/status - Get git status
 * - POST /api/git/init-session - Create feature branch
 * - POST /api/git/commit - Commit phase changes
 * - POST /api/git/create-pr - Create pull request
 * - POST /api/git/abort - Abort and return to original branch
 * - GET /api/git/session - Get current session
 */

import { Router, Request, Response } from 'express';
import { gitService } from '../services/gitService.js';

const router = Router();

/**
 * Get git status for a project
 */
router.get('/status', async (req: Request, res: Response) => {
  const projectRoot = req.query.projectRoot as string;

  if (!projectRoot) {
    res.status(400).json({ error: 'projectRoot is required' });
    return;
  }

  try {
    const status = await gitService.getStatus(projectRoot);
    res.json(status);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: `Failed to get git status: ${message}` });
  }
});

/**
 * Initialize git session - create feature branch
 */
router.post('/init-session', async (req: Request, res: Response) => {
  const { projectRoot, planTitle, sessionId } = req.body as {
    projectRoot: string;
    planTitle: string;
    sessionId: string;
  };

  if (!projectRoot) {
    res.status(400).json({ error: 'projectRoot is required' });
    return;
  }

  if (!planTitle) {
    res.status(400).json({ error: 'planTitle is required' });
    return;
  }

  if (!sessionId) {
    res.status(400).json({ error: 'sessionId is required' });
    return;
  }

  try {
    const session = await gitService.initSession(projectRoot, planTitle, sessionId);
    res.json({
      success: true,
      session: {
        sessionId: session.sessionId,
        originalBranch: session.originalBranch,
        featureBranch: session.featureBranch,
        status: session.status,
        createdAt: session.createdAt,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: `Failed to initialize git session: ${message}` });
  }
});

/**
 * Commit changes for a phase
 */
router.post('/commit', async (req: Request, res: Response) => {
  const { projectRoot, phaseNumber, phaseTitle, phaseContent } = req.body as {
    projectRoot: string;
    phaseNumber: number;
    phaseTitle: string;
    phaseContent?: string;
  };

  if (!projectRoot) {
    res.status(400).json({ error: 'projectRoot is required' });
    return;
  }

  if (phaseNumber === undefined) {
    res.status(400).json({ error: 'phaseNumber is required' });
    return;
  }

  if (!phaseTitle) {
    res.status(400).json({ error: 'phaseTitle is required' });
    return;
  }

  try {
    const result = await gitService.commitPhase(
      projectRoot,
      phaseNumber,
      phaseTitle,
      phaseContent
    );

    if (result.success) {
      res.json({
        success: true,
        hash: result.hash,
        message: result.message,
      });
    } else {
      res.status(500).json({ error: result.error });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: `Failed to commit: ${message}` });
  }
});

/**
 * Create pull request
 */
router.post('/create-pr', async (req: Request, res: Response) => {
  const { projectRoot, planTitle, planSummary, baseBranch } = req.body as {
    projectRoot: string;
    planTitle: string;
    planSummary: string;
    baseBranch?: string;
  };

  if (!projectRoot) {
    res.status(400).json({ error: 'projectRoot is required' });
    return;
  }

  if (!planTitle) {
    res.status(400).json({ error: 'planTitle is required' });
    return;
  }

  if (!planSummary) {
    res.status(400).json({ error: 'planSummary is required' });
    return;
  }

  try {
    const result = await gitService.createPR(
      projectRoot,
      planTitle,
      planSummary,
      baseBranch
    );

    if (result.success) {
      res.json({
        success: true,
        url: result.url,
        number: result.number,
      });
    } else {
      res.status(500).json({ error: result.error });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: `Failed to create PR: ${message}` });
  }
});

/**
 * Abort session - return to original branch
 */
router.post('/abort', async (req: Request, res: Response) => {
  const { projectRoot } = req.body as { projectRoot: string };

  if (!projectRoot) {
    res.status(400).json({ error: 'projectRoot is required' });
    return;
  }

  try {
    const result = await gitService.abortSession(projectRoot);

    if (result.success) {
      res.json({
        success: true,
        branch: result.branch,
        message: `Returned to branch: ${result.branch}`,
      });
    } else {
      res.status(500).json({ error: result.error });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: `Failed to abort: ${message}` });
  }
});

/**
 * Get current git session
 */
router.get('/session', (req: Request, res: Response) => {
  const session = gitService.getSession();

  if (!session) {
    res.json({ active: false, session: null });
    return;
  }

  res.json({
    active: session.status === 'active',
    session: {
      sessionId: session.sessionId,
      projectRoot: session.projectRoot,
      originalBranch: session.originalBranch,
      featureBranch: session.featureBranch,
      commits: session.commits,
      status: session.status,
      createdAt: session.createdAt,
    },
  });
});

/**
 * Clear git session (without aborting)
 */
router.post('/clear-session', (req: Request, res: Response) => {
  gitService.clearSession();
  res.json({ success: true, message: 'Session cleared' });
});

export default router;
