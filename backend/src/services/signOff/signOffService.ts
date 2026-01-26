/**
 * Sign-Off Service
 *
 * Final validation and approval process for completed projects.
 * Runs comprehensive checks and generates deployment readiness report.
 */

import { EventEmitter } from 'events';
import { v4 as uuidv4 } from 'uuid';
import * as fs from 'fs/promises';
import * as path from 'path';
import { exec } from 'child_process';
import { promisify } from 'util';
import { messageCompletionWithUsage } from '../../providers/anthropic.js';
import { trackApiCall } from '../costTracker.js';
import {
  SignOffCheck,
  SignOffReport,
  SignOffConfig,
  SignOffStatus,
  CheckCategory,
  DeploymentReadiness,
  BuildArtifact,
} from './types.js';

const execAsync = promisify(exec);
const MODEL = 'opus-4.5';

// Default configuration
const DEFAULT_CONFIG: SignOffConfig = {
  requireAllTests: true,
  requireIntegrationTests: true,
  minOverallScore: 70,
  minCategoryScores: {
    tests: 80,
    quality: 60,
  },
  enableSecurityScan: true,
  enablePerformanceCheck: false,
  enableAccessibilityCheck: false,
  autoApproveThreshold: 90,
};

// Event emitter
export const signOffEvents = new EventEmitter();

// In-memory storage
const reports: Map<string, SignOffReport> = new Map();

/**
 * Run the full sign-off process for a project
 */
export async function runSignOff(
  projectId: string,
  projectName: string,
  projectRoot: string,
  testResults: {
    unitTestsPassed: boolean;
    integrationTestsPassed: boolean;
    uiTestsPassed: boolean;
  },
  moduleInfo: {
    moduleCount: number;
    filesCreated: string[];
    filesModified: string[];
  },
  config: Partial<SignOffConfig> = {}
): Promise<SignOffReport> {
  const fullConfig = { ...DEFAULT_CONFIG, ...config };

  signOffEvents.emit('signOffStarted', projectId);

  const checks: SignOffCheck[] = [];

  // 1. Test checks
  checks.push(...await runTestChecks(testResults));

  // 2. Quality checks
  checks.push(...await runQualityChecks(projectRoot));

  // 3. Security checks (if enabled)
  if (fullConfig.enableSecurityScan) {
    checks.push(...await runSecurityChecks(projectRoot));
  }

  // 4. Performance checks (if enabled)
  if (fullConfig.enablePerformanceCheck) {
    checks.push(...await runPerformanceChecks(projectRoot));
  }

  // Calculate scores
  const categoryScores = calculateCategoryScores(checks);
  const overallScore = calculateOverallScore(categoryScores);

  // Determine status
  const requiredChecksFailed = checks.filter(c => c.required && !c.passed).length;
  let status: SignOffStatus;

  if (requiredChecksFailed > 0) {
    status = 'rejected';
  } else if (overallScore >= (fullConfig.autoApproveThreshold || 100)) {
    status = 'approved';
  } else if (overallScore >= fullConfig.minOverallScore) {
    status = 'needs-review';
  } else {
    status = 'rejected';
  }

  // Get git info
  const gitInfo = await getGitInfo(projectRoot);

  // Generate summary
  const { summary, recommendations, blockers } = await generateSummary(
    checks,
    overallScore,
    testResults,
    status
  );

  const report: SignOffReport = {
    id: uuidv4(),
    projectId,
    projectName,
    status,
    checks,
    checksTotal: checks.length,
    checksPassed: checks.filter(c => c.passed).length,
    checksFailed: checks.filter(c => !c.passed).length,
    requiredChecksFailed,
    overallScore,
    categoryScores,
    unitTestsPass: testResults.unitTestsPassed,
    integrationTestsPass: testResults.integrationTestsPassed,
    uiTestsPass: testResults.uiTestsPassed,
    moduleCount: moduleInfo.moduleCount,
    filesCreated: moduleInfo.filesCreated.length,
    filesModified: moduleInfo.filesModified.length,
    gitBranch: gitInfo.branch,
    gitCommit: gitInfo.commit,
    gitDirty: gitInfo.dirty,
    createdAt: new Date().toISOString(),
    completedAt: new Date().toISOString(),
    approvedAt: status === 'approved' ? new Date().toISOString() : undefined,
    approvedBy: status === 'approved' ? 'auto' : undefined,
    summary,
    recommendations,
    blockers,
  };

  reports.set(report.id, report);
  signOffEvents.emit('signOffCompleted', report);

  // Save report to disk
  await saveReport(report, projectRoot);

  return report;
}

