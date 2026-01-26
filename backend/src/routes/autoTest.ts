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
  verify,
  isVerifyRunning,
  getCurrentModule,
  verifyLoopEvents,
  findLatestRoundtable,
  extractInsights,
  getProjectInsights,
  getGateState,
  getProjectGates,
  canProceed,
  initGate,
  verifyAndGate,
  overrideGate,
  resetGate,
  getGateSummary,
  gateEvents,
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
    const sessionId = (req.headers['x-session-id'] as string) || 'default-session';
    const session = getIntentSession(sessionId, projectRoot);

    if (!session || !session.intentText) {
      return res.status(404).json({ error: 'No intent found for session' });
    }

    // Map IntentSchema fields to spec format
    // IntentSchema has: goal, targetUser, keyOutputs, constraints
    const spec = await generateSpecFromPlan({
      brief: session.intentText,
      intentText: session.intentText,
      mustHave: session.intentSchema?.keyOutputs,  // keyOutputs → things that must exist
      mustNot: session.intentSchema?.constraints,  // constraints → things that must not happen
      doneLooksLike: session.intentSchema?.goal,   // goal → success criteria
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
 * VERIFY LOOP - The One Webhook
 *
 * Call this after code implementation to:
 * 1. Generate test spec from plan
 * 2. Run tests
 * 3. Report results
 * 4. Block if failed
 */
router.post('/verify', async (req: Request, res: Response) => {
  try {
    const {
      moduleName,
      moduleDescription,
      filesCreated,
      filesModified,
      plan,
      projectRoot,
      baseUrl,
      options,
    } = req.body;

    if (!moduleName || !projectRoot || !baseUrl) {
      return res.status(400).json({
        error: 'moduleName, projectRoot, and baseUrl are required',
      });
    }

    // Check if already running
    if (isVerifyRunning()) {
      return res.status(409).json({
        error: `Verification already running for ${getCurrentModule()}`,
        blocked: true,
      });
    }

    const result = await verify({
      moduleName,
      moduleDescription,
      filesCreated,
      filesModified,
      plan,
      projectRoot,
      baseUrl,
      options,
    });

    // Return appropriate status code
    const status = result.success ? 200 : result.blocked ? 422 : 200;
    res.status(status).json(result);

  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: message, blocked: false });
  }
});

/**
 * Check verify loop status
 */
router.get('/verify/status', (req: Request, res: Response) => {
  res.json({
    running: isVerifyRunning(),
    currentModule: getCurrentModule(),
  });
});

/**
 * Get agent insights from roundtable reviews
 *
 * Gap 2: Read what architect/skeptic said for test planning
 */
router.get('/agent-insights', async (req: Request, res: Response) => {
  try {
    const { projectRoot, snapshotId } = req.query;

    if (!projectRoot || typeof projectRoot !== 'string') {
      return res.status(400).json({ error: 'projectRoot query param required' });
    }

    // Get insights
    const insights = await getProjectInsights(projectRoot);

    if (!insights) {
      return res.status(404).json({
        error: 'No roundtable artifacts found',
        hint: 'Run roundtable review first',
      });
    }

    // Also return the roundtable artifact info
    const artifact = await findLatestRoundtable(projectRoot);

    res.json({
      insights,
      artifact: artifact ? {
        path: artifact.path,
        snapshotId: artifact.snapshotId,
        timestamp: artifact.timestamp,
        roles: {
          architect: artifact.architect.model,
          implementer: artifact.implementer.model,
          skeptic: artifact.skeptic.model,
        },
      } : null,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: message });
  }
});

/**
 * SSE for verify loop events
 */
