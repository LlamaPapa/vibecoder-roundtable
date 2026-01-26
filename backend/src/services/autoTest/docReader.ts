/**
 * Documentation Reader
 *
 * Scans a project for documentation files and extracts what was implemented.
 * Reads: README, markdown files, code comments, JSDoc, etc.
 */

import * as fs from 'fs';
import * as path from 'path';

export interface DocFile {
  path: string;
  type: 'readme' | 'markdown' | 'jsdoc' | 'comment' | 'changelog';
  content: string;
  title?: string;
}

export interface ImplementedFeature {
  name: string;
  description: string;
  source: string; // which doc file it came from
  files?: string[]; // related code files
  type: 'feature' | 'component' | 'api' | 'fix' | 'enhancement';
}

export interface ProjectDocs {
  projectRoot: string;
  scannedAt: string;
  docFiles: DocFile[];
  features: ImplementedFeature[];
  summary: string;
}

// File patterns to scan for documentation
const DOC_PATTERNS = [
  '**/README.md',
  '**/README.txt',
  '**/CHANGELOG.md',
  '**/CHANGES.md',
  '**/docs/**/*.md',
  '**/documentation/**/*.md',
];

// Directories to skip
const SKIP_DIRS = [
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  'coverage',
  '__pycache__',
  '.venv',
  'venv',
];

/**
 * Find all documentation files in a project
 */
export function findDocFiles(projectRoot: string): string[] {
  const docFiles: string[] = [];

  function scanDir(dir: string): void {
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });

      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);

        if (entry.isDirectory()) {
          // Skip excluded directories
          if (!SKIP_DIRS.includes(entry.name)) {
            scanDir(fullPath);
          }
        } else if (entry.isFile()) {
          // Check if it's a doc file
          const lowerName = entry.name.toLowerCase();
          if (
            lowerName === 'readme.md' ||
            lowerName === 'readme.txt' ||
            lowerName === 'changelog.md' ||
            lowerName === 'changes.md' ||
            (lowerName.endsWith('.md') && (dir.includes('/docs') || dir.includes('/documentation')))
          ) {
            docFiles.push(fullPath);
          }
        }
      }
    } catch {
      // Skip directories we can't read
    }
  }

  scanDir(projectRoot);
  return docFiles;
}

/**
 * Classify a documentation file
 */
function classifyDocFile(filePath: string): DocFile['type'] {
  const name = path.basename(filePath).toLowerCase();

  if (name === 'readme.md' || name === 'readme.txt') return 'readme';
  if (name === 'changelog.md' || name === 'changes.md') return 'changelog';
  return 'markdown';
}

/**
 * Extract title from markdown content
 */
