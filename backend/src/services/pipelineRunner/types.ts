/**
 * Pipeline Runner Types
 */

export type PipelineStage = 'idle' | 'building' | 'testing' | 'analyzing' | 'fixing' | 'verifying' | 'complete' | 'failed';

export interface PipelineConfig {
  projectRoot: string;
  projectId: string;

  // Commands
  buildCommand?: string;      // Default: npm run build
  testCommand?: string;       // Default: npm test
  devCommand?: string;        // Default: npm run dev

  // Behavior
  maxFixAttempts: number;     // Default: 3
  autoFix: boolean;           // Default: true
  runTests: boolean;          // Default: true
  timeout: number;            // Default: 300000 (5 min)

  // Claude Code settings
  useClaudeCode: boolean;     // Default: true
  claudeCodePath?: string;    // Path to claude executable

  // Callbacks
  onStageChange?: (stage: PipelineStage) => void;
  onLog?: (message: string) => void;
}

export interface CommandResult {
  success: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
  duration: number;
}

export interface FixAttempt {
  attempt: number;
  analysis: any;
  fixPrompt: string;
  claudeCodeOutput?: string;
  result: CommandResult;
  timestamp: string;
}

export interface PipelineRun {
  id: string;
  projectId: string;
  projectRoot: string;
  status: PipelineStage;

  // Results
  buildResult?: CommandResult;
  testResult?: CommandResult;

  // Fix attempts
  fixAttempts: FixAttempt[];

  // Timing
  startedAt: string;
  completedAt?: string;
  duration?: number;

  // Summary
  success: boolean;
  summary?: string;
  error?: string;
}

export interface PipelineState {
  isRunning: boolean;
  currentRun: PipelineRun | null;
  history: PipelineRun[];
  stats: {
    totalRuns: number;
    successfulRuns: number;
    failedRuns: number;
    totalFixAttempts: number;
    successfulFixes: number;
  };
}
