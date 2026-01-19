import Anthropic from '@anthropic-ai/sdk';
import { ApiCallResult } from '../types/index.js';

let client: Anthropic | null = null;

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

// Returns full result with token usage
// Default to Sonnet (cheaper), escalate to Opus when needed via config
export async function messageCompletionWithUsage(
  systemPrompt: string,
  userPrompt: string,
  model: string = 'claude-sonnet-4-20250514'
): Promise<ApiCallResult> {
  const anthropic = getAnthropicClient();

  const response = await anthropic.messages.create({
    model,
    max_tokens: 4000,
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
    model,
    provider: 'anthropic',
  };
}

// Legacy function for backward compatibility
export async function messageCompletion(
  systemPrompt: string,
  userPrompt: string,
  model: string = 'claude-sonnet-4-20250514'
): Promise<string> {
  const result = await messageCompletionWithUsage(systemPrompt, userPrompt, model);
  return result.content;
}
