/**
 * Anthropic/Claude Provider
 *
 * Provider for Claude models including Opus 4.5.
 */

import Anthropic from '@anthropic-ai/sdk';
import { ApiCallResult } from '../types/index.js';

let client: Anthropic | null = null;

// Model aliases for convenience
export const CLAUDE_MODELS = {
  'opus-4.5': 'claude-opus-4-5-20251101',
  'opus-4': 'claude-opus-4-20250514',
  'sonnet-4': 'claude-sonnet-4-20250514',
  'sonnet-3.5': 'claude-3-5-sonnet-20241022',
  'haiku-3.5': 'claude-3-5-haiku-20241022',
} as const;

export type ClaudeModelAlias = keyof typeof CLAUDE_MODELS;

// Default to Opus 4.5 for best quality
const DEFAULT_MODEL = 'claude-opus-4-5-20251101';

export function getAnthropicClient(): Anthropic {
  if (!client) {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      throw new Error('ANTHROPIC_API_KEY not set in environment');
    }
    client = new Anthropic({ apiKey });
  }
  return client;
}

/**
 * Resolve model alias to full model ID
 */
function resolveModel(model: string): string {
  if (model in CLAUDE_MODELS) {
    return CLAUDE_MODELS[model as ClaudeModelAlias];
  }
  return model;
}

/**
 * Chat completion with usage tracking - defaults to Opus 4.5
 */
export async function messageCompletionWithUsage(
  systemPrompt: string,
  userPrompt: string,
  model: string = DEFAULT_MODEL
): Promise<ApiCallResult> {
  const anthropic = getAnthropicClient();
  const resolvedModel = resolveModel(model);

  const response = await anthropic.messages.create({
    model: resolvedModel,
    max_tokens: 8192,
    system: systemPrompt,
    messages: [
      { role: 'user', content: userPrompt },
    ],
  });

  const textBlock = response.content.find((block) => block.type === 'text');
  const content = textBlock?.type === 'text' ? textBlock.text : '';

  return {
    content,
    usage: {
      inputTokens: response.usage?.input_tokens || 0,
      outputTokens: response.usage?.output_tokens || 0,
    },
    model: resolvedModel,
    provider: 'anthropic',
  };
}

/**
 * Legacy function for backward compatibility
 */
export async function messageCompletion(
  systemPrompt: string,
  userPrompt: string,
  model: string = DEFAULT_MODEL
): Promise<string> {
  const result = await messageCompletionWithUsage(systemPrompt, userPrompt, model);
  return result.content;
}

/**
 * Vision completion with usage tracking
 */
export async function visionCompletionWithUsage(
  systemPrompt: string,
  userPrompt: string,
  imageBase64: string,
  imageMediaType: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp' = 'image/png',
  model: string = DEFAULT_MODEL
): Promise<ApiCallResult> {
  const anthropic = getAnthropicClient();
  const resolvedModel = resolveModel(model);

  const response = await anthropic.messages.create({
    model: resolvedModel,
    max_tokens: 8192,
    system: systemPrompt,
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'image',
            source: {
              type: 'base64',
              media_type: imageMediaType,
              data: imageBase64,
            },
          },
          {
            type: 'text',
            text: userPrompt,
          },
        ],
      },
    ],
  });

  const textBlock = response.content.find((block) => block.type === 'text');
  const content = textBlock?.type === 'text' ? textBlock.text : '';

  return {
    content,
    usage: {
      inputTokens: response.usage?.input_tokens || 0,
      outputTokens: response.usage?.output_tokens || 0,
    },
    model: resolvedModel,
    provider: 'anthropic',
  };
}

/**
 * Multi-image vision completion
 */
export async function visionMultiImageWithUsage(
  systemPrompt: string,
  userPrompt: string,
  images: Array<{ base64: string; mediaType?: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp' }>,
  model: string = DEFAULT_MODEL
): Promise<ApiCallResult> {
  const anthropic = getAnthropicClient();
  const resolvedModel = resolveModel(model);

  type ImageBlock = {
    type: 'image';
    source: {
      type: 'base64';
      media_type: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';
      data: string;
    };
  };

  const imageContent: ImageBlock[] = images.map(img => ({
    type: 'image' as const,
    source: {
      type: 'base64' as const,
      media_type: img.mediaType || 'image/png',
      data: img.base64,
    },
  }));

  const response = await anthropic.messages.create({
    model: resolvedModel,
    max_tokens: 8192,
    system: systemPrompt,
    messages: [
      {
        role: 'user',
        content: [
          ...imageContent,
          {
            type: 'text',
            text: userPrompt,
          },
        ],
      },
    ],
  });

  const textBlock = response.content.find((block) => block.type === 'text');
  const content = textBlock?.type === 'text' ? textBlock.text : '';

  return {
    content,
    usage: {
      inputTokens: response.usage?.input_tokens || 0,
      outputTokens: response.usage?.output_tokens || 0,
    },
    model: resolvedModel,
    provider: 'anthropic',
  };
}

/**
 * Extended thinking completion (for complex debugging/reasoning)
 */
export async function thinkingCompletionWithUsage(
  systemPrompt: string,
  userPrompt: string,
  model: string = DEFAULT_MODEL,
  budgetTokens: number = 10000
): Promise<ApiCallResult & { thinking?: string }> {
  const anthropic = getAnthropicClient();
  const resolvedModel = resolveModel(model);

  const response = await anthropic.messages.create({
    model: resolvedModel,
    max_tokens: 16000,
    thinking: {
      type: 'enabled',
      budget_tokens: budgetTokens,
    },
    system: systemPrompt,
    messages: [
      { role: 'user', content: userPrompt },
    ],
  });

  let content = '';
  let thinking = '';

  for (const block of response.content) {
    if (block.type === 'thinking') {
      thinking = block.thinking;
    } else if (block.type === 'text') {
      content = block.text;
    }
  }

  return {
    content,
    thinking,
    usage: {
      inputTokens: response.usage?.input_tokens || 0,
      outputTokens: response.usage?.output_tokens || 0,
    },
    model: resolvedModel,
    provider: 'anthropic',
  };
}
