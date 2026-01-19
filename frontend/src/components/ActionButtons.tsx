import type { WorkflowStep } from '../types';

interface ActionButtonsProps {
  step: WorkflowStep;
  onRunRoundtable: () => void;
  onSynthesize: () => void;
  onSave: () => void;
  onReset: () => void;
  loading: boolean;
}

export function ActionButtons({
  step,
  onRunRoundtable,
  onSynthesize,
  onSave,
  onReset,
  loading,
}: ActionButtonsProps) {
  const canRunRoundtable = step === 'brief-locked';
  const canSynthesize = step === 'roundtable-complete';
  const canSave = step === 'plan-ready';
  const canReset = step !== 'select-project';

  return (
    <div className="action-buttons">
      <button
        onClick={onRunRoundtable}
        disabled={loading || !canRunRoundtable}
        className="action-btn roundtable"
      >
        {step === 'roundtable-running' ? 'Running...' : 'Run Roundtable'}
      </button>

      <button
        onClick={onSynthesize}
        disabled={loading || !canSynthesize}
        className="action-btn synthesize"
      >
        {step === 'synthesizing' ? 'Synthesizing...' : 'Synthesize Plan'}
      </button>

      <button
        onClick={onSave}
        disabled={loading || !canSave}
        className="action-btn save"
      >
        Save Artifacts
      </button>

      <button
        onClick={onReset}
        disabled={loading || !canReset}
        className="action-btn reset"
      >
        Reset
      </button>
    </div>
  );
}