function extractTitle(content: string): string | undefined {
  const match = content.match(/^#\s+(.+)$/m);
  return match?.[1]?.trim();
}

/**
 * Read and parse a documentation file
 */
function readDocFile(filePath: string, projectRoot: string): DocFile {
  const content = fs.readFileSync(filePath, 'utf-8');
  const relativePath = path.relative(projectRoot, filePath);

  return {
    path: relativePath,
    type: classifyDocFile(filePath),
    content,
    title: extractTitle(content),
  };
}

/**
 * Extract features from markdown content
 */
function extractFeaturesFromMarkdown(content: string, source: string): ImplementedFeature[] {
  const features: ImplementedFeature[] = [];

  // Look for ## headings that indicate features
  const sections = content.split(/^##\s+/m);

  for (const section of sections.slice(1)) {
    const lines = section.split('\n');
    const heading = lines[0]?.trim();
    const body = lines.slice(1).join('\n').trim();

    if (!heading) continue;

    // Skip common non-feature sections
    const skipHeadings = ['installation', 'setup', 'getting started', 'license', 'contributing', 'table of contents', 'toc'];
    if (skipHeadings.some(s => heading.toLowerCase().includes(s))) continue;

    // Determine feature type from heading
    let type: ImplementedFeature['type'] = 'feature';
    const lowerHeading = heading.toLowerCase();
    if (lowerHeading.includes('api') || lowerHeading.includes('endpoint')) type = 'api';
    if (lowerHeading.includes('component')) type = 'component';
    if (lowerHeading.includes('fix') || lowerHeading.includes('bug')) type = 'fix';
    if (lowerHeading.includes('enhancement') || lowerHeading.includes('improvement')) type = 'enhancement';

    // Extract first paragraph as description
    const firstParagraph = body.split('\n\n')[0]?.trim() || '';

    if (firstParagraph.length > 10) {
      features.push({
        name: heading,
        description: firstParagraph.slice(0, 500),
        source,
        type,
      });
    }
  }

  // Also look for bullet points under "Features" or "What's New"
  const featuresMatch = content.match(/##\s*(Features|What's New|Highlights)[^\n]*\n([\s\S]*?)(?=\n##|\n$|$)/i);
  if (featuresMatch) {
    const bulletPoints = featuresMatch[2].match(/^[-*]\s+(.+)$/gm);
    if (bulletPoints) {
      for (const bullet of bulletPoints) {
        const text = bullet.replace(/^[-*]\s+/, '').trim();
        if (text.length > 5 && text.length < 200) {
          features.push({
            name: text.split(/[:.]/)[0] || text,
            description: text,
            source,
            type: 'feature',
          });
        }
      }
    }
  }

  return features;
}

/**
 * Read all documentation from a project
 */
export async function readProjectDocs(projectRoot: string): Promise<ProjectDocs> {
  const docFilePaths = findDocFiles(projectRoot);
  const docFiles: DocFile[] = [];
  const allFeatures: ImplementedFeature[] = [];

  for (const filePath of docFilePaths) {
    try {
      const doc = readDocFile(filePath, projectRoot);
      docFiles.push(doc);

      // Extract features from each doc
      const features = extractFeaturesFromMarkdown(doc.content, doc.path);
      allFeatures.push(...features);
    } catch {
      // Skip files we can't read
    }
  }

  // Generate summary
  const summary = generateDocSummary(docFiles, allFeatures);

  return {
    projectRoot,
    scannedAt: new Date().toISOString(),
    docFiles,
    features: allFeatures,
    summary,
  };
}

/**
 * Generate a summary of the documentation
 */
function generateDocSummary(docs: DocFile[], features: ImplementedFeature[]): string {
  const lines: string[] = [];

  lines.push(`Found ${docs.length} documentation file(s)`);

  // Group docs by type
  const byType: Record<string, number> = {};
  for (const doc of docs) {
    byType[doc.type] = (byType[doc.type] || 0) + 1;
  }

  for (const [type, count] of Object.entries(byType)) {
    lines.push(`  - ${type}: ${count}`);
  }

  lines.push('');
  lines.push(`Extracted ${features.length} feature(s)`);

  // Group features by type
  const featuresByType: Record<string, number> = {};
  for (const f of features) {
    featuresByType[f.type] = (featuresByType[f.type] || 0) + 1;
  }

  for (const [type, count] of Object.entries(featuresByType)) {
    lines.push(`  - ${type}: ${count}`);
  }

  return lines.join('\n');
}

/**
 * Find code files that might be related to a feature
 */
export function findRelatedCodeFiles(projectRoot: string, featureName: string): string[] {
  const related: string[] = [];
  const keywords = featureName.toLowerCase().split(/\s+/).filter(w => w.length > 3);

  function scanDir(dir: string): void {
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });

      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);

        if (entry.isDirectory()) {
          if (!SKIP_DIRS.includes(entry.name)) {
            scanDir(fullPath);
          }
        } else if (entry.isFile()) {
          const ext = path.extname(entry.name).toLowerCase();
          if (['.ts', '.tsx', '.js', '.jsx', '.py', '.go', '.rs', '.vue', '.svelte'].includes(ext)) {
            // Check if filename contains any keyword
            const lowerName = entry.name.toLowerCase();
            if (keywords.some(k => lowerName.includes(k))) {
              related.push(path.relative(projectRoot, fullPath));
            }
          }
        }
      }
    } catch {
      // Skip
    }
  }

  scanDir(projectRoot);
  return related.slice(0, 10); // Limit to 10 files
}
