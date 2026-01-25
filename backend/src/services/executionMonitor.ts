/**
 * Execution Monitor Service
 *
 * Watches a project directory during agent execution and detects drift:
 * - Wrong naming conventions
 * - Files created in wrong locations
 * - Resources that already exist being recreated
 * - Scope creep beyond the approved plan
 *
 * Usage:
 * 1. Start monitoring with a plan and codebase analysis
 * 2. Agent executes and creates/modifies files
 * 3. Monitor detects drift in real-time
 * 4. Get drift report or subscribe to events
 */

import * as fs from 'fs';
import * as fsPromises from 'fs/promises';
import * as path from 'path';
import { EventEmitter } from 'events';
import { CodebaseAnalysis, NamingPatterns } from './codebaseAnalyzer.js';

// ============ TYPES ============

export type DriftSeverity = 'critical' | 'warning' | 'info';
export type DriftType =
  | 'naming_violation'      // File/folder doesn't match conventions
  | 'wrong_location'        // File created in unexpected place
  | 'resource_exists'       // Trying to recreate existing resource
  | 'scope_creep'           // File not mentioned in plan
  | 'convention_mismatch'   // Code style doesn't match
  | 'unexpected_delete'     // Deleting something not in plan
  | 'plan_deviation';       // General deviation from plan

export interface DriftEvent {
  id: string;
  timestamp: string;
  type: DriftType;
  severity: DriftSeverity;
  filePath: string;
  message: string;
  expected?: string;
  actual?: string;
  suggestion?: string;
  planReference?: string;   // Which part of plan this relates to
  fixInstruction?: string;  // Copy-paste instruction for agent to fix
}

export interface MonitorSession {
  sessionId: string;
  projectRoot: string;
  startedAt: string;
  status: 'active' | 'paused' | 'stopped';
  driftEvents: DriftEvent[];
  filesCreated: string[];
  filesModified: string[];
  filesDeleted: string[];
  planText: string;
  codebaseAnalysis: CodebaseAnalysis;
}

export interface MonitorConfig {
  projectRoot: string;
  planText: string;
  codebaseAnalysis: CodebaseAnalysis;
  strictMode?: boolean;        // Block on critical drift (default: false)
  ignorePaths?: string[];      // Paths to ignore (e.g., node_modules)
  watchDelay?: number;         // Debounce delay in ms (default: 100)
}

// ============ MONITOR CLASS ============

export class ExecutionMonitor extends EventEmitter {
  private session: MonitorSession | null = null;
  private watcher: fs.FSWatcher | null = null;
  private planKeywords: Set<string> = new Set();
  private planPaths: Set<string> = new Set();
  private debounceTimers: Map<string, NodeJS.Timeout> = new Map();
  private config: MonitorConfig | null = null;

