/**
 * Git Service
 *
 * Manages git operations during checkpoint execution:
 * - Create feature branches
 * - Commit after each phase
 * - Generate commit messages from phase content
 * - Create PRs with plan summary
 */

import { exec } from 'child_process';
import { promisify } from 'util';
import * as path from 'path';

const execAsync = promisify(exec);

// ============ TYPES ============

export interface GitStatus {
  isRepo: boolean;
  branch: string;
  hasChanges: boolean;
  staged: string[];
  unstaged: string[];
  untracked: string[];
  ahead: number;
  behind: number;
}

export interface CommitResult {
  success: boolean;
  hash?: string;
  message?: string;
  error?: string;
}

export interface BranchResult {
  success: boolean;
  branch?: string;
  error?: string;
}

export interface PRResult {
  success: boolean;
  url?: string;
  number?: number;
  error?: string;
}

export interface GitSession {
  sessionId: string;
  projectRoot: string;
  originalBranch: string;
  featureBranch: string;
  commits: Array<{
    hash: string;
    phase: number;
    message: string;
    timestamp: string;
  }>;
  status: 'active' | 'completed' | 'aborted';
  createdAt: string;
}

// ============ GIT SERVICE CLASS ============

export class GitService {
  private session: GitSession | null = null;

  /**
   * Check if directory is a git repository
   */
  async isGitRepo(projectRoot: string): Promise<boolean> {
    try {
      await execAsync('git rev-parse --git-dir', { cwd: projectRoot });
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Get current git status
   */
  async getStatus(projectRoot: string): Promise<GitStatus> {
    const isRepo = await this.isGitRepo(projectRoot);
    if (!isRepo) {
      return {
        isRepo: false,
        branch: '',
        hasChanges: false,
        staged: [],
        unstaged: [],
        untracked: [],
        ahead: 0,
        behind: 0,
      };
    }

    try {
      // Get current branch
      const { stdout: branchOut } = await execAsync(
        'git rev-parse --abbrev-ref HEAD',
        { cwd: projectRoot }
      );
      const branch = branchOut.trim();

      // Get status
      const { stdout: statusOut } = await execAsync(
        'git status --porcelain',
        { cwd: projectRoot }
      );

      const lines = statusOut.trim().split('\n').filter(Boolean);
      const staged: string[] = [];
      const unstaged: string[] = [];
      const untracked: string[] = [];

      for (const line of lines) {
        const index = line[0];
        const worktree = line[1];
        const file = line.slice(3);

        if (index === '?' && worktree === '?') {
          untracked.push(file);
        } else if (index !== ' ' && index !== '?') {
          staged.push(file);
        }
        if (worktree !== ' ' && worktree !== '?') {
          unstaged.push(file);
        }
      }

      // Get ahead/behind count
      let ahead = 0;
      let behind = 0;
      try {
        const { stdout: trackingOut } = await execAsync(
          'git rev-list --left-right --count HEAD...@{upstream}',
          { cwd: projectRoot }
        );
        const [aheadStr, behindStr] = trackingOut.trim().split('\t');
        ahead = parseInt(aheadStr, 10) || 0;
        behind = parseInt(behindStr, 10) || 0;
      } catch {
        // No upstream branch
      }

      return {
        isRepo: true,
        branch,
        hasChanges: staged.length > 0 || unstaged.length > 0 || untracked.length > 0,
        staged,
        unstaged,
        untracked,
        ahead,
        behind,
      };
    } catch (error) {
      return {
        isRepo: true,
        branch: 'unknown',
        hasChanges: false,
        staged: [],
        unstaged: [],
        untracked: [],
        ahead: 0,
        behind: 0,
      };
    }
  }

  /**
   * Initialize git session - create feature branch
   */
  async initSession(
    projectRoot: string,
    planTitle: string,
    sessionId: string
  ): Promise<GitSession> {
    const status = await this.getStatus(projectRoot);
    if (!status.isRepo) {
      throw new Error('Not a git repository');
    }

    // Generate branch name from plan title
    const branchName = this.generateBranchName(planTitle, sessionId);

    // Store original branch
    const originalBranch = status.branch;

    // Create and checkout new branch
    try {
      await execAsync(`git checkout -b ${branchName}`, { cwd: projectRoot });
    } catch (error) {
      // Branch might already exist
      try {
        await execAsync(`git checkout ${branchName}`, { cwd: projectRoot });
      } catch {
        throw new Error(`Failed to create branch: ${branchName}`);
      }
    }

    this.session = {
      sessionId,
      projectRoot,
      originalBranch,
      featureBranch: branchName,
      commits: [],
      status: 'active',
      createdAt: new Date().toISOString(),
    };

    return this.session;
  }

  /**
   * Commit changes for a phase
   */
  async commitPhase(
    projectRoot: string,
    phaseNumber: number,
    phaseTitle: string,
    phaseContent?: string
  ): Promise<CommitResult> {
    try {
      const status = await this.getStatus(projectRoot);

      if (!status.hasChanges) {
        return {
          success: true,
          message: 'No changes to commit',
        };
      }

      // Stage all changes
      await execAsync('git add -A', { cwd: projectRoot });

      // Generate commit message
      const commitMessage = this.generateCommitMessage(phaseNumber, phaseTitle, phaseContent);

      // Commit
      const { stdout } = await execAsync(
        `git commit -m "${commitMessage.replace(/"/g, '\\"')}"`,
        { cwd: projectRoot }
      );

      // Get commit hash
      const { stdout: hashOut } = await execAsync(
        'git rev-parse HEAD',
        { cwd: projectRoot }
      );
      const hash = hashOut.trim().slice(0, 7);

      // Record in session
      if (this.session) {
        this.session.commits.push({
          hash,
          phase: phaseNumber,
          message: commitMessage,
          timestamp: new Date().toISOString(),
        });
      }

      return {
        success: true,
        hash,
        message: commitMessage,
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Commit failed',
      };
    }
  }

  /**
   * Create a pull request (requires gh CLI)
   */
  async createPR(
    projectRoot: string,
    planTitle: string,
    planSummary: string,
    baseBranch?: string
  ): Promise<PRResult> {
    try {
      // Check if gh CLI is available
      try {
        await execAsync('gh --version');
      } catch {
        return {
          success: false,
          error: 'GitHub CLI (gh) not installed. Install with: brew install gh',
        };
      }

      // Push branch first
      const status = await this.getStatus(projectRoot);
      try {
        await execAsync(`git push -u origin ${status.branch}`, { cwd: projectRoot });
      } catch (error) {
        // Might fail if remote doesn't exist or auth issues
        return {
          success: false,
          error: `Failed to push branch: ${error instanceof Error ? error.message : 'Unknown error'}`,
        };
      }

      // Generate PR body
      const prBody = this.generatePRBody(planSummary);
      const prTitle = planTitle || `Implementation: ${status.branch}`;
      const base = baseBranch || this.session?.originalBranch || 'main';

      // Create PR
      const { stdout } = await execAsync(
        `gh pr create --title "${prTitle.replace(/"/g, '\\"')}" --body "${prBody.replace(/"/g, '\\"')}" --base ${base}`,
        { cwd: projectRoot }
      );

      // Parse PR URL from output
      const urlMatch = stdout.match(/https:\/\/github\.com\/[^\s]+/);
      const url = urlMatch ? urlMatch[0] : undefined;

      // Parse PR number
      const numberMatch = url?.match(/\/pull\/(\d+)/);
      const number = numberMatch ? parseInt(numberMatch[1], 10) : undefined;

      if (this.session) {
        this.session.status = 'completed';
      }

      return {
        success: true,
        url,
        number,
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'PR creation failed',
      };
    }
  }

  /**
   * Abort session - return to original branch
   */
  async abortSession(projectRoot: string): Promise<BranchResult> {
    if (!this.session) {
      return { success: false, error: 'No active session' };
    }

    try {
      // Checkout original branch
      await execAsync(`git checkout ${this.session.originalBranch}`, { cwd: projectRoot });

      this.session.status = 'aborted';
      const branch = this.session.originalBranch;

      return {
        success: true,
        branch,
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to abort',
      };
    }
  }

  /**
   * Get current session
   */
  getSession(): GitSession | null {
    return this.session;
  }

  /**
   * Clear session
   */
  clearSession(): void {
    this.session = null;
  }

  // ============ PRIVATE HELPERS ============

  private generateBranchName(planTitle: string, sessionId: string): string {
    // Convert title to kebab-case
    const slug = planTitle
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, '')
      .replace(/\s+/g, '-')
      .slice(0, 40);

    const shortId = sessionId.slice(-6);
    return `feature/${slug}-${shortId}`;
  }

  private generateCommitMessage(
    phaseNumber: number,
    phaseTitle: string,
    phaseContent?: string
  ): string {
    let message = `Phase ${phaseNumber}: ${phaseTitle}`;

    // Add brief description from content if available
    if (phaseContent) {
      const lines = phaseContent.split('\n').filter(l => l.trim());
      if (lines.length > 0) {
        const firstLine = lines[0].replace(/^[\d.)\-*]\s*/, '').trim();
        if (firstLine && firstLine.length < 60) {
          message += `\n\n${firstLine}`;
        }
      }
    }

    return message;
  }

  private generatePRBody(planSummary: string): string {
    const commits = this.session?.commits || [];

    let body = `## Summary\n\n${planSummary}\n\n`;

    if (commits.length > 0) {
      body += `## Commits\n\n`;
      for (const commit of commits) {
        body += `- \`${commit.hash}\` Phase ${commit.phase}: ${commit.message.split('\n')[0]}\n`;
      }
      body += '\n';
    }

    body += `## Test Plan\n\n- [ ] Verify implementation matches plan\n- [ ] Run tests\n- [ ] Review for drift from original requirements\n`;

    return body;
  }
}

// ============ SINGLETON INSTANCE ============

export const gitService = new GitService();
