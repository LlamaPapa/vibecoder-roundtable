import { Router, Request, Response } from 'express';
import fs from 'fs/promises';
import path from 'path';
import { Snapshot, RoundtableResult, SavedArtifacts, AlignmentData, AlignClarifyingQuestion } from '../types/index.js';

const router = Router();

function buildContextHeader(snapshot: Snapshot): string {
  const docList = snapshot.docs
    .filter((d) => d.exists)
    .map((d) => `- ${d.name} (modified: ${d.lastModified})`)
    .join('\n');

  const missingList = snapshot.missing.length > 0
    ? `- Missing: ${snapshot.missing.join(', ')}`
    : '';

  return `## Context Used
- Project Root: ${snapshot.projectRoot}
- Snapshot ID: ${snapshot.snapshotId}
- Locked At: ${snapshot.lockedAt}
- Docs Included:
${docList}
${missingList}

---

`;
}

router.post('/save', async (req: Request, res: Response) => {
  const { snapshot, reviews, planText, docUpdatesText } = req.body as {
    snapshot: Snapshot;
    reviews: RoundtableResult;
    planText: string;
    docUpdatesText: string;
  };

  if (!snapshot || !reviews || !planText) {
    res.status(400).json({ error: 'snapshot, reviews, and planText are required' });
    return;
  }

  // Get artifacts directory (relative to backend)
  const artifactsDir = path.resolve(process.cwd(), '..', 'artifacts');

  try {
    await fs.mkdir(artifactsDir, { recursive: true });
  } catch {
    // Directory might already exist
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const shortId = snapshot.snapshotId.slice(0, 8);
  const prefix = `${timestamp}_${shortId}`;

  const contextHeader = buildContextHeader(snapshot);

  // Build brief content
  const briefContent = `# BRIEF

${contextHeader}

${snapshot.briefText}
`;

  // Build roundtable content
  const roundtableContent = `# ROUNDTABLE

${contextHeader}

## Architect Review
Model: ${reviews.architect.model}
Generated: ${reviews.architect.generatedAt}

${reviews.architect.content}

---

## Implementer Review
Model: ${reviews.implementer.model}
Generated: ${reviews.implementer.generatedAt}

${reviews.implementer.content}

---

## Skeptic Review
Model: ${reviews.skeptic.model}
Generated: ${reviews.skeptic.generatedAt}

${reviews.skeptic.content}
`;

  const briefFile = `BRIEF_${prefix}.md`;
  const roundtableFile = `ROUNDTABLE_${prefix}.md`;
  const planFile = `PLAN_${prefix}.md`;
  const docUpdatesFile = `DOC_UPDATES_${prefix}.md`;

  try {
    await Promise.all([
      fs.writeFile(path.join(artifactsDir, briefFile), briefContent),
      fs.writeFile(path.join(artifactsDir, roundtableFile), roundtableContent),
      fs.writeFile(path.join(artifactsDir, planFile), planText),
      fs.writeFile(path.join(artifactsDir, docUpdatesFile), docUpdatesText || '## DOC_UPDATES_REQUIRED\n\nNo updates specified.'),
    ]);

    const result: SavedArtifacts = {
      briefFile,
      roundtableFile,
      planFile,
      docUpdatesFile,
      savedAt: new Date().toISOString(),
    };

    res.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: `Failed to save artifacts: ${message}` });
  }
});

// Save alignment artifact (ALIGNMENT.md)
router.post('/save-alignment', async (req: Request, res: Response) => {
  const { projectRoot, alignment } = req.body as {
    projectRoot: string;
    alignment: AlignmentData;
  };

  if (!projectRoot || !alignment) {
    res.status(400).json({ error: 'projectRoot and alignment are required' });
    return;
  }

  // Get artifacts directory (relative to backend)
  const artifactsDir = path.resolve(process.cwd(), '..', 'artifacts');

  try {
    await fs.mkdir(artifactsDir, { recursive: true });
  } catch {
    // Directory might already exist
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');

  // Build ALIGNMENT.md content
  const decisionsSection = Object.keys(alignment.decisions).length > 0
    ? alignment.clarifyingQuestions
        .map(q => {
          const answer = alignment.decisions[q.id];
          const option = q.options.find(o => o.value === answer);
          return `- **${q.question}**\n  Answer: ${option?.label || answer || 'Not answered'}`;
        })
        .join('\n\n')
    : 'No clarifying questions answered.';

  const alignmentContent = `# ALIGNMENT

Generated: ${alignment.generatedAt}
Project: ${projectRoot}

---

## Discussion

${alignment.discussion}

---

## Decisions

${decisionsSection}

---

## Summary

This alignment document captures the initial discussion and clarifying decisions made before generating the formal brief. Use this as context for the Roundtable review.
`;

  const alignmentFile = `ALIGNMENT_${timestamp}.md`;

  try {
    await fs.writeFile(path.join(artifactsDir, alignmentFile), alignmentContent);

    res.json({
      alignmentFile,
      savedAt: new Date().toISOString(),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    res.status(500).json({ error: `Failed to save alignment: ${message}` });
  }
});

export default router;
