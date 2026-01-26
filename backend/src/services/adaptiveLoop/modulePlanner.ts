/**
 * Module Planner Service
 *
 * Takes an idea and desired outcome, breaks it into logical modules
 * with dependencies. Uses AI to understand the scope and create
 * a sensible development order.
 */

import { v4 as uuidv4 } from 'uuid';
import { messageCompletionWithUsage } from '../../providers/anthropic.js';
import { trackApiCall } from '../costTracker.js';
import { IdeaInput, Module, ModuleBreakdown, Project } from './types.js';

const MODEL = 'opus-4.5';

/**
 * Break an idea into modules
 */
export async function breakIntoModules(input: IdeaInput): Promise<Project> {
  const { idea, outcome, projectRoot, projectName } = input;

  const systemPrompt = `You are a software architect who breaks projects into logical, independently-buildable modules.

Your job is to take an idea and desired outcome, and break it into modules that can be built one at a time.

Rules:
1. Each module should be focused on ONE concern (auth, database, API, UI component, etc.)
2. Order modules by dependencies - things that are needed first come first
3. Keep modules small enough to build in one session (1-2 hours of work max)
4. Name modules clearly with what they do
5. List dependencies as module names that must be completed first

Respond in JSON format:
{
  "modules": [
    {
      "name": "module-name",
      "description": "What this module does",
      "dependencies": ["other-module-name"]
    }
  ],
  "reasoning": "Brief explanation of why you structured it this way"
}`;

  const userPrompt = `IDEA: ${idea}

DESIRED OUTCOME: ${outcome}

PROJECT ROOT: ${projectRoot}

Break this into buildable modules. Start with foundational pieces (database, config) before things that depend on them (API, UI).`;

  try {
    const response = await messageCompletionWithUsage(systemPrompt, userPrompt, MODEL);
    trackApiCall(response, 'adaptive-loop/module-planner');

    // Parse the response
    const content = response.content;
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw new Error('Failed to parse module breakdown from AI response');
    }

    const breakdown: ModuleBreakdown = JSON.parse(jsonMatch[0]);

    // Create project with modules
    const now = new Date().toISOString();
    const modules: Module[] = breakdown.modules.map((m, index) => ({
      id: uuidv4(),
      name: m.name,
      description: m.description,
      dependencies: m.dependencies,
      status: 'pending' as const,
      order: index,
    }));

    const project: Project = {
      id: uuidv4(),
      name: projectName || `Project: ${idea.slice(0, 30)}...`,
      idea,
      outcome,
      projectRoot,
      modules,
      currentModuleIndex: 0,
      status: 'planning',
      createdAt: now,
      updatedAt: now,
    };

    return project;
  } catch (error) {
    console.error('Module planning failed:', error);
    throw error;
  }
}

/**
 * Re-evaluate remaining modules based on what was actually built
 */
export async function reevaluateModules(
  project: Project,
  completedModules: Module[],
  codebaseState: string
): Promise<Module[]> {
  const remainingModules = project.modules.filter(m => m.status === 'pending');

  if (remainingModules.length === 0) {
    return [];
  }

  const systemPrompt = `You are a software architect reviewing a project in progress.

Some modules have been completed. Based on what was actually built, you need to:
1. Check if remaining modules still make sense
2. Adjust descriptions if needed based on actual implementation
3. Reorder if dependencies have changed
4. Remove modules that are no longer needed
5. Add any new modules that are now necessary

Respond in JSON format:
{
  "modules": [
    {
      "name": "module-name",
      "description": "Updated description based on actual state",
      "dependencies": ["completed-module-name"],
      "keep": true,
      "reason": "Why keep or remove"
    }
  ],
  "newModules": [
    {
      "name": "new-module-name",
      "description": "What this new module does",
      "dependencies": []
    }
  ]
}`;

  const completedSummary = completedModules.map(m =>
    `- ${m.name}: ${m.description} (${m.execution?.filesCreated?.length || 0} files created)`
  ).join('\n');

  const remainingSummary = remainingModules.map(m =>
    `- ${m.name}: ${m.description}`
  ).join('\n');

  const userPrompt = `ORIGINAL IDEA: ${project.idea}
DESIRED OUTCOME: ${project.outcome}

COMPLETED MODULES:
${completedSummary}

CURRENT CODEBASE STATE:
${codebaseState}

REMAINING MODULES (to evaluate):
${remainingSummary}

Review these remaining modules. Do they still make sense given what was actually built?`;

  try {
    const response = await messageCompletionWithUsage(systemPrompt, userPrompt, MODEL);
    trackApiCall(response, 'adaptive-loop/reevaluate-modules');

    const content = response.content;
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return remainingModules; // Keep as-is if parsing fails
    }

    const result = JSON.parse(jsonMatch[0]);

    // Update existing modules
    const updatedModules: Module[] = [];
    for (const m of result.modules || []) {
      if (m.keep !== false) {
        const existing = remainingModules.find(rm => rm.name === m.name);
        if (existing) {
          updatedModules.push({
            ...existing,
            description: m.description || existing.description,
            dependencies: m.dependencies || existing.dependencies,
          });
        }
      }
    }

    // Add new modules
    for (const m of result.newModules || []) {
      updatedModules.push({
        id: uuidv4(),
        name: m.name,
        description: m.description,
        dependencies: m.dependencies || [],
        status: 'pending',
        order: updatedModules.length,
      });
    }

    return updatedModules;
  } catch (error) {
    console.error('Module reevaluation failed:', error);
    return remainingModules; // Keep as-is on error
  }
}

/**
 * Get the next module to work on (respecting dependencies)
 */
export function getNextModule(project: Project): Module | null {
  const completedNames = project.modules
    .filter(m => m.status === 'completed')
    .map(m => m.name);

  // Find first pending module whose dependencies are all completed
  for (const module of project.modules) {
    if (module.status !== 'pending') continue;

    const depsCompleted = module.dependencies.every(dep =>
      completedNames.includes(dep)
    );

    if (depsCompleted) {
      return module;
    }
  }

  return null;
}
