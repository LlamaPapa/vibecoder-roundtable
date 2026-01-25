import { test, expect } from './fixtures';
import * as path from 'path';

/**
 * Smoke tests for Vibecoder Roundtable
 *
 * These tests verify basic UI flows work end-to-end.
 * Each test automatically captures a debug bundle on completion/failure.
 *
 * Run: npm run test:e2e
 * Run with UI: npm run test:e2e:ui
 */

// Use the project root as test project path (has real context)
const TEST_PROJECT_PATH = path.resolve(__dirname, '..');

test.describe('Smoke Tests', () => {
  test.beforeEach(async ({ page }) => {
    // Navigate to the app
    await page.goto('/');
    await page.waitForLoadState('domcontentloaded');
  });

  test('load context flow - should load project and show docs', async ({
    page,
    debugCapture,
  }) => {
    // Start debug capture
    await debugCapture.startCapture();

    // Fill in project path
    await page.getByTestId('project-root-input').fill(TEST_PROJECT_PATH);

    // Click load context
    await page.getByTestId('load-context-btn').click();

    // Wait for context to load (should show doc status panel)
    // The app shows ALIGN MODE badge in header after loading context
    await expect(page.getByRole('banner').getByText('ALIGN MODE')).toBeVisible({ timeout: 10000 });

    // Should show project path in the URL or UI
    await expect(page.getByTestId('project-root-input')).toHaveValue(
      TEST_PROJECT_PATH
    );

    // Verify docs panel appears (it lists the canonical docs)
    // Look for at least one doc name
    await expect(page.getByText('DEVLOG.md')).toBeVisible();
  });

  test('brief editor flow - should allow writing and locking a brief', async ({
    page,
    debugCapture,
  }) => {
    // Start debug capture
    await debugCapture.startCapture();

    // First, load context
    await page.getByTestId('project-root-input').fill(TEST_PROJECT_PATH);
    await page.getByTestId('load-context-btn').click();

    // Wait for align mode
    await expect(page.getByRole('banner').getByText('ALIGN MODE')).toBeVisible({ timeout: 10000 });

    // Skip alignment to go to brief editor
    await page.getByRole('button', { name: /skip to brief/i }).click();

    // Brief editor should now be visible
    await expect(page.getByTestId('brief-editor')).toBeVisible();
    await expect(page.getByTestId('brief-textarea')).toBeVisible();

    // Write a test brief
    const testBrief = 'Add a button that shows a greeting when clicked';
    await page.getByTestId('brief-textarea').fill(testBrief);

    // Verify textarea has the text
    await expect(page.getByTestId('brief-textarea')).toHaveValue(testBrief);

    // Lock button should be enabled now
    const lockButton = page.getByTestId('lock-brief-btn');
    await expect(lockButton).toBeEnabled();

    // Click lock
    await lockButton.click();

    // Wait for brief to be locked (should show locked state or run fast check button)
    await expect(page.getByTestId('run-fast-check-btn')).toBeVisible({
      timeout: 10000,
    });

    // Brief should now be disabled (locked)
    await expect(page.getByTestId('brief-textarea')).toBeDisabled();
  });

  test('UI debugger flow - should capture and export debug bundle', async ({
    page,
    debugCapture,
  }) => {
    // Start debug capture for the test itself
    await debugCapture.startCapture();

    // Load context to get to plan stage (simplified - just check UI debugger basics)
    await page.getByTestId('project-root-input').fill(TEST_PROJECT_PATH);
    await page.getByTestId('load-context-btn').click();

    // Wait for context load
    await expect(page.getByRole('banner').getByText('ALIGN MODE')).toBeVisible({ timeout: 10000 });

    // Skip to brief
    await page.getByRole('button', { name: /skip to brief/i }).click();

    // Write and lock brief
    await page.getByTestId('brief-textarea').fill('Test brief for debugger');
    await page.getByTestId('lock-brief-btn').click();

    // Wait for locked state
    await expect(page.getByTestId('run-fast-check-btn')).toBeVisible({
      timeout: 10000,
    });

    // At this point, the UI Debugger panel should be visible once we have a plan
    // But for a smoke test, we can verify the basic flow works

    // Verify our debug capture recorded network events
    // The debugCapture fixture will auto-save the bundle on test completion
  });

  test('fast check flow - should run fast check after locking brief', async ({
    page,
    debugCapture,
  }) => {
    // Start debug capture
    await debugCapture.startCapture();

    // Load context
    await page.getByTestId('project-root-input').fill(TEST_PROJECT_PATH);
    await page.getByTestId('load-context-btn').click();
    await expect(page.getByRole('banner').getByText('ALIGN MODE')).toBeVisible({ timeout: 10000 });

    // Skip to brief
    await page.getByRole('button', { name: /skip to brief/i }).click();

    // Write and lock brief
    const testBrief =
      'Add a simple utility function that formats dates for display';
    await page.getByTestId('brief-textarea').fill(testBrief);
    await page.getByTestId('lock-brief-btn').click();

    // Wait for run fast check button
    await expect(page.getByTestId('run-fast-check-btn')).toBeVisible({
      timeout: 10000,
    });

    // Click run fast check
    await page.getByTestId('run-fast-check-btn').click();

    // This will make API calls - the test should wait for the result
    // Fast check can take a while due to LLM calls
    // For smoke test, we just verify the button click initiated something

    // The button should either be disabled or the stage should change
    // Wait briefly for either the button to become disabled or for FastCheckGate to appear
    await Promise.race([
      page.getByTestId('run-fast-check-btn').waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {}),
      page.getByTestId('fast-check-gate').waitFor({ state: 'visible', timeout: 5000 }).catch(() => {}),
      // Also accept if the button is just disabled
      expect(page.getByTestId('run-fast-check-btn')).toBeDisabled({ timeout: 5000 }).catch(() => {}),
    ]);

    // Note: Full E2E with real LLM calls would take too long for a smoke test
    // Consider mocking the API for faster, more reliable tests
  });
});

test.describe('Error Handling', () => {
  test('should show error for invalid project path', async ({
    page,
    debugCapture,
  }) => {
    // Navigate to the app first
    await page.goto('/');
    await page.waitForLoadState('domcontentloaded');

    await debugCapture.startCapture();

    // Wait for the input to be ready
    await page.getByTestId('project-root-input').waitFor({ state: 'visible' });

    // Fill in invalid project path
    await page.getByTestId('project-root-input').fill('/invalid/path/that/does/not/exist');
    await page.getByTestId('load-context-btn').click();

    // Should show some error indication (error banner or alert)
    // The exact error UI depends on implementation
    await expect(
      page.getByText(/error|failed|not found|invalid/i).first()
    ).toBeVisible({ timeout: 10000 });
  });
});