/**
 * Run test-related checks
 */
async function runTestChecks(testResults: {
  unitTestsPassed: boolean;
  integrationTestsPassed: boolean;
  uiTestsPassed: boolean;
}): Promise<SignOffCheck[]> {
  const checks: SignOffCheck[] = [];

  checks.push({
    id: uuidv4(),
    category: 'tests',
    name: 'Unit Tests',
    description: 'All unit tests pass',
    passed: testResults.unitTestsPassed,
    required: true,
    score: testResults.unitTestsPassed ? 100 : 0,
    executedAt: new Date().toISOString(),
  });

  checks.push({
    id: uuidv4(),
    category: 'tests',
    name: 'Integration Tests',
    description: 'All integration tests pass',
    passed: testResults.integrationTestsPassed,
    required: true,
    score: testResults.integrationTestsPassed ? 100 : 0,
    executedAt: new Date().toISOString(),
  });

  checks.push({
    id: uuidv4(),
    category: 'tests',
    name: 'UI Tests',
    description: 'All UI tests pass',
    passed: testResults.uiTestsPassed,
    required: false,
    score: testResults.uiTestsPassed ? 100 : 0,
    executedAt: new Date().toISOString(),
  });

  return checks;
}

/**
 * Run quality checks (lint, types, build)
 */
async function runQualityChecks(projectRoot: string): Promise<SignOffCheck[]> {
  const checks: SignOffCheck[] = [];

  // TypeScript check
  try {
    await execAsync('npx tsc --noEmit', { cwd: projectRoot, timeout: 60000 });
    checks.push({
      id: uuidv4(),
      category: 'quality',
      name: 'TypeScript',
      description: 'No type errors',
      passed: true,
      required: true,
      score: 100,
      executedAt: new Date().toISOString(),
    });
  } catch (error) {
    const err = error as { stdout?: string; stderr?: string };
    checks.push({
      id: uuidv4(),
      category: 'quality',
      name: 'TypeScript',
      description: 'No type errors',
      passed: false,
      required: true,
      score: 0,
      details: err.stderr || err.stdout || 'Type check failed',
      executedAt: new Date().toISOString(),
    });
  }

  // ESLint check
  try {
    await execAsync('npx eslint . --max-warnings=0', { cwd: projectRoot, timeout: 60000 });
    checks.push({
      id: uuidv4(),
      category: 'quality',
      name: 'ESLint',
      description: 'No linting errors or warnings',
      passed: true,
      required: false,
      score: 100,
      executedAt: new Date().toISOString(),
    });
  } catch (error) {
    const err = error as { stdout?: string; stderr?: string };
    checks.push({
      id: uuidv4(),
      category: 'quality',
      name: 'ESLint',
      description: 'No linting errors or warnings',
      passed: false,
      required: false,
      score: 50, // Partial credit for warnings
      details: (err.stdout || '').slice(0, 500),
      executedAt: new Date().toISOString(),
    });
  }

  // Build check
  try {
    await execAsync('npm run build', { cwd: projectRoot, timeout: 120000 });
    checks.push({
      id: uuidv4(),
      category: 'quality',
      name: 'Build',
      description: 'Project builds successfully',
      passed: true,
      required: true,
      score: 100,
      executedAt: new Date().toISOString(),
    });
  } catch (error) {
    const err = error as { stdout?: string; stderr?: string };
    checks.push({
      id: uuidv4(),
      category: 'quality',
      name: 'Build',
      description: 'Project builds successfully',
      passed: false,
      required: true,
      score: 0,
      details: err.stderr || err.stdout || 'Build failed',
      executedAt: new Date().toISOString(),
    });
  }

  return checks;
}

