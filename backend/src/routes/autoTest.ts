/**
 * Auto Test Routes
 *
 * API endpoints for automated UI testing.
 */

import { Router, Request, Response } from 'express';
import {
  getAutoTestState,
  checkReadiness,
  testModule,
  runSmokeTest,
  runCustomScenario,
  quickVerify,
  getReports,
  getRecentResults,
  clearHistory,
  autoTestEvents,
  generateTestScenario,
} from '../services/autoTest/index.js';
import { generateTestSpec, generateSpecFromPlan, saveSpec } from '../services/autoTest/testSpecGenerator.js';

const router = Router();

/**
 * Get system readiness
 */
router.get('/status', async (req: Request, res: Response) => {
  try {
    const readiness = await checkReadiness();
    const state = getAutoTestState();

    res.json({
      ...readiness,
      state: {
        isRunning: state.isRunning,
        currentScenario: state.currentScenario?.name || null,
      },
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to get status' });
  }
});

/**
 * Get current state
 */
router.get('/state', (req: Request, res: Response) => {
  try {
    const state = getAutoTestState();
    res.json(state);
  } catch (error) {
    res.status(500).json({ error: 'Failed to get state' });
  }
});

/**
 * Test a module
 */
router.post('/test-module', async (req: Request, res: Response) => {
  try {
    const {
      moduleId,
      moduleName,
      moduleDescription,
      filesCreated,
      projectRoot,
      baseUrl,
      codebaseContext,
    } = req.body;

    if (!moduleName || !projectRoot || !baseUrl) {
      return res.status(400).json({
        error: 'moduleName, projectRoot, and baseUrl are required',
      });
    }

    const report = await testModule(
      moduleId || 'manual',
      moduleName,
      moduleDescription || moduleName,
      filesCreated || [],
      projectRoot,
      baseUrl,
      codebaseContext
    );

    res.json({ report });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: message });
  }
});

/**
 * Run smoke test
 */
router.post('/smoke-test', async (req: Request, res: Response) => {
  try {
    const { projectRoot, baseUrl, pages } = req.body;

    if (!projectRoot || !baseUrl) {
      return res.status(400).json({
        error: 'projectRoot and baseUrl are required',
      });
    }

    const report = await runSmokeTest(projectRoot, baseUrl, pages || ['/']);
    res.json({ report });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: message });
  }
});

/**
 * Run custom scenario
 */
router.post('/run-scenario', async (req: Request, res: Response) => {
  try {
    const { scenario, projectRoot, config } = req.body;

    if (!scenario || !projectRoot) {
      return res.status(400).json({
        error: 'scenario and projectRoot are required',
      });
    }

    const report = await runCustomScenario(scenario, projectRoot, config);
    res.json({ report });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: message });
  }
});

/**
 * Quick visual check
 */
router.post('/quick-verify', async (req: Request, res: Response) => {
  try {
    const { baseUrl, projectRoot } = req.body;

    if (!baseUrl || !projectRoot) {
      return res.status(400).json({
        error: 'baseUrl and projectRoot are required',
      });
    }

    const result = await quickVerify(baseUrl, projectRoot);
    res.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: message });
  }
});

/**
 * Generate a test scenario (without running it)
 */
router.post('/generate-scenario', async (req: Request, res: Response) => {
  try {
    const {
      moduleName,
      moduleDescription,
      filesCreated,
      codebaseContext,
      baseUrl,
    } = req.body;

    if (!moduleName || !baseUrl) {
      return res.status(400).json({
        error: 'moduleName and baseUrl are required',
      });
    }

    const scenario = await generateTestScenario({
      moduleName,
      moduleDescription: moduleDescription || moduleName,
      filesCreated: filesCreated || [],
      codebaseContext: codebaseContext || '',
      baseUrl,
    });

    res.json({ scenario });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: message });
  }
});

/**
 * Generate a UITestSpec for ui-debugger
 *
 * Called after code generation to create a test spec file.
 */
