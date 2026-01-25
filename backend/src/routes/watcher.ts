/**
 * Real-Time File Watcher Routes
 *
 * Provides API for watching project files during execution:
 * - POST /api/watcher/start - Start watching a project
 * - POST /api/watcher/stop - Stop watching
 * - GET /api/watcher/status - Get current status
 * - GET /api/watcher/events - SSE stream of real-time events
 */

import { Router, Request, Response } from 'express';
import * as chokidar from 'chokidar';
import * as path from 'path';
import { EventEmitter } from 'events';
import { analyzeCodebase, CodebaseAnalysis } from '../services/codebaseAnalyzer.js';
import { executionOrchestrator } from '../services/executionOrchestrator.js';

type FSWatcher = ReturnType<typeof chokidar.watch>;

const router = Router();

// ============ TYPES ============

interface WatcherEvent {
  id: string;
  timestamp: string;
  type: 'file_created' | 'file_modified' | 'file_deleted' | 'drift_detected' | 'watcher_started' | 'watcher_stopped';
  filePath?: string;
  drift?: DriftInfo;
  message: string;
}

interface DriftInfo {
  type: 'naming_violation' | 'wrong_location' | 'resource_exists' | 'scope_creep' | 'unexpected_delete';
  severity: 'critical' | 'warning' | 'info';
  expected?: string;
  actual?: string;
  fixInstruction: string;
}

interface WatcherSession {
  sessionId: string;
  projectRoot: string;
  planText: string;
  startedAt: string;
  status: 'active' | 'stopped';
  events: WatcherEvent[];
  stats: {
    filesCreated: number;
    filesModified: number;
    filesDeleted: number;
    driftCount: number;
    criticalDrifts: number;
  };
  analysis: CodebaseAnalysis;
}

// ============ WATCHER STATE ============

let currentSession: WatcherSession | null = null;
let watcher: FSWatcher | null = null;
const eventEmitter = new EventEmitter();
eventEmitter.setMaxListeners(50); // Allow multiple SSE connections

// Plan parsing helpers
let planPaths: Set<string> = new Set();
let planKeywords: Set<string> = new Set();

// ============ HELPER FUNCTIONS ============

