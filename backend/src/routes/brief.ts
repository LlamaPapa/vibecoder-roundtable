import { Router, Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';
import fs from 'fs/promises';
import path from 'path';
import { CANONICAL_DOCS, Snapshot, DocMeta } from '../types/index.js';
import {
  getSessionIdFromRequest,
  copyConfirmationToSnapshot,
} from '../services/intentSession.js';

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

router.post('/lock', async (req: Request, res: Response) => {
  const { projectRoot, briefText } = req.body;

  if (!projectRoot) {
    res.status(400).json({ error: 'projectRoot is required' });
    return;
  }

  if (!briefText || typeof briefText !== 'string') {
    res.status(400).json({ error: 'briefText is required' });
    return;
  }

  const absoluteRoot = path.resolve(projectRoot);

  try {
    await fs.access(absoluteRoot);
  } catch {
    res.status(404).json({ error: `Project root not found: ${absoluteRoot}` });
    return;
  }

  // Read all docs fresh at lock time
  const docs = await Promise.all(
    CANONICAL_DOCS.map((docName) => readDocMeta(absoluteRoot, docName))
  );

  const missing = docs.filter((d) => !d.exists).map((d) => d.name);

  const snapshotId = uuidv4();

  const snapshot: Snapshot = {
    snapshotId,
    projectRoot: absoluteRoot,
    lockedAt: new Date().toISOString(),
    briefText,
    docs,
    missing,
  };

  // Copy intent confirmation from projectRoot to snapshotId
  // This allows Point B (synthesize) to work after confirmation at Point A
  const sessionId = getSessionIdFromRequest(req);
  const copied = copyConfirmationToSnapshot(sessionId, absoluteRoot, snapshotId);
  if (copied) {
    console.log(`[brief/lock] Copied intent confirmation from projectRoot to snapshotId=${snapshotId}`);
  }

  res.json(snapshot);
});

export default router;