router.get('/verify/events', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const handlers: Record<string, (...args: unknown[]) => void> = {
    started: (data) => {
      res.write(`data: ${JSON.stringify({ type: 'started', data })}\n\n`);
    },
    phase: (phase) => {
      res.write(`data: ${JSON.stringify({ type: 'phase', data: phase })}\n\n`);
    },
    'spec-generated': (data) => {
      res.write(`data: ${JSON.stringify({ type: 'spec-generated', data })}\n\n`);
    },
    completed: (result) => {
      res.write(`data: ${JSON.stringify({ type: 'completed', data: result })}\n\n`);
    },
  };

  for (const [event, handler] of Object.entries(handlers)) {
    verifyLoopEvents.on(event, handler);
  }

  req.on('close', () => {
    for (const [event, handler] of Object.entries(handlers)) {
      verifyLoopEvents.off(event, handler);
    }
  });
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

// =============================================================================
// GATE ENDPOINTS - Gap 3: Block until tests pass
// =============================================================================

/**
 * Get gate status for a module
 */
router.get('/gate/:moduleId', (req: Request, res: Response) => {
  try {
    const { moduleId } = req.params;
    const { projectRoot } = req.query;

    if (!projectRoot || typeof projectRoot !== 'string') {
      return res.status(400).json({ error: 'projectRoot query param required' });
    }

    const state = getGateState(projectRoot, moduleId);
    if (!state) {
      return res.status(404).json({ error: 'Gate not found' });
    }

    res.json({
      gate: state,
      canProceed: canProceed(projectRoot, moduleId),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: message });
  }
});

/**
 * Get all gates for a project
 */
router.get('/gates', (req: Request, res: Response) => {
  try {
    const { projectRoot } = req.query;

    if (!projectRoot || typeof projectRoot !== 'string') {
      return res.status(400).json({ error: 'projectRoot query param required' });
    }

    const gates = getProjectGates(projectRoot);
    const summary = getGateSummary(projectRoot);

    res.json({ gates, summary });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: message });
  }
});

/**
 * Initialize a gate for a module
 */
router.post('/gate/init', (req: Request, res: Response) => {
  try {
    const { projectRoot, moduleId, moduleName } = req.body;

    if (!projectRoot || !moduleId || !moduleName) {
      return res.status(400).json({
        error: 'projectRoot, moduleId, and moduleName are required',
      });
    }

    const state = initGate(projectRoot, moduleId, moduleName);
    res.json({ gate: state });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: message });
  }
});

/**
 * Verify and gate a module
 *
 * This is the main endpoint for gating - runs verification and updates gate status.
 */
router.post('/gate/verify', async (req: Request, res: Response) => {
  try {
    const {
      projectRoot,
      moduleId,
      moduleName,
      moduleDescription,
      filesCreated,
      filesModified,
      plan,
      baseUrl,
      config,
    } = req.body;

    if (!projectRoot || !moduleId || !moduleName || !baseUrl) {
      return res.status(400).json({
        error: 'projectRoot, moduleId, moduleName, and baseUrl are required',
      });
    }

    const state = await verifyAndGate(
      projectRoot,
      moduleId,
      moduleName,
      {
        moduleDescription,
        filesCreated,
        filesModified,
        plan,
        baseUrl,
      },
      config
    );

    const canProceedNow = canProceed(projectRoot, moduleId);

    // Return appropriate status code
    const status = canProceedNow ? 200 : 403;
    res.status(status).json({
      gate: state,
      canProceed: canProceedNow,
      message: canProceedNow
        ? 'Gate passed - can proceed to next module'
        : `Gate blocked - ${state.status}`,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: message });
  }
});

/**
 * Override a gate (admin escape hatch)
 */
router.post('/gate/override', (req: Request, res: Response) => {
  try {
    const { projectRoot, moduleId, reason, approvedBy } = req.body;

    if (!projectRoot || !moduleId || !reason) {
      return res.status(400).json({
        error: 'projectRoot, moduleId, and reason are required',
      });
    }

    const state = overrideGate(projectRoot, moduleId, reason, approvedBy || 'manual');
    res.json({
      gate: state,
      canProceed: true,
      message: 'Gate overridden - can proceed',
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: message });
  }
});

/**
 * Reset a gate (for retry)
 */
router.post('/gate/reset', (req: Request, res: Response) => {
  try {
    const { projectRoot, moduleId } = req.body;

    if (!projectRoot || !moduleId) {
      return res.status(400).json({
        error: 'projectRoot and moduleId are required',
      });
    }

    const state = resetGate(projectRoot, moduleId);
    res.json({ gate: state });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: message });
  }
});

/**
 * SSE for gate events
 */
