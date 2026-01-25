import type { FlowModule, FlowContext, FlowResult } from '@ui-debugger/core';

export const meta = {
  name: 'smoke',
  description: 'Basic smoke test - verify app loads and key elements are visible',
  version: '1.0.0',
};

export async function run(ctx: FlowContext): Promise<FlowResult> {
  const { page, capture } = ctx;
  const checks: Array<{ name: string; passed: boolean; details?: string }> = [];

  // Navigate to the app
  await page.goto('/');
  await page.waitForLoadState('domcontentloaded');

  // Take initial screenshot
  await capture.screenshot('01-initial-load');
  capture.note('App loaded successfully');

  // Check that the page loaded
  const title = await page.title();
  checks.push({
    name: 'Page has title',
    passed: title.length > 0,
    details: `Title: ${title}`,
  });

  // Check for error banners
  const errorBanner = await page.locator('[role="alert"], .error, .error-banner').first();
  const hasError = await errorBanner.isVisible().catch(() => false);
  checks.push({
    name: 'No error banners visible',
    passed: !hasError,
    details: hasError ? 'Error banner detected on page' : undefined,
  });

  // Take final screenshot
  await capture.screenshot('02-final-state');

  // Determine overall pass/fail
  const passed = checks.every(c => c.passed);

  return { passed, checks };
}

const flow: FlowModule = { meta, run };
export default flow;
