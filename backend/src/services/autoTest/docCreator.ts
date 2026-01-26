/**
 * Documentation Creator
 *
 * Generates "what was implemented + what to test" documents.
 * Uses LLM to analyze code and docs, then creates a comprehensive test plan.
 */

import { messageCompletionWithUsage } from '../../providers/anthropic.js';
import { readProjectDocs, ProjectDocs, ImplementedFeature, findRelatedCodeFiles } from './docReader.js';
import { getProjectInsights, AgentInsights } from './agentLogReader.js';
import * as fs from 'fs';
import * as path from 'path';

export interface TestableItem {
  name: string;
  description: string;
  category: 'ui' | 'api' | 'logic' | 'integration' | 'performance';
  priority: 'critical' | 'high' | 'medium' | 'low';
  testApproach: string;
  relatedFiles: string[];
}

export interface ImplementationReport {
  projectRoot: string;
  generatedAt: string;

  // What was implemented
  summary: string;
  features: ImplementedFeature[];
  filesCreated: string[];
  filesModified: string[];

  // What to test
  testableItems: TestableItem[];
  testPlan: string;

  // Agent insights (if available)
  agentConcerns?: string[];
  mustHave?: string[];
  mustNot?: string[];
}

export interface CreateReportInput {
  projectRoot: string;
  filesCreated?: string[];
  filesModified?: string[];
  plan?: {
    brief?: string;
    intentText?: string;
    mustHave?: string[];
    mustNot?: string[];
    doneLooksLike?: string;
  };
  baseUrl?: string;
}

/**
 * Create a comprehensive implementation report with test plan
 */
export async function createImplementationReport(input: CreateReportInput): Promise<ImplementationReport> {
  const { projectRoot, filesCreated = [], filesModified = [], plan } = input;

  // Read project documentation
  let projectDocs: ProjectDocs;
  try {
    projectDocs = await readProjectDocs(projectRoot);
  } catch {
    projectDocs = {
      projectRoot,
      scannedAt: new Date().toISOString(),
      docFiles: [],
      features: [],
      summary: 'Could not read project documentation',
    };
  }

  // Get agent insights (from ROUNDTABLE_*.md)
  let insights: AgentInsights | null = null;
  try {
    insights = await getProjectInsights(projectRoot);
  } catch {
    // Continue without insights
  }

  // Generate testable items from features
  const testableItems: TestableItem[] = [];

  for (const feature of projectDocs.features) {
    // Find related code files
    const relatedFiles = findRelatedCodeFiles(projectRoot, feature.name);

    testableItems.push({
      name: feature.name,
      description: feature.description,
      category: categorizeFeature(feature),
      priority: prioritizeFeature(feature, insights),
      testApproach: generateTestApproach(feature),
      relatedFiles,
    });
  }

  // Add items from filesCreated/Modified
  for (const file of [...filesCreated, ...filesModified]) {
    const existing = testableItems.find(t => t.relatedFiles.includes(file));
    if (!existing) {
      testableItems.push({
        name: `Test ${path.basename(file)}`,
        description: `Verify ${file} works correctly`,
        category: categorizeFile(file),
        priority: 'medium',
        testApproach: `Check that ${path.basename(file)} functions as expected`,
        relatedFiles: [file],
      });
    }
  }

  // Add items from agent insights
  if (insights) {
    for (const concern of insights.concerns) {
      testableItems.push({
        name: `Verify: ${concern.concern}`,
        description: concern.concern,
        category: mapAgentCategory(concern.category),
        priority: mapAgentPriority(concern.priority),
        testApproach: `Test that ${concern.concern} is addressed`,
        relatedFiles: [],
      });
    }
  }

  // Generate the test plan using LLM
  const testPlan = await generateTestPlan(projectDocs, testableItems, insights, plan);

  // Build the summary
  const summary = buildSummary(projectDocs, filesCreated, filesModified, plan);

  return {
    projectRoot,
    generatedAt: new Date().toISOString(),
    summary,
    features: projectDocs.features,
    filesCreated,
    filesModified,
    testableItems,
    testPlan,
    agentConcerns: insights?.concerns.map(c => c.concern),
    mustHave: insights?.mustHave || plan?.mustHave,
    mustNot: insights?.mustNot || plan?.mustNot,
  };
}

