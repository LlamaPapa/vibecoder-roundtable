/**
 * Browser Capture
 *
 * Captures browser context during test runs:
 * - Console logs (errors, warnings, info)
 * - Network requests and responses
 * - Failed requests
 * - Performance metrics
 */

import { v4 as uuidv4 } from 'uuid';

export interface ConsoleMessage {
  id: string;
  type: 'log' | 'info' | 'warn' | 'error' | 'debug';
  text: string;
  timestamp: string;
  location?: {
    url: string;
    lineNumber: number;
    columnNumber: number;
  };
}

export interface NetworkRequest {
  id: string;
  url: string;
  method: string;
  headers: Record<string, string>;
  postData?: string;
  timestamp: string;
}

export interface NetworkResponse {
  requestId: string;
  status: number;
  statusText: string;
  headers: Record<string, string>;
  timing?: {
    startTime: number;
    responseTime: number;
    endTime: number;
  };
}

export interface FailedRequest {
  id: string;
  url: string;
  method: string;
  errorText: string;
  timestamp: string;
}

export interface PerformanceMetrics {
  firstContentfulPaint?: number;
  largestContentfulPaint?: number;
  firstInputDelay?: number;
  cumulativeLayoutShift?: number;
  timeToInteractive?: number;
  domContentLoaded?: number;
  loadTime?: number;
}

export interface BrowserCapture {
  id: string;
  testName: string;
  consoleLogs: ConsoleMessage[];
  networkRequests: NetworkRequest[];
  networkResponses: Map<string, NetworkResponse>;
  failedRequests: FailedRequest[];
  performanceMetrics?: PerformanceMetrics;
  startedAt: string;
  endedAt?: string;
}

/**
 * Create a new browser capture session
 */
export function createCapture(testName: string): BrowserCapture {
  return {
    id: uuidv4(),
    testName,
    consoleLogs: [],
    networkRequests: [],
    networkResponses: new Map(),
    failedRequests: [],
    startedAt: new Date().toISOString(),
  };
}

/**
 * Set up capture listeners on a Playwright page
 * Returns cleanup function
 */
export function setupPageCapture(
  page: any, // Playwright Page type
  capture: BrowserCapture
): () => void {
  // Console listener
  const consoleHandler = (msg: any) => {
    const location = msg.location?.();
    capture.consoleLogs.push({
      id: uuidv4(),
      type: msg.type() as ConsoleMessage['type'],
      text: msg.text(),
      timestamp: new Date().toISOString(),
      location: location ? {
        url: location.url,
        lineNumber: location.lineNumber,
        columnNumber: location.columnNumber,
      } : undefined,
    });
  };

  // Request listener
  const requestHandler = (request: any) => {
    const headers: Record<string, string> = {};
    try {
      const reqHeaders = request.headers();
      for (const [key, value] of Object.entries(reqHeaders)) {
        headers[key] = String(value);
      }
    } catch {
      // Ignore header extraction errors
    }

    capture.networkRequests.push({
      id: request.url() + '-' + Date.now(),
      url: request.url(),
      method: request.method(),
      headers,
      postData: request.postData() || undefined,
      timestamp: new Date().toISOString(),
    });
  };

  // Response listener
  const responseHandler = (response: any) => {
    const request = response.request();
    const requestId = request.url() + '-' + (capture.networkRequests.length - 1);

    const headers: Record<string, string> = {};
    try {
      const resHeaders = response.headers();
      for (const [key, value] of Object.entries(resHeaders)) {
        headers[key] = String(value);
      }
    } catch {
      // Ignore header extraction errors
    }

    capture.networkResponses.set(requestId, {
      requestId,
      status: response.status(),
      statusText: response.statusText(),
      headers,
    });
  };

  // Request failed listener
  const requestFailedHandler = (request: any) => {
    capture.failedRequests.push({
      id: uuidv4(),
      url: request.url(),
      method: request.method(),
      errorText: request.failure()?.errorText || 'Unknown error',
      timestamp: new Date().toISOString(),
    });
  };

  // Attach listeners
  page.on('console', consoleHandler);
  page.on('request', requestHandler);
  page.on('response', responseHandler);
  page.on('requestfailed', requestFailedHandler);

  // Return cleanup function
  return () => {
    page.off('console', consoleHandler);
    page.off('request', requestHandler);
    page.off('response', responseHandler);
    page.off('requestfailed', requestFailedHandler);
    capture.endedAt = new Date().toISOString();
  };
}

/**
 * Capture performance metrics from the page
 */
export async function capturePerformanceMetrics(page: any): Promise<PerformanceMetrics> {
  try {
    const metrics = await page.evaluate(() => {
      const perf = window.performance;
      const timing = perf.timing;
      const entries = perf.getEntriesByType('paint');

      const fcp = entries.find((e: any) => e.name === 'first-contentful-paint');

      return {
        domContentLoaded: timing.domContentLoadedEventEnd - timing.navigationStart,
        loadTime: timing.loadEventEnd - timing.navigationStart,
        firstContentfulPaint: fcp ? fcp.startTime : undefined,
      };
    });

    return metrics;
  } catch {
    return {};
  }
}

