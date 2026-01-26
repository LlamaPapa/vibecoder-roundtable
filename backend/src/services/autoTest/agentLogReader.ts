/**
 * Agent Log Reader
 *
 * Reads roundtable artifacts (architect, implementer, skeptic reviews)
 * to include their concerns in test planning.
 *
 * Gap 2: Agent logs should inform what we test.
 */

import * as fs from 'fs';
import * as path from 'path';

export interface AgentConcern {
  role: 'architect' | 'implementer' | 'skeptic';
  concern: string;
  category: 'risk' | 'edge-case' | 'validation' | 'constraint' | 'unknown';
  priority: 'high' | 'medium' | 'low';
}

export interface AgentReview {
  role: 'architect' | 'implementer' | 'skeptic';
  model: string;
  content: string;
  generatedAt: string;
}

export interface RoundtableArtifact {
  path: string;
  snapshotId: string;
  timestamp: string;
  architect: AgentReview;
  implementer: AgentReview;
  skeptic: AgentReview;
}

export interface AgentInsights {
  concerns: AgentConcern[];
  mustHave: string[];
  mustNot: string[];
  edgeCases: string[];
  validationChecks: string[];
  stopConditions: string[];
}

/**
 * Find the most recent roundtable artifact for a project
 */
export async function findLatestRoundtable(projectRoot: string): Promise<RoundtableArtifact | null> {
  // Check common artifact locations
  const artifactDirs = [
    path.join(projectRoot, 'artifacts'),
    path.join(projectRoot, '..', 'artifacts'),
    path.resolve(process.cwd(), '..', 'artifacts'),
    path.resolve(process.cwd(), 'artifacts'),
  ];

  for (const dir of artifactDirs) {
    if (!fs.existsSync(dir)) continue;

    const files = fs.readdirSync(dir)
      .filter(f => f.startsWith('ROUNDTABLE_') && f.endsWith('.md'))
      .sort()
      .reverse(); // Most recent first

    if (files.length > 0) {
      const latestFile = path.join(dir, files[0]);
      return parseRoundtableArtifact(latestFile);
    }
  }

  return null;
}

/**
 * Find roundtable artifacts by snapshot ID
 */
export async function findRoundtableBySnapshot(
  projectRoot: string,
  snapshotId: string
): Promise<RoundtableArtifact | null> {
  const artifactDirs = [
    path.join(projectRoot, 'artifacts'),
    path.join(projectRoot, '..', 'artifacts'),
    path.resolve(process.cwd(), '..', 'artifacts'),
  ];

  for (const dir of artifactDirs) {
    if (!fs.existsSync(dir)) continue;

    const files = fs.readdirSync(dir)
      .filter(f => f.startsWith('ROUNDTABLE_') && f.includes(snapshotId.slice(0, 8)));

    if (files.length > 0) {
      const file = path.join(dir, files[0]);
      return parseRoundtableArtifact(file);
    }
  }

  return null;
}

/**
 * Parse a roundtable markdown file into structured data
 */