router.get('/gate/events', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const handlers: Record<string, (...args: unknown[]) => void> = {
    gateInitialized: (state) => {
      res.write(`data: ${JSON.stringify({ type: 'initialized', data: state })}\n\n`);
    },
    gateVerifying: (state) => {
      res.write(`data: ${JSON.stringify({ type: 'verifying', data: state })}\n\n`);
    },
    gatePassed: (state) => {
      res.write(`data: ${JSON.stringify({ type: 'passed', data: state })}\n\n`);
    },
    gateFailed: (state) => {
      res.write(`data: ${JSON.stringify({ type: 'failed', data: state })}\n\n`);
    },
    gateBlocked: (state) => {
      res.write(`data: ${JSON.stringify({ type: 'blocked', data: state })}\n\n`);
    },
    gateOverridden: (state) => {
      res.write(`data: ${JSON.stringify({ type: 'overridden', data: state })}\n\n`);
    },
    gateReset: (state) => {
      res.write(`data: ${JSON.stringify({ type: 'reset', data: state })}\n\n`);
    },
    gateError: (state, error) => {
      res.write(`data: ${JSON.stringify({ type: 'error', data: { state, error } })}\n\n`);
    },
  };

  for (const [event, handler] of Object.entries(handlers)) {
    gateEvents.on(event, handler);
  }

  req.on('close', () => {
    for (const [event, handler] of Object.entries(handlers)) {
      gateEvents.off(event, handler);
    }
  });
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

// =============================================================================
// DOCUMENTATION ENDPOINTS - Read docs, create implementation reports
// =============================================================================

/**
 * Read all documentation from a project
 */
router.get('/docs', async (req: Request, res: Response) => {
  try {
    const { projectRoot } = req.query;

    if (!projectRoot || typeof projectRoot !== 'string') {
      return res.status(400).json({ error: 'projectRoot query param required' });
    }

    const { readProjectDocs } = await import('../services/autoTest/docReader.js');
    const docs = await readProjectDocs(projectRoot);

    res.json(docs);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: message });
  }
});

/**
 * Create implementation report with test plan
 *
 * This is the main endpoint for the doc reader + creator workflow.
 * Returns: what was implemented + what to test
 */
router.post('/implementation-report', async (req: Request, res: Response) => {
  try {
    const { projectRoot, filesCreated, filesModified, plan, baseUrl, outputPath } = req.body;

    if (!projectRoot) {
      return res.status(400).json({ error: 'projectRoot is required' });
    }

    const { createImplementationReport, saveReport } = await import('../services/autoTest/docCreator.js');

    const report = await createImplementationReport({
      projectRoot,
      filesCreated,
      filesModified,
      plan,
      baseUrl,
    });

    // Save to file if outputPath provided
    if (outputPath) {
      saveReport(report, outputPath);
    }

    res.json({
      report,
      saved: !!outputPath,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: message });
  }
});

/**
 * Full verification flow: read docs → create report → generate spec → run tests
 *
 * This is the "one button" endpoint that does everything.
 */
router.post('/full-verify', async (req: Request, res: Response) => {
  try {
    const {
      projectRoot,
      filesCreated,
      filesModified,
      plan,
      baseUrl,
      skipTests,
    } = req.body;

    if (!projectRoot || !baseUrl) {
      return res.status(400).json({ error: 'projectRoot and baseUrl are required' });
    }

    // Step 1: Create implementation report
    const { createImplementationReport } = await import('../services/autoTest/docCreator.js');
    const report = await createImplementationReport({
      projectRoot,
      filesCreated,
      filesModified,
      plan,
      baseUrl,
    });

    // Step 2: Generate test spec
    const { generateTestSpec } = await import('../services/autoTest/testSpecGenerator.js');
    const spec = await generateTestSpec({
      brief: report.summary,
      mustHave: report.mustHave || [],
      mustNot: report.mustNot || [],
      doneLooksLike: plan?.doneLooksLike || 'Feature works correctly',
      filesCreated: filesCreated || [],
      filesModified: filesModified || [],
      baseUrl,
      projectRoot,
    });

    // Step 3: Run verification (unless skipped)
    let verifyResult = null;
    if (!skipTests) {
      const verifyResponse = await verify({
        projectRoot,
        moduleName: plan?.brief || 'Implementation',
        moduleDescription: report.summary,
        filesCreated,
        filesModified,
        plan,
        baseUrl,
      });
      verifyResult = verifyResponse;
    }

    res.json({
      implementationReport: report,
      testSpec: spec,
      verification: verifyResult,
      status: verifyResult?.success ? 'pass' : skipTests ? 'skipped' : 'fail',
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: message });
  }
});

export default router;
