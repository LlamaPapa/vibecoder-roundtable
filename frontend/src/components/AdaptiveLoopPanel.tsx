/**
 * Adaptive Loop Panel
 *
 * UI for the adaptive development loop:
 * 1. Enter idea + outcome
 * 2. System breaks into modules
 * 3. Watch as each module is built, tested, validated
 * 4. Prompts are generated based on actual state
 */

import { useState, useEffect, useCallback } from 'react';

const API_BASE = 'http://localhost:3001/api/adaptive-loop';

interface Module {
  id: string;
  name: string;
  description: string;
  dependencies: string[];
  status: 'pending' | 'planning' | 'executing' | 'testing' | 'validating' | 'completed' | 'failed';
  order: number;
  plan?: {
    prompt: string;
    generatedAt: string;
  };
  execution?: {
    success: boolean;
    output: string;
    filesCreated: string[];
  };
  proof?: {
    testsRun: number;
    testsPassed: number;
    testsFailed: number;
  };
}

interface Project {
  id: string;
  name: string;
  idea: string;
  outcome: string;
  modules: Module[];
  status: 'planning' | 'executing' | 'paused' | 'completed' | 'failed';
}

interface LoopState {
  project: Project | null;
  isRunning: boolean;
  isPaused: boolean;
  currentPhase: string;
}

interface AdaptiveLoopPanelProps {
  projectRoot: string;
}