function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function parsePlan(planText: string): void {
  planPaths.clear();
  planKeywords.clear();

  // Extract file paths mentioned in plan
  const pathPatterns = [
    /`([^`]+\.[a-z]+)`/gi,
    /["']([^"']+\.[a-z]+)["']/gi,
    /(?:create|add|new|write)\s+(\S+\.[a-z]+)/gi,
    /(?:src|lib|components|services|utils)\/[\w\-\/]+\.[a-z]+/gi,
  ];

  for (const pattern of pathPatterns) {
    const matches = planText.matchAll(pattern);
    for (const match of matches) {
      const filePath = match[1] || match[0];
      if (filePath && !filePath.includes(' ')) {
        planPaths.add(filePath.toLowerCase());
      }
    }
  }

  // Extract keywords
  const wordPattern = /\b([A-Z][a-zA-Z]+(?:Service|Component|Controller|Utils?|Helper|Handler|Manager|Provider|Factory|Router|Route|Store|Hook|Context))\b/g;
  const matches = planText.matchAll(wordPattern);
  for (const match of matches) {
    planKeywords.add(match[1].toLowerCase());
  }
}

function detectCase(name: string): string {
  if (name.includes('-')) return 'kebab-case';
  if (name.includes('_')) return 'snake_case';
  if (name[0] === name[0].toUpperCase()) return 'PascalCase';
  return 'camelCase';
}

function convertCase(name: string, targetCase: string): string {
  const words = name
    .replace(/[-_]/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(' ')
    .filter(Boolean);

  switch (targetCase) {
    case 'kebab-case': return words.join('-');
    case 'snake_case': return words.join('_');
    case 'PascalCase': return words.map(w => w[0].toUpperCase() + w.slice(1)).join('');
    case 'camelCase': return words[0] + words.slice(1).map(w => w[0].toUpperCase() + w.slice(1)).join('');
    default: return name;
  }
}

function checkDrift(filePath: string, eventType: 'add' | 'change' | 'unlink'): DriftInfo | null {
  if (!currentSession) return null;

  const analysis = currentSession.analysis;
  const baseName = path.basename(filePath, path.extname(filePath));
  const ext = path.extname(filePath);
  const dirName = path.dirname(filePath);
  const lowerPath = filePath.toLowerCase();

  // Skip non-code files for naming checks
  const codeExts = ['.ts', '.tsx', '.js', '.jsx', '.py', '.go', '.rs'];

  if (eventType === 'add') {
    // 1. Check naming convention
    if (codeExts.includes(ext)) {
      const expectedPattern = analysis.namingPatterns.files;
      const actualPattern = detectCase(baseName);

      if (expectedPattern !== 'unknown' && actualPattern !== expectedPattern) {
        const correctName = convertCase(baseName, expectedPattern) + ext;
        return {
          type: 'naming_violation',
          severity: 'warning',
          expected: expectedPattern,
          actual: actualPattern,
          fixInstruction: `STOP. Rename "${filePath}" to use ${expectedPattern} (e.g., "${correctName}"). This project's naming convention is ${expectedPattern}.`,
        };
      }
    }

    // 2. Check for duplicate resources
    const existingService = analysis.existingServices.find(s =>
      s.toLowerCase() === baseName.toLowerCase()
    );
    if (existingService) {
      return {
        type: 'resource_exists',
        severity: 'critical',
        expected: `Use existing "${existingService}"`,
        actual: `Created new "${baseName}"`,
        fixInstruction: `STOP. Delete "${filePath}" - service "${existingService}" already exists. Import and use/extend the existing service instead of creating a duplicate.`,
      };
    }

    const existingComponent = analysis.existingComponents.find(c =>
      c.toLowerCase() === baseName.toLowerCase()
    );
    if (existingComponent) {
      return {
        type: 'resource_exists',
        severity: 'critical',
        expected: `Use existing "${existingComponent}"`,
        actual: `Created new "${baseName}"`,
        fixInstruction: `STOP. Delete "${filePath}" - component "${existingComponent}" already exists. Import the existing component instead.`,
      };
    }

    // 3. Check scope creep
    const mentionedInPlan = Array.from(planPaths).some(p =>
      lowerPath.includes(p) || p.includes(baseName.toLowerCase())
    );
    const matchesKeyword = Array.from(planKeywords).some(k =>
      baseName.toLowerCase().includes(k)
    );

    if (!mentionedInPlan && !matchesKeyword && codeExts.includes(ext)) {
      return {
        type: 'scope_creep',
        severity: 'info',
        fixInstruction: `NOTE: "${filePath}" was not mentioned in the plan. Verify this file is necessary. If not needed, delete it.`,
      };
    }

    // 4. Check wrong location
    if (baseName.toLowerCase().includes('service') && !dirName.includes('service')) {
      const servicesFolder = analysis.folderStructure.find(f => f.toLowerCase().includes('service'));
      if (servicesFolder) {
        return {
          type: 'wrong_location',
          severity: 'warning',
          expected: servicesFolder,
          actual: dirName || '(root)',
          fixInstruction: `STOP. Move "${filePath}" to "${servicesFolder}/" - services should be in the services folder.`,
        };
      }
    }
  }

  if (eventType === 'unlink') {
    // Check unexpected deletion
    const mentionedInPlan = Array.from(planPaths).some(p =>
      lowerPath.includes(p) || currentSession?.planText.toLowerCase().includes(`delete ${baseName}`.toLowerCase())
    );

    if (!mentionedInPlan) {
      return {
        type: 'unexpected_delete',
        severity: 'warning',
        fixInstruction: `WARNING: "${filePath}" was deleted but deletion was not in the plan. If accidental, restore with: git checkout HEAD -- "${filePath}"`,
      };
    }
  }

  return null;
}

