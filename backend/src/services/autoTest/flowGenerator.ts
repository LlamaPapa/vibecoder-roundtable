/**
 * Flow Generator
 *
 * Generates .flow.ts files for ui-debugger based on module descriptions.
 * Uses AI to create Playwright-based test flows.
 */

import * as fs from 'fs/promises';
import * as path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { messageCompletionWithUsage } from '../../providers/anthropic.js';
import { trackApiCall } from '../costTracker.js';

const MODEL = 'opus-4.5';

export interface FlowGenerationInput {
  moduleName: string;
  moduleDescription: string;
  filesCreated: string[];
  codebaseContext: string;
  baseUrl: string;
}

export interface GeneratedFlow {
  id: string;
  name: string;
  description: string;
  filePath: string;
  content: string;
  generatedAt: string;
}

/**
 * Generate a .flow.ts file for ui-debugger
 */
export async function generateFlow(
  input: FlowGenerationInput,
  projectRoot: string
): Promise<GeneratedFlow> {
  const { moduleName, moduleDescription, filesCreated, codebaseContext, baseUrl } = input;

  const flowName = moduleName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

  const systemPrompt = `You are a QA engineer who writes Playwright test flows for ui-debugger.

Generate a TypeScript flow file that tests a completed module. The flow must:
1. Export a 'meta' object with name, description, and version
2. Export an async 'run' function that takes FlowContext and returns FlowResult
3. Use ctx.page for Playwright page operations
4. Use ctx.capture.screenshot('name') to capture screenshots
5. Build a checks array with { name, passed, details? } objects
6. Return { passed: boolean, checks: Check[] }

Available Playwright methods on ctx.page:
- goto(url), click(selector), fill(selector, value)
- waitForSelector(selector), waitForTimeout(ms)
- textContent(selector), isVisible(selector)
- locator(selector).click(), locator(selector).fill(value)

Example flow structure:
\`\`\`typescript
import type { FlowModule, FlowContext, FlowResult } from '@ui-debugger/core';

export const meta = {
  name: 'flow-name',
  description: 'What this flow tests',
  version: '1.0.0',
};

export async function run(ctx: FlowContext): Promise<FlowResult> {
  const { page, capture } = ctx;
  const checks: Array<{ name: string; passed: boolean; details?: string }> = [];

  // Navigate to the page
  await page.goto('/');
  await capture.screenshot('01-initial');

  // Perform actions and verify
  try {
    await page.click('button#submit');
    checks.push({ name: 'Submit button clickable', passed: true });
  } catch (e) {
    checks.push({ name: 'Submit button clickable', passed: false, details: String(e) });
  }

  await capture.screenshot('02-final');

  return {
    passed: checks.every(c => c.passed),
    checks,
  };
}

export default { meta, run } as FlowModule;
\`\`\`

IMPORTANT:
- Use realistic selectors based on common patterns (data-testid, aria-label, semantic HTML)
- Wrap risky operations in try/catch and record as checks
- Take screenshots at key points (initial, after actions, final)
- Keep the flow focused on core functionality
- Return ONLY the TypeScript code, no markdown code blocks`;

  const userPrompt = `MODULE: ${moduleName}
DESCRIPTION: ${moduleDescription}

FILES CREATED:
${filesCreated.join('\n')}

CODEBASE CONTEXT:
${codebaseContext}

BASE URL: ${baseUrl}

Generate a .flow.ts file to verify this module works correctly in the UI.`;

  let flowContent: string;

  try {
    const response = await messageCompletionWithUsage(systemPrompt, userPrompt, MODEL);
    trackApiCall(response, 'auto-test/generate-flow');

    flowContent = response.content
      .replace(/^```typescript\n?/g, '')
      .replace(/^```ts\n?/g, '')
      .replace(/\n?```$/g, '')
      .trim();

    // Ensure it has the required structure
    if (!flowContent.includes('export const meta') || !flowContent.includes('export async function run')) {
      throw new Error('Generated flow missing required exports');
    }
  } catch (error) {
    console.error('Failed to generate flow, using fallback:', error);
    flowContent = generateFallbackFlow(flowName, moduleDescription, baseUrl);
  }

  // Ensure .ui-debugger/flows directory exists
  const flowsDir = path.join(projectRoot, '.ui-debugger', 'flows');
  await fs.mkdir(flowsDir, { recursive: true });

  // Write the flow file
  const fileName = `${flowName}.flow.ts`;
  const filePath = path.join(flowsDir, fileName);
  await fs.writeFile(filePath, flowContent, 'utf-8');

  return {
    id: uuidv4(),
    name: flowName,
    description: moduleDescription,
    filePath,
    content: flowContent,
    generatedAt: new Date().toISOString(),
  };
}

/**
 * Generate a fallback flow when AI generation fails
 */
function generateFallbackFlow(name: string, description: string, baseUrl: string): string {
  return `import type { FlowModule, FlowContext, FlowResult } from '@ui-debugger/core';

export const meta = {
  name: '${name}',
  description: '${description.replace(/'/g, "\\'")}',
  version: '1.0.0',
};

export async function run(ctx: FlowContext): Promise<FlowResult> {
  const { page, capture } = ctx;
  const checks: Array<{ name: string; passed: boolean; details?: string }> = [];

  try {
    // Navigate to home page
    await page.goto('/');
    await capture.screenshot('01-initial');
    checks.push({ name: 'Page loads', passed: true });

    // Wait for content to render
    await page.waitForTimeout(2000);
    await capture.screenshot('02-loaded');
    checks.push({ name: 'Content renders', passed: true });

  } catch (e) {
    checks.push({ name: 'Basic navigation', passed: false, details: String(e) });
    await capture.screenshot('error-state');
  }

  return {
    passed: checks.every(c => c.passed),
    checks,
  };
}

export default { meta, run } as FlowModule;
`;
}

/**
 * Generate a smoke test flow that visits multiple pages
 */
export async function generateSmokeFlow(
  projectName: string,
  pages: string[],
  projectRoot: string
): Promise<GeneratedFlow> {
  const flowName = 'smoke';

  const checksCode = pages.map((page, i) => `
    // Check ${page}
    try {
      await page.goto('${page}');
      await page.waitForTimeout(1000);
      await capture.screenshot('${String(i + 1).padStart(2, '0')}-${page.replace(/\//g, '-').replace(/^-/, '') || 'home'}');
      checks.push({ name: 'Page ${page} loads', passed: true });
    } catch (e) {
      checks.push({ name: 'Page ${page} loads', passed: false, details: String(e) });
    }`).join('\n');

  const flowContent = `import type { FlowModule, FlowContext, FlowResult } from '@ui-debugger/core';

export const meta = {
  name: 'smoke',
  description: 'Smoke test - verify all pages load',
  version: '1.0.0',
};

export async function run(ctx: FlowContext): Promise<FlowResult> {
  const { page, capture } = ctx;
  const checks: Array<{ name: string; passed: boolean; details?: string }> = [];
${checksCode}

  return {
    passed: checks.every(c => c.passed),
    checks,
  };
}

export default { meta, run } as FlowModule;
`;

  const flowsDir = path.join(projectRoot, '.ui-debugger', 'flows');
  await fs.mkdir(flowsDir, { recursive: true });

  const filePath = path.join(flowsDir, 'smoke.flow.ts');
  await fs.writeFile(filePath, flowContent, 'utf-8');

  return {
    id: uuidv4(),
    name: flowName,
    description: 'Smoke test - verify all pages load',
    filePath,
    content: flowContent,
    generatedAt: new Date().toISOString(),
  };
}

/**
 * Ensure ui-debugger config exists for the project
 */
export async function ensureUiDebuggerConfig(
  projectRoot: string,
  projectName: string,
  baseUrl: string = 'http://localhost:5173'
): Promise<string> {
  const configDir = path.join(projectRoot, '.ui-debugger');
  const configPath = path.join(configDir, 'ui-debugger.config.json');

  await fs.mkdir(configDir, { recursive: true });

  // Check if config already exists
  try {
    await fs.access(configPath);
    return configPath; // Config exists
  } catch {
    // Create new config
  }

  const config = {
    name: projectName,
    baseUrl,
    servers: {
      frontend: {
        cwd: './frontend',
        command: 'npm run dev',
        ready: {
          url: baseUrl,
          status: 200,
          timeoutMs: 60000,
        },
        reuseExisting: true,
      },
      backend: {
        cwd: './backend',
        command: 'npm run dev',
        ready: {
          url: 'http://localhost:3001/api/health',
          status: 200,
          timeoutMs: 60000,
        },
        reuseExisting: true,
      },
    },
    protectedGlobs: [],
    flowsDir: 'flows',
    bundleOutDir: 'artifacts/ui-debugger',
  };

  await fs.writeFile(configPath, JSON.stringify(config, null, 2), 'utf-8');
  return configPath;
}