export function AdaptiveLoopPanel({ projectRoot }: AdaptiveLoopPanelProps): JSX.Element {
  const [state, setState] = useState<LoopState | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [idea, setIdea] = useState('');
  const [outcome, setOutcome] = useState('');
  const [projectName, setProjectName] = useState('');
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [selectedProject, setSelectedProject] = useState<Project | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  // Fetch state and projects on mount
  useEffect(() => {
    fetchState();
    fetchProjects();
  }, []);

  // SSE for real-time updates
  useEffect(() => {
    const eventSource = new EventSource(`${API_BASE}/events`);

    eventSource.onmessage = (event) => {
      const data = JSON.parse(event.data);
      handleSSEEvent(data);
    };

    eventSource.onerror = () => {
      // Reconnect after a delay
      eventSource.close();
      setTimeout(() => {
        // Would reconnect here
      }, 5000);
    };

    return () => eventSource.close();
  }, []);

  const handleSSEEvent = useCallback((event: { type: string; data: unknown }) => {
    switch (event.type) {
      case 'state':
        setState(event.data as LoopState);
        break;
      case 'phaseChanged':
        setState(prev => prev ? { ...prev, currentPhase: event.data as string } : null);
        break;
      case 'projectCreated':
      case 'projectStarted':
      case 'projectPaused':
      case 'projectResumed':
      case 'projectCompleted':
      case 'projectFailed':
        fetchProjects();
        fetchState();
        break;
      case 'moduleStarted':
      case 'moduleCompleted':
      case 'moduleExecuted':
      case 'proofGenerated':
      case 'moduleValidated':
        fetchProjects();
        break;
    }
  }, []);

  const fetchState = async () => {
    try {
      const res = await fetch(`${API_BASE}/state`);
      const data = await res.json();
      setState(data);
    } catch (err) {
      console.error('Failed to fetch state:', err);
    }
  };

  const fetchProjects = async () => {
    try {
      const res = await fetch(`${API_BASE}/projects`);
      const data = await res.json();
      setProjects(data.projects || []);
    } catch (err) {
      console.error('Failed to fetch projects:', err);
    }
  };

  const createProject = async () => {
    if (!idea.trim() || !outcome.trim()) {
      setError('Please enter both idea and desired outcome');
      return;
    }

    setCreating(true);
    setError(null);

    try {
      const res = await fetch(`${API_BASE}/project`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idea,
          outcome,
          projectRoot,
          projectName: projectName || undefined,
        }),
      });

      const data = await res.json();

      if (data.error) {
        setError(data.error);
      } else {
        setSelectedProject(data.project);
        setShowCreateForm(false);
        setIdea('');
        setOutcome('');
        setProjectName('');
        fetchProjects();
      }
    } catch (err) {
      setError('Failed to create project');
    } finally {
      setCreating(false);
    }
  };

  const startProject = async (projectId: string) => {
    try {
      await fetch(`${API_BASE}/project/${projectId}/start`, { method: 'POST' });
      fetchState();
    } catch (err) {
      setError('Failed to start project');
    }
  };

  const pauseExecution = async () => {
    try {
      await fetch(`${API_BASE}/pause`, { method: 'POST' });
      fetchState();
    } catch (err) {
      setError('Failed to pause');
    }
  };

  const resumeExecution = async () => {
    try {
      await fetch(`${API_BASE}/resume`, { method: 'POST' });
      fetchState();
    } catch (err) {
      setError('Failed to resume');
    }
  };

  const stopExecution = async () => {
    try {
      await fetch(`${API_BASE}/stop`, { method: 'POST' });
      fetchState();
    } catch (err) {
      setError('Failed to stop');
    }
  };

  const retryModule = async (projectId: string, moduleId: string) => {
    try {
      await fetch(`${API_BASE}/project/${projectId}/module/${moduleId}/retry`, { method: 'POST' });
      fetchProjects();
    } catch (err) {
      setError('Failed to retry module');
    }
  };

  const getStatusIcon = (status: Module['status']) => {
    switch (status) {
      case 'completed': return '✓';
      case 'failed': return '✗';
      case 'executing': return '▶';
      case 'testing': return '🧪';
      case 'validating': return '🔍';
      case 'planning': return '📝';
      default: return '○';
    }
  };

  const getStatusColor = (status: Module['status']) => {
    switch (status) {
      case 'completed': return '#10b981';
      case 'failed': return '#ef4444';
      case 'executing': return '#3b82f6';
      case 'testing': return '#8b5cf6';
      case 'validating': return '#f59e0b';
      case 'planning': return '#6366f1';
      default: return '#6b7280';
    }
  };

  const getPhaseLabel = (phase: string) => {
    switch (phase) {
      case 'planning': return 'Generating prompt...';
      case 'executing': return 'Claude Code running...';
      case 'testing': return 'Running tests...';
      case 'validating': return 'Validating changes...';
      case 'generating-next': return 'Preparing next module...';
      default: return 'Idle';
    }
  };

  return (
    <div style={{ padding: '16px', fontFamily: 'system-ui, sans-serif' }}>
      <h2 style={{ margin: '0 0 16px 0' }}>Adaptive Loop</h2>
      <p style={{ color: '#6b7280', marginBottom: '16px' }}>
        Define your idea and outcome. The system breaks it into modules and builds each one,
        adapting prompts based on what was actually built.
      </p>

      {/* Error display */}
      {error && (
        <div style={{
          padding: '8px 12px',
          background: '#fef2f2',
          border: '1px solid #ef4444',
          borderRadius: '4px',
          marginBottom: '16px',
          color: '#dc2626',
        }}>
          {error}
          <button onClick={() => setError(null)} style={{ marginLeft: '8px' }}>
            Dismiss
          </button>
        </div>
      )}

      {/* Status bar */}
      {state && (
        <div style={{
          padding: '12px',
          background: '#f3f4f6',
          borderRadius: '8px',
          marginBottom: '16px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
        }}>
          <div>
            <strong>Status:</strong>{' '}
            {state.isRunning ? (
              state.isPaused ? (
                <span style={{ color: '#f59e0b' }}>Paused</span>
              ) : (
                <span style={{ color: '#3b82f6' }}>{getPhaseLabel(state.currentPhase)}</span>
              )
            ) : (
              <span style={{ color: '#6b7280' }}>Idle</span>
            )}
          </div>
          <div style={{ display: 'flex', gap: '8px' }}>
            {state.isRunning && !state.isPaused && (
              <button onClick={pauseExecution} style={{ padding: '4px 12px' }}>
                Pause
              </button>
            )}
            {state.isPaused && (
              <button onClick={resumeExecution} style={{ padding: '4px 12px' }}>
                Resume
              </button>
            )}
            {state.isRunning && (
              <button onClick={stopExecution} style={{ padding: '4px 12px', color: '#ef4444' }}>
                Stop
              </button>
            )}
          </div>
        </div>
      )}

      {/* Controls */}
      <div style={{ marginBottom: '16px' }}>
        <button
          onClick={() => setShowCreateForm(!showCreateForm)}
          style={{
            padding: '8px 16px',
            background: '#3b82f6',
            color: 'white',
            border: 'none',
            borderRadius: '4px',
            cursor: 'pointer',
          }}
        >
          {showCreateForm ? 'Cancel' : 'New Project'}
        </button>
      </div>

      {/* Create form */}
      {showCreateForm && (
        <div style={{
          padding: '16px',
          background: '#f9fafb',
          borderRadius: '8px',
          marginBottom: '16px',
          border: '1px solid #e5e7eb',
        }}>
          <h3 style={{ margin: '0 0 12px 0' }}>Define Your Project</h3>

          <div style={{ marginBottom: '12px' }}>
            <label style={{ display: 'block', marginBottom: '4px', fontWeight: 500 }}>
              Project Name (optional)
            </label>
            <input
              type="text"
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              placeholder="e.g., User Auth System"
              style={{
                width: '100%',
                padding: '8px',
                border: '1px solid #d1d5db',
                borderRadius: '4px',
              }}
            />
          </div>

          <div style={{ marginBottom: '12px' }}>
            <label style={{ display: 'block', marginBottom: '4px', fontWeight: 500 }}>
              What's your idea? *
            </label>
            <textarea
              value={idea}
              onChange={(e) => setIdea(e.target.value)}
              placeholder="Describe what you want to build..."
              rows={3}
              style={{
                width: '100%',
                padding: '8px',
                border: '1px solid #d1d5db',
                borderRadius: '4px',
              }}
            />
          </div>

          <div style={{ marginBottom: '12px' }}>
            <label style={{ display: 'block', marginBottom: '4px', fontWeight: 500 }}>
              What's the desired outcome? *
            </label>
            <textarea
              value={outcome}
              onChange={(e) => setOutcome(e.target.value)}
              placeholder="Describe what 'done' looks like..."
              rows={3}
              style={{
                width: '100%',
                padding: '8px',
                border: '1px solid #d1d5db',
                borderRadius: '4px',
              }}
            />
          </div>

          <button
            onClick={createProject}
            disabled={creating || !idea.trim() || !outcome.trim()}
            style={{
              padding: '8px 16px',
              background: creating || !idea.trim() || !outcome.trim() ? '#d1d5db' : '#10b981',
              color: 'white',
              border: 'none',
              borderRadius: '4px',
              cursor: creating ? 'wait' : 'pointer',
            }}
          >
            {creating ? 'Breaking into modules...' : 'Create Project'}
          </button>
        </div>
      )}

      {/* Project list */}
      {projects.length > 0 && !selectedProject && (
        <div style={{ marginBottom: '16px' }}>
          <h3 style={{ margin: '0 0 12px 0' }}>Projects</h3>
          {projects.map((project) => (
            <div
              key={project.id}
              onClick={() => setSelectedProject(project)}
              style={{
                padding: '12px',
                background: '#fff',
                border: '1px solid #e5e7eb',
                borderRadius: '4px',
                marginBottom: '8px',
                cursor: 'pointer',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <strong>{project.name}</strong>
                <span style={{
                  padding: '2px 8px',
                  background: project.status === 'completed' ? '#d1fae5' :
                    project.status === 'failed' ? '#fee2e2' :
                      project.status === 'executing' ? '#dbeafe' : '#f3f4f6',
                  borderRadius: '4px',
                  fontSize: '12px',
                }}>
                  {project.status}
                </span>
              </div>
              <div style={{ fontSize: '12px', color: '#6b7280', marginTop: '4px' }}>
                {project.modules.filter(m => m.status === 'completed').length}/{project.modules.length} modules complete
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Selected project detail */}
      {selectedProject && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
            <h3 style={{ margin: 0 }}>{selectedProject.name}</h3>
            <button
              onClick={() => setSelectedProject(null)}
              style={{ padding: '4px 8px', background: '#f3f4f6', border: '1px solid #d1d5db', borderRadius: '4px' }}
            >
              Back
            </button>
          </div>

          <div style={{ background: '#f9fafb', padding: '12px', borderRadius: '8px', marginBottom: '16px' }}>
            <div><strong>Idea:</strong> {selectedProject.idea}</div>
            <div style={{ marginTop: '8px' }}><strong>Outcome:</strong> {selectedProject.outcome}</div>
          </div>

          {/* Start button */}
          {selectedProject.status === 'planning' && !state?.isRunning && (
            <button
              onClick={() => startProject(selectedProject.id)}
              style={{
                padding: '8px 16px',
                background: '#10b981',
                color: 'white',
                border: 'none',
                borderRadius: '4px',
                marginBottom: '16px',
              }}
            >
              Start Building
            </button>
          )}

          {/* Modules */}
          <h4 style={{ margin: '0 0 8px 0' }}>Modules</h4>
          {selectedProject.modules.map((module) => (
            <div
              key={module.id}
              style={{
                padding: '12px',
                background: module.status === 'executing' ? '#eff6ff' : '#fff',
                border: `1px solid ${module.status === 'executing' ? '#3b82f6' : '#e5e7eb'}`,
                borderRadius: '4px',
                marginBottom: '8px',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                  <span style={{ color: getStatusColor(module.status), fontWeight: 'bold' }}>
                    {getStatusIcon(module.status)}
                  </span>
                  <span><strong>{module.name}</strong></span>
                </div>
                {module.status === 'failed' && (
                  <button
                    onClick={() => retryModule(selectedProject.id, module.id)}
                    style={{
                      padding: '4px 8px',
                      background: '#f59e0b',
                      color: 'white',
                      border: 'none',
                      borderRadius: '4px',
                      fontSize: '12px',
                    }}
                  >
                    Retry
                  </button>
                )}
              </div>
              <div style={{ fontSize: '13px', color: '#6b7280', marginTop: '4px' }}>
                {module.description}
              </div>

              {/* Show prompt if generated */}
              {module.plan && (
                <details style={{ marginTop: '8px' }}>
                  <summary style={{ cursor: 'pointer', fontSize: '12px', color: '#6366f1' }}>
                    View prompt
                  </summary>
                  <pre style={{
                    background: '#f3f4f6',
                    padding: '8px',
                    borderRadius: '4px',
                    fontSize: '11px',
                    overflow: 'auto',
                    maxHeight: '150px',
                    marginTop: '4px',
                  }}>
                    {module.plan.prompt}
                  </pre>
                </details>
              )}

              {/* Show proof if generated */}
              {module.proof && (
                <div style={{
                  marginTop: '8px',
                  padding: '8px',
                  background: module.proof.testsFailed === 0 ? '#d1fae5' : '#fee2e2',
                  borderRadius: '4px',
                  fontSize: '12px',
                }}>
                  Tests: {module.proof.testsPassed}/{module.proof.testsRun} passed
                </div>
              )}

              {/* Show files created */}
              {module.execution?.filesCreated && module.execution.filesCreated.length > 0 && (
                <div style={{ marginTop: '8px', fontSize: '12px', color: '#059669' }}>
                  Created: {module.execution.filesCreated.join(', ')}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default AdaptiveLoopPanel;
