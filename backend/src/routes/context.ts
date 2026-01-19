import { Router, Request, Response } from 'express';
import fs from 'fs/promises';
import path from 'path';
import { CANONICAL_DOCS, ContextResponse, DocMeta } from '../types/index.js';

const router = Router();

async function readDocMeta(projectRoot: string, docName: string): Promise<DocMeta> {
  const docPath = path.join(projectRoot, 'context', docName);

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

  const contextDir = path.join(absoluteRoot, 'context');
  try {
    await fs.access(contextDir);
  } catch {
    // context/ folder doesn't exist - return all docs as missing
    const response: ContextResponse = {
      projectRoot: absoluteRoot,
      docs: CANONICAL_DOCS.map((name) => ({
        name,
        path: path.join(contextDir, name),
        content: '',
        lastModified: '',
        exists: false,
      })),
      missing: [...CANONICAL_DOCS],
      loadedAt: new Date().toISOString(),
    };
    res.json(response);
    return;
  }

  // Read all canonical docs
  const docs = await Promise.all(
    CANONICAL_DOCS.map((docName) => readDocMeta(absoluteRoot, docName))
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
