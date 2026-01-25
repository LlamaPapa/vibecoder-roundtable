import { test as base, Page } from '@playwright/test';
import {
  generateTraceId,
  startDebugCapture,
  stopDebugCapture,
  exportFrontendBundle,
  fetchBackendBundle,
  mergeDebugBundles,
  saveDebugBundle,
} from './helpers/debug-trace';

/**
 * Extended Playwright test with automatic debug capture
 *
 * Usage:
 * ```ts
 * import { test, expect } from './fixtures';
 *
 * test('my test', async ({ page, debugCapture }) => {
 *   // debugCapture.traceId is available
 *   // Debug bundle is automatically saved as artifact on test end
 * });
 * ```
 */

// Define the debug capture fixture type
interface DebugCapture {
  traceId: string;
  startCapture: (snapshotId?: string | null) => Promise<void>;
  stopCapture: () => Promise<void>;
}

// Extend base test with our custom fixture
export const test = base.extend<{ debugCapture: DebugCapture }>({
  debugCapture: async ({ page }, use, testInfo) => {
    const traceId = generateTraceId(testInfo);
    let captureStarted = false;

    const debugCapture: DebugCapture = {
      traceId,

      startCapture: async (snapshotId = null) => {
        if (!captureStarted) {
          await startDebugCapture(page, traceId, snapshotId);
          captureStarted = true;
        }
      },

      stopCapture: async () => {
        if (captureStarted) {
          await stopDebugCapture(page);
          captureStarted = false;
        }
      },
    };

    try {
      await use(debugCapture);
    } finally {
      // Auto-save debug bundle on test completion
      if (captureStarted) {
        await debugCapture.stopCapture();
      }

      try {
        const frontendBundle = await exportFrontendBundle(page);
        const backendBundle = await fetchBackendBundle(page, traceId);
        const mergedBundle = mergeDebugBundles(frontendBundle, backendBundle);

        // Only save if we have meaningful data or test failed
        const hasData =
          (frontendBundle && Object.keys(frontendBundle).length > 0) ||
          backendBundle ||
          testInfo.status !== 'passed';

        if (hasData) {
          await saveDebugBundle(testInfo, mergedBundle, traceId);
        }
      } catch (e) {
        // Don't fail the test if debug bundle export fails
        console.error('Failed to export debug bundle:', e);
      }
    }
  },
});

// Re-export expect from Playwright
export { expect } from '@playwright/test';

/**
 * Page Object Model base class with debug support
 */
export class BasePage {
  constructor(
    protected page: Page,
    protected debugCapture?: DebugCapture
  ) {}

  // Common navigation helpers
  async goto(path: string = '/') {
    await this.page.goto(path);
    await this.page.waitForLoadState('domcontentloaded');
  }

  // Common element helpers using data-testid
  getByTestId(testId: string) {
    return this.page.getByTestId(testId);
  }

  async clickByTestId(testId: string) {
    await this.getByTestId(testId).click();
  }

  async fillByTestId(testId: string, value: string) {
    await this.getByTestId(testId).fill(value);
  }

  async waitForTestId(testId: string, options?: { state?: 'visible' | 'hidden' }) {
    await this.getByTestId(testId).waitFor(options);
  }
}