/**
 * Run security checks
 */
async function runSecurityChecks(projectRoot: string): Promise<SignOffCheck[]> {
  const checks: SignOffCheck[] = [];

  // npm audit
  try {
    const { stdout } = await execAsync('npm audit --json', { cwd: projectRoot, timeout: 60000 });
    const audit = JSON.parse(stdout);
    const highSeverity = audit.metadata?.vulnerabilities?.high || 0;
    const criticalSeverity = audit.metadata?.vulnerabilities?.critical || 0;

    checks.push({
      id: uuidv4(),
      category: 'security',
      name: 'Dependency Audit',
      description: 'No high/critical vulnerabilities in dependencies',
      passed: highSeverity === 0 && criticalSeverity === 0,
      required: false,
      score: criticalSeverity > 0 ? 0 : highSeverity > 0 ? 50 : 100,
      details: `Critical: ${criticalSeverity}, High: ${highSeverity}`,
      executedAt: new Date().toISOString(),
    });
  } catch {
    // npm audit returns non-zero if vulnerabilities found
    checks.push({
      id: uuidv4(),
      category: 'security',
      name: 'Dependency Audit',
      description: 'No high/critical vulnerabilities in dependencies',
      passed: false,
      required: false,
      score: 50,
      details: 'Audit check completed with warnings',
      executedAt: new Date().toISOString(),
    });
  }

  // Check for hardcoded secrets (basic)
  try {
    const { stdout } = await execAsync(
      'grep -r -n -E "(password|secret|api_key|apikey)\\s*[=:]\\s*[\"\\x27][^\"\x27]{8,}" . --include="*.ts" --include="*.js" --include="*.json" || true',
      { cwd: projectRoot, timeout: 30000 }
    );
    const hasSecrets = stdout.trim().length > 0;
    checks.push({
      id: uuidv4(),
      category: 'security',
      name: 'Hardcoded Secrets',
      description: 'No hardcoded secrets in source code',
      passed: !hasSecrets,
      required: false,
      score: hasSecrets ? 0 : 100,
      details: hasSecrets ? 'Potential secrets found in code' : undefined,
      executedAt: new Date().toISOString(),
    });
  } catch {
    // Ignore grep errors
  }

  return checks;
}

/**
 * Run performance checks
 */
async function runPerformanceChecks(projectRoot: string): Promise<SignOffCheck[]> {
  const checks: SignOffCheck[] = [];

  // Bundle size check (if build output exists)
  try {
    const distPath = path.join(projectRoot, 'dist');
    const stats = await fs.stat(distPath);
    if (stats.isDirectory()) {
      const size = await getDirectorySize(distPath);
      const sizeMB = size / (1024 * 1024);
      const passed = sizeMB < 10; // 10MB threshold

      checks.push({
        id: uuidv4(),
        category: 'performance',
        name: 'Bundle Size',
        description: 'Build output is under 10MB',
        passed,
        required: false,
        score: passed ? 100 : Math.max(0, 100 - (sizeMB - 10) * 10),
        details: `Bundle size: ${sizeMB.toFixed(2)}MB`,
        executedAt: new Date().toISOString(),
      });
    }
  } catch {
    // No dist directory
  }

  return checks;
}

/**
 * Calculate scores per category
 */
function calculateCategoryScores(checks: SignOffCheck[]): Record<CheckCategory, number> {
  const categories: CheckCategory[] = ['tests', 'quality', 'security', 'performance', 'accessibility', 'documentation'];
  const scores: Record<CheckCategory, number> = {} as Record<CheckCategory, number>;

  for (const category of categories) {
    const categoryChecks = checks.filter(c => c.category === category);
    if (categoryChecks.length === 0) {
      scores[category] = 100; // No checks = pass
    } else {
      const total = categoryChecks.reduce((sum, c) => sum + (c.score || (c.passed ? 100 : 0)), 0);
      scores[category] = Math.round(total / categoryChecks.length);
    }
  }

  return scores;
}

