/**
 * Prompt Queue Service
 *
 * Manages the queue of prompts to be executed by Claude Code.
 * Stores queues in memory (could be persisted to disk/db later).
 */

import { v4 as uuidv4 } from 'uuid';
import { PromptQueue, QueuedPrompt, PromptStatus } from './types.js';

// In-memory storage for queues
const queues: Map<string, PromptQueue> = new Map();

/**
 * Create a new prompt queue from a list of prompts
 */
export function createQueue(
  name: string,
  projectRoot: string,
  prompts: Array<{ prompt: string; description?: string }>
): PromptQueue {
  const queueId = uuidv4();
  const now = new Date().toISOString();

  const queuedPrompts: QueuedPrompt[] = prompts.map((p, index) => ({
    id: uuidv4(),
    index,
    prompt: p.prompt,
    description: p.description,
    status: 'pending' as PromptStatus,
  }));

  const queue: PromptQueue = {
    id: queueId,
    name,
    projectRoot,
    prompts: queuedPrompts,
    currentIndex: 0,
    status: 'idle',
    createdAt: now,
    updatedAt: now,
  };

  queues.set(queueId, queue);
  return queue;
}

/**
 * Get a queue by ID
 */
export function getQueue(queueId: string): PromptQueue | null {
  return queues.get(queueId) || null;
}

/**
 * Get all queues
 */
export function getAllQueues(): PromptQueue[] {
  return Array.from(queues.values());
}

/**
 * Delete a queue
 */
export function deleteQueue(queueId: string): boolean {
  return queues.delete(queueId);
}

/**
 * Get the next pending prompt in the queue
 */
export function getNextPrompt(queueId: string): QueuedPrompt | null {
  const queue = queues.get(queueId);
  if (!queue) return null;

  const nextPrompt = queue.prompts.find((p) => p.status === 'pending');
  return nextPrompt || null;
}

/**
 * Update a prompt's status and data
 */
export function updatePrompt(
  queueId: string,
  promptId: string,
  updates: Partial<QueuedPrompt>
): QueuedPrompt | null {
  const queue = queues.get(queueId);
  if (!queue) return null;

  const promptIndex = queue.prompts.findIndex((p) => p.id === promptId);
  if (promptIndex === -1) return null;

  queue.prompts[promptIndex] = {
    ...queue.prompts[promptIndex],
    ...updates,
  };
  queue.updatedAt = new Date().toISOString();

  return queue.prompts[promptIndex];
}

/**
 * Update the queue status
 */
export function updateQueueStatus(
  queueId: string,
  status: PromptQueue['status']
): PromptQueue | null {
  const queue = queues.get(queueId);
  if (!queue) return null;

  queue.status = status;
  queue.updatedAt = new Date().toISOString();
  return queue;
}

/**
 * Mark a prompt as started
 */
export function markPromptStarted(queueId: string, promptId: string): QueuedPrompt | null {
  return updatePrompt(queueId, promptId, {
    status: 'running',
    startedAt: new Date().toISOString(),
  });
}

/**
 * Mark a prompt as completed
 */
export function markPromptCompleted(
  queueId: string,
  promptId: string,
  output: string
): QueuedPrompt | null {
  const queue = queues.get(queueId);
  if (!queue) return null;

  const prompt = updatePrompt(queueId, promptId, {
    status: 'completed',
    output,
    completedAt: new Date().toISOString(),
  });

  // Update currentIndex to next prompt
  const nextPending = queue.prompts.findIndex((p) => p.status === 'pending');
  queue.currentIndex = nextPending === -1 ? queue.prompts.length : nextPending;

  return prompt;
}

/**
 * Mark a prompt as failed
 */
export function markPromptFailed(
  queueId: string,
  promptId: string,
  error: string
): QueuedPrompt | null {
  return updatePrompt(queueId, promptId, {
    status: 'failed',
    error,
    completedAt: new Date().toISOString(),
  });
}

/**
 * Get queue progress summary
 */
export function getQueueProgress(queueId: string): {
  total: number;
  completed: number;
  failed: number;
  pending: number;
  running: number;
  percentComplete: number;
} | null {
  const queue = queues.get(queueId);
  if (!queue) return null;

  const total = queue.prompts.length;
  const completed = queue.prompts.filter((p) => p.status === 'completed').length;
  const failed = queue.prompts.filter((p) => p.status === 'failed').length;
  const pending = queue.prompts.filter((p) => p.status === 'pending').length;
  const running = queue.prompts.filter((p) => p.status === 'running').length;

  return {
    total,
    completed,
    failed,
    pending,
    running,
    percentComplete: total > 0 ? Math.round((completed / total) * 100) : 0,
  };
}

/**
 * Parse prompts from text (GPT output format)
 * Expects format like:
 * ## Prompt 1: Description
 * prompt content here
 *
 * ## Prompt 2: Description
 * prompt content here
 */
export function parsePromptsFromText(
  text: string
): Array<{ prompt: string; description?: string }> {
  const prompts: Array<{ prompt: string; description?: string }> = [];

  // Try to split by common patterns
  // Pattern 1: ## Prompt N: Description
  const promptPattern = /##\s*(?:Prompt|Step|Section)\s*\d+[:\s]*([^\n]*)\n([\s\S]*?)(?=##\s*(?:Prompt|Step|Section)\s*\d+|$)/gi;

  let match;
  while ((match = promptPattern.exec(text)) !== null) {
    const description = match[1].trim();
    const prompt = match[2].trim();
    if (prompt) {
      prompts.push({ prompt, description: description || undefined });
    }
  }

  // If no matches, try splitting by numbered lines
  if (prompts.length === 0) {
    const lines = text.split(/\n(?=\d+\.\s)/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed) {
        // Remove leading number
        const cleaned = trimmed.replace(/^\d+\.\s*/, '');
        prompts.push({ prompt: cleaned });
      }
    }
  }

  // If still no matches, treat the whole text as one prompt
  if (prompts.length === 0 && text.trim()) {
    prompts.push({ prompt: text.trim() });
  }

  return prompts;
}

/**
 * Reset a queue to start over
 */
export function resetQueue(queueId: string): PromptQueue | null {
  const queue = queues.get(queueId);
  if (!queue) return null;

  queue.prompts.forEach((p) => {
    p.status = 'pending';
    p.output = undefined;
    p.error = undefined;
    p.startedAt = undefined;
    p.completedAt = undefined;
    p.validationResult = undefined;
  });

  queue.currentIndex = 0;
  queue.status = 'idle';
  queue.updatedAt = new Date().toISOString();

  return queue;
}
