import { Page, TestInfo } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

/**
 * Debug trace helpers for E2E tests
 *
 * These helpers integrate Playwright tests with the UI Debugger's trace system,
 * allowing automatic capture and export of debug bundles as test artifacts.
 */

// Generate a unique trace ID for a test run
export function generateTraceId(testInfo: TestInfo): string {
  const testName = testInfo.title.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase();
  const timestamp = Date.now();
  const random = Math.random().toString(36).slice(2, 8);
  return `e2e-${testName}-${timestamp}-${random}`;
}

// Start debug capture in the browser
export async function startDebugCapture(
  page: Page,
  traceId: string,
  snapshotId: string | null = null
): Promise<void> {
  try {
    await page.evaluate(
      ({ traceId, snapshotId }) => {
        // Access the debug recorder from the window (if exposed)
        const recorder = (window as any).__debugRecorder;
        if (recorder?.startCapture) {
          recorder.startCapture(traceId, snapshotId);
        } else {
          // Fallback: store traceId in localStorage for the app to pick up
          try {
            localStorage.setItem('e2e-trace-id', traceId);
            if (snapshotId) {
              localStorage.setItem('e2e-snapshot-id', snapshotId);
            }
          } catch {
            // Ignore storage errors (e.g., about:blank pages)
          }
        }
      },
      { traceId, snapshotId }
    );
  } catch {
    // Ignore errors if page isn't ready for evaluation
  }
}

// Stop debug capture in the browser
export async function stopDebugCapture(page: Page): Promise<void> {
  try {
    await page.evaluate(() => {
      const recorder = (window as any).__debugRecorder;
      if (recorder?.stopCapture) {
        recorder.stopCapture();
      }
      try {
        localStorage.removeItem('e2e-trace-id');
        localStorage.removeItem('e2e-snapshot-id');
      } catch {
        // Ignore storage errors
      }
    });
  } catch {
    // Ignore errors if page isn't ready
  }
}

// Export the frontend debug bundle from the browser
export async function exportFrontendBundle(page: Page): Promise<object | null> {
  try {
    return await page.evaluate(() => {
      const recorder = (window as any).__debugRecorder;
      if (recorder?.exportBundle) {
        return recorder.exportBundle();
      }
      return null;
    });
  } catch {
    return null;
  }
}

// Fetch the backend debug bundle via API
export async function fetchBackendBundle(
  page: Page,
  traceId: string
): Promise<object | null> {
  const response = await page.request.get(`/api/debug/bundle/${traceId}`, {
    headers: {
      'X-Session-ID': await getSessionId(page),
    },
  });

  if (response.ok()) {
    return response.json();
  }
  return null;
}

// Get session ID from the browser
async function getSessionId(page: Page): Promise<string> {
  try {
    return await page.evaluate(() => {
      return sessionStorage.getItem('roundtable-session-id') || 'unknown';
    });
  } catch {
    return 'unknown';
  }
}

// Merge frontend and backend bundles into a complete debug bundle
export function mergeDebugBundles(
  frontend: object | null,
  backend: object | null
): object {
  const merged = frontend ? { ...frontend } : {
    version: '1.0',
    traceId: 'unknown',
    sessionId: 'unknown',
    snapshotId: null,
    captureStartedAt: new Date().toISOString(),
    captureEndedAt: new Date().toISOString(),
    frontend: {
      ui: [],
      network: [],
      console: [],
    },
    backend: null,
  };

  if (backend) {
    (merged as any).backend = backend;
  }

  return merged;
}

// Save debug bundle as a test artifact
export async function saveDebugBundle(
  testInfo: TestInfo,
  bundle: object,
  traceId: string
): Promise<string> {
  const outputDir = testInfo.outputDir;
  const filename = `debug-bundle-${traceId}.json`;
  const filepath = path.join(outputDir, filename);

  // Ensure directory exists
  fs.mkdirSync(outputDir, { recursive: true });

  // Write bundle
  fs.writeFileSync(filepath, JSON.stringify(bundle, null, 2));

  // Attach as test artifact
  await testInfo.attach('debug-bundle', {
    path: filepath,
    contentType: 'application/json',
  });

  return filepath;
}

/**
 * Complete debug capture workflow for a test
 *
 * Usage:
 * ```ts
 * test('my test', async ({ page }, testInfo) => {
 *   const { traceId, cleanup } = await withDebugCapture(page, testInfo);
 *
 *   // ... run your test ...
 *
 *   await cleanup(); // Saves debug bundle as artifact
 * });
 * ```
 */
export async function withDebugCapture(
  page: Page,
  testInfo: TestInfo
): Promise<{
  traceId: string;
  cleanup: () => Promise<string>;
}> {
  const traceId = generateTraceId(testInfo);

  // Start capture after page is ready
  await page.goto('/');
  await page.waitForLoadState('domcontentloaded');
  await startDebugCapture(page, traceId);

  const cleanup = async (): Promise<string> => {
    await stopDebugCapture(page);

    const frontendBundle = await exportFrontendBundle(page);
    const backendBundle = await fetchBackendBundle(page, traceId);
    const mergedBundle = mergeDebugBundles(frontendBundle, backendBundle);

    return saveDebugBundle(testInfo, mergedBundle, traceId);
  };

  return { traceId, cleanup };
}

/**
 * Fixture-style debug capture that auto-cleans on test end
 *
 * This is the recommended approach for most tests.
 */
export function createDebugCaptureFixture() {
  return async (
    { page }: { page: Page },
    use: (capture: { traceId: string }) => Promise<void>,
    testInfo: TestInfo
  ) => {
    const { traceId, cleanup } = await withDebugCapture(page, testInfo);

    try {
      await use({ traceId });
    } finally {
      // Always save the debug bundle, even on failure
      const bundlePath = await cleanup();
      console.log(`Debug bundle saved: ${bundlePath}`);
    }
  };
}
