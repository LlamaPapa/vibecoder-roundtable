import OpenAI from 'openai';
import { ApiCallResult } from '../types/index.js';

let client: OpenAI | null = null;

export function getOpenAIClient(): OpenAI {
  if (!client) {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      throw new Error('OPENAI_API_KEY not set in environment');
    }
    client = new OpenAI({ apiKey });
  }
  return client;
}

// Models that don't support custom temperature (only default=1)
const MODELS_NO_TEMPERATURE = ['gpt-5-mini', 'gpt-5.2-pro', 'o1', 'o1-mini', 'o3', 'o3-mini'];

// Returns full result with token usage
export async function chatCompletionWithUsage(
  systemPrompt: string,
  userPrompt: string,
  model: string = 'gpt-5.2'
): Promise<ApiCallResult> {
  const openai = getOpenAIClient();

  if (!openai || !openai.chat || !openai.chat.completions) {
    throw new Error('OpenAI client not properly initialized');
  }

  // Some models don't support temperature parameter
  const supportsTemperature = !MODELS_NO_TEMPERATURE.some(m => model.includes(m));

  // Models that support higher token limits
  const highTokenModels = ['gpt-5.2', 'gpt-5.2-pro', 'gpt-4o'];
  const maxTokens = highTokenModels.some(m => model.includes(m)) ? 8000 : 16000;

  const response = await openai.chat.completions.create({
    model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    ...(supportsTemperature ? { temperature: 0.7 } : {}),
    max_completion_tokens: maxTokens,
  });

  const content = response.choices[0]?.message?.content || '';

  return {
    content,
    usage: {
      inputTokens: response.usage?.prompt_tokens || 0,
      outputTokens: response.usage?.completion_tokens || 0,
    },
    model,
    provider: 'openai',
  };
}

// Legacy function for backward compatibility
export async function chatCompletion(
  systemPrompt: string,
  userPrompt: string,
  model: string = 'gpt-5.2'
): Promise<string> {
  const result = await chatCompletionWithUsage(systemPrompt, userPrompt, model);
  return result.content;
}

// Vision model for analyzing images
export async function visionCompletionWithUsage(
  systemPrompt: string,
  userPrompt: string,
  imageBase64: string,
  imageMediaType: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp' = 'image/png',
  model: string = 'gpt-4o'
): Promise<ApiCallResult> {
  const openai = getOpenAIClient();

  const response = await openai.chat.completions.create({
    model,
    messages: [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: [
          { type: 'text', text: userPrompt },
          {
            type: 'image_url',
            image_url: {
              url: `data:${imageMediaType};base64,${imageBase64}`,
              detail: 'high',
            },
          },
        ],
      },
    ],
    max_tokens: 4000,
  });

  const content = response.choices[0]?.message?.content || '';

  return {
    content,
    usage: {
      inputTokens: response.usage?.prompt_tokens || 0,
      outputTokens: response.usage?.completion_tokens || 0,
    },
    model,
    provider: 'openai',
  };
}

// Analyze multiple images at once
export async function visionMultiImageWithUsage(
  systemPrompt: string,
  userPrompt: string,
  images: Array<{ base64: string; mediaType?: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp' }>,
  model: string = 'gpt-4o'
): Promise<ApiCallResult> {
  const openai = getOpenAIClient();

  const imageContent = images.map(img => ({
    type: 'image_url' as const,
    image_url: {
      url: `data:${img.mediaType || 'image/png'};base64,${img.base64}`,
      detail: 'high' as const,
    },
  }));

  const response = await openai.chat.completions.create({
    model,
    messages: [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: [
          { type: 'text', text: userPrompt },
          ...imageContent,
        ],
      },
    ],
    max_tokens: 4000,
  });

  const content = response.choices[0]?.message?.content || '';

  return {
    content,
    usage: {
      inputTokens: response.usage?.prompt_tokens || 0,
      outputTokens: response.usage?.completion_tokens || 0,
    },
    model,
    provider: 'openai',
  };
}
