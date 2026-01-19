import { v4 as uuidv4 } from 'uuid';
import {
  Provider,
  CostEntry,
  SessionCosts,
  ApiCallResult,
  MODEL_PRICING
} from '../types/index.js';

// In-memory storage for session costs
let sessionCosts: SessionCosts = {
  entries: [],
  totalInputTokens: 0,
  totalOutputTokens: 0,
  totalCost: 0,
  byProvider: {
    openai: { tokens: 0, cost: 0 },
    anthropic: { tokens: 0, cost: 0 },
    gemini: { tokens: 0, cost: 0 },
  },
  byModel: {},
  sessionStart: new Date().toISOString(),
};

// Calculate cost for a given model and token count
function calculateCost(model: string, inputTokens: number, outputTokens: number): { inputCost: number; outputCost: number; totalCost: number } {
  const pricing = MODEL_PRICING[model] || { input: 0, output: 0 };

  // Pricing is per 1M tokens
  const inputCost = (inputTokens / 1_000_000) * pricing.input;
  const outputCost = (outputTokens / 1_000_000) * pricing.output;

  return {
    inputCost,
    outputCost,
    totalCost: inputCost + outputCost,
  };
}

// Track an API call
export function trackApiCall(result: ApiCallResult, endpoint: string): CostEntry {
  const { inputCost, outputCost, totalCost } = calculateCost(
    result.model,
    result.usage.inputTokens,
    result.usage.outputTokens
  );

  const entry: CostEntry = {
    id: uuidv4(),
    timestamp: new Date().toISOString(),
    provider: result.provider,
    model: result.model,
    endpoint,
    inputTokens: result.usage.inputTokens,
    outputTokens: result.usage.outputTokens,
    inputCost,
    outputCost,
    totalCost,
  };

  // Add to session
  sessionCosts.entries.push(entry);
  sessionCosts.totalInputTokens += entry.inputTokens;
  sessionCosts.totalOutputTokens += entry.outputTokens;
  sessionCosts.totalCost += entry.totalCost;

  // Update by provider
  sessionCosts.byProvider[result.provider].tokens += entry.inputTokens + entry.outputTokens;
  sessionCosts.byProvider[result.provider].cost += entry.totalCost;

  // Update by model
  if (!sessionCosts.byModel[result.model]) {
    sessionCosts.byModel[result.model] = { tokens: 0, cost: 0 };
  }
  sessionCosts.byModel[result.model].tokens += entry.inputTokens + entry.outputTokens;
  sessionCosts.byModel[result.model].cost += entry.totalCost;

  return entry;
}

// Get current session costs
export function getSessionCosts(): SessionCosts {
  return { ...sessionCosts };
}

// Reset session costs
export function resetSessionCosts(): void {
  sessionCosts = {
    entries: [],
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalCost: 0,
    byProvider: {
      openai: { tokens: 0, cost: 0 },
      anthropic: { tokens: 0, cost: 0 },
      gemini: { tokens: 0, cost: 0 },
    },
    byModel: {},
    sessionStart: new Date().toISOString(),
  };
}

// Format cost for display
export function formatCost(cost: number): string {
  if (cost < 0.01) {
    return `$${cost.toFixed(4)}`;
  }
  return `$${cost.toFixed(2)}`;
}

// Get summary string
export function getCostSummary(): string {
  const costs = getSessionCosts();
  const lines = [
    `Session started: ${costs.sessionStart}`,
    `Total cost: ${formatCost(costs.totalCost)}`,
    `Total tokens: ${(costs.totalInputTokens + costs.totalOutputTokens).toLocaleString()}`,
    '',
    'By Provider:',
  ];

  for (const [provider, data] of Object.entries(costs.byProvider)) {
    if (data.cost > 0) {
      lines.push(`  ${provider}: ${formatCost(data.cost)} (${data.tokens.toLocaleString()} tokens)`);
    }
  }

  lines.push('', 'By Model:');
  for (const [model, data] of Object.entries(costs.byModel)) {
    lines.push(`  ${model}: ${formatCost(data.cost)} (${data.tokens.toLocaleString()} tokens)`);
  }

  return lines.join('\n');
}