/**
 * Categorize a feature for testing
 */
function categorizeFeature(feature: ImplementedFeature): TestableItem['category'] {
  const name = feature.name.toLowerCase();
  const desc = feature.description.toLowerCase();

  if (name.includes('api') || name.includes('endpoint') || desc.includes('api')) return 'api';
  if (name.includes('ui') || name.includes('component') || name.includes('button') || name.includes('form')) return 'ui';
  if (name.includes('performance') || name.includes('speed') || name.includes('optimize')) return 'performance';
  if (name.includes('integration') || name.includes('connect')) return 'integration';
  return 'logic';
}

/**
 * Categorize a file for testing
 */
function categorizeFile(file: string): TestableItem['category'] {
  const lower = file.toLowerCase();

  if (lower.includes('route') || lower.includes('api') || lower.includes('endpoint')) return 'api';
  if (lower.includes('component') || lower.includes('.tsx') || lower.includes('.vue') || lower.includes('.svelte')) return 'ui';
  if (lower.includes('test') || lower.includes('spec')) return 'logic';
  if (lower.includes('integration')) return 'integration';
  return 'logic';
}

/**
 * Prioritize a feature based on insights
 */
function prioritizeFeature(feature: ImplementedFeature, insights: AgentInsights | null): TestableItem['priority'] {
  const name = feature.name.toLowerCase();

  // Check if mentioned in mustHave
  if (insights?.mustHave.some(m => name.includes(m.toLowerCase().split(' ')[0]))) {
    return 'critical';
  }

  // Check if mentioned in concerns
  if (insights?.concerns.some(c => c.priority === 'high')) {
    return 'high';
  }

  // Default based on feature type
  if (feature.type === 'fix') return 'high';
  if (feature.type === 'api') return 'high';
  return 'medium';
}

/**
 * Generate test approach for a feature
 */
function generateTestApproach(feature: ImplementedFeature): string {
  switch (feature.type) {
    case 'api':
      return `Test API endpoints: verify request/response, error handling, authentication`;
    case 'component':
      return `Test UI component: verify rendering, user interactions, state changes`;
    case 'fix':
      return `Regression test: verify the bug is fixed and no new issues introduced`;
    case 'enhancement':
      return `Verify enhancement works as expected with edge cases`;
    default:
      return `Functional test: verify feature works end-to-end`;
  }
}

/**
 * Map agent concern type to test category
 */
function mapAgentCategory(type: string): TestableItem['category'] {
  switch (type) {
    case 'ui': return 'ui';
    case 'api': return 'api';
    case 'performance': return 'performance';
    case 'security': return 'integration';
    default: return 'logic';
  }
}

/**
 * Map agent severity to priority
 */
function mapAgentPriority(severity: string): TestableItem['priority'] {
  switch (severity) {
    case 'high': return 'critical';
    case 'medium': return 'high';
    case 'low': return 'medium';
    default: return 'medium';
  }
}

/**
 * Build a summary of what was implemented
 */
function buildSummary(
  docs: ProjectDocs,
  filesCreated: string[],
  filesModified: string[],
  plan?: CreateReportInput['plan']
): string {
  const lines: string[] = [];

  if (plan?.brief) {
    lines.push(`## Intent`);
    lines.push(plan.brief);
    lines.push('');
  }

  lines.push(`## Implementation Summary`);
  lines.push(`- ${docs.features.length} feature(s) documented`);
  lines.push(`- ${filesCreated.length} file(s) created`);
  lines.push(`- ${filesModified.length} file(s) modified`);
  lines.push('');

  if (docs.features.length > 0) {
    lines.push(`## Features Implemented`);
    for (const f of docs.features.slice(0, 10)) {
      lines.push(`- **${f.name}**: ${f.description.slice(0, 100)}...`);
    }
    if (docs.features.length > 10) {
      lines.push(`- ... and ${docs.features.length - 10} more`);
    }
  }

  return lines.join('\n');
}

