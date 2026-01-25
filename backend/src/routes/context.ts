import { Router, Request, Response } from 'express';
import fs from 'fs/promises';
import path from 'path';
import { CANONICAL_DOCS, ContextResponse, DocMeta } from '../types/index.js';
import {
  generateContextFile,
  contextFileExists,
  readContextFile,
  deleteContextFile,
  exportPlanForClaudeCode,
} from '../services/contextGenerator.js';

const router = Router();

// Read a doc from a specific base directory
async function readDocMeta(baseDir: string, docName: string): Promise<DocMeta> {
  const docPath = path.join(baseDir, docName);

  try {
    const stats = await fs.stat(docPath);
    const content = await fs.readFile(docPath, 'utf-8');

    return {
      name: docName,
      path: docPath,
      content,
      lastModified: stats.mtime.toISOString(),
      exists: true,
    };
  } catch {
    return {
      name: docName,
      path: docPath,
      content: '',
      lastModified: '',
      exists: false,
    };
  }
}

// Determine where docs are located: {root}/context/ or {root}/ directly
async function findDocsDirectory(projectRoot: string): Promise<string> {
  const contextDir = path.join(projectRoot, 'context');
  
  // First, check if context/ folder exists
  try {
    await fs.access(contextDir);
    // Check if it has at least one canonical doc
    for (const docName of CANONICAL_DOCS) {
      try {
        await fs.access(path.join(contextDir, docName));
        return contextDir; // Found docs in context/
      } catch {
        // Continue checking
      }
    }
  } catch {
    // context/ doesn't exist
  }
  
  // Fallback: check if docs exist in project root directly
  for (const docName of CANONICAL_DOCS) {
    try {
      await fs.access(path.join(projectRoot, docName));
      return projectRoot; // Found docs in root
    } catch {
      // Continue checking
    }
  }
  
  // Default to context/ (will show all as missing)
  return contextDir;
}

router.get('/', async (req: Request, res: Response) => {
  const projectRoot = req.query.projectRoot as string;

  if (!projectRoot) {
    res.status(400).json({ error: 'projectRoot query parameter is required' });
    return;
  }

  // Security: ensure projectRoot is absolute and exists
  const absoluteRoot = path.resolve(projectRoot);

  try {
    await fs.access(absoluteRoot);
  } catch {
    res.status(404).json({ error: `Project root not found: ${absoluteRoot}` });
    return;
  }

  // Find where docs are located (context/ subfolder or root directly)
  const docsDir = await findDocsDirectory(absoluteRoot);

  // Read all canonical docs from the detected location
  const docs = await Promise.all(
    CANONICAL_DOCS.map((docName) => readDocMeta(docsDir, docName))
  );

  const missing = docs.filter((d) => !d.exists).map((d) => d.name);

  const response: ContextResponse = {
    projectRoot: absoluteRoot,
    docs,
    missing,
    loadedAt: new Date().toISOString(),
  };

  res.json(response);
});

// ============ CONTEXT FILE GENERATOR ============

/**
 * Generate .claude-context.md for a project
 *
 * Body:
 * - projectRoot: string (required)
 * - includeExamples?: boolean (default: true)
 * - includeDriftRules?: boolean (default: true)
 * - customRules?: string[] (additional rules)
 * - forceRefresh?: boolean (force fresh analysis)
 */
router.post('/generate', async (req: Request, res: Response) => {
  const {
    projectRoot,
    includeExamples,
    includeDriftRules,
    customRules,
    forceRefresh,
  } = req.body as {
    projectRoot: string;
    includeExamples?: boolean;
    includeDriftRules?: boolean;
    customRules?: string[];
    forceRefresh?: boolean;
  };

  if (!projectRoot) {
    res.status(400).json({ error: 'projectRoot is required' });
    return;
  }

  try {
    const result = await generateContextFile({
      projectRoot,
      includeExamples,
      includeDriftRules,
      customRules,
      forceRefresh,
    });

    res.json({
      success: true,
      message: 'Context file generated',
      filePath: result.filePath,
      generatedAt: result.generatedAt,
      analysis: {
        fileCount: result.analysis.fileCount,
        techStack: result.analysis.techStack,
        namingPatterns: result.analysis.namingPatterns,
        existingServices: result.analysis.existingServices,
        existingComponents: result.analysis.existingComponents,
        partial: result.analysis.partial,
        analysisTimeMs: result.analysis.analysisTimeMs,
      },
      contentPreview: result.content.substring(0, 500) + '...',
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: `Failed to generate context: ${message}` });
  }
});

/**
 * Check if .claude-context.md exists
 */
router.get('/file-exists', async (req: Request, res: Response) => {
  const { projectRoot } = req.query as { projectRoot: string };

  if (!projectRoot) {
    res.status(400).json({ error: 'projectRoot query parameter is required' });
    return;
  }

  try {
    const exists = await contextFileExists(projectRoot);

    res.json({
      exists,
      projectRoot,
      filePath: `${projectRoot}/.claude-context.md`,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: `Failed to check context file: ${message}` });
  }
});

/**
 * Read .claude-context.md content
 */
router.get('/file', async (req: Request, res: Response) => {
  const { projectRoot } = req.query as { projectRoot: string };

  if (!projectRoot) {
    res.status(400).json({ error: 'projectRoot query parameter is required' });
    return;
  }

  try {
    const content = await readContextFile(projectRoot);

    if (content === null) {
      res.status(404).json({
        error: 'Context file not found',
        projectRoot,
        filePath: `${projectRoot}/.claude-context.md`,
      });
      return;
    }

    res.json({
      exists: true,
      projectRoot,
      filePath: `${projectRoot}/.claude-context.md`,
      content,
      contentLength: content.length,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: `Failed to read context file: ${message}` });
  }
});

/**
 * Delete .claude-context.md
 */
router.delete('/file', async (req: Request, res: Response) => {
  const { projectRoot } = req.body as { projectRoot: string };

  if (!projectRoot) {
    res.status(400).json({ error: 'projectRoot is required' });
    return;
  }

  try {
    const deleted = await deleteContextFile(projectRoot);

    if (!deleted) {
      res.status(404).json({
        error: 'Context file not found or could not be deleted',
        projectRoot,
      });
      return;
    }

    res.json({
      success: true,
      message: 'Context file deleted',
      projectRoot,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: `Failed to delete context file: ${message}` });
  }
});

/**
 * Export plan with context for Claude Code
 * Creates .claude-context.md with both the plan AND codebase rules
 *
 * Body:
 * - projectRoot: string (required)
 * - planText: string (required) - The plan markdown to inject
 * - planTitle?: string (optional) - Title for the plan section
 */
router.post('/export', async (req: Request, res: Response) => {
  const { projectRoot, planText, planTitle } = req.body as {
    projectRoot: string;
    planText: string;
    planTitle?: string;
  };

  if (!projectRoot) {
    res.status(400).json({ error: 'projectRoot is required' });
    return;
  }

  if (!planText) {
    res.status(400).json({ error: 'planText is required' });
    return;
  }

  try {
    const result = await exportPlanForClaudeCode(projectRoot, planText, planTitle);

    res.json({
      success: true,
      message: 'Plan exported with context for Claude Code',
      filePath: result.filePath,
      generatedAt: result.generatedAt,
      analysis: {
        fileCount: result.analysis.fileCount,
        techStack: result.analysis.techStack,
        namingPatterns: result.analysis.namingPatterns,
        existingServices: result.analysis.existingServices,
        existingComponents: result.analysis.existingComponents,
      },
      contentPreview: result.content.substring(0, 500) + '...',
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: `Failed to export plan: ${message}` });
  }
});

export default router;
