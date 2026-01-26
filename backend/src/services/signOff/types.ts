/**
 * Sign-Off Service Types
 *
 * Types for the final validation and approval process
 * that marks a project as ready for deployment.
 */

export type SignOffStatus = 'pending' | 'in-progress' | 'approved' | 'rejected' | 'needs-review';
export type CheckCategory = 'tests' | 'quality' | 'security' | 'performance' | 'accessibility' | 'documentation';

export interface SignOffCheck {
  id: string;
  category: CheckCategory;
  name: string;
  description: string;
  passed: boolean;
  required: boolean;
  score?: number; // 0-100
  details?: string;
  suggestions?: string[];
  executedAt: string;
}

export interface SignOffReport {
  id: string;
  projectId: string;
  projectName: string;
  status: SignOffStatus;

  // Checks
  checks: SignOffCheck[];
  checksTotal: number;
  checksPassed: number;
  checksFailed: number;
  requiredChecksFailed: number;

  // Scores
  overallScore: number; // 0-100
  categoryScores: Record<CheckCategory, number>;

  // Test results summary
  unitTestsPass: boolean;
  integrationTestsPass: boolean;
  uiTestsPass: boolean;

  // Metadata
  moduleCount: number;
  filesCreated: number;
  filesModified: number;
  linesOfCode?: number;

  // Git info
  gitBranch?: string;
  gitCommit?: string;
  gitDirty?: boolean;

  // Timestamps
  createdAt: string;
  completedAt?: string;
  approvedAt?: string;
  approvedBy?: string;

  // Final notes
  summary: string;
  recommendations: string[];
  blockers: string[];
}

export interface SignOffConfig {
  requireAllTests: boolean;
  requireIntegrationTests: boolean;
  minOverallScore: number;
  minCategoryScores: Partial<Record<CheckCategory, number>>;
  enableSecurityScan: boolean;
  enablePerformanceCheck: boolean;
  enableAccessibilityCheck: boolean;
  autoApproveThreshold?: number; // Score above which auto-approves
}

export interface BuildArtifact {
  name: string;
  path: string;
  size: number;
  type: 'bundle' | 'report' | 'screenshot' | 'trace' | 'other';
  createdAt: string;
}

export interface DeploymentReadiness {
  ready: boolean;
  blockers: string[];
  warnings: string[];
  checklist: Array<{
    item: string;
    status: 'done' | 'pending' | 'blocked';
  }>;
}