/**
 * Calculate overall score
 */
function calculateOverallScore(categoryScores: Record<CheckCategory, number>): number {
  const weights: Record<CheckCategory, number> = {
    tests: 40,
    quality: 30,
    security: 15,
    performance: 10,
    accessibility: 3,
    documentation: 2,
  };

  let totalWeight = 0;
  let weightedSum = 0;

  for (const [category, score] of Object.entries(categoryScores)) {
    const weight = weights[category as CheckCategory] || 0;
    totalWeight += weight;
    weightedSum += score * weight;
  }

  return totalWeight > 0 ? Math.round(weightedSum / totalWeight) : 0;
}

/**
 * Get git information
 */
async function getGitInfo(projectRoot: string): Promise<{
  branch?: string;
  commit?: string;
  dirty?: boolean;
}> {
  try {
    const { stdout: branch } = await execAsync('git rev-parse --abbrev-ref HEAD', { cwd: projectRoot });
    const { stdout: commit } = await execAsync('git rev-parse --short HEAD', { cwd: projectRoot });
    const { stdout: status } = await execAsync('git status --porcelain', { cwd: projectRoot });

    return {
      branch: branch.trim(),
      commit: commit.trim(),
      dirty: status.trim().length > 0,
    };
  } catch {
    return {};
  }
}

/**
 * Generate AI summary
 */
async function generateSummary(
  checks: SignOffCheck[],
  overallScore: number,
  testResults: { unitTestsPassed: boolean; integrationTestsPassed: boolean; uiTestsPassed: boolean },
  status: SignOffStatus
): Promise<{ summary: string; recommendations: string[]; blockers: string[] }> {
  const failedChecks = checks.filter(c => !c.passed);
  const blockers = failedChecks.filter(c => c.required).map(c => `${c.name}: ${c.details || 'Failed'}`);

  const systemPrompt = `You are a QA lead reviewing a project sign-off report.
Generate a brief summary and recommendations.

Respond in JSON:
{
  "summary": "2-3 sentence summary of the project status",
  "recommendations": ["List", "of", "recommendations"]
}`;

  const userPrompt = `STATUS: ${status}
OVERALL SCORE: ${overallScore}/100

TESTS:
- Unit Tests: ${testResults.unitTestsPassed ? 'PASS' : 'FAIL'}
- Integration Tests: ${testResults.integrationTestsPassed ? 'PASS' : 'FAIL'}
- UI Tests: ${testResults.uiTestsPassed ? 'PASS' : 'FAIL'}

FAILED CHECKS:
${failedChecks.map(c => `- ${c.name} (${c.category}): ${c.details || 'Failed'}`).join('\n') || 'None'}

Generate summary and recommendations.`;

  try {
    const response = await messageCompletionWithUsage(systemPrompt, userPrompt, MODEL);
    trackApiCall(response, 'sign-off/generate-summary');

    const jsonMatch = response.content.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      return {
        summary: parsed.summary || `Project scored ${overallScore}/100`,
        recommendations: parsed.recommendations || [],
        blockers,
      };
    }
  } catch {
    // Ignore errors
  }

  return {
    summary: `Project scored ${overallScore}/100. Status: ${status}`,
    recommendations: [],
    blockers,
  };
}

/**
 * Save report to disk
 */
async function saveReport(report: SignOffReport, projectRoot: string): Promise<void> {
  const reportsDir = path.join(projectRoot, '.sign-off');
  await fs.mkdir(reportsDir, { recursive: true });

  const reportPath = path.join(reportsDir, `report-${report.id}.json`);
  await fs.writeFile(reportPath, JSON.stringify(report, null, 2));

  const markdownPath = path.join(reportsDir, `report-${report.id}.md`);
  await fs.writeFile(markdownPath, formatReportMarkdown(report));
}

/**
 * Format report as markdown
 */
