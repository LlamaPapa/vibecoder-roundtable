/**
 * Codebase Analysis Routes
 *
 * Endpoints for analyzing project codebases to extract patterns,
 * conventions, and existing resources.
 */

import { Router, Request, Response } from 'express';
import { analyzeCodebase, formatAnalysisForPrompt, CodebaseAnalysis } from '../services/codebaseAnalyzer.js';
import * as path from 'path';
import * as fs from 'fs';

const router = Router();

// In-memory cache for analysis results (keyed by projectRoot)
const analysisCache = new Map<string, { analysis: CodebaseAnalysis; cachedAt: number }>();
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

/**
 * POST /api/codebase/analyze
 *
 * Analyze a project codebase and return patterns/conventions.
 * Results are cached for 5 minutes.
 */
router.post('/analyze', async (req: Request, res: Response) => {
  const { projectRoot, forceRefresh } = req.body as {
    projectRoot: string;
    forceRefresh?: boolean;
  };

  if (!projectRoot) {
    res.status(400).json({ error: 'projectRoot is required' });
    return;
  }

  // Resolve and validate path
  const resolvedPath = path.resolve(projectRoot);
  if (!fs.existsSync(resolvedPath)) {
    res.status(404).json({ error: `Project root does not exist: ${resolvedPath}` });
    return;
  }

  // Check cache
  if (!forceRefresh) {
    const cached = analysisCache.get(resolvedPath);
    if (cached && Date.now() - cached.cachedAt < CACHE_TTL_MS) {
      res.json({
        ...cached.analysis,
        fromCache: true,
      });
      return;
    }
  }

  try {
    const analysis = await analyzeCodebase(resolvedPath);

    // Cache the result
    analysisCache.set(resolvedPath, {
      analysis,
      cachedAt: Date.now(),
    });

    res.json({
      ...analysis,
      fromCache: false,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: `Analysis failed: ${message}` });
  }
});

/**
 * POST /api/codebase/analyze-for-prompt
 *
 * Analyze a project and return formatted text suitable for injection into prompts.
 */
router.post('/analyze-for-prompt', async (req: Request, res: Response) => {
  const { projectRoot, forceRefresh } = req.body as {
    projectRoot: string;
    forceRefresh?: boolean;
  };

  if (!projectRoot) {
    res.status(400).json({ error: 'projectRoot is required' });
    return;
  }

  const resolvedPath = path.resolve(projectRoot);
  if (!fs.existsSync(resolvedPath)) {
    res.status(404).json({ error: `Project root does not exist: ${resolvedPath}` });
    return;
  }

  try {
    // Check cache first
    let analysis: CodebaseAnalysis;
    const cached = analysisCache.get(resolvedPath);

    if (!forceRefresh && cached && Date.now() - cached.cachedAt < CACHE_TTL_MS) {
      analysis = cached.analysis;
    } else {
      analysis = await analyzeCodebase(resolvedPath);
      analysisCache.set(resolvedPath, {
        analysis,
        cachedAt: Date.now(),
      });
    }

    const promptText = formatAnalysisForPrompt(analysis);

    res.json({
      promptText,
      analysis,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: `Analysis failed: ${message}` });
  }
});

/**
 * DELETE /api/codebase/cache
 *
 * Clear the analysis cache (useful for forcing refresh).
 */
router.delete('/cache', (req: Request, res: Response) => {
  const { projectRoot } = req.body as { projectRoot?: string };

  if (projectRoot) {
    const resolvedPath = path.resolve(projectRoot);
    analysisCache.delete(resolvedPath);
    res.json({ cleared: 1 });
  } else {
    const count = analysisCache.size;
    analysisCache.clear();
    res.json({ cleared: count });
  }
});

export default router;