/**
 * Get errors from capture
 */
export function getErrors(capture: BrowserCapture): {
  consoleErrors: ConsoleMessage[];
  failedRequests: FailedRequest[];
  serverErrors: Array<{ url: string; status: number }>;
} {
  const consoleErrors = capture.consoleLogs.filter(
    log => log.type === 'error' || log.type === 'warn'
  );

  const serverErrors: Array<{ url: string; status: number }> = [];
  capture.networkResponses.forEach((response, requestId) => {
    if (response.status >= 400) {
      const request = capture.networkRequests.find(r => r.id === requestId);
      serverErrors.push({
        url: request?.url || requestId,
        status: response.status,
      });
    }
  });

  return {
    consoleErrors,
    failedRequests: capture.failedRequests,
    serverErrors,
  };
}

/**
 * Format capture as markdown
 */
export function formatCaptureMarkdown(capture: BrowserCapture): string {
  const errors = getErrors(capture);
  const lines: string[] = [
    `## Browser Capture: ${capture.testName}`,
    '',
    `**Duration:** ${capture.startedAt} → ${capture.endedAt || 'ongoing'}`,
    '',
  ];

  // Console Errors
  if (errors.consoleErrors.length > 0) {
    lines.push('### Console Errors & Warnings');
    lines.push('');
    for (const error of errors.consoleErrors) {
      const icon = error.type === 'error' ? '🔴' : '🟡';
      lines.push(`${icon} **[${error.type.toUpperCase()}]** ${error.text}`);
      if (error.location) {
        lines.push(`   at ${error.location.url}:${error.location.lineNumber}`);
      }
    }
    lines.push('');
  }

  // Failed Requests
  if (errors.failedRequests.length > 0) {
    lines.push('### Failed Requests');
    lines.push('');
    for (const req of errors.failedRequests) {
      lines.push(`❌ **${req.method}** ${req.url}`);
      lines.push(`   Error: ${req.errorText}`);
    }
    lines.push('');
  }

  // Server Errors (4xx, 5xx)
  if (errors.serverErrors.length > 0) {
    lines.push('### Server Errors');
    lines.push('');
    for (const err of errors.serverErrors) {
      const icon = err.status >= 500 ? '🔴' : '🟠';
      lines.push(`${icon} **${err.status}** ${err.url}`);
    }
    lines.push('');
  }

  // Performance Metrics
  if (capture.performanceMetrics) {
    const pm = capture.performanceMetrics;
    lines.push('### Performance');
    lines.push('');
    if (pm.domContentLoaded) lines.push(`- DOM Content Loaded: ${pm.domContentLoaded}ms`);
    if (pm.loadTime) lines.push(`- Page Load: ${pm.loadTime}ms`);
    if (pm.firstContentfulPaint) lines.push(`- First Contentful Paint: ${pm.firstContentfulPaint}ms`);
    if (pm.largestContentfulPaint) lines.push(`- Largest Contentful Paint: ${pm.largestContentfulPaint}ms`);
    lines.push('');
  }

  // Summary stats
  lines.push('### Summary');
  lines.push('');
  lines.push(`- Total Requests: ${capture.networkRequests.length}`);
  lines.push(`- Failed Requests: ${capture.failedRequests.length}`);
  lines.push(`- Console Messages: ${capture.consoleLogs.length}`);
  lines.push(`- Console Errors: ${errors.consoleErrors.length}`);

  return lines.join('\n');
}

/**
 * Create a diagnostic summary for failed tests
 */
export function createDiagnosticSummary(capture: BrowserCapture): {
  hasConsoleErrors: boolean;
  hasNetworkFailures: boolean;
  hasServerErrors: boolean;
  likelyIssue: 'network' | 'console' | 'server' | 'unknown';
  summary: string;
} {
  const errors = getErrors(capture);

  const hasConsoleErrors = errors.consoleErrors.length > 0;
  const hasNetworkFailures = errors.failedRequests.length > 0;
  const hasServerErrors = errors.serverErrors.length > 0;

  let likelyIssue: 'network' | 'console' | 'server' | 'unknown' = 'unknown';
  let summary = '';

  if (hasNetworkFailures) {
    likelyIssue = 'network';
    const firstFailure = errors.failedRequests[0];
    summary = `Network request to ${firstFailure.url} failed: ${firstFailure.errorText}`;
  } else if (hasServerErrors) {
    likelyIssue = 'server';
    const firstError = errors.serverErrors[0];
    summary = `Server returned ${firstError.status} for ${firstError.url}`;
  } else if (hasConsoleErrors) {
    likelyIssue = 'console';
    const firstError = errors.consoleErrors[0];
    summary = `Console ${firstError.type}: ${firstError.text.slice(0, 200)}`;
  } else {
    summary = 'No obvious errors captured. Issue may be visual or timing-related.';
  }

  return {
    hasConsoleErrors,
    hasNetworkFailures,
    hasServerErrors,
    likelyIssue,
    summary,
  };
}
