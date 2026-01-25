# Vibecoder Roundtable Runbook

## How to Capture a Debug Bundle for a Bug Report

When encountering a bug, capture a debug bundle to help with investigation. The bundle includes frontend events, network requests, console logs, and backend traces.

### Step-by-Step Instructions

1. **Navigate to a plan**
   - Complete the alignment and brief process
   - Generate a plan (reach the Plan stage)

2. **Open the UI Debugger panel**
   - Scroll down past the Future Pain Scan section
   - Find the "UI Debugger" collapsible panel

3. **Start capture**
   - Click the "Start Capture" button (red)
   - The status will show "Recording..."

4. **Reproduce the issue**
   - Perform the actions that trigger the bug
   - Run any scans, refinements, or other operations
   - Let any errors occur

5. **Stop capture**
   - Click the "Stop Capture" button
   - The network events table will show all captured requests

6. **Fetch server bundle** (optional but recommended)
   - Click "Fetch Server Bundle" to retrieve backend logs
   - This adds server-side request timing and log entries

7. **Export the bundle**
   - Click "Download JSON" to save the file
   - Or click "Copy to Clipboard" to paste elsewhere

8. **Include in bug report**
   - Attach the JSON file to your bug report
   - Include any additional context about what you were trying to do

### What Gets Captured

| Category | Data |
|----------|------|
| **Network** | All API calls: method, URL, status, duration, response body (capped at 5KB) |
| **Console** | All console.log/warn/error calls with arguments |
| **Errors** | window.onerror and unhandledrejection events |
| **Backend** | Request summaries and log entries (if fetched) |

### Interpreting a Debug Bundle

The exported JSON has this structure:

```
debug-bundle-trace-xxx.json
├── traceId          # Unique trace identifier
├── sessionId        # Browser session ID
├── snapshotId       # Plan snapshot ID
├── frontend
│   ├── ui[]         # Error events
│   ├── network[]    # API calls with timing
│   └── console[]    # Console output
└── backend          # Server-side data (if fetched)
    ├── requests[]   # Request summaries
    └── logs[]       # Server log entries
```

### Tips for Bug Reports

1. **Capture early** - Start capture before reproducing the issue
2. **Include context** - Describe what you expected vs. what happened
3. **Note the timestamp** - Mention when in the recording the issue occurred
4. **Check network errors** - Look for red rows (status >= 400 or null)
5. **Check console errors** - Look for `level: "error"` entries

## E2E Testing with Playwright

The project includes Playwright E2E tests that automatically capture debug bundles as test artifacts.

### Running Tests

```bash
# Run all E2E tests (headless)
npm run test:e2e

# Run with browser UI visible
npm run test:e2e:headed

# Run with Playwright UI (interactive)
npm run test:e2e:ui

# Record new tests (opens browser, click to generate code)
npm run test:e2e:codegen
```

### Test Artifacts

On test failure (or any test completion), Playwright saves:
- **Screenshots** - captured on failure
- **Videos** - captured on retry
- **Debug Bundles** - merged UI + backend trace data

Artifacts are saved to `test-results/` directory.

### Writing New Tests

```typescript
import { test, expect } from './fixtures';

test('my new flow', async ({ page, debugCapture }) => {
  // Start capturing debug events
  await debugCapture.startCapture();

  // Your test actions
  await page.getByTestId('some-element').click();

  // Assertions
  await expect(page.getByText('Expected result')).toBeVisible();

  // Debug bundle is auto-saved on test completion
});
```

### Test IDs

Use `data-testid` attributes for stable selectors:
- `project-root-input` - Project path input
- `load-context-btn` - Load context button
- `brief-textarea` - Brief editor textarea
- `lock-brief-btn` - Lock brief button
- `run-fast-check-btn` - Run fast check button
- `fast-check-gate` - Fast check results panel
- `use-defaults-btn` - Use recommended defaults
- `start-capture-btn` - Start debug capture
- `stop-capture-btn` - Stop debug capture
- `export-bundle-btn` - Export debug bundle

## Troubleshooting

### "Bundle not found" error when fetching server bundle

The backend stores traces in memory. If the server restarted, the trace is lost. Try:
1. Start a fresh capture
2. Fetch the bundle before the server restarts

### Network events show but backend is empty

The backend bundle is session-scoped. Make sure:
1. You're using the same browser session
2. The `X-Session-ID` header was included in requests

### Capture doesn't seem to record anything

Make sure you're in the Plan stage with a valid snapshot. The debugger panel only appears when `planText && snapshot` exist.
