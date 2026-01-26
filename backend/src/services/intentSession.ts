import crypto from 'crypto';
import type {
  IntentConfirmation,
  IntentSchema,
  IntentConfirmationSession,
} from '../types/index.js';

// Simple in-memory session storage (no persistence, session-scoped only)
// Maps sessionId -> IntentConfirmationSession
const sessions: Map<string, IntentConfirmationSession> = new Map();

// Create a hash of text for quick comparison
export function hashText(text: string): string {
  return crypto.createHash('sha256').update(text.trim()).digest('hex').slice(0, 16);
}

// Get or create session for a given sessionId
function getOrCreateSession(sessionId: string): IntentConfirmationSession {
  let session = sessions.get(sessionId);
  if (!session) {
    session = {
      intentConfirmationByProjectRoot: {},
      intentConfirmationBySnapshot: {},
      lastParaphraseByProjectRoot: {},
    };
    sessions.set(sessionId, session);
  }
  return session;
}

// Get confirmation state by projectRoot (for Point A, before snapshot exists)
export function getConfirmationByProjectRoot(
  sessionId: string,
  projectRoot: string
): IntentConfirmation | null {
  const session = sessions.get(sessionId);
  return session?.intentConfirmationByProjectRoot?.[projectRoot] ?? null;
}

// Get confirmation state by snapshotId (for Point B, after snapshot is locked)
export function getConfirmationBySnapshot(
  sessionId: string,
  snapshotId: string
): IntentConfirmation | null {
  const session = sessions.get(sessionId);
  return session?.intentConfirmationBySnapshot?.[snapshotId] ?? null;
}

// Set confirmation by projectRoot (Point A)
export function setConfirmationByProjectRoot(
  sessionId: string,
  projectRoot: string,
  confirmation: IntentConfirmation
): void {
  const session = getOrCreateSession(sessionId);
  session.intentConfirmationByProjectRoot[projectRoot] = confirmation;
}

// Set confirmation by snapshotId (Point B)
export function setConfirmationBySnapshot(
  sessionId: string,
  snapshotId: string,
  confirmation: IntentConfirmation
): void {
  const session = getOrCreateSession(sessionId);
  session.intentConfirmationBySnapshot[snapshotId] = confirmation;
}

// Copy confirmation from projectRoot to snapshotId (called when brief is locked)
export function copyConfirmationToSnapshot(
  sessionId: string,
  projectRoot: string,
  snapshotId: string
): boolean {
  const session = sessions.get(sessionId);
  const projectConfirmation = session?.intentConfirmationByProjectRoot?.[projectRoot];

  if (projectConfirmation?.confirmedIntent && projectConfirmation.confirmedIntentText) {
    setConfirmationBySnapshot(sessionId, snapshotId, {
      ...projectConfirmation,
      projectRoot,
    });
    return true;
  }
  return false;
}

// Clear confirmation for projectRoot (on Edit/Reject)
export function clearConfirmationByProjectRoot(
  sessionId: string,
  projectRoot: string
): void {
  const session = sessions.get(sessionId);
  if (session?.intentConfirmationByProjectRoot?.[projectRoot]) {
    session.intentConfirmationByProjectRoot[projectRoot] = {
      confirmedIntent: false,
      confirmedIntentText: null,
      updatedAt: Date.now(),
      projectRoot,
    };
  }
}

// Clear confirmation for snapshotId (on Edit/Reject)
export function clearConfirmationBySnapshot(
  sessionId: string,
  snapshotId: string
): void {
  const session = sessions.get(sessionId);
  if (session?.intentConfirmationBySnapshot?.[snapshotId]) {
    session.intentConfirmationBySnapshot[snapshotId] = {
      confirmedIntent: false,
      confirmedIntentText: null,
      updatedAt: Date.now(),
    };
  }
}

// Store last paraphrase for UX reuse
export function setLastParaphrase(
  sessionId: string,
  projectRoot: string,
  paraphraseOneLine: string,
  intentSchema: IntentSchema
): void {
  const session = getOrCreateSession(sessionId);
  if (!session.lastParaphraseByProjectRoot) {
    session.lastParaphraseByProjectRoot = {};
  }
  session.lastParaphraseByProjectRoot[projectRoot] = {
    paraphraseOneLine,
    intentSchema,
    updatedAt: Date.now(),
  };
}

// Get last paraphrase for UX reuse
export function getLastParaphrase(
  sessionId: string,
  projectRoot: string
): { paraphraseOneLine: string; intentSchema: IntentSchema; updatedAt: number } | null {
  const session = sessions.get(sessionId);
  return session?.lastParaphraseByProjectRoot?.[projectRoot] ?? null;
}

// Check if intent is confirmed for generation (used by middleware)
// For Point A (align): use projectRoot
// For Point B (synthesize): use snapshotId
export function isIntentConfirmed(
  sessionId: string,
  options: { projectRoot?: string; snapshotId?: string }
): { confirmed: boolean; text: string | null } {
  // Point B: Check snapshotId first (higher priority)
  if (options.snapshotId) {
    const snapshotConfirmation = getConfirmationBySnapshot(sessionId, options.snapshotId);
    if (snapshotConfirmation?.confirmedIntent && snapshotConfirmation.confirmedIntentText) {
      return { confirmed: true, text: snapshotConfirmation.confirmedIntentText };
    }
  }

  // Point A: Check projectRoot
  if (options.projectRoot) {
    const projectConfirmation = getConfirmationByProjectRoot(sessionId, options.projectRoot);
    if (projectConfirmation?.confirmedIntent && projectConfirmation.confirmedIntentText) {
      return { confirmed: true, text: projectConfirmation.confirmedIntentText };
    }
  }

  return { confirmed: false, text: null };
}

// Utility: Generate a session ID from request (using cookies or headers)
// For now, we use a simple X-Session-ID header approach
export function getSessionIdFromRequest(req: { headers: Record<string, string | string[] | undefined> }): string {
  const sessionId = req.headers['x-session-id'];
  if (typeof sessionId === 'string' && sessionId.length > 0) {
    return sessionId;
  }
  // Fallback: generate a new session ID (not ideal, but prevents crashes)
  // In production, you'd want proper cookie-based sessions
  return 'default-session';
}

// Get intent session data for a given sessionId and projectRoot
// Returns combined intent text and schema for test spec generation
export function getIntentSession(
  sessionId: string,
  projectRoot?: string
): { intentText: string; intentSchema: IntentSchema } | null {
  const session = sessions.get(sessionId);
  if (!session) return null;

  // Try to get from last paraphrase
  if (projectRoot && session.lastParaphraseByProjectRoot?.[projectRoot]) {
    const { paraphraseOneLine, intentSchema } = session.lastParaphraseByProjectRoot[projectRoot];
    return {
      intentText: paraphraseOneLine,
      intentSchema,
    };
  }

  // Try to get from confirmation
  if (projectRoot && session.intentConfirmationByProjectRoot?.[projectRoot]) {
    const confirmation = session.intentConfirmationByProjectRoot[projectRoot];
    if (confirmation.confirmedIntentText) {
      return {
        intentText: confirmation.confirmedIntentText,
        intentSchema: {},
      };
    }
  }

  return null;
}

// Debug: Get all sessions (for testing)
export function getAllSessions(): Map<string, IntentConfirmationSession> {
  return sessions;
}

// Debug: Clear all sessions (for testing)
export function clearAllSessions(): void {
  sessions.clear();
}