  /**
   * Start monitoring a project
   */
  async start(config: MonitorConfig): Promise<MonitorSession> {
    if (this.session?.status === 'active') {
      throw new Error('Monitor already active. Stop current session first.');
    }

    this.config = {
      ignorePaths: ['node_modules', '.git', 'dist', 'build', '.next', 'coverage'],
      watchDelay: 100,
      strictMode: false,
      ...config,
    };

    // Parse plan to extract expected paths and keywords
    this.parsePlan(config.planText);

    // Create session
    this.session = {
      sessionId: `mon-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      projectRoot: path.resolve(config.projectRoot),
      startedAt: new Date().toISOString(),
      status: 'active',
      driftEvents: [],
      filesCreated: [],
      filesModified: [],
      filesDeleted: [],
      planText: config.planText,
      codebaseAnalysis: config.codebaseAnalysis,
    };

    // Start watching
    await this.startWatching();

    this.emit('started', this.session);
    return this.session;
  }

  /**
   * Stop monitoring
   */
  stop(): MonitorSession | null {
    if (!this.session) return null;

    this.session.status = 'stopped';

    if (this.watcher) {
      this.watcher.close();
      this.watcher = null;
    }

    // Clear debounce timers
    for (const timer of this.debounceTimers.values()) {
      clearTimeout(timer);
    }
    this.debounceTimers.clear();

    const finalSession = { ...this.session };
    this.emit('stopped', finalSession);

    return finalSession;
  }

  /**
   * Pause monitoring (stop watching but keep session)
   */
  pause(): void {
    if (this.session) {
      this.session.status = 'paused';
      if (this.watcher) {
        this.watcher.close();
        this.watcher = null;
      }
      this.emit('paused', this.session);
    }
  }

  /**
   * Resume monitoring
   */
  async resume(): Promise<void> {
    if (this.session && this.session.status === 'paused') {
      this.session.status = 'active';
      await this.startWatching();
      this.emit('resumed', this.session);
    }
  }

  /**
   * Get current session
   */
  getSession(): MonitorSession | null {
    return this.session;
  }

  /**
   * Get drift summary
   */
  getDriftSummary(): {
    total: number;
    critical: number;
    warnings: number;
    info: number;
    byType: Record<DriftType, number>;
  } | null {
    if (!this.session) return null;

    const events = this.session.driftEvents;
    const byType: Record<string, number> = {};

    for (const event of events) {
      byType[event.type] = (byType[event.type] || 0) + 1;
    }

    return {
      total: events.length,
      critical: events.filter(e => e.severity === 'critical').length,
      warnings: events.filter(e => e.severity === 'warning').length,
      info: events.filter(e => e.severity === 'info').length,
      byType: byType as Record<DriftType, number>,
    };
  }

  // ============ PRIVATE METHODS ============

  private parsePlan(planText: string): void {
    this.planKeywords.clear();
    this.planPaths.clear();

    // Extract file paths mentioned in plan (look for common patterns)
    const pathPatterns = [
      /`([^`]+\.[a-z]+)`/gi,                    // `filename.ext`
      /["']([^"']+\.[a-z]+)["']/gi,             // "filename.ext" or 'filename.ext'
      /(?:create|add|new|write)\s+(\S+\.[a-z]+)/gi,  // create filename.ext
      /(?:src|lib|components|services|utils)\/[\w\-\/]+\.[a-z]+/gi,  // src/path/file.ext
    ];

    for (const pattern of pathPatterns) {
      const matches = planText.matchAll(pattern);
      for (const match of matches) {
        const filePath = match[1] || match[0];
        if (filePath && !filePath.includes(' ')) {
          this.planPaths.add(filePath.toLowerCase());
        }
      }
    }

    // Extract keywords (service names, component names, etc.)
    const wordPattern = /\b([A-Z][a-zA-Z]+(?:Service|Component|Controller|Utils?|Helper|Handler|Manager|Provider|Factory|Router|Route|Store|Hook|Context))\b/g;
    const matches = planText.matchAll(wordPattern);
    for (const match of matches) {
      this.planKeywords.add(match[1].toLowerCase());
    }
  }

  private async startWatching(): Promise<void> {
    if (!this.session || !this.config) return;

    const projectRoot = this.session.projectRoot;

    // Use recursive watching
    this.watcher = fs.watch(
      projectRoot,
      { recursive: true },
      (eventType, filename) => {
        if (!filename) return;

        // Debounce rapid events for the same file
        const existingTimer = this.debounceTimers.get(filename);
        if (existingTimer) {
          clearTimeout(existingTimer);
        }

        const timer = setTimeout(() => {
          this.handleFileEvent(eventType, filename);
          this.debounceTimers.delete(filename);
        }, this.config!.watchDelay);

        this.debounceTimers.set(filename, timer);
      }
    );

    this.watcher.on('error', (err) => {
      this.emit('error', err);
    });
  }

  private async handleFileEvent(eventType: string, filename: string): Promise<void> {
    if (!this.session || !this.config) return;

    // Check if path should be ignored
    if (this.shouldIgnore(filename)) return;

    const fullPath = path.join(this.session.projectRoot, filename);
    const exists = fs.existsSync(fullPath);

    if (eventType === 'rename') {
      if (exists) {
        // File was created
        await this.handleFileCreated(filename, fullPath);
      } else {
        // File was deleted
        await this.handleFileDeleted(filename);
      }
    } else if (eventType === 'change') {
      await this.handleFileModified(filename, fullPath);
    }
  }

  private shouldIgnore(filename: string): boolean {
    if (!this.config) return true;

    const ignorePaths = this.config.ignorePaths || [];
    const parts = filename.split(path.sep);

    for (const part of parts) {
      if (ignorePaths.includes(part)) return true;
      if (part.startsWith('.')) return true; // Ignore hidden files/folders
    }

    return false;
  }

  private async handleFileCreated(filename: string, fullPath: string): Promise<void> {
    if (!this.session || !this.config) return;

    this.session.filesCreated.push(filename);
    this.emit('fileCreated', filename);

    // Check for drift
    const driftEvents: DriftEvent[] = [];

    // 1. Check naming convention
    const namingDrift = this.checkNamingConvention(filename);
    if (namingDrift) driftEvents.push(namingDrift);

    // 2. Check if file is mentioned in plan
    const scopeDrift = this.checkScopeCreep(filename);
    if (scopeDrift) driftEvents.push(scopeDrift);

    // 3. Check if recreating existing resource
    const existsDrift = this.checkResourceExists(filename);
    if (existsDrift) driftEvents.push(existsDrift);

    // 4. Check location
    const locationDrift = this.checkFileLocation(filename);
    if (locationDrift) driftEvents.push(locationDrift);

    // Record drift events
    for (const event of driftEvents) {
      this.recordDrift(event);
    }
  }

  private async handleFileModified(filename: string, fullPath: string): Promise<void> {
    if (!this.session) return;

    if (!this.session.filesModified.includes(filename)) {
      this.session.filesModified.push(filename);
    }
    this.emit('fileModified', filename);

    // For modifications, we mainly check if it's an unexpected file
    // More detailed content analysis could be added later
  }

  private async handleFileDeleted(filename: string): Promise<void> {
    if (!this.session) return;

    this.session.filesDeleted.push(filename);
    this.emit('fileDeleted', filename);

    // Check if deletion was expected
    const lowerFilename = filename.toLowerCase();
    const mentionedInPlan = Array.from(this.planPaths).some(p =>
      lowerFilename.includes(p) || p.includes(path.basename(lowerFilename))
    );

    if (!mentionedInPlan) {
      this.recordDrift({
        id: `drift-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: new Date().toISOString(),
        type: 'unexpected_delete',
        severity: 'warning',
        filePath: filename,
        message: `File deleted but deletion not mentioned in plan`,
        suggestion: 'Verify this deletion was intentional',
        fixInstruction: `STOP. You deleted "${filename}" but this deletion was NOT in the plan. If this was a mistake, restore it with: git checkout HEAD -- "${filename}"`,
      });
    }
  }

  private checkNamingConvention(filename: string): DriftEvent | null {
    if (!this.config) return null;

    const analysis = this.config.codebaseAnalysis;
    const baseName = path.basename(filename, path.extname(filename));
    const ext = path.extname(filename);

    // Skip non-code files
    if (!['.ts', '.tsx', '.js', '.jsx', '.py', '.go'].includes(ext)) {
      return null;
    }

    const expectedPattern = analysis.namingPatterns.files;
    const actualPattern = this.detectCase(baseName);

    if (expectedPattern !== 'unknown' && actualPattern !== expectedPattern) {
      const correctName = this.convertCase(baseName, expectedPattern) + ext;
      const dirPath = path.dirname(filename);
      const newPath = dirPath === '.' ? correctName : `${dirPath}/${correctName}`;

      return {
        id: `drift-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: new Date().toISOString(),
        type: 'naming_violation',
        severity: 'warning',
        filePath: filename,
        message: `File naming doesn't match project convention`,
        expected: expectedPattern,
        actual: actualPattern,
        suggestion: `Rename to use ${expectedPattern} (e.g., ${correctName})`,
        fixInstruction: `STOP. You created "${filename}" but this project uses ${expectedPattern} naming. Rename it to "${newPath}" before continuing.`,
      };
    }

    return null;
  }

  private checkScopeCreep(filename: string): DriftEvent | null {
    const lowerFilename = filename.toLowerCase();
    const baseName = path.basename(lowerFilename);

    // Check if file or its base name is mentioned in plan
    const mentionedInPlan = Array.from(this.planPaths).some(planPath => {
      const planBase = path.basename(planPath);
      return (
        lowerFilename.includes(planPath) ||
        planPath.includes(baseName) ||
        baseName.includes(planBase)
      );
    });

    // Also check keywords
    const matchesKeyword = Array.from(this.planKeywords).some(keyword =>
      baseName.includes(keyword)
    );

    if (!mentionedInPlan && !matchesKeyword) {
      return {
        id: `drift-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: new Date().toISOString(),
        type: 'scope_creep',
        severity: 'info',
        filePath: filename,
        message: `File created but not mentioned in the approved plan`,
        suggestion: 'Verify this file is necessary for the plan. If not, consider removing it.',
        fixInstruction: `STOP. You created "${filename}" but this file was NOT in the approved plan. Either: (1) Delete it if not needed, or (2) Explain why it's necessary before continuing.`,
      };
    }

    return null;
  }

  private checkResourceExists(filename: string): DriftEvent | null {
    if (!this.config) return null;

    const analysis = this.config.codebaseAnalysis;
    const baseName = path.basename(filename, path.extname(filename)).toLowerCase();

    // Check if similar service/component already exists
    const existingService = analysis.existingServices.find(s =>
      s.toLowerCase() === baseName || baseName.includes(s.toLowerCase())
    );

    if (existingService) {
      return {
        id: `drift-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: new Date().toISOString(),
        type: 'resource_exists',
        severity: 'critical',
        filePath: filename,
        message: `A similar service "${existingService}" already exists`,
        suggestion: `Use or extend the existing "${existingService}" instead of creating a new one`,
        fixInstruction: `STOP. You created "${filename}" but "${existingService}" already exists in this codebase. Delete the new file and use/extend the existing "${existingService}" instead. Do NOT create duplicate services.`,
      };
    }

    const existingComponent = analysis.existingComponents.find(c =>
      c.toLowerCase() === baseName
    );

    if (existingComponent) {
      return {
        id: `drift-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: new Date().toISOString(),
        type: 'resource_exists',
        severity: 'critical',
        filePath: filename,
        message: `Component "${existingComponent}" already exists`,
        suggestion: `Use or extend the existing "${existingComponent}" instead of creating a new one`,
        fixInstruction: `STOP. You created "${filename}" but component "${existingComponent}" already exists. Delete the new file and import/extend the existing "${existingComponent}" instead. Do NOT create duplicate components.`,
      };
    }

    return null;
  }

  private checkFileLocation(filename: string): DriftEvent | null {
    if (!this.config) return null;

    const analysis = this.config.codebaseAnalysis;
    const ext = path.extname(filename);
    const dirName = path.dirname(filename);

    // Check if services go in services folder
    if (filename.toLowerCase().includes('service') && !dirName.includes('service')) {
      const servicesFolder = analysis.folderStructure.find(f =>
        f.toLowerCase().includes('service')
      );
      if (servicesFolder) {
        const correctPath = `${servicesFolder}/${path.basename(filename)}`;
        return {
          id: `drift-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          timestamp: new Date().toISOString(),
          type: 'wrong_location',
          severity: 'warning',
          filePath: filename,
          message: `Service file should be in the services folder`,
          expected: `${servicesFolder}/`,
          actual: dirName,
          suggestion: `Move to ${correctPath}`,
          fixInstruction: `STOP. You created "${filename}" in the wrong location. Services belong in "${servicesFolder}/". Move the file to "${correctPath}" before continuing.`,
        };
      }
    }

    // Check if components go in components folder
    if (
      (ext === '.tsx' || ext === '.jsx') &&
      !dirName.includes('component') &&
      !dirName.includes('page') &&
      !dirName.includes('app')
    ) {
      const componentsFolder = analysis.folderStructure.find(f =>
        f.toLowerCase().includes('component')
      );
      if (componentsFolder && !filename.includes('index')) {
        const correctPath = `${componentsFolder}/${path.basename(filename)}`;
        return {
          id: `drift-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          timestamp: new Date().toISOString(),
          type: 'wrong_location',
          severity: 'info',
          filePath: filename,
          message: `Component file might belong in components folder`,
          expected: `${componentsFolder}/`,
          actual: dirName || '(root)',
          suggestion: `Consider moving to ${correctPath}`,
          fixInstruction: `NOTE: You created "${filename}" but components typically go in "${componentsFolder}/". Consider moving to "${correctPath}" if this is a reusable component.`,
        };
      }
    }

    return null;
  }

  private recordDrift(event: DriftEvent): void {
    if (!this.session) return;

    this.session.driftEvents.push(event);
    this.emit('drift', event);

    // In strict mode, emit block event for critical drift
    if (this.config?.strictMode && event.severity === 'critical') {
      this.emit('block', event);
    }
  }

  private detectCase(name: string): string {
    if (name.includes('-')) return 'kebab-case';
    if (name.includes('_')) return 'snake_case';
    if (name[0] === name[0].toUpperCase()) return 'PascalCase';
    return 'camelCase';
  }

  private convertCase(name: string, targetCase: string): string {
    // Normalize to words
    const words = name
      .replace(/[-_]/g, ' ')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .toLowerCase()
      .split(' ')
      .filter(Boolean);

    switch (targetCase) {
      case 'kebab-case':
        return words.join('-');
      case 'snake_case':
        return words.join('_');
      case 'PascalCase':
        return words.map(w => w[0].toUpperCase() + w.slice(1)).join('');
      case 'camelCase':
        return words[0] + words.slice(1).map(w => w[0].toUpperCase() + w.slice(1)).join('');
      default:
        return name;
    }
  }
}

// ============ SINGLETON INSTANCE ============

// Global monitor instance (one per process)
export const executionMonitor = new ExecutionMonitor();

// ============ HELPER FUNCTIONS ============

/**
 * Format drift report for display
 */
export function formatDriftReport(session: MonitorSession): string {
  const lines: string[] = [
    `## Execution Monitor Report`,
    ``,
    `**Session:** ${session.sessionId}`,
    `**Started:** ${session.startedAt}`,
    `**Status:** ${session.status}`,
    ``,
    `### Activity`,
    `- Files created: ${session.filesCreated.length}`,
    `- Files modified: ${session.filesModified.length}`,
    `- Files deleted: ${session.filesDeleted.length}`,
    ``,
  ];

  if (session.driftEvents.length === 0) {
    lines.push(`### Drift Events: None detected`);
  } else {
    lines.push(`### Drift Events (${session.driftEvents.length})`);
    lines.push(``);

    const critical = session.driftEvents.filter(e => e.severity === 'critical');
    const warnings = session.driftEvents.filter(e => e.severity === 'warning');
    const info = session.driftEvents.filter(e => e.severity === 'info');

    if (critical.length > 0) {
      lines.push(`#### Critical (${critical.length})`);
      for (const event of critical) {
        lines.push(`- **${event.type}**: ${event.message}`);
        lines.push(`  - File: \`${event.filePath}\``);
        if (event.suggestion) lines.push(`  - Fix: ${event.suggestion}`);
      }
      lines.push(``);
    }

    if (warnings.length > 0) {
      lines.push(`#### Warnings (${warnings.length})`);
      for (const event of warnings) {
        lines.push(`- **${event.type}**: ${event.message}`);
        lines.push(`  - File: \`${event.filePath}\``);
        if (event.suggestion) lines.push(`  - Fix: ${event.suggestion}`);
      }
      lines.push(``);
    }

    if (info.length > 0) {
      lines.push(`#### Info (${info.length})`);
      for (const event of info) {
        lines.push(`- ${event.type}: ${event.message} (\`${event.filePath}\`)`);
      }
    }
  }

  return lines.join('\n');
}
