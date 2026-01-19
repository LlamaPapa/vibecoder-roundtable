import type { DocMeta } from '../types';

interface DocStatusPanelProps {
  docs: DocMeta[];
  missing: string[];
  loadedAt: string;
  projectRoot: string;
}

export function DocStatusPanel({ docs, missing, loadedAt, projectRoot }: DocStatusPanelProps) {
  const foundDocs = docs.filter((d) => d.exists);

  return (
    <div className="doc-status-panel">
      <div className="active-project">
        <strong>Active Project:</strong> {projectRoot}
      </div>
      <div className="loaded-at">
        <strong>Loaded:</strong> {new Date(loadedAt).toLocaleString()}
      </div>

      <div className="doc-list">
        <h4>Docs Found ({foundDocs.length})</h4>
        {foundDocs.length === 0 ? (
          <p className="empty">No docs found</p>
        ) : (
          <ul>
            {foundDocs.map((doc) => (
              <li key={doc.name} className="doc-item found">
                <span className="doc-name">{doc.name}</span>
                <span className="doc-time">
                  {new Date(doc.lastModified).toLocaleString()}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {missing.length > 0 && (
        <div className="doc-list missing-list">
          <h4>Missing ({missing.length})</h4>
          <ul>
            {missing.map((name) => (
              <li key={name} className="doc-item missing">
                <span className="doc-name">{name}</span>
                <span className="doc-status">not found</span>
              </li>
            ))}
          </ul>
          <p className="warning">
            You can proceed, but missing docs may affect roundtable quality.
          </p>
        </div>
      )}
    </div>
  );
}
