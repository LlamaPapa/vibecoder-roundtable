// IMPORTANT: Load .env FIRST before any other imports that might need env vars
import dotenv from 'dotenv';
dotenv.config({ override: true });

import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import contextRoutes from './routes/context.js';
import briefRoutes from './routes/brief.js';
import roundtableRoutes from './routes/roundtable.js';
import artifactsRoutes from './routes/artifacts.js';
import costsRoutes from './routes/costs.js';
import intentRoutes from './routes/intent.js';
import configRoutes from './routes/config.js';
import futurePainRoutes from './routes/futurePain.js';
import codebaseRoutes from './routes/codebase.js';
import monitorRoutes from './routes/monitor.js';
import watcherRoutes from './routes/watcher.js';
import checkpointRoutes from './routes/checkpoint.js';
import gitRoutes from './routes/git.js';
import feedbackRoutes from './routes/feedback.js';
import orchestratorRoutes from './routes/orchestrator.js';
import microAgentsRoutes from './routes/microAgents.js';
import debugRoutes from './routes/debug.js';
import batchRunnerRoutes from './routes/batchRunner.js';
import adaptiveLoopRoutes from './routes/adaptiveLoop.js';
import autoTestRoutes from './routes/autoTest.js';
import debugAgentRoutes from './routes/debugAgent.js';
import integrationTestRoutes from './routes/integrationTest.js';
import signOffRoutes from './routes/signOff.js';
import claudeExecutorRoutes from './routes/claudeExecutor.js';
import devServerRoutes from './routes/devServer.js';
import projectBootstrapRoutes from './routes/projectBootstrap.js';
import continuousWatcherRoutes from './routes/continuousWatcher.js';
import multiOrchestratorRoutes from './routes/multiOrchestrator.js';
import recoveryRoutes from './routes/recovery.js';
import notificationsRoutes from './routes/notifications.js';
import pipelineRunnerRoutes from './routes/pipelineRunner.js';
import { debugTraceMiddleware } from './middleware/debugTrace.js';

const app = express();
const PORT = process.env.PORT || 3001;

// Increase default timeout for long-running requests (synthesize can take 60+ seconds)
app.use((req: Request, res: Response, next: NextFunction) => {
  // Set timeout to 5 minutes
  req.setTimeout(300000);
  res.setTimeout(300000);
  next();
});

app.use(cors());
app.use(express.json({ limit: '10mb' }));

// Debug trace middleware - must come before routes
app.use(debugTraceMiddleware);

// Routes
app.use('/api/context', contextRoutes);
app.use('/api/brief', briefRoutes);
app.use('/api/roundtable', roundtableRoutes);
app.use('/api/artifacts', artifactsRoutes);
app.use('/api/costs', costsRoutes);
app.use('/api/intent', intentRoutes);
app.use('/api/config', configRoutes);
app.use('/api/future-pain', futurePainRoutes);
app.use('/api/codebase', codebaseRoutes);
app.use('/api/monitor', monitorRoutes);
app.use('/api/watcher', watcherRoutes);
app.use('/api/checkpoint', checkpointRoutes);
app.use('/api/git', gitRoutes);
app.use('/api/feedback', feedbackRoutes);
app.use('/api/orchestrator', orchestratorRoutes);
app.use('/api/micro-agents', microAgentsRoutes);
app.use('/api/debug', debugRoutes);
app.use('/api/batch-runner', batchRunnerRoutes);
app.use('/api/adaptive-loop', adaptiveLoopRoutes);
app.use('/api/auto-test', autoTestRoutes);
app.use('/api/debug-agent', debugAgentRoutes);
app.use('/api/integration-test', integrationTestRoutes);
app.use('/api/sign-off', signOffRoutes);
app.use('/api/claude-executor', claudeExecutorRoutes);
app.use('/api/dev-server', devServerRoutes);
app.use('/api/project-bootstrap', projectBootstrapRoutes);
app.use('/api/continuous-watcher', continuousWatcherRoutes);
app.use('/api/multi-orchestrator', multiOrchestratorRoutes);
app.use('/api/recovery', recoveryRoutes);
app.use('/api/notifications', notificationsRoutes);
app.use('/api/pipeline', pipelineRunnerRoutes);

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Global error handler - catches unhandled errors in routes
app.use((err: Error, req: Request, res: Response, _next: NextFunction) => {
  console.error('Unhandled error:', err.message, err.stack);
  if (!res.headersSent) {
    res.status(500).json({ error: `Internal server error: ${err.message}` });
  }
});

// Handle uncaught exceptions and rejections
process.on('uncaughtException', (err) => {
  console.error('Uncaught exception:', err.message, err.stack);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled rejection at:', promise, 'reason:', reason);
});

const server = app.listen(PORT, () => {
  console.log(`Backend running on http://localhost:${PORT}`);
});

// Set server timeouts
server.timeout = 300000; // 5 minutes
server.keepAliveTimeout = 300000;