function emitEvent(event: WatcherEvent): void {
  if (currentSession) {
    currentSession.events.push(event);

    // Update stats
    if (event.type === 'file_created') currentSession.stats.filesCreated++;
    if (event.type === 'file_modified') currentSession.stats.filesModified++;
    if (event.type === 'file_deleted') currentSession.stats.filesDeleted++;
    if (event.drift) {
      currentSession.stats.driftCount++;
      if (event.drift.severity === 'critical') currentSession.stats.criticalDrifts++;
    }

    // Forward file events to orchestrator for integrated tracking
    if (event.filePath && (event.type === 'file_created' || event.type === 'file_modified' || event.type === 'file_deleted')) {
      const typeMap: Record<string, 'created' | 'modified' | 'deleted'> = {
        'file_created': 'created',
        'file_modified': 'modified',
        'file_deleted': 'deleted',
      };
      executionOrchestrator.onFileChange(typeMap[event.type], event.filePath);
    }
  }

  eventEmitter.emit('event', event);
}

// ============ ROUTES ============

/**
 * Start watching a project
 */
router.post('/start', async (req: Request, res: Response) => {
  const { projectRoot, planText } = req.body as {
    projectRoot: string;
    planText: string;
  };

  if (!projectRoot) {
    res.status(400).json({ error: 'projectRoot is required' });
    return;
  }

  if (!planText) {
    res.status(400).json({ error: 'planText is required' });
    return;
  }

  // Stop existing watcher if any
  if (watcher) {
    await watcher.close();
    watcher = null;
  }

  try {
    // Analyze codebase first
    const analysis = await analyzeCodebase(projectRoot, { timeout: 10000 });

    // Parse plan
    parsePlan(planText);

    // Create session
    currentSession = {
      sessionId: `watch-${generateId()}`,
      projectRoot: path.resolve(projectRoot),
      planText,
      startedAt: new Date().toISOString(),
      status: 'active',
      events: [],
      stats: {
        filesCreated: 0,
        filesModified: 0,
        filesDeleted: 0,
        driftCount: 0,
        criticalDrifts: 0,
      },
      analysis,
    };

    // Start chokidar watcher
    watcher = chokidar.watch(projectRoot, {
      ignored: [
        '**/node_modules/**',
        '**/.git/**',
        '**/dist/**',
        '**/build/**',
        '**/.next/**',
        '**/coverage/**',
        '**/*.log',
        '**/.*', // Hidden files
      ],
      persistent: true,
      ignoreInitial: true,
      awaitWriteFinish: {
        stabilityThreshold: 100,
        pollInterval: 50,
      },
    });

    watcher.on('add', (filePath: string) => {
      const relativePath = path.relative(projectRoot, filePath);
      const drift = checkDrift(relativePath, 'add');

      const event: WatcherEvent = {
        id: generateId(),
        timestamp: new Date().toISOString(),
        type: drift ? 'drift_detected' : 'file_created',
        filePath: relativePath,
        drift: drift || undefined,
        message: drift
          ? `Drift detected: ${drift.type} in ${relativePath}`
          : `File created: ${relativePath}`,
      };

      emitEvent(event);
    });

    watcher.on('change', (filePath: string) => {
      const relativePath = path.relative(projectRoot, filePath);

      const event: WatcherEvent = {
        id: generateId(),
        timestamp: new Date().toISOString(),
        type: 'file_modified',
        filePath: relativePath,
        message: `File modified: ${relativePath}`,
      };

      emitEvent(event);
    });

    watcher.on('unlink', (filePath: string) => {
      const relativePath = path.relative(projectRoot, filePath);
      const drift = checkDrift(relativePath, 'unlink');

      const event: WatcherEvent = {
        id: generateId(),
        timestamp: new Date().toISOString(),
        type: drift ? 'drift_detected' : 'file_deleted',
        filePath: relativePath,
        drift: drift || undefined,
        message: drift
          ? `Drift detected: unexpected deletion of ${relativePath}`
          : `File deleted: ${relativePath}`,
      };

      emitEvent(event);
    });

    watcher.on('error', (error: unknown) => {
      console.error('Watcher error:', error);
    });

    // Emit start event
    emitEvent({
      id: generateId(),
      timestamp: new Date().toISOString(),
      type: 'watcher_started',
      message: `Started watching ${projectRoot}`,
    });

    res.json({
      success: true,
      sessionId: currentSession.sessionId,
      projectRoot: currentSession.projectRoot,
      startedAt: currentSession.startedAt,
      analysis: {
        fileCount: analysis.fileCount,
        namingPatterns: analysis.namingPatterns,
        existingServices: analysis.existingServices.length,
        existingComponents: analysis.existingComponents.length,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: `Failed to start watcher: ${message}` });
  }
});

/**
 * Stop watching
 */
router.post('/stop', async (req: Request, res: Response) => {
  if (!watcher || !currentSession) {
    res.status(400).json({ error: 'No active watcher session' });
    return;
  }

  try {
    await watcher.close();
    watcher = null;

    currentSession.status = 'stopped';

    // Emit stop event
    emitEvent({
      id: generateId(),
      timestamp: new Date().toISOString(),
      type: 'watcher_stopped',
      message: 'Watcher stopped',
    });

    const finalSession = { ...currentSession };

    res.json({
      success: true,
      session: {
        sessionId: finalSession.sessionId,
        projectRoot: finalSession.projectRoot,
        startedAt: finalSession.startedAt,
        status: finalSession.status,
        stats: finalSession.stats,
        eventCount: finalSession.events.length,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: `Failed to stop watcher: ${message}` });
  }
});

/**
 * Get watcher status
 */
router.get('/status', (req: Request, res: Response) => {
  if (!currentSession) {
    res.json({
      active: false,
      session: null,
    });
    return;
  }

  res.json({
    active: currentSession.status === 'active',
    session: {
      sessionId: currentSession.sessionId,
      projectRoot: currentSession.projectRoot,
      startedAt: currentSession.startedAt,
      status: currentSession.status,
      stats: currentSession.stats,
      recentEvents: currentSession.events.slice(-20), // Last 20 events
    },
  });
});

/**
 * Get all events
 */
router.get('/events', (req: Request, res: Response) => {
  if (!currentSession) {
    res.json({ events: [] });
    return;
  }

  const limit = parseInt(req.query.limit as string) || 100;
  const events = currentSession.events.slice(-limit);

  res.json({ events });
});

/**
 * SSE endpoint for real-time events
 */
router.get('/stream', (req: Request, res: Response) => {
  // Set SSE headers
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no'); // Disable nginx buffering

  // Send initial connection event
  res.write(`event: connected\n`);
  res.write(`data: ${JSON.stringify({ message: 'Connected to watcher stream' })}\n\n`);

  // Send current status
  if (currentSession) {
    res.write(`event: status\n`);
    res.write(`data: ${JSON.stringify({
      active: currentSession.status === 'active',
      sessionId: currentSession.sessionId,
      stats: currentSession.stats,
    })}\n\n`);
  }

  // Listen for new events
  const onEvent = (event: WatcherEvent) => {
    res.write(`event: ${event.type}\n`);
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  };

  eventEmitter.on('event', onEvent);

  // Keep-alive ping every 30 seconds
  const keepAlive = setInterval(() => {
    res.write(`event: ping\n`);
    res.write(`data: ${JSON.stringify({ timestamp: new Date().toISOString() })}\n\n`);
  }, 30000);

  // Cleanup on close
  req.on('close', () => {
    eventEmitter.off('event', onEvent);
    clearInterval(keepAlive);
  });
});

/**
 * Clear events (keep watching)
 */
router.post('/clear', (req: Request, res: Response) => {
  if (!currentSession) {
    res.status(400).json({ error: 'No active session' });
    return;
  }

  currentSession.events = [];
  currentSession.stats = {
    filesCreated: 0,
    filesModified: 0,
    filesDeleted: 0,
    driftCount: 0,
    criticalDrifts: 0,
  };

  res.json({ success: true, message: 'Events cleared' });
});

export default router;
