import { useState, useEffect } from 'react';

interface ProjectSelectorProps {
  projectRoot: string;
  onProjectChange: (root: string) => void;
  onLoad: () => void;
  disabled?: boolean;
}

const RECENT_PROJECTS_KEY = 'vibecoder-recent-projects';
const MAX_RECENT = 5;

function getRecentProjects(): string[] {
  try {
    const stored = localStorage.getItem(RECENT_PROJECTS_KEY);
    return stored ? JSON.parse(stored) : [];
  } catch {
    return [];
  }
}

function addRecentProject(path: string): void {
  const recent = getRecentProjects().filter((p) => p !== path);
  recent.unshift(path);
  localStorage.setItem(RECENT_PROJECTS_KEY, JSON.stringify(recent.slice(0, MAX_RECENT)));
}

export function ProjectSelector({ projectRoot, onProjectChange, onLoad, disabled }: ProjectSelectorProps) {
  const [recentProjects, setRecentProjects] = useState<string[]>([]);

  useEffect(() => {
    setRecentProjects(getRecentProjects());
  }, []);

  const handleLoad = () => {
    if (projectRoot.trim()) {
      addRecentProject(projectRoot.trim());
      setRecentProjects(getRecentProjects());
      onLoad();
    }
  };

  const handleSelectRecent = (path: string) => {
    onProjectChange(path);
  };

  return (
    <div className="project-selector" data-testid="project-selector">
      <label htmlFor="project-root">Project Root:</label>
      <div className="input-row">
        <input
          id="project-root"
          type="text"
          value={projectRoot}
          onChange={(e) => onProjectChange(e.target.value)}
          placeholder="/path/to/your/project"
          disabled={disabled}
          data-testid="project-root-input"
        />
        <button onClick={handleLoad} disabled={disabled || !projectRoot.trim()} data-testid="load-context-btn">
          Load Context
        </button>
      </div>

      {recentProjects.length > 0 && (
        <div className="recent-projects">
          <span>Recent:</span>
          {recentProjects.map((path) => (
            <button
              key={path}
              className="recent-btn"
              onClick={() => handleSelectRecent(path)}
              disabled={disabled}
              title={path}
            >
              {path.split('/').pop()}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
