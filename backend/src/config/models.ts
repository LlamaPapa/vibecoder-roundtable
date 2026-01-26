/**
 * MODELS CONFIG - Single source of truth for all model IDs
 *
 * This file is the "configuration truth" - if PAIRINGS.md disagrees, this wins.
 * Update PAIRINGS.md after changing this file.
 *
 * Last updated: 01/19
 */

export type Provider = 'openai' | 'anthropic' | 'gemini';

export interface ModelConfig {
  id: string;
  provider: Provider;
  displayName: string;
  costPerMillionInput: number;
  costPerMillionOutput: number;
}

// =============================================================================
// AUTHORITATIVE MODEL LIST (confirmed 01/19)
// =============================================================================
// OpenAI: gpt-5.2, gpt-5-mini, gpt-5.2-pro
// Anthropic: claude-opus-4-5-20251101, claude-sonnet-4-20250514
// Gemini: gemini-2.5-flash
// =============================================================================

export const MODELS: Record<string, ModelConfig> = {
  // OpenAI
  'gpt-5.2': {
    id: 'gpt-5.2',
    provider: 'openai',
    displayName: 'GPT-5.2',
    costPerMillionInput: 2.50,
    costPerMillionOutput: 10.00,
  },
  'gpt-5-mini': {
    id: 'gpt-5-mini',
    provider: 'openai',
    displayName: 'GPT-5 Mini',
    costPerMillionInput: 0.15,
    costPerMillionOutput: 0.60,
  },
  'gpt-5.2-pro': {
    id: 'gpt-5.2-pro',
    provider: 'openai',
    displayName: 'GPT-5.2 Pro',
    costPerMillionInput: 5.00,
    costPerMillionOutput: 20.00,
  },

  // Anthropic
  'claude-opus-4-5-20251101': {
    id: 'claude-opus-4-5-20251101',
    provider: 'anthropic',
    displayName: 'Claude Opus 4.5',
    costPerMillionInput: 15.00,
    costPerMillionOutput: 75.00,
  },
  'claude-sonnet-4-20250514': {
    id: 'claude-sonnet-4-20250514',
    provider: 'anthropic',
    displayName: 'Claude Sonnet 4',
    costPerMillionInput: 3.00,
    costPerMillionOutput: 15.00,
  },

  // Gemini
  'gemini-2.5-flash': {
    id: 'gemini-2.5-flash',
    provider: 'gemini',
    displayName: 'Gemini 2.5 Flash',
    costPerMillionInput: 0.075,
    costPerMillionOutput: 0.30,
  },
};

// =============================================================================
// ROLE DEFAULTS
// =============================================================================

export interface RoleConfig {
  default: string;
  fallback?: string;
  escalation?: string;
}

export const ROLE_MODELS: Record<string, RoleConfig> = {
  architect: {
    default: process.env.ANTHROPIC_MODEL_ARCHITECT || 'claude-opus-4-5-20251101',
    fallback: 'claude-sonnet-4-20250514',
  },
  implementer: {
    default: process.env.ANTHROPIC_MODEL_IMPLEMENTER || 'claude-opus-4-5-20251101',
    escalation: 'claude-opus-4-5-20251101',
  },
  skeptic: {
    default: process.env.ANTHROPIC_MODEL_SKEPTIC || 'claude-opus-4-5-20251101',
    fallback: 'claude-sonnet-4-20250514',
  },
  synthesizer: {
    default: process.env.ANTHROPIC_MODEL_SYNTHESIZER || 'claude-opus-4-5-20251101',
    escalation: 'claude-opus-4-5-20251101',
  },
  fastCheck: {
    default: 'claude-opus-4-5-20251101',
  },
  moderator: {
    default: 'claude-opus-4-5-20251101',
  },
  // Future Pain Scan roles
  riskAnalyst: {
    default: 'claude-opus-4-5-20251101',
    escalation: 'claude-opus-4-5-20251101',
  },
  pragmatist: {
    default: 'claude-opus-4-5-20251101',
    escalation: 'claude-opus-4-5-20251101',
  },
  futurePainSynthesizer: {
    default: 'claude-opus-4-5-20251101',
    escalation: 'claude-opus-4-5-20251101',
  },
};

// =============================================================================
// HELPER FUNCTIONS
// =============================================================================

export function getModelConfig(modelId: string): ModelConfig {
  const config = MODELS[modelId];
  if (!config) {
    throw new Error(`Unknown model: ${modelId}. Check config/models.ts`);
  }
  return config;
}

export function getRoleModel(role: string, escalate = false): string {
  const config = ROLE_MODELS[role];
  if (!config) {
    throw new Error(`Unknown role: ${role}. Check config/models.ts`);
  }
  if (escalate && config.escalation) {
    return config.escalation;
  }
  return config.default;
}

export function getModelDisplayName(modelId: string): string {
  const config = MODELS[modelId];
  return config?.displayName || modelId;
}

export function getModelPricing(modelId: string): { input: number; output: number } {
  const config = MODELS[modelId];
  if (!config) {
    // Return default pricing for unknown models
    return { input: 1.00, output: 5.00 };
  }
  return {
    input: config.costPerMillionInput,
    output: config.costPerMillionOutput,
  };
}
