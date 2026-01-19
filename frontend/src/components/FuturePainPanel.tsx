import { useState, useEffect, useCallback, useRef } from 'react';
import type { FuturePainResponse, FuturePainModelPreset } from '../types';
import './FuturePainPanel.css';

// Simple hash function for planHash (first 8 chars of a basic hash)
function computePlanHash(planMarkdown: string): string {
  let hash = 0;
  for (let i = 0; i < planMarkdown.length; i++) {
    const char = planMarkdown.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash; // Convert to 32bit integer
  }
  // Convert to hex and take first 8 chars
  const hexHash = Math.abs(hash).toString(16).padStart(8, '0');
  return hexHash.slice(0, 8);
}

interface FuturePainPanelProps {
  snapshotId: string | null;
  planMarkdown: string | null;
  onRunScan: (
    snapshotId: string,
    planMarkdown: string,
    modelPreset: FuturePainModelPreset,
    shipMode?: boolean
  ) => Promise<FuturePainResponse | { error: string } | null>;
  loading: boolean;
}

export function FuturePainPanel({
  snapshotId,
  planMarkdown,
  onRunScan,
  loading,
}: FuturePainPanelProps) {
  // Toggle states
  const [shipMode, setShipMode] = useState(false);
  const [upgradeMode, setUpgradeMode] = useState(false);

  // Confirmation modal state
  const [showUpgradeConfirm, setShowUpgradeConfirm] = useState(false);

  // Scan state
  const [scanning, setScanning] = useState(false);
  const [result, setResult] = useState<FuturePainResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Collapsed state
  const [collapsed, setCollapsed] = useState(false);

  // Track autorun latch per snapshotId + planHash
  const autorunLatchRef = useRef<Set<string>>(new Set());

  // Track if we've autorun for this plan (to handle Ship Mode)
  const lastPlanHashRef = useRef<string | null>(null);
  const shipModeAtGenerationRef = useRef<boolean>(false);

  // Compute plan hash when plan changes
  const currentPlanHash = planMarkdown ? computePlanHash(planMarkdown) : null;

  // Autorun effect: when plan is generated and Ship Mode was ON at generation time
  useEffect(() => {
    if (!snapshotId || !planMarkdown || !currentPlanHash) return;

    const latchKey = `${snapshotId}:${currentPlanHash}`;

    // Check if this is a NEW plan (hash changed)
    const isNewPlan = lastPlanHashRef.current !== currentPlanHash;

    if (isNewPlan) {
      // Record Ship Mode state at generation time
      shipModeAtGenerationRef.current = shipMode;
      lastPlanHashRef.current = currentPlanHash;
    }

    // Only autorun if:
    // 1. Ship Mode was ON at plan generation time
    // 2. We haven't run for this latchKey yet
    // 3. Not currently scanning
    if (
      shipModeAtGenerationRef.current &&
      !autorunLatchRef.current.has(latchKey) &&
      !scanning &&
      isNewPlan
    ) {
      autorunLatchRef.current.add(latchKey);
      handleRunScan();
    }
  }, [snapshotId, currentPlanHash, shipMode, scanning, planMarkdown]);

  const handleRunScan = useCallback(async () => {
    if (!snapshotId || !planMarkdown) return;

    // If upgrade mode and not from autorun, show confirmation
    if (upgradeMode && !shipModeAtGenerationRef.current) {
      setShowUpgradeConfirm(true);
      return;
    }

    await executeRun();
  }, [snapshotId, planMarkdown, upgradeMode]);

  const executeRun = useCallback(async () => {
    if (!snapshotId || !planMarkdown) return;

    setScanning(true);
    setError(null);
    setShowUpgradeConfirm(false);

    try {
      const preset: FuturePainModelPreset = upgradeMode ? 'upgrade' : 'cheap';
      const response = await onRunScan(snapshotId, planMarkdown, preset, shipMode);

      if (response && 'success' in response && response.success) {
        setResult(response);
      } else if (response && 'error' in response) {
        setError(response.error);
      } else {
        setError('Failed to run scan');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unknown error');
    } finally {
      setScanning(false);
    }
  }, [snapshotId, planMarkdown, upgradeMode, shipMode, onRunScan]);

  const handleConfirmUpgrade = () => {
    executeRun();
  };

  const handleCancelUpgrade = () => {
    setShowUpgradeConfirm(false);
  };

  const canRun = !!snapshotId && !!planMarkdown && !scanning && !loading;

  return (
    <div className="future-pain-panel">
      <div className="future-pain-header" onClick={() => setCollapsed(!collapsed)}>
        <h3>
          <span className="collapse-icon">{collapsed ? '▶' : '▼'}</span>
          Future Pain Scan
        </h3>
        {result && (
          <span className="scan-status success">Scan Complete</span>
        )}
        {scanning && (
          <span className="scan-status running">Running...</span>
        )}
      </div>

      {!collapsed && (
        <div className="future-pain-content">
          {/* Controls */}
          <div className="future-pain-controls">
            <button
              onClick={handleRunScan}
              disabled={!canRun}
              className="run-scan-btn"
            >
              {scanning ? 'Scanning...' : 'Run Future Pain Scan'}
            </button>

            <div className="toggle-controls">
              <label className="toggle-label">
                <input
                  type="checkbox"
                  checked={shipMode}
                  onChange={(e) => setShipMode(e.target.checked)}
                  disabled={scanning}
                />
                <span>Ship Mode (Auto-run)</span>
              </label>

              <label className="toggle-label">
                <input
                  type="checkbox"
                  checked={upgradeMode}
                  onChange={(e) => setUpgradeMode(e.target.checked)}
                  disabled={scanning}
                />
                <span>Upgrade Models</span>
              </label>
            </div>
          </div>

          {/* Error display */}
          {error && (
            <div className="scan-error">
              {error}
            </div>
          )}

          {/* Upgrade confirmation modal */}
          {showUpgradeConfirm && (
            <div className="upgrade-confirm-modal">
              <div className="modal-content">
                <p>Upgrade uses more expensive models. Run anyway?</p>
                <div className="modal-actions">
                  <button onClick={handleConfirmUpgrade} className="confirm-btn">
                    Run
                  </button>
                  <button onClick={handleCancelUpgrade} className="cancel-btn">
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Results */}
          {result && (
            <div className="scan-results">
              {/* Warnings */}
              {result.flags.partialResults && (
                <div className="warning-banner">
                  Partial results: Some critiques failed ({result.flags.failedCritiques.join(', ')})
                </div>
              )}
              {result.output.formatWarning && (
                <div className="warning-banner">
                  Format warning: Output did not match expected structure
                </div>
              )}
              {result.output.didTruncateOutput && (
                <div className="warning-banner">
                  Output was truncated to {result.output.wordCount} words
                </div>
              )}

              {/* Output markdown */}
              <div className="scan-output">
                <pre>{result.output.markdown}</pre>
              </div>

              {/* Metadata */}
              <div className="scan-metadata">
                <div className="metadata-row">
                  <span className="label">Models:</span>
                  <span className="value">
                    Risk: {result.models.riskAnalyst} |
                    Pragmatist: {result.models.pragmatist} |
                    Synth: {result.models.synthesizer}
                  </span>
                </div>
                <div className="metadata-row">
                  <span className="label">Tokens:</span>
                  <span className="value">
                    {result.usage.inputTokens.toLocaleString()} in /
                    {result.usage.outputTokens.toLocaleString()} out
                  </span>
                </div>
                <div className="metadata-row">
                  <span className="label">Cost:</span>
                  <span className="value">${result.usage.estimatedCost.toFixed(4)}</span>
                </div>
                <div className="metadata-row">
                  <span className="label">Saved:</span>
                  <span className="value">{result.artifact.filename}</span>
                </div>
              </div>
            </div>
          )}

          {/* Placeholder when no result */}
          {!result && !scanning && !error && (
            <div className="scan-placeholder">
              <p>
                Run a Future Pain Scan to predict top regrets in 2-4 weeks
                and get recommendations for what to fix now vs defer.
              </p>
              {shipMode && (
                <p className="ship-mode-note">
                  Ship Mode ON: Will auto-run when a new plan is generated.
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