/**
 * Generate a test plan using LLM
 */
async function generateTestPlan(
  docs: ProjectDocs,
  testableItems: TestableItem[],
  insights: AgentInsights | null,
  plan?: CreateReportInput['plan']
): Promise<string> {
  // Build context for the LLM
  const context = `
PROJECT DOCUMENTATION:
${docs.docFiles.map(d => `[${d.type}] ${d.path}: ${d.title || 'No title'}`).join('\n')}

FEATURES FOUND:
${docs.features.map(f => `- ${f.name} (${f.type}): ${f.description.slice(0, 100)}`).join('\n')}

TESTABLE ITEMS:
${testableItems.map(t => `- [${t.priority}] ${t.name} (${t.category})`).join('\n')}

${insights ? `AGENT CONCERNS:
${insights.concerns.map(c => `- [${c.priority}] ${c.concern}`).join('\n')}

MUST HAVE:
${insights.mustHave.join('\n')}

MUST NOT:
${insights.mustNot.join('\n')}` : ''}

${plan?.doneLooksLike ? `SUCCESS CRITERIA:\n${plan.doneLooksLike}` : ''}
`;

  const prompt = `Based on the project documentation and analysis above, create a concise test plan.

Format your response as a markdown document with:
1. **Summary** - 2-3 sentences about what needs testing
2. **Critical Tests** - Must-pass tests (from mustHave and high-priority items)
3. **Functional Tests** - Main feature tests
4. **Edge Cases** - From agent concerns and mustNot
5. **Recommended Test Order** - Which tests to run first

Keep it actionable and specific. Use bullet points.`;

  try {
    const response = await messageCompletionWithUsage(
      'You are a QA engineer creating a test plan.',
      `${context}\n\n${prompt}`,
      'sonnet-4'
    );
    return response.content;
  } catch {
    // Fallback to basic plan
    return generateBasicTestPlan(testableItems, insights);
  }
}

/**
 * Generate a basic test plan without LLM
 */
function generateBasicTestPlan(items: TestableItem[], insights: AgentInsights | null): string {
  const lines: string[] = [];

  lines.push('# Test Plan\n');

  lines.push('## Critical Tests');
  const critical = items.filter(i => i.priority === 'critical' || i.priority === 'high');
  for (const item of critical) {
    lines.push(`- [ ] ${item.name}`);
    lines.push(`  - ${item.testApproach}`);
  }

  lines.push('\n## Functional Tests');
  const functional = items.filter(i => i.priority === 'medium');
  for (const item of functional.slice(0, 10)) {
    lines.push(`- [ ] ${item.name}`);
  }

  if (insights?.mustNot.length) {
    lines.push('\n## Negative Tests (Must NOT)');
    for (const mustNot of insights.mustNot) {
      lines.push(`- [ ] Verify: ${mustNot} does NOT happen`);
    }
  }

  lines.push('\n## Recommended Order');
  lines.push('1. Critical tests first');
  lines.push('2. API tests');
  lines.push('3. UI tests');
  lines.push('4. Edge cases');

  return lines.join('\n');
}

/**
 * Save report to file
 */
export function saveReport(report: ImplementationReport, outputPath: string): void {
  const dir = path.dirname(outputPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  // Save JSON version
  fs.writeFileSync(outputPath, JSON.stringify(report, null, 2));

  // Save markdown version
  const mdPath = outputPath.replace('.json', '.md');
  const md = formatReportAsMarkdown(report);
  fs.writeFileSync(mdPath, md);
}

/**
 * Format report as markdown
 */
function formatReportAsMarkdown(report: ImplementationReport): string {
  const lines: string[] = [];

  lines.push('# Implementation Report');
  lines.push(`Generated: ${report.generatedAt}\n`);

  lines.push(report.summary);
  lines.push('');

  lines.push('---\n');
  lines.push(report.testPlan);

  if (report.agentConcerns?.length) {
    lines.push('\n---\n');
    lines.push('## Agent Concerns');
    for (const concern of report.agentConcerns) {
      lines.push(`- ⚠️ ${concern}`);
    }
  }

  return lines.join('\n');
}
