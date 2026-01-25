/**
 * Existence Conflict Checker (Static)
 *
 * Checks if the plan tries to create files/services/components that already exist.
 * Prevents accidental overwrites and duplicate implementations.
 *
 * This is a STATIC check - no AI needed.
 */

import * as fs from 'fs';
import * as path from 'path';
import { MicroAgent, MicroAgentIssue, ValidationContext } from '../types.js';

export const existenceConflictChecker: MicroAgent = {
  name: 'existence-conflict-checker',
  description: 'Checks if plan creates files that already exist',
  type: 'static',

  async run(context: ValidationContext): Promise<MicroAgentIssue[]> {
    const issues: MicroAgentIssue[] = [];
    const { plan, projectRoot, codebase } = context;

    // Build sets for quick lookup
    const existingFiles = new Set(
      codebase.existingFiles.map((f) => f.replace(/^\.?\//, '').toLowerCase())
    );
    const existingServices = new Set(
      codebase.existingServices.map((s) => s.toLowerCase())
    );
    const existingComponents = new Set(
      codebase.existingComponents.map((c) => c.toLowerCase())
    );
    const existingUtils = new Set(
      codebase.existingUtils.map((u) => u.toLowerCase())
    );

    // Check files marked for creation
    const filesToCreate = plan.files.filter((f) => f.action === 'create');

    for (const file of filesToCreate) {
      const normalizedPath = file.path.replace(/^\.?\//, '');
      const normalizedLower = normalizedPath.toLowerCase();

      // Check if file exists in codebase analysis
      if (existingFiles.has(normalizedLower)) {
        issues.push({
          agent: 'existence-conflict-checker',
          severity: 'error',
          category: 'existence-conflict',
          message: `Plan tries to create "${normalizedPath}" but it already exists`,
          file: normalizedPath,
          phase: file.phase,
          fix: `Change action to "modify" if you want to update this file, or use a different name`,
          context: { existsIn: 'codebaseAnalysis' },
        });
        continue;
      }

      // Also check filesystem directly
      const fullPath = path.join(projectRoot, normalizedPath);
      if (fs.existsSync(fullPath)) {
        issues.push({
          agent: 'existence-conflict-checker',
          severity: 'error',
          category: 'existence-conflict',
          message: `Plan tries to create "${normalizedPath}" but it already exists on disk`,
          file: normalizedPath,
          phase: file.phase,
          fix: `Change action to "modify" if you want to update this file, or use a different name`,
          context: { existsIn: 'filesystem' },
        });
        continue;
      }

      // Extract potential service/component/util name from path
      const fileName = normalizedPath.split('/').pop() || '';
      const baseName = fileName.replace(/\.(ts|tsx|js|jsx)$/, '');

      // Check for service conflicts
      if (
        normalizedPath.includes('service') ||
        normalizedPath.includes('Service') ||
        baseName.toLowerCase().includes('service')
      ) {
        const serviceName = baseName
          .replace(/Service$/i, '')
          .replace(/\.service$/i, '')
          .toLowerCase();

        if (existingServices.has(serviceName) || existingServices.has(baseName.toLowerCase())) {
          issues.push({
            agent: 'existence-conflict-checker',
            severity: 'warning',
            category: 'existence-conflict',
            message: `Service "${baseName}" might duplicate existing service "${serviceName}"`,
            file: normalizedPath,
            phase: file.phase,
            fix: `Check if you can extend the existing "${serviceName}" service instead`,
            context: {
              newService: baseName,
              existingService: serviceName,
              existingServices: Array.from(existingServices),
            },
          });
        }
      }

      // Check for component conflicts
      if (normalizedPath.endsWith('.tsx') || normalizedPath.endsWith('.jsx')) {
        const componentName = baseName.toLowerCase();

        if (existingComponents.has(componentName)) {
          issues.push({
            agent: 'existence-conflict-checker',
            severity: 'warning',
            category: 'existence-conflict',
            message: `Component "${baseName}" might duplicate existing component`,
            file: normalizedPath,
            phase: file.phase,
            fix: `Check if you can reuse or extend the existing "${baseName}" component`,
            context: {
              newComponent: baseName,
              existingComponents: Array.from(existingComponents),
            },
          });
        }
      }

      // Check for utility conflicts
      if (
        normalizedPath.includes('util') ||
        normalizedPath.includes('Util') ||
        normalizedPath.includes('helper') ||
        normalizedPath.includes('Helper')
      ) {
        const utilName = baseName.toLowerCase();

        // Check if a similar util already exists
        const similarUtils = Array.from(existingUtils).filter((u) =>
          u.includes(utilName) || utilName.includes(u)
        );

        if (similarUtils.length > 0) {
          issues.push({
            agent: 'existence-conflict-checker',
            severity: 'suggestion',
            category: 'existence-conflict',
            message: `Utility "${baseName}" might overlap with existing utilities: ${similarUtils.join(', ')}`,
            file: normalizedPath,
            phase: file.phase,
            fix: `Consider adding to existing utilities instead of creating new ones`,
            context: {
              newUtil: baseName,
              similarUtils,
            },
          });
        }
      }
    }

    // Check for duplicate files within the plan itself
    const planFilePaths = new Map<string, number[]>();
    for (const file of plan.files) {
      const normalizedPath = file.path.replace(/^\.?\//, '').toLowerCase();
      if (!planFilePaths.has(normalizedPath)) {
        planFilePaths.set(normalizedPath, []);
      }
      planFilePaths.get(normalizedPath)!.push(file.phase);
    }

    for (const [filePath, phases] of planFilePaths) {
      if (phases.length > 1) {
        // Same file mentioned multiple times
        const createPhases = phases.filter((p) => {
          const file = plan.files.find(
            (f) =>
              f.path.replace(/^\.?\//, '').toLowerCase() === filePath &&
              f.phase === p &&
              f.action === 'create'
          );
          return !!file;
        });

        if (createPhases.length > 1) {
          issues.push({
            agent: 'existence-conflict-checker',
            severity: 'error',
            category: 'existence-conflict',
            message: `File "${filePath}" is created multiple times in phases: ${createPhases.join(', ')}`,
            file: filePath,
            fix: `Remove duplicate create actions - file should only be created once`,
            context: { phases: createPhases },
          });
        }
      }
    }

    // Check for similar file names that might cause confusion
    const allPlannedFiles = plan.files.map((f) => ({
      path: f.path.replace(/^\.?\//, ''),
      baseName: f.path.split('/').pop()?.replace(/\.(ts|tsx|js|jsx)$/, '') || '',
    }));

    for (let i = 0; i < allPlannedFiles.length; i++) {
      for (let j = i + 1; j < allPlannedFiles.length; j++) {
        const a = allPlannedFiles[i];
        const b = allPlannedFiles[j];

        // Check for similar names (case-insensitive)
        if (
          a.baseName.toLowerCase() === b.baseName.toLowerCase() &&
          a.path !== b.path
        ) {
          issues.push({
            agent: 'existence-conflict-checker',
            severity: 'warning',
            category: 'existence-conflict',
            message: `Files "${a.path}" and "${b.path}" have similar names and might cause confusion`,
            fix: `Consider using more distinctive names`,
            context: { file1: a.path, file2: b.path },
          });
        }
      }
    }

    return issues;
  },
};