router.post('/generate-spec', async (req: Request, res: Response) => {
  try {
    const {
      brief,
      mustHave,
      mustNot,
      doneLooksLike,
      filesCreated,
      filesModified,
      baseUrl,
      outputPath,
    } = req.body;

    if (!baseUrl) {
      return res.status(400).json({ error: 'baseUrl is required' });
    }

    const spec = await generateTestSpec({
      brief: brief || 'Feature implementation',
      mustHave: mustHave || [],
      mustNot: mustNot || [],
      doneLooksLike: doneLooksLike || 'Feature works correctly',
      filesCreated: filesCreated || [],
      filesModified: filesModified || [],
      baseUrl,
    });

    // Save to file if outputPath provided
    if (outputPath) {
      saveSpec(spec, outputPath);
    }

    res.json({ spec, saved: !!outputPath });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: message });
  }
});

/**
 * Generate spec from current intent session
 */
router.post('/generate-spec-from-intent', async (req: Request, res: Response) => {
  try {
    const { projectRoot, baseUrl, outputPath } = req.body;

    if (!projectRoot || !baseUrl) {
      return res.status(400).json({ error: 'projectRoot and baseUrl are required' });
    }

    // Get the current intent/plan from session
    const { getIntentSession } = await import('../services/intentSession.js');
    const sessionId = req.headers['x-session-id'] as string;
    const session = getIntentSession(sessionId);

    if (!session || !session.intentText) {
      return res.status(404).json({ error: 'No intent found for session' });
    }

    const spec = await generateSpecFromPlan({
      brief: session.intentText,
      intentText: session.intentText,
      mustHave: session.intentSchema?.mustHave,
      mustNot: session.intentSchema?.mustNot,
      doneLooksLike: session.intentSchema?.doneLooksLike,
    }, baseUrl);

    // Save to file if outputPath provided
    if (outputPath) {
      saveSpec(spec, outputPath);
    }

    res.json({ spec, saved: !!outputPath });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: message });
  }
});

/**
 * Get all reports
 */
router.get('/reports', async (req: Request, res: Response) => {
  try {
    const { projectRoot } = req.query;

    if (!projectRoot || typeof projectRoot !== 'string') {
      return res.status(400).json({ error: 'projectRoot query param required' });
    }

    const reports = await getReports(projectRoot);
    res.json({ reports });
  } catch (error) {
    res.status(500).json({ error: 'Failed to get reports' });
  }
});

/**
 * Get recent results
 */
router.get('/recent', (req: Request, res: Response) => {
  try {
    const results = getRecentResults();
    res.json({ results });
  } catch (error) {
    res.status(500).json({ error: 'Failed to get recent results' });
  }
});

/**
 * Clear history
 */
router.post('/clear-history', (req: Request, res: Response) => {
  try {
    clearHistory();
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed to clear history' });
  }
});

/**
 * SSE for real-time updates
 */
router.get('/events', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  // Send initial state
  const state = getAutoTestState();
  res.write(`data: ${JSON.stringify({ type: 'state', data: state })}\n\n`);

  const handlers: Record<string, (...args: unknown[]) => void> = {
    testStarted: (data) => {
      res.write(`data: ${JSON.stringify({ type: 'testStarted', data })}\n\n`);
    },
    phaseChanged: (phase) => {
      res.write(`data: ${JSON.stringify({ type: 'phaseChanged', data: phase })}\n\n`);
    },
    scenarioGenerated: (scenario) => {
      res.write(`data: ${JSON.stringify({ type: 'scenarioGenerated', data: scenario })}\n\n`);
    },
    scenarioCompleted: (result) => {
      res.write(`data: ${JSON.stringify({ type: 'scenarioCompleted', data: result })}\n\n`);
    },
    hypothesesGenerated: (hypotheses) => {
      res.write(`data: ${JSON.stringify({ type: 'hypothesesGenerated', data: hypotheses })}\n\n`);
    },
    testCompleted: (report) => {
      res.write(`data: ${JSON.stringify({ type: 'testCompleted', data: report })}\n\n`);
    },
  };

  for (const [event, handler] of Object.entries(handlers)) {
    autoTestEvents.on(event, handler);
  }

  req.on('close', () => {
    for (const [event, handler] of Object.entries(handlers)) {
      autoTestEvents.off(event, handler);
    }
  });
});

export default router;
