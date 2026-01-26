/**
 * Proof Capture Service
 *
 * Generates proof reports from test results:
 * - Summary of what passed/failed
 * - Screenshots gallery
 * - Video link if available
 * - Markdown report for sharing
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { TestResult, ProofReport, TestScenario } from './types.js';

/**
 * Generate a proof report from test results
 */
export async function generateProofReport(
  scenario: TestScenario,
  result: TestResult,
  projectRoot: string,
  moduleId?: string,
  moduleName?: string
): Promise<ProofReport> {
  const reportId = uuidv4();
  const reportsDir = path.join(projectRoot, '.auto-test', 'reports');
  await fs.mkdir(reportsDir, { recursive: true });

  // Generate summary
  const passedSteps = result.stepResults.filter(s => s.success).length;
  const totalSteps = result.stepResults.length;
  const failedStep = result.stepResults.find(s => !s.success);

  let summary: string;
  if (result.success) {
    summary = `✅ All ${totalSteps} steps passed. ${scenario.name} is working correctly.`;
  } else {
    const failedIndex = result.stepResults.findIndex(s => !s.success);
    const step = scenario.steps[failedIndex];
    summary = `❌ Failed at step ${failedIndex + 1}/${totalSteps}: "${step?.description || 'Unknown'}"\nError: ${failedStep?.error || 'Unknown error'}`;
  }

  // Generate markdown report
  const markdown = generateMarkdownReport(scenario, result, summary);

  // Save report
  const reportFileName = `${reportId}.md`;
  const reportPath = path.join(reportsDir, reportFileName);
  await fs.writeFile(reportPath, markdown, 'utf-8');

  // Save JSON for structured access
  const jsonPath = path.join(reportsDir, `${reportId}.json`);
  const reportData = {
    id: reportId,
    moduleId,
    moduleName,
    scenario,
    result,
    summary,
    generatedAt: new Date().toISOString(),
  };
  await fs.writeFile(jsonPath, JSON.stringify(reportData, null, 2), 'utf-8');

  return {
    id: reportId,
    moduleId,
    moduleName,
    testResult: result,
    summary,
    reportPath,
    generatedAt: new Date().toISOString(),
  };
}

/**
 * Generate a markdown report
 */
function generateMarkdownReport(
  scenario: TestScenario,
  result: TestResult,
  summary: string
): string {
  const lines: string[] = [];

  // Header
  lines.push(`# Test Report: ${scenario.name}`);
  lines.push('');
  lines.push(`**Generated:** ${new Date().toISOString()}`);
  lines.push(`**Duration:** ${result.totalDuration}ms`);
  lines.push(`**Status:** ${result.success ? '✅ PASSED' : '❌ FAILED'}`);
  lines.push('');

  // Summary
  lines.push('## Summary');
  lines.push('');
  lines.push(summary);
  lines.push('');

  // Description
  lines.push('## Description');
  lines.push('');
  lines.push(scenario.description);
  lines.push('');

  // Steps
  lines.push('## Steps');
  lines.push('');
  lines.push('| # | Action | Description | Status | Duration |');
  lines.push('|---|--------|-------------|--------|----------|');

  scenario.steps.forEach((step, index) => {
    const stepResult = result.stepResults[index];
    const status = stepResult?.success ? '✅' : stepResult?.error ? '❌' : '⏭️';
    const duration = stepResult?.duration ? `${stepResult.duration}ms` : '-';
    lines.push(`| ${index + 1} | ${step.action} | ${step.description} | ${status} | ${duration} |`);
  });

  lines.push('');

  // Errors
  const errors = result.stepResults.filter(s => !s.success && s.error);
  if (errors.length > 0) {
    lines.push('## Errors');
    lines.push('');
    errors.forEach((err, index) => {
      lines.push(`### Error ${index + 1}`);
      lines.push('');
      lines.push('```');
      lines.push(err.error || 'Unknown error');
      lines.push('```');
      lines.push('');
    });
  }

  // Screenshots
  if (result.screenshotPaths.length > 0) {
    lines.push('## Screenshots');
    lines.push('');
    result.screenshotPaths.forEach((screenshotPath, index) => {
      const filename = path.basename(screenshotPath);
      lines.push(`![Step ${index + 1}](${filename})`);
    });
    lines.push('');
  }

  // Video
  if (result.videoPath) {
    lines.push('## Video');
    lines.push('');
    lines.push(`[View recording](${path.basename(result.videoPath)})`);
    lines.push('');
  }

  return lines.join('\n');
}

/**
 * Get all proof reports for a project
 */
export async function getProofReports(projectRoot: string): Promise<ProofReport[]> {
  const reportsDir = path.join(projectRoot, '.auto-test', 'reports');

  try {
    const files = await fs.readdir(reportsDir);
    const jsonFiles = files.filter(f => f.endsWith('.json'));

    const reports: ProofReport[] = [];
    for (const file of jsonFiles) {
      try {
        const content = await fs.readFile(path.join(reportsDir, file), 'utf-8');
        const data = JSON.parse(content);
        reports.push({
          id: data.id,
          moduleId: data.moduleId,
          moduleName: data.moduleName,
          testResult: data.result,
          summary: data.summary,
          reportPath: path.join(reportsDir, `${data.id}.md`),
          generatedAt: data.generatedAt,
        });
      } catch {
        // Skip invalid files
      }
    }

    return reports.sort((a, b) =>
      new Date(b.generatedAt).getTime() - new Date(a.generatedAt).getTime()
    );
  } catch {
    return [];
  }
}

/**
 * Get a specific proof report
 */
export async function getProofReport(
  projectRoot: string,
  reportId: string
): Promise<ProofReport | null> {
  const reportsDir = path.join(projectRoot, '.auto-test', 'reports');
  const jsonPath = path.join(reportsDir, `${reportId}.json`);

  try {
    const content = await fs.readFile(jsonPath, 'utf-8');
    const data = JSON.parse(content);
    return {
      id: data.id,
      moduleId: data.moduleId,
      moduleName: data.moduleName,
      testResult: data.result,
      summary: data.summary,
      reportPath: path.join(reportsDir, `${data.id}.md`),
      generatedAt: data.generatedAt,
    };
  } catch {
    return null;
  }
}
