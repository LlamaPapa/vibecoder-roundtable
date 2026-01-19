import { useState, useEffect } from 'react';
import type { SessionCosts, RuntimeConfig } from '../types';

interface CostDisplayProps {
  getCosts: () => Promise<SessionCosts | null>;
  resetCosts: () => Promise<void>;
  getConfig: () => Promise<RuntimeConfig | null>;
  estimatedTokens?: number;
  onOverCap?: (isOver: boolean) => void;
}

function formatCost(cost: number): string {
  if (cost < 0.01) {
    return `$${cost.toFixed(4)}`;
  }
  return `$${cost.toFixed(2)}`;
}

function formatTokens(tokens: number): string {
  if (tokens >= 1000000) {
    return `${(tokens / 1000000).toFixed(1)}M`;
  }
  if (tokens >= 1000) {
    return `${(tokens / 1000).toFixed(1)}K`;
  }
  return tokens.toString();
}

export function CostDisplay({ getCosts, resetCosts, getConfig, estimatedTokens, onOverCap }: CostDisplayProps) {
  const [costs, setCosts] = useState<SessionCosts | null>(null);
  const [config, setConfig] = useState<RuntimeConfig | null>(null);
  const [expanded, setExpanded] = useState(false);

  // Fetch config once on mount
  useEffect(() => {
    const fetchConfig = async () => {
      const data = await getConfig();
      setConfig(data);
    };
    fetchConfig();
  }, [getConfig]);

  // Poll for costs every 5 seconds
  useEffect(() => {
    const fetchCosts = async () => {
      const data = await getCosts();
      setCosts(data);
    };

    fetchCosts();
    const interval = setInterval(fetchCosts, 5000);
    return () => clearInterval(interval);
  }, [getCosts]);

  // Notify parent when over cap
  useEffect(() => {
    if (onOverCap && config?.tokenHardCap && estimatedTokens !== undefined) {
      onOverCap(estimatedTokens > config.tokenHardCap);
    }
  }, [onOverCap, config, estimatedTokens]);

  const handleReset = async () => {
    await resetCosts();
    const data = await getCosts();
    setCosts(data);
  };

  if (!costs) {
    return null;
  }

  const totalTokens = costs.totalInputTokens + costs.totalOutputTokens;
  const isOverCap = config?.tokenHardCap && estimatedTokens !== undefined && estimatedTokens > config.tokenHardCap;

  return (
    <div className={`cost-display ${isOverCap ? 'over-cap' : ''}`}>
      <div
        className="cost-summary"
        onClick={() => setExpanded(!expanded)}
        style={{ cursor: 'pointer' }}
      >
        <span className="cost-total">{formatCost(costs.totalCost)}</span>
        <span className="cost-tokens">{formatTokens(totalTokens)} tokens</span>
        <span className="cost-expand">{expanded ? '▼' : '▶'}</span>
      </div>

      {/* Token cap indicator */}
      {config?.tokenHardCap && (
        <div className={`token-cap-indicator ${isOverCap ? 'over' : ''}`}>
          {estimatedTokens !== undefined ? (
            <>
              <span className="cap-current">{formatTokens(estimatedTokens)}</span>
              <span className="cap-separator">/</span>
              <span className="cap-max">{formatTokens(config.tokenHardCap)}</span>
              {isOverCap && <span className="cap-warning">OVER CAP</span>}
            </>
          ) : (
            <span className="cap-max">Cap: {formatTokens(config.tokenHardCap)}</span>
          )}
        </div>
      )}

      {expanded && (
        <div className="cost-details">
          <div className="cost-section">
            <h4>By Provider</h4>
            {Object.entries(costs.byProvider)
              .filter(([, data]) => data.cost > 0)
              .map(([provider, data]) => (
                <div key={provider} className="cost-row">
                  <span className="cost-label">{provider}</span>
                  <span className="cost-value">
                    {formatCost(data.cost)} ({formatTokens(data.tokens)})
                  </span>
                </div>
              ))}
          </div>

          <div className="cost-section">
            <h4>By Model</h4>
            {Object.entries(costs.byModel)
              .filter(([, data]) => data.cost > 0)
              .map(([model, data]) => (
                <div key={model} className="cost-row">
                  <span className="cost-label">{model}</span>
                  <span className="cost-value">
                    {formatCost(data.cost)} ({formatTokens(data.tokens)})
                  </span>
                </div>
              ))}
          </div>

          <div className="cost-section">
            <h4>Recent Calls ({costs.entries.length})</h4>
            {costs.entries.slice(-5).reverse().map((entry) => (
              <div key={entry.id} className="cost-row">
                <span className="cost-label">{entry.endpoint}</span>
                <span className="cost-value">{formatCost(entry.totalCost)}</span>
              </div>
            ))}
          </div>

          <button onClick={handleReset} className="cost-reset-btn">
            Reset Session Costs
          </button>
        </div>
      )}

      <style>{`
        .cost-display {
          position: fixed;
          bottom: 16px;
          right: 16px;
          background: #1a1a2e;
          border: 1px solid #333;
          border-radius: 8px;
          padding: 8px 12px;
          font-size: 12px;
          z-index: 1000;
          min-width: 180px;
        }

        .cost-display.over-cap {
          border-color: #f85149;
          background: #2d1b1b;
        }

        .cost-summary {
          display: flex;
          align-items: center;
          gap: 12px;
        }

        .cost-total {
          font-weight: bold;
          color: #4ade80;
          font-size: 14px;
        }

        .cost-tokens {
          color: #888;
        }

        .cost-expand {
          color: #666;
          font-size: 10px;
        }

        .token-cap-indicator {
          margin-top: 6px;
          padding-top: 6px;
          border-top: 1px solid #333;
          font-size: 11px;
          color: #888;
          display: flex;
          align-items: center;
          gap: 4px;
        }

        .token-cap-indicator.over {
          color: #f85149;
        }

        .cap-current {
          font-weight: bold;
        }

        .cap-separator {
          color: #555;
        }

        .cap-max {
          color: #666;
        }

        .cap-warning {
          margin-left: 8px;
          background: #f85149;
          color: white;
          padding: 2px 6px;
          border-radius: 3px;
          font-size: 10px;
          font-weight: bold;
        }

        .cost-details {
          margin-top: 12px;
          padding-top: 12px;
          border-top: 1px solid #333;
        }

        .cost-section {
          margin-bottom: 12px;
        }

        .cost-section h4 {
          margin: 0 0 6px 0;
          color: #888;
          font-size: 11px;
          text-transform: uppercase;
        }

        .cost-row {
          display: flex;
          justify-content: space-between;
          padding: 2px 0;
        }

        .cost-label {
          color: #aaa;
          max-width: 150px;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }

        .cost-value {
          color: #4ade80;
          font-family: monospace;
        }

        .cost-reset-btn {
          width: 100%;
          margin-top: 8px;
          padding: 6px;
          background: #333;
          border: 1px solid #444;
          border-radius: 4px;
          color: #888;
          cursor: pointer;
          font-size: 11px;
        }

        .cost-reset-btn:hover {
          background: #444;
          color: #fff;
        }
      `}</style>
    </div>
  );
}
