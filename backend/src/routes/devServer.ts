/**
 * Dev Server Manager API Routes
 *
 * Endpoints for managing development servers.
 */

import { Router, Request, Response } from 'express';
import {
  configure,
  getState,
  startServer,
  stopServer,
  stopAll,
  restartServer,
  getServer,
  getAllServers,
  healthCheck,
  waitForServer,
  serverEvents,
} from '../services/devServer/index.js';

const router = Router();

// Get manager state
router.get('/state', (req: Request, res: Response) => {
  res.json(getState());
});

// Get all servers
router.get('/servers', (req: Request, res: Response) => {
  res.json(getAllServers());
});

// Get specific server
router.get('/servers/:serverId', (req: Request, res: Response) => {
  const server = getServer(req.params.serverId);
  if (!server) {
    res.status(404).json({ error: 'Server not found' });
    return;
  }
  res.json(server);
});

// Configure defaults
router.post('/configure', (req: Request, res: Response) => {
  try {
    configure(req.body);
    res.json({ success: true, config: req.body });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to configure' });
  }
});

// Start a server
router.post('/start', async (req: Request, res: Response) => {
  try {
    const { projectId, projectRoot, config } = req.body;

    if (!projectId || !projectRoot) {
      res.status(400).json({ error: 'Missing required fields: projectId, projectRoot' });
      return;
    }

    const server = await startServer(projectId, projectRoot, config || {});
    res.json(server);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to start server' });
  }
});

// Stop a server
router.post('/servers/:serverId/stop', async (req: Request, res: Response) => {
  try {
    const success = await stopServer(req.params.serverId);
    res.json({ success });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to stop server' });
  }
});

// Restart a server
router.post('/servers/:serverId/restart', async (req: Request, res: Response) => {
  try {
    const server = await restartServer(req.params.serverId);
    if (!server) {
      res.status(404).json({ error: 'Server not found' });
      return;
    }
    res.json(server);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to restart server' });
  }
});

// Health check
router.get('/servers/:serverId/health', async (req: Request, res: Response) => {
  try {
    const result = await healthCheck(req.params.serverId);
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Health check failed' });
  }
});

// Wait for server to be ready
router.post('/servers/:serverId/wait', async (req: Request, res: Response) => {
  try {
    const { timeout } = req.body;
    const ready = await waitForServer(req.params.serverId, timeout || 60000);
    res.json({ ready });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Wait failed' });
  }
});

// Stop all servers
router.post('/stop-all', async (req: Request, res: Response) => {
  try {
    const count = await stopAll();
    res.json({ success: true, stoppedCount: count });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to stop servers' });
  }
});

// SSE for real-time events
router.get('/events', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');

  const events = [
    'configured', 'serverCreated', 'serverStarted', 'serverStopped',
    'serverOutput', 'serverError', 'serverRestarting', 'healthCheck', 'healthCheckFailed',
  ];

  const listeners: Array<{ event: string; handler: (...args: any[]) => void }> = [];

  for (const event of events) {
    const handler = (...args: any[]) => {
      res.write(`event: ${event}\n`);
      res.write(`data: ${JSON.stringify(args)}\n\n`);
    };
    serverEvents.on(event, handler);
    listeners.push({ event, handler });
  }

  req.on('close', () => {
    for (const { event, handler } of listeners) {
      serverEvents.off(event, handler);
    }
  });
});

export default router;
