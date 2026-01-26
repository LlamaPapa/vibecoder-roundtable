/**
 * Adaptive Loop Types
 *
 * Types for the adaptive module-based development loop.
 * Each module is built, tested, and validated before generating
 * the next prompt based on actual state.
 */

export type ModuleStatus = 'pending' | 'planning' | 'executing' | 'testing' | 'validating' | 'completed' | 'failed';

export interface Module {
  id: string;
  name: string;
  description: string;
  dependencies: string[]; // IDs of modules this depends on
  status: ModuleStatus;
  order: number;
  plan?: ModulePlan;
  execution?: ModuleExecution;
  proof?: ModuleProof;
  validation?: ModuleValidation;
}

export interface ModulePlan {
  prompt: string;
  generatedAt: string;
  basedOnCodebase: string; // Hash or timestamp of codebase state
  estimatedFiles: string[];
  estimatedChanges: string[];
}

export interface ModuleExecution {
  startedAt: string;
  completedAt?: string;
  output: string;
  filesCreated: string[];
  filesModified: string[];
  success: boolean;
  error?: string;
}

export interface ModuleProof {
  testsRun: number;
  testsPassed: number;
  testsFailed: number;
  testOutput: string;
  screenshots?: string[];
  reportPath?: string;
  generatedAt: string;
}

export interface ModuleValidation {
  infrastructureCheck: ValidationCheck;
  architectureCheck: ValidationCheck;
  namingCheck: ValidationCheck;
  dependencyCheck: ValidationCheck;
  passed: boolean;
  issues: ValidationIssue[];
  validatedAt: string;
}

export interface ValidationCheck {
  name: string;
  passed: boolean;
  details: string;
}

export interface ValidationIssue {
  severity: 'error' | 'warning';
  category: string;
  message: string;
  file?: string;
  suggestion?: string;
}

export interface Project {
  id: string;
  name: string;
  idea: string;
  outcome: string;
  projectRoot: string;
  modules: Module[];
  currentModuleIndex: number;
  status: 'planning' | 'executing' | 'paused' | 'completed' | 'failed';
  createdAt: string;
  updatedAt: string;
}

export interface IdeaInput {
  idea: string;
  outcome: string;
  projectRoot: string;
  projectName?: string;
}

export interface ModuleBreakdown {
  modules: Array<{
    name: string;
    description: string;
    dependencies: string[];
  }>;
  reasoning: string;
}

export interface PromptGenerationContext {
  module: Module;
  project: Project;
  codebaseState: CodebaseSnapshot;
  completedModules: Module[];
}

export interface CodebaseSnapshot {
  files: string[];
  structure: string;
  recentChanges: string[];
  timestamp: string;
}

export interface AdaptiveLoopState {
  project: Project | null;
  isRunning: boolean;
  isPaused: boolean;
  currentPhase: 'idle' | 'planning' | 'executing' | 'testing' | 'ui-testing' | 'validating' | 'generating-next' | 'integration-testing' | 'sign-off';
}

export interface AdaptiveLoopEvents {
  onModuleStart: (module: Module) => void;
  onModulePlanGenerated: (module: Module, plan: ModulePlan) => void;
  onModuleExecuted: (module: Module, execution: ModuleExecution) => void;
  onModuleTested: (module: Module, proof: ModuleProof) => void;
  onModuleValidated: (module: Module, validation: ModuleValidation) => void;
  onModuleCompleted: (module: Module) => void;
  onModuleFailed: (module: Module, error: string) => void;
  onProjectCompleted: (project: Project) => void;
}