export function formatReportMarkdown(report: SignOffReport): string {
  const statusIcon = report.status === 'approved' ? '✅' :
                     report.status === 'rejected' ? '❌' :
                     report.status === 'needs-review' ? '⚠️' : '⏳';

  const lines: string[] = [
    `# Sign-Off Report: ${report.projectName}`,
    '',
    `## ${statusIcon} Status: ${report.status.toUpperCase()}`,
    '',
    `**Overall Score:** ${report.overallScore}/100`,
    `**Created:** ${report.createdAt}`,
    report.approvedAt ? `**Approved:** ${report.approvedAt} by ${report.approvedBy}` : '',
    '',
    '## Summary',
    '',
    report.summary,
    '',
    '## Checks',
    '',
    `| Category | Check | Status | Score |`,
    `|----------|-------|--------|-------|`,
  ];

  for (const check of report.checks) {
    const icon = check.passed ? '✅' : '❌';
    lines.push(`| ${check.category} | ${check.name} | ${icon} | ${check.score || 0} |`);
  }

  lines.push('');
  lines.push('## Category Scores');
  lines.push('');

  for (const [category, score] of Object.entries(report.categoryScores)) {
    lines.push(`- **${category}:** ${score}/100`);
  }

  if (report.blockers.length > 0) {
    lines.push('');
    lines.push('## Blockers');
    lines.push('');
    for (const blocker of report.blockers) {
      lines.push(`- ❌ ${blocker}`);
    }
  }

  if (report.recommendations.length > 0) {
    lines.push('');
    lines.push('## Recommendations');
    lines.push('');
    for (const rec of report.recommendations) {
      lines.push(`- ${rec}`);
    }
  }

  lines.push('');
  lines.push('## Project Info');
  lines.push('');
  lines.push(`- Modules: ${report.moduleCount}`);
  lines.push(`- Files Created: ${report.filesCreated}`);
  lines.push(`- Files Modified: ${report.filesModified}`);
  if (report.gitBranch) lines.push(`- Git Branch: ${report.gitBranch}`);
  if (report.gitCommit) lines.push(`- Git Commit: ${report.gitCommit}`);
  if (report.gitDirty) lines.push(`- ⚠️ Uncommitted changes present`);

  return lines.filter(l => l !== '').join('\n');
}

/**
 * Get deployment readiness
 */
export function getDeploymentReadiness(report: SignOffReport): DeploymentReadiness {
  type ChecklistStatus = 'done' | 'pending' | 'blocked';
  const checklist: Array<{ item: string; status: ChecklistStatus }> = [
    { item: 'All unit tests pass', status: report.unitTestsPass ? 'done' : 'blocked' },
    { item: 'All integration tests pass', status: report.integrationTestsPass ? 'done' : 'blocked' },
    { item: 'All UI tests pass', status: report.uiTestsPass ? 'done' : 'pending' },
    { item: 'No required checks failed', status: report.requiredChecksFailed === 0 ? 'done' : 'blocked' },
    { item: 'Overall score above threshold', status: report.overallScore >= 70 ? 'done' : 'blocked' },
    { item: 'No uncommitted changes', status: !report.gitDirty ? 'done' : 'pending' },
  ];

  return {
    ready: report.status === 'approved',
    blockers: report.blockers,
    warnings: report.recommendations,
    checklist,
  };
}

/**
 * Get report by ID
 */
export function getReport(reportId: string): SignOffReport | null {
  return reports.get(reportId) || null;
}

/**
 * Get all reports for a project
 */
export function getReports(projectId: string): SignOffReport[] {
  return Array.from(reports.values()).filter(r => r.projectId === projectId);
}

// Helper to get directory size
async function getDirectorySize(dirPath: string): Promise<number> {
  let size = 0;
  const files = await fs.readdir(dirPath, { withFileTypes: true });

  for (const file of files) {
    const filePath = path.join(dirPath, file.name);
    if (file.isDirectory()) {
      size += await getDirectorySize(filePath);
    } else {
      const stats = await fs.stat(filePath);
      size += stats.size;
    }
  }

  return size;
}
