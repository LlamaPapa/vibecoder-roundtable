/**
 * Prompt Generator Service
 *
 * Generates prompts for Claude Code based on:
 * 1. The current module to build
 * 2. The actual state of the codebase
 * 3. What was built in previous modules
 *
 * This ensures prompts are always grounded in reality, not assumptions.
 */

import { messageCompletionWithUsage } from '../../providers/anthropic.js';
import { trackApiCall } from '../costTracker.js';
import { analyzeCodebase } from '../codebaseAnalyzer.js';
import { Module, ModulePlan, Project, CodebaseSnapshot } from './types.js';

const MODEL = 'opus-4.5';

/**
 * Get a snapshot of the current codebase state
 */
export async function getCodebaseSnapshot(projectRoot: string): Promise<CodebaseSnapshot> {
  const analysis = await analyzeCodebase(projectRoot);

  return {
    files: analysis.existingFiles,
    structure: analysis.folderStructure.join('\n'),
    recentChanges: [], // Could be populated from git
    timestamp: new Date().toISOString(),
  };
}

/**
 * Generate a prompt for building a module
 */
export async function generateModulePrompt(
  module: Module,
  project: Project,
  codebaseSnapshot: CodebaseSnapshot,
  completedModules: Module[]
): Promise<ModulePlan> {
  const systemPrompt = `You are an expert at writing prompts for Claude Code (an AI coding assistant).

Your job is to generate a clear, specific prompt that will guide Claude Code to build ONE module of a project.

The prompt should:
1. Be specific about what to build
2. Reference existing files/patterns in the codebase
3. Follow the naming conventions already in use
4. Not repeat work that was already done
5. Be self-contained (Claude Code should be able to execute it without additional context)

Write the prompt as if you're giving instructions to a developer. Be clear and concise.`;

  const completedSummary = completedModules.length > 0
    ? completedModules.map(m => {
        const files = m.execution?.filesCreated?.join(', ') || 'no files recorded';
        return `- ${m.name}: ${m.description}\n  Files created: ${files}`;
      }).join('\n')
    : 'None yet - this is the first module.';

  const userPrompt = `PROJECT CONTEXT:
Idea: ${project.idea}
Desired Outcome: ${project.outcome}
Project Root: ${project.projectRoot}

MODULE TO BUILD:
Name: ${module.name}
Description: ${module.description}
Dependencies: ${module.dependencies.length > 0 ? module.dependencies.join(', ') : 'None'}

COMPLETED MODULES:
${completedSummary}

CURRENT CODEBASE:
Files: ${codebaseSnapshot.files.slice(0, 50).join(', ')}${codebaseSnapshot.files.length > 50 ? `... and ${codebaseSnapshot.files.length - 50} more` : ''}

Structure:
${codebaseSnapshot.structure}

Generate a prompt for Claude Code to build the "${module.name}" module. The prompt should be specific, actionable, and reference the existing codebase.`;

  try {
    const response = await messageCompletionWithUsage(systemPrompt, userPrompt, MODEL);
    trackApiCall(response, 'adaptive-loop/generate-prompt');

    const prompt = response.content.trim();

    // Create a hash of the codebase state
    const codebaseHash = Buffer.from(
      codebaseSnapshot.files.slice(0, 20).join(',')
    ).toString('base64').slice(0, 16);

    // Extract estimated files from the prompt
    const estimatedFiles = extractFilesFromPrompt(prompt);
    const estimatedChanges = extractChangesFromPrompt(prompt);

    return {
      prompt,
      generatedAt: new Date().toISOString(),
      basedOnCodebase: codebaseHash,
      estimatedFiles,
      estimatedChanges,
    };
  } catch (error) {
    console.error('Prompt generation failed:', error);
    throw error;
  }
}

/**
 * Extract file paths mentioned in a prompt
 */
function extractFilesFromPrompt(prompt: string): string[] {
  const files: string[] = [];

  // Match common file path patterns
  const patterns = [
    /(?:create|add|make|build|write)\s+(?:a\s+)?(?:file\s+)?[`"']?([a-zA-Z0-9_\-./]+\.[a-z]+)[`"']?/gi,
    /(?:in|at|to)\s+[`"']?([a-zA-Z0-9_\-./]+\.[a-z]+)[`"']?/gi,
    /[`"']([a-zA-Z0-9_\-./]+\.[a-z]+)[`"']/g,
  ];

  for (const pattern of patterns) {
    let match;
    while ((match = pattern.exec(prompt)) !== null) {
      const file = match[1];
      if (file && !files.includes(file) && file.includes('.')) {
        files.push(file);
      }
    }
  }

  return files;
}

/**
 * Extract high-level changes from a prompt
 */
function extractChangesFromPrompt(prompt: string): string[] {
  const changes: string[] = [];

  // Look for action verbs
  const actionPatterns = [
    /(?:create|add|implement|build|set up|configure)\s+(.+?)(?:\.|,|$)/gi,
    /(?:update|modify|change)\s+(.+?)(?:\.|,|$)/gi,
  ];

  for (const pattern of actionPatterns) {
    let match;
    while ((match = pattern.exec(prompt)) !== null) {
      const change = match[1].trim();
      if (change && change.length < 100 && !changes.includes(change)) {
        changes.push(change);
      }
    }
  }

  return changes.slice(0, 10); // Limit to 10 changes
}

/**
 * Generate a focused prompt for fixing issues found during validation
 */
export async function generateFixPrompt(
  module: Module,
  issues: Array<{ message: string; file?: string; suggestion?: string }>
): Promise<string> {
  const systemPrompt = `You are an expert at writing prompts for Claude Code to fix issues.

Generate a clear, specific prompt that will guide Claude Code to fix the listed issues.
Be direct and actionable.`;

  const issueList = issues.map((issue, i) =>
    `${i + 1}. ${issue.message}${issue.file ? ` (in ${issue.file})` : ''}${issue.suggestion ? `\n   Suggestion: ${issue.suggestion}` : ''}`
  ).join('\n');

  const userPrompt = `MODULE: ${module.name}

ISSUES TO FIX:
${issueList}

Generate a prompt for Claude Code to fix these issues.`;

  try {
    const response = await messageCompletionWithUsage(systemPrompt, userPrompt, MODEL);
    trackApiCall(response, 'adaptive-loop/generate-fix-prompt');

    return response.content.trim();
  } catch (error) {
    console.error('Fix prompt generation failed:', error);
    // Fallback to a simple prompt
    return `Fix the following issues in the ${module.name} module:\n\n${issueList}`;
  }
}
