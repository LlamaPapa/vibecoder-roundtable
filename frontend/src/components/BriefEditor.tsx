interface BriefEditorProps {
  briefText: string;
  onBriefChange: (text: string) => void;
  onLockBrief: () => void;
  isLocked: boolean;
  disabled?: boolean;
}

export function BriefEditor({
  briefText,
  onBriefChange,
  onLockBrief,
  isLocked,
  disabled,
}: BriefEditorProps) {
  return (
    <div className="brief-editor">
      <div className="brief-header">
        <h3>{isLocked ? 'Brief (Locked)' : 'Draft Brief'}</h3>
        {!isLocked && (
          <button
            onClick={onLockBrief}
            disabled={disabled || !briefText.trim()}
            className="lock-btn"
          >
            Lock Brief
          </button>
        )}
      </div>

      <textarea
        value={briefText}
        onChange={(e) => onBriefChange(e.target.value)}
        placeholder="Describe what you want to build or change..."
        disabled={disabled || isLocked}
        rows={10}
      />

      {isLocked && (
        <p className="locked-notice">
          Brief is locked. Snapshot captured for roundtable.
        </p>
      )}
    </div>
  );
}
