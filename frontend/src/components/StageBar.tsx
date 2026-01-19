import type { WorkflowStage } from '../types';

interface StageBarProps {
  stage: WorkflowStage;
}

const STAGES: { key: WorkflowStage; label: string }[] = [
  { key: 'draft', label: 'Draft' },
  { key: 'locked', label: 'Locked' },
  { key: 'fast-check', label: 'Fast Check' },
  { key: 'review', label: 'Review' },
  { key: 'decision', label: 'Decision' },
  { key: 'plan', label: 'Plan' },
  { key: 'done', label: 'Done' },
];

// full-loop is a variant of review/decision, not shown separately
const STAGE_ORDER: WorkflowStage[] = ['draft', 'locked', 'fast-check', 'review', 'decision', 'plan', 'done'];

function getStageIndex(stage: WorkflowStage): number {
  if (stage === 'full-loop') return STAGE_ORDER.indexOf('review');
  return STAGE_ORDER.indexOf(stage);
}

export function StageBar({ stage }: StageBarProps) {
  const currentIndex = getStageIndex(stage);

  return (
    <div className="stage-bar">
      {STAGES.map(({ key, label }, index) => {
        const isComplete = index < currentIndex;
        const isCurrent = index === currentIndex || (stage === 'full-loop' && key === 'review');
        const isRunning = isCurrent && (stage === 'fast-check' || stage === 'full-loop');

        return (
          <div
            key={key}
            className={`stage-item ${isComplete ? 'complete' : ''} ${isCurrent ? 'current' : ''} ${isRunning ? 'running' : ''}`}
          >
            <div className="stage-dot" />
            <span className="stage-label">{label}</span>
            {index < STAGES.length - 1 && <div className="stage-line" />}
          </div>
        );
      })}
    </div>
  );
}