function parseRoundtableArtifact(filePath: string): RoundtableArtifact | null {
  try {
    const content = fs.readFileSync(filePath, 'utf-8');
    const filename = path.basename(filePath);

    // Extract timestamp and snapshot ID from filename
    // Format: ROUNDTABLE_2024-01-15T12-30-00-000Z_abc12345.md
    const match = filename.match(/ROUNDTABLE_(.+?)_([a-f0-9]+)\.md/i);
    const timestamp = match?.[1]?.replace(/-/g, ':').replace(/T(\d+):(\d+):(\d+):(\d+)Z/, 'T$1:$2:$3.$4Z') || '';
    const snapshotId = match?.[2] || '';

    // Parse architect review
    const architectMatch = content.match(/## Architect Review[\s\S]*?Model: (.+?)[\s\S]*?Generated: (.+?)[\s\S]*?\n\n([\s\S]*?)(?=\n---|\n## |$)/);
    const architect: AgentReview = {
      role: 'architect',
      model: architectMatch?.[1]?.trim() || 'unknown',
      generatedAt: architectMatch?.[2]?.trim() || '',
      content: architectMatch?.[3]?.trim() || '',
    };

    // Parse implementer review
    const implementerMatch = content.match(/## Implementer Review[\s\S]*?Model: (.+?)[\s\S]*?Generated: (.+?)[\s\S]*?\n\n([\s\S]*?)(?=\n---|\n## |$)/);
    const implementer: AgentReview = {
      role: 'implementer',
      model: implementerMatch?.[1]?.trim() || 'unknown',
      generatedAt: implementerMatch?.[2]?.trim() || '',
      content: implementerMatch?.[3]?.trim() || '',
    };

    // Parse skeptic review
    const skepticMatch = content.match(/## Skeptic Review[\s\S]*?Model: (.+?)[\s\S]*?Generated: (.+?)[\s\S]*?\n\n([\s\S]*?)(?=\n---|\n## |$)/);
    const skeptic: AgentReview = {
      role: 'skeptic',
      model: skepticMatch?.[1]?.trim() || 'unknown',
      generatedAt: skepticMatch?.[2]?.trim() || '',
      content: skepticMatch?.[3]?.trim() || '',
    };

    return {
      path: filePath,
      snapshotId,
      timestamp,
      architect,
      implementer,
      skeptic,
    };
  } catch (error) {
    console.error('Failed to parse roundtable artifact:', error);
    return null;
  }
}

/**
 * Extract concerns and insights from a roundtable artifact
 */
export function extractInsights(artifact: RoundtableArtifact): AgentInsights {
  const concerns: AgentConcern[] = [];
  const mustHave: string[] = [];
  const mustNot: string[] = [];
  const edgeCases: string[] = [];
  const validationChecks: string[] = [];
  const stopConditions: string[] = [];

  // Extract from architect
  extractFromArchitect(artifact.architect.content, concerns, mustHave, mustNot, validationChecks);

  // Extract from implementer
  extractFromImplementer(artifact.implementer.content, concerns, edgeCases, validationChecks);

  // Extract from skeptic (main source of concerns)
  extractFromSkeptic(artifact.skeptic.content, concerns, edgeCases, stopConditions);

  return {
    concerns,
    mustHave: dedupe(mustHave),
    mustNot: dedupe(mustNot),
    edgeCases: dedupe(edgeCases),
    validationChecks: dedupe(validationChecks),
    stopConditions: dedupe(stopConditions),
  };
}

/**
 * Extract concerns from architect review
 */
function extractFromArchitect(
  content: string,
  concerns: AgentConcern[],
  mustHave: string[],
  mustNot: string[],
  validationChecks: string[]
): void {
  // Look for scope creep risks
  const scopeCreepMatch = content.match(/scope creep|NOT do|must not|explicitly NOT|excluded|out of scope/gi);
  if (scopeCreepMatch) {
    // Find the section
    const section = extractSection(content, 'scope', 'NOT');
    if (section) {
      const items = extractBulletItems(section);
      items.forEach(item => {
        mustNot.push(item);
        concerns.push({
          role: 'architect',
          concern: item,
          category: 'constraint',
          priority: 'medium',
        });
      });
    }
  }

  // Look for guardrails
  const guardrailsSection = extractSection(content, 'Guardrails', 'Definition of Done');
  if (guardrailsSection) {
    const items = extractBulletItems(guardrailsSection);
    items.forEach(item => {
      mustHave.push(item);
      concerns.push({
        role: 'architect',
        concern: `Guardrail: ${item}`,
        category: 'constraint',
        priority: 'high',
      });
    });
  }

  // Look for validation requirements
  const validationSection = extractSection(content, 'Validation', 'VALIDATION');
  if (validationSection) {
    const items = extractBulletItems(validationSection);
    items.forEach(item => {
      validationChecks.push(item);
    });
  }
}

/**
 * Extract concerns from implementer review
 */
function extractFromImplementer(
  content: string,
  concerns: AgentConcern[],
  edgeCases: string[],
  validationChecks: string[]
): void {
  // Look for edge cases
  const edgeCaseSection = extractSection(content, 'edge case', 'failure mode');
  if (edgeCaseSection) {
    const items = extractBulletItems(edgeCaseSection);
    items.forEach(item => {
      edgeCases.push(item);
      concerns.push({
        role: 'implementer',
        concern: item,
        category: 'edge-case',
        priority: 'medium',
      });
    });
  }

  // Look for smoke test checklist
  const smokeTestSection = extractSection(content, 'smoke test', 'checklist');
  if (smokeTestSection) {
    const items = extractBulletItems(smokeTestSection);
    items.forEach(item => {
      validationChecks.push(item);
    });
  }

  // Look for UNKNOWN markers
  const unknownMatches = content.match(/UNKNOWN:?\s*([^\n]+)/gi);
  if (unknownMatches) {
    unknownMatches.forEach(match => {
      const item = match.replace(/UNKNOWN:?\s*/i, '').trim();
      concerns.push({
        role: 'implementer',
        concern: `Unknown: ${item}`,
        category: 'unknown',
        priority: 'high',
      });
    });
  }
}

/**
 * Extract concerns from skeptic review (main source of concerns)
 */
function extractFromSkeptic(
  content: string,
  concerns: AgentConcern[],
  edgeCases: string[],
  stopConditions: string[]
): void {
  // Skeptic is the main source of failure modes
  // Look for numbered lists of ways this could fail

  // Extract "top N ways this could fail"
  const failSection = extractSection(content, 'fail', 'ways this could');
  if (failSection) {
    const items = extractNumberedItems(failSection);
    items.forEach(item => {
      concerns.push({
        role: 'skeptic',
        concern: item,
        category: 'risk',
        priority: 'high',
      });
      edgeCases.push(item);
    });
  }

  // Look for hidden complexity
  const complexitySection = extractSection(content, 'hidden complexity', 'sounds easy but');
  if (complexitySection) {
    const items = extractBulletItems(complexitySection);
    items.forEach(item => {
      concerns.push({
        role: 'skeptic',
        concern: `Hidden complexity: ${item}`,
        category: 'risk',
        priority: 'medium',
      });
    });
  }

  // Look for safety/privacy risks
  const safetySection = extractSection(content, 'safety', 'privacy', 'security');
  if (safetySection) {
    const items = extractBulletItems(safetySection);
    items.forEach(item => {
      concerns.push({
        role: 'skeptic',
        concern: `Safety: ${item}`,
        category: 'risk',
        priority: 'high',
      });
    });
  }

  // Look for "Do now" vs "Defer" mitigations
  const doNowMatch = content.match(/Do now[:\s]*([\s\S]*?)(?=Defer|$)/i);
  if (doNowMatch) {
    const items = extractBulletItems(doNowMatch[1]);
    items.forEach(item => {
      stopConditions.push(`Must be done: ${item}`);
    });
  }

  // Extract all bullet points as potential concerns
  const allBullets = extractAllBullets(content);
  allBullets.forEach(bullet => {
    // Check if it's a risk-related bullet
    if (/fail|break|wrong|error|crash|missing|timeout|leak|security|privacy/i.test(bullet)) {
      if (!concerns.find(c => c.concern === bullet)) {
        concerns.push({
          role: 'skeptic',
          concern: bullet,
          category: categorize(bullet),
          priority: prioritize(bullet),
        });
      }
    }
  });
}

/**
 * Extract a section from content by keyword
 */
function extractSection(content: string, ...keywords: string[]): string | null {
  for (const keyword of keywords) {
    const regex = new RegExp(`(${keyword}[^\\n]*\\n[\\s\\S]*?)(?=\\n##|\\n---|\n\n[A-Z]|$)`, 'i');
    const match = content.match(regex);
    if (match) return match[1];
  }
  return null;
}

/**
 * Extract bullet items from a section
 */
function extractBulletItems(section: string): string[] {
  const items: string[] = [];
  const matches = section.match(/^[\s]*[-*•]\s+(.+)$/gm);
  if (matches) {
    matches.forEach(match => {
      const item = match.replace(/^[\s]*[-*•]\s+/, '').trim();
      if (item.length > 5) {
        items.push(item);
      }
    });
  }
  return items;
}

/**
 * Extract numbered items from a section
 */
function extractNumberedItems(section: string): string[] {
  const items: string[] = [];
  const matches = section.match(/^\s*\d+[.)]\s+(.+)$/gm);
  if (matches) {
    matches.forEach(match => {
      const item = match.replace(/^\s*\d+[.)]\s+/, '').trim();
      if (item.length > 5) {
        items.push(item);
      }
    });
  }
  return items;
}

/**
 * Extract all bullet points from content
 */
function extractAllBullets(content: string): string[] {
  const items: string[] = [];
  const matches = content.match(/^[\s]*[-*•]\s+(.+)$/gm);
  if (matches) {
    matches.forEach(match => {
      const item = match.replace(/^[\s]*[-*•]\s+/, '').trim();
      if (item.length > 10 && item.length < 200) {
        items.push(item);
      }
    });
  }
  return items;
}

/**
 * Categorize a concern based on keywords
 */
function categorize(text: string): AgentConcern['category'] {
  const lower = text.toLowerCase();

  if (/fail|break|crash|error/.test(lower)) return 'risk';
  if (/edge|corner|boundary|missing|empty|null/.test(lower)) return 'edge-case';
  if (/check|verify|validate|test|assert/.test(lower)) return 'validation';
  if (/must|require|constrain|limit|restrict/.test(lower)) return 'constraint';

  return 'unknown';
}

/**
 * Prioritize a concern based on keywords
 */
function prioritize(text: string): AgentConcern['priority'] {
  const lower = text.toLowerCase();

  if (/critical|must|security|safety|crash|data loss|privacy/.test(lower)) return 'high';
  if (/should|recommend|important|fail|break/.test(lower)) return 'medium';

  return 'low';
}

/**
 * Remove duplicates from an array
 */
function dedupe(arr: string[]): string[] {
  return [...new Set(arr)];
}

/**
 * Format insights for inclusion in test spec generation
 */
export function formatInsightsForTestSpec(insights: AgentInsights): string {
  const sections: string[] = [];

  if (insights.concerns.length > 0) {
    const highPriority = insights.concerns.filter(c => c.priority === 'high');
    if (highPriority.length > 0) {
      sections.push(`HIGH PRIORITY CONCERNS FROM AGENTS:\n${highPriority.map(c => `- [${c.role}] ${c.concern}`).join('\n')}`);
    }
  }

  if (insights.mustHave.length > 0) {
    sections.push(`MUST VERIFY:\n${insights.mustHave.map(m => `- ${m}`).join('\n')}`);
  }

  if (insights.mustNot.length > 0) {
    sections.push(`MUST NOT HAPPEN:\n${insights.mustNot.map(m => `- ${m}`).join('\n')}`);
  }

  if (insights.edgeCases.length > 0) {
    sections.push(`EDGE CASES TO TEST:\n${insights.edgeCases.slice(0, 5).map(e => `- ${e}`).join('\n')}`);
  }

  if (insights.validationChecks.length > 0) {
    sections.push(`VALIDATION CHECKS:\n${insights.validationChecks.slice(0, 5).map(v => `- ${v}`).join('\n')}`);
  }

  return sections.join('\n\n');
}

/**
 * Get all available insights for a project
 */
export async function getProjectInsights(projectRoot: string): Promise<AgentInsights | null> {
  const artifact = await findLatestRoundtable(projectRoot);
  if (!artifact) return null;

  return extractInsights(artifact);
}
