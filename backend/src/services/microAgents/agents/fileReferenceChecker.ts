/**
 * File Reference Checker (Static)
 *
 * Checks if the plan references files that don't exist when it expects them to.
 * For example, if the plan says "modify src/utils/helper.ts" but that file doesn't exist.
 *
 * This is a STATIC check - no AI needed.
 */

import * as fs from 'fs';
import * as path from 'path';
import { MicroAgent, MicroAgentIssue, ValidationContext } from '../types.js';

export const fileReferenceChecker: MicroAgent = {
  name: 'file-reference-checker',
  description: 'Checks if plan references non-existent files for modification',
  type: 'static',

  async run(context: ValidationContext): Promise<MicroAgentIssue[]> {
    const issues: MicroAgentIssue[] = [];
    const { plan, projectRoot, codebase } = context;

    // Build a set of existing files from codebase analysis
    const existingFiles = new Set<string>();
    codebase.existingFiles.forEach((f) => {
      // Normalize path
      const normalized = f.replace(/^\.?\//, '');
      existingFiles.add(normalized);
      // Also add without extension for matching
      existingFiles.add(normalized.replace(/\.(ts|tsx|js|jsx)$/, ''));
    });

    // Check files that plan wants to MODIFY (not create)
    const filesToModify = plan.files.filter((f) => f.action === 'modify');

    for (const file of filesToModify) {
      const normalizedPath = file.path.replace(/^\.?\//, '');

      // Check if file exists in codebase analysis
      const existsInAnalysis =
        existingFiles.has(normalizedPath) ||
        existingFiles.has(normalizedPath.replace(/\.(ts|tsx|js|jsx)$/, ''));

      // Also check filesystem directly as backup
      const fullPath = path.join(projectRoot, normalizedPath);
      const existsOnDisk = fs.existsSync(fullPath);

      if (!existsInAnalysis && !existsOnDisk) {
        issues.push({
          agent: 'file-reference-checker',
          severity: 'error',
          category: 'file-reference',
          message: `Plan wants to modify "${normalizedPath}" but file does not exist`,
          file: normalizedPath,
          phase: file.phase,
          fix: `Either create "${normalizedPath}" first, or check if the path is correct`,
          context: { action: 'modify', existsInAnalysis, existsOnDisk },
        });
      }
    }

    // Check dependencies - do they reference existing files?
    for (const dep of plan.dependencies) {
      for (const dependsOn of dep.dependsOn) {
        const normalizedDep = dependsOn.replace(/^\.?\//, '');

        // Check if dependency exists OR will be created in an earlier phase
        const existsInAnalysis =
          existingFiles.has(normalizedDep) ||
          existingFiles.has(normalizedDep.replace(/\.(ts|tsx|js|jsx)$/, ''));

        const willBeCreatedEarlier = plan.files.some(
          (f) =>
            f.action === 'create' &&
            f.path === normalizedDep &&
            f.phase < dep.phase
        );

        const willBeCreatedSamePhase = plan.files.some(
          (f) =>
            f.action === 'create' &&
            f.path === normalizedDep &&
            f.phase === dep.phase
        );

        if (!existsInAnalysis && !willBeCreatedEarlier) {
          if (willBeCreatedSamePhase) {
            // Warning: created in same phase, order might matter
            issues.push({
              agent: 'file-reference-checker',
              severity: 'warning',
              category: 'file-reference',
              message: `"${dep.file}" depends on "${normalizedDep}" which is created in the same phase`,
              file: dep.file,
              phase: dep.phase,
              fix: `Consider moving "${normalizedDep}" to an earlier phase, or ensure it's created before "${dep.file}"`,
              context: { dependsOn: normalizedDep },
            });
          } else {
            // Error: dependency doesn't exist and won't be created
            issues.push({
              agent: 'file-reference-checker',
              severity: 'error',
              category: 'file-reference',
              message: `"${dep.file}" depends on "${normalizedDep}" which doesn't exist and won't be created`,
              file: dep.file,
              phase: dep.phase,
              fix: `Add "${normalizedDep}" to the plan before "${dep.file}"`,
              context: { dependsOn: normalizedDep },
            });
          }
        }
      }
    }

    // Check for common import patterns that might be missing
    for (const file of plan.files.filter((f) => f.action === 'create')) {
      // If creating a component, check if types are available
      if (file.path.endsWith('.tsx') || file.path.endsWith('.jsx')) {
        // Look for type imports in the same directory
        const dir = path.dirname(file.path);
        const hasTypes = plan.files.some(
          (f) =>
            f.path.startsWith(dir) &&
            (f.path.includes('types') || f.path.includes('Types'))
        );
        const typesExist = Array.from(existingFiles).some(
          (f) =>
            f.startsWith(dir) &&
            (f.includes('types') || f.includes('Types'))
        );

        // This is just a suggestion, not an error
        if (!hasTypes && !typesExist) {
          issues.push({
            agent: 'file-reference-checker',
            severity: 'suggestion',
            category: 'file-reference',
            message: `Component "${file.path}" might need a types file`,
            file: file.path,
            phase: file.phase,
            fix: `Consider adding "${dir}/types.ts" if the component needs custom types`,
          });
        }
      }
    }

    return issues;
  },
};
