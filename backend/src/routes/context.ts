import { Router, Request, Response } from 'express';
import fs from 'fs/promises';
import path from 'path';
import { CANONICAL_DOCS, ContextResponse, DocMeta } from '../types/index.js';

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

export default router;
