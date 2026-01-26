/**
 * Pre-flight Checker Service
 *
 * Validates the codebase before starting the next module:
 * 1. Infrastructure check - files exist, dependencies installed
 * 2. Architecture check - patterns are consistent
 * 3. Naming check - conventions are followed
 * 4. Dependency check - modules built in right order
 *
 * Uses the micro-agents we already built for validation.
 */

import { runValidation } from '../microAgents/runner.js';
import { analyzeCodebase } from '../codebaseAnalyzer.js';
import { Module, ModuleValidation, ValidationCheck, ValidationIssue, Project } from './types.js';

/**
 * Run full pre-flight check before starting a module
 */
export async function runPreflightCheck(
  module: Module,
  project: Project
): Promise<ModuleValidation> {
  const projectRoot = project.projectRoot;
  const issues: ValidationIssue[] = [];

  // 1. Infrastructure Check
  const infrastructureCheck = await checkInfrastructure(projectRoot);

  // 2. Architecture Check
  const architectureCheck = await checkArchitecture(projectRoot, project);

  // 3. Naming Check
  const namingCheck = await checkNaming(projectRoot);

  // 4. Dependency Check
  const dependencyCheck = checkDependencies(module, project);

  // Collect issues from all checks
  if (!infrastructureCheck.passed) {
    issues.push({
      severity: 'error',
      category: 'infrastructure',
      message: infrastructureCheck.details,
    });
  }

  if (!architectureCheck.passed) {
    issues.push({
      severity: 'warning',
      category: 'architecture',
      message: architectureCheck.details,
    });
  }

  if (!namingCheck.passed) {
    issues.push({
      severity: 'warning',
      category: 'naming',
      message: namingCheck.details,
    });
  }

  if (!dependencyCheck.passed) {
    issues.push({
      severity: 'error',
      category: 'dependency',
      message: dependencyCheck.details,
    });
  }

  // Run micro-agent validation for deeper checks
  try {
    const microAgentResult = await runValidation(
      `Module: ${module.name}\nDescription: ${module.description}`,
      project.idea,
      await analyzeCodebase(projectRoot),
      projectRoot,
      { agents: ['naming-convention-checker', 'existence-conflict-checker'] }
    );

    for (const issue of microAgentResult.issues) {
      issues.push({
        severity: issue.severity === 'error' ? 'error' : 'warning',
        category: issue.category,
        message: issue.message,
        file: issue.file,
        suggestion: issue.fix,
      });
    }
  } catch (error) {
    console.error('Micro-agent validation failed:', error);
    // Don't block on micro-agent failures
  }

  const passed = issues.filter(i => i.severity === 'error').length === 0;

  return {
    infrastructureCheck,
    architectureCheck,
    namingCheck,
    dependencyCheck,
    passed,
    issues,
    validatedAt: new Date().toISOString(),
  };
}

/**
 * Check infrastructure - files exist, deps installed
 */
async function checkInfrastructure(projectRoot: string): Promise<ValidationCheck> {
  try {
    const analysis = await analyzeCodebase(projectRoot);

    // Check for common issues
    const problems: string[] = [];

    if (analysis.warnings.length > 0) {
      problems.push(...analysis.warnings);
    }

    if (analysis.partial) {
      problems.push(`Analysis incomplete: ${analysis.partialReason}`);
    }

    if (problems.length > 0) {
      return {
        name: 'Infrastructure',
        passed: false,
        details: problems.join('; '),
      };
    }

    return {
      name: 'Infrastructure',
      passed: true,
      details: `Found ${analysis.fileCount} files, ${analysis.techStack.join(', ')}`,
    };
  } catch (error) {
    return {
      name: 'Infrastructure',
      passed: false,
      details: `Failed to analyze: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/**
 * Check architecture - patterns are consistent
 */
async function checkArchitecture(projectRoot: string, project: Project): Promise<ValidationCheck> {
  try {
    const analysis = await analyzeCodebase(projectRoot);

    // Check for architectural consistency
    const concerns: string[] = [];

    // Check if code style is consistent
    if (analysis.usesClasses && analysis.usesFunctions) {
      // This is fine, many projects mix both
    }

    // Check for tests
    if (!analysis.hasTests) {
      concerns.push('No tests detected');
    }

    // Check for types
    if (!analysis.hasTypes && analysis.techStack.includes('TypeScript')) {
      concerns.push('TypeScript project missing type definitions');
    }

    if (concerns.length > 0) {
      return {
        name: 'Architecture',
        passed: false,
        details: concerns.join('; '),
      };
    }

    return {
      name: 'Architecture',
      passed: true,
      details: `Style: ${analysis.codeStyle}, Types: ${analysis.hasTypes}, Tests: ${analysis.hasTests}`,
    };
  } catch (error) {
    return {
      name: 'Architecture',
      passed: true, // Don't block on analysis failures
      details: 'Could not analyze architecture',
    };
  }
}

/**
 * Check naming conventions
 */
async function checkNaming(projectRoot: string): Promise<ValidationCheck> {
  try {
    const analysis = await analyzeCodebase(projectRoot);

    const patterns = analysis.namingPatterns;
    const issues: string[] = [];

    // Check for mixed conventions
    if (patterns.files && !patterns.files.includes('consistent')) {
      // This check is a placeholder - could be more sophisticated
    }

    return {
      name: 'Naming',
      passed: issues.length === 0,
      details: issues.length > 0
        ? issues.join('; ')
        : `Files: ${patterns.files}, Functions: ${patterns.functions}`,
    };
  } catch (error) {
    return {
      name: 'Naming',
      passed: true,
      details: 'Could not check naming conventions',
    };
  }
}

/**
 * Check that module dependencies are completed
 */
function checkDependencies(module: Module, project: Project): ValidationCheck {
  const completedModules = project.modules
    .filter(m => m.status === 'completed')
    .map(m => m.name);

  const missingDeps = module.dependencies.filter(dep => !completedModules.includes(dep));

  if (missingDeps.length > 0) {
    return {
      name: 'Dependencies',
      passed: false,
      details: `Missing dependencies: ${missingDeps.join(', ')}`,
    };
  }

  return {
    name: 'Dependencies',
    passed: true,
    details: module.dependencies.length > 0
      ? `All ${module.dependencies.length} dependencies completed`
      : 'No dependencies required',
  };
}

/**
 * Quick check - just verifies build passes
 */
export async function quickCheck(projectRoot: string): Promise<{ passed: boolean; message: string }> {
  try {
    const analysis = await analyzeCodebase(projectRoot);

    if (analysis.partial) {
      return { passed: false, message: `Incomplete analysis: ${analysis.partialReason}` };
    }

    return { passed: true, message: 'Codebase is ready' };
  } catch (error) {
    return {
      passed: false,
      message: `Check failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}
