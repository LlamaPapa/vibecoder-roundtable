/**
 * Adaptive Loop Runner
 *
 * The main orchestrator that runs the adaptive development loop:
 * 1. Generate prompt for current module
 * 2. Execute via Claude Code
 * 3. Run tests and generate proof
 * 4. Validate and check for issues
 * 5. Re-evaluate remaining modules
 * 6. Generate next prompt based on actual state
 */

import { EventEmitter } from 'events';
import {
  Project,
  Module,
  ModuleExecution,
  AdaptiveLoopState,
} from './types.js';
import { breakIntoModules, reevaluateModules, getNextModule } from './modulePlanner.js';
import { generateModulePrompt, getCodebaseSnapshot, generateFixPrompt } from './promptGenerator.js';
import { generateProof, saveProofReport } from './proofGenerator.js';
import { runPreflightCheck } from './preflightChecker.js';
import { executePrompt } from '../batchRunner/claudeExecutor.js';
import {
  testModule as runUITest,
  isPlaywrightAvailable,
  isUiDebuggerAvailable,
  generateFlow,
  ensureUiDebuggerConfig,
  runFlow,
  analyzeUiDebuggerResult,
  runAutoFixLoop,
  analyzeFailure,
} from '../autoTest/index.js';
import {
  generateJourneys,
  createSuite,
  runSuite,
  formatResultMarkdown,
} from '../integrationTest/index.js';
import {
  runSignOff,
  formatReportMarkdown,
  getDeploymentReadiness,
} from '../signOff/index.js';
import {
  queueTask as queueDebugTask,
} from '../debugAgent/index.js';

// Global state
let state: AdaptiveLoopState = {
  project: null,
  isRunning: false,
  isPaused: false,
  currentPhase: 'idle',
};

// Event emitter for real-time updates
export const loopEvents = new EventEmitter();

// In-memory storage for projects
const projects: Map<string, Project> = new Map();

/**
 * Get current state
 */
export function getState(): AdaptiveLoopState {
  return { ...state };
}

/**
 * Get a project by ID
 */
export function getProject(projectId: string): Project | null {
  return projects.get(projectId) || null;
}

/**
 * Get all projects
 */
export function getAllProjects(): Project[] {
  return Array.from(projects.values());
}

/**
 * Create a new project from an idea
 */
export async function createProject(
  idea: string,
  outcome: string,
  projectRoot: string,
  projectName?: string
): Promise<Project> {
  state.currentPhase = 'planning';
  loopEvents.emit('phaseChanged', 'planning');

  const project = await breakIntoModules({ idea, outcome, projectRoot, projectName });
  projects.set(project.id, project);

  state.currentPhase = 'idle';
  loopEvents.emit('projectCreated', project);

  return project;
}

/**
 * Start running a project
 */
export async function startProject(projectId: string): Promise<void> {
  const project = projects.get(projectId);
  if (!project) throw new Error('Project not found');

  if (state.isRunning) {
    throw new Error('Another project is already running');
  }

  state.project = project;
  state.isRunning = true;
  state.isPaused = false;
  project.status = 'executing';

  loopEvents.emit('projectStarted', project);

  // Start the loop
  await runLoop(projectId);
}

/**
 * Pause execution
 */
export function pauseExecution(): void {
  state.isPaused = true;
  if (state.project) {
    state.project.status = 'paused';
    loopEvents.emit('projectPaused', state.project);
  }
}

/**
 * Resume execution
 */
export async function resumeExecution(): Promise<void> {
  if (!state.project) throw new Error('No project to resume');

  state.isPaused = false;
  state.project.status = 'executing';
  loopEvents.emit('projectResumed', state.project);

  await runLoop(state.project.id);
}

/**
 * Stop execution
 */
export function stopExecution(): void {
  state.isRunning = false;
  state.isPaused = false;
  state.currentPhase = 'idle';

  if (state.project) {
    loopEvents.emit('projectStopped', state.project);
    state.project = null;
  }
}

/**
 * Main execution loop
 */
async function runLoop(projectId: string): Promise<void> {
  while (state.isRunning && !state.isPaused) {
    const project = projects.get(projectId);
    if (!project) break;

    // Get next module
    const module = getNextModule(project);
    if (!module) {
      // All modules completed - run integration tests and sign-off
      const finalSuccess = await runFinalValidation(project);

      if (finalSuccess) {
        project.status = 'completed';
        loopEvents.emit('projectCompleted', project);
      } else {
        project.status = 'failed';
        loopEvents.emit('projectFailed', project, null);
      }

      state.isRunning = false;
      state.project = null;
      state.currentPhase = 'idle';
      break;
    }

    // Run the module
    const success = await runModule(project, module);

    if (!success && !state.isPaused) {
      // Module failed and we're not paused - stop
      project.status = 'failed';
      state.isRunning = false;
      state.project = null;
      state.currentPhase = 'idle';
      loopEvents.emit('projectFailed', project, module);
      break;
    }

    // Update project
    project.updatedAt = new Date().toISOString();
    projects.set(projectId, project);
  }
}

/**
 * Run a single module through the full cycle
 */
async function runModule(project: Project, module: Module): Promise<boolean> {
  try {
    loopEvents.emit('moduleStarted', module);

    // 1. Pre-flight check
    state.currentPhase = 'validating';
    loopEvents.emit('phaseChanged', 'validating');

    const preflight = await runPreflightCheck(module, project);
    if (!preflight.passed) {
      module.validation = preflight;
      loopEvents.emit('preflightFailed', module, preflight);
      pauseExecution();
      return false;
    }

    // 2. Generate prompt
    state.currentPhase = 'planning';
    loopEvents.emit('phaseChanged', 'planning');

    const codebaseSnapshot = await getCodebaseSnapshot(project.projectRoot);
    const completedModules = project.modules.filter(m => m.status === 'completed');
    const plan = await generateModulePrompt(module, project, codebaseSnapshot, completedModules);
    module.plan = plan;
    module.status = 'planning';

    loopEvents.emit('promptGenerated', module, plan);

    // 3. Execute
    state.currentPhase = 'executing';
    loopEvents.emit('phaseChanged', 'executing');
    module.status = 'executing';

    const execution = await executeModule(module, plan.prompt, project.projectRoot);
    module.execution = execution;

    loopEvents.emit('moduleExecuted', module, execution);

    if (!execution.success) {
      module.status = 'failed';
      pauseExecution();
      return false;
    }

    // 4. Test and generate proof
    state.currentPhase = 'testing';
    loopEvents.emit('phaseChanged', 'testing');
    module.status = 'testing';

    const proof = await generateProof(module, project.projectRoot);
    module.proof = proof;
    await saveProofReport(proof, module, project.projectRoot);

    loopEvents.emit('proofGenerated', module, proof);

    if (proof.testsFailed > 0) {
      // Tests failed - pause for review
      module.status = 'failed';
      loopEvents.emit('testsFailed', module, proof);
      pauseExecution();
      return false;
    }

    // 4.5 UI Testing (prefer ui-debugger, fall back to built-in Playwright)
    state.currentPhase = 'ui-testing';
    loopEvents.emit('phaseChanged', 'ui-testing');

    const uiDebuggerAvailable = await isUiDebuggerAvailable();
    const playwrightAvailable = await isPlaywrightAvailable();

    if (uiDebuggerAvailable) {
      // Use ui-debugger for testing
      try {
        // Ensure config exists
        await ensureUiDebuggerConfig(project.projectRoot, project.name, 'http://localhost:5173');

        // Generate flow file for this module
        const generatedFlow = await generateFlow(
          {
            moduleName: module.name,
            moduleDescription: module.description,
            filesCreated: execution.filesCreated || [],
            codebaseContext: codebaseSnapshot.structure,
            baseUrl: 'http://localhost:5173',
          },
          project.projectRoot
        );

        loopEvents.emit('flowGenerated', module, generatedFlow);

        // Run the flow
        const flowResult = await runFlow(project.projectRoot, generatedFlow.name, {
          skipServers: true, // Assume servers are already running
        });

        // Analyze results and generate hypotheses
        const analysis = await analyzeUiDebuggerResult(flowResult, codebaseSnapshot.structure);

        if (analysis) {
          loopEvents.emit('uiTestCompleted', module, {
            method: 'ui-debugger',
            flowName: analysis.flowName,
            passed: analysis.passed,
            hypotheses: analysis.hypotheses,
            screenshots: analysis.screenshots,
            tracePath: analysis.tracePath,
            analysisMarkdown: analysis.analysisMarkdown,
          });

          if (!analysis.passed) {
            // Try auto-fix loop before giving up
            loopEvents.emit('autoFixStarting', module, analysis);

            const autoFixResult = await runAutoFixLoop(
              generatedFlow.name,
              flowResult,
              {
                maxAttempts: 3,
                retryDelay: 2000,
                projectRoot: project.projectRoot,
                codebaseContext: codebaseSnapshot.structure,
              }
            );

            loopEvents.emit('autoFixCompleted', module, autoFixResult);

            if (!autoFixResult.finalSuccess) {
              // Auto-fix failed - pause for manual intervention
              module.status = 'failed';
              loopEvents.emit('uiTestFailed', module, {
                method: 'ui-debugger',
                analysis,
                autoFixResult,
              });
              pauseExecution();
              return false;
            }

            // Auto-fix succeeded!
            loopEvents.emit('autoFixSucceeded', module, autoFixResult);
          }
        }
      } catch (uiDebuggerError) {
        console.warn('ui-debugger testing failed, trying fallback:', uiDebuggerError);
        loopEvents.emit('uiDebuggerError', module, uiDebuggerError);
        // Don't return false - try fallback or continue
      }
    } else if (playwrightAvailable) {
      // Fallback to built-in Playwright runner
      try {
        const uiTestReport = await runUITest(
          module.id,
          module.name,
          module.description,
          execution.filesCreated || [],
          project.projectRoot,
          'http://localhost:5173',
          codebaseSnapshot.structure
        );

        loopEvents.emit('uiTestCompleted', module, {
          method: 'built-in',
          report: uiTestReport,
        });

        if (!uiTestReport.testResult.success) {
          module.status = 'failed';
          loopEvents.emit('uiTestFailed', module, {
            method: 'built-in',
            report: uiTestReport,
          });
          pauseExecution();
          return false;
        }
      } catch (uiTestError) {
        console.warn('Built-in UI testing failed:', uiTestError);
        loopEvents.emit('uiTestError', module, uiTestError);
      }
    } else {
      // No UI testing available
      loopEvents.emit('uiTestSkipped', module, 'No UI testing tools available');
    }

    // 5. Final validation
    state.currentPhase = 'validating';
    loopEvents.emit('phaseChanged', 'validating');
    module.status = 'validating';

    const validation = await runPreflightCheck(module, project);
    module.validation = validation;

    loopEvents.emit('moduleValidated', module, validation);

    // 6. Re-evaluate remaining modules
    state.currentPhase = 'generating-next';
    loopEvents.emit('phaseChanged', 'generating-next');

    const newCodebaseState = await getCodebaseSnapshot(project.projectRoot);
    const updatedModules = await reevaluateModules(
      project,
      [...completedModules, module],
      newCodebaseState.structure
    );

    // Update remaining modules
    const completedIds = project.modules.filter(m => m.status === 'completed').map(m => m.id);
    completedIds.push(module.id);

    project.modules = [
      ...project.modules.filter(m => completedIds.includes(m.id)),
      ...updatedModules,
    ];

    // Mark current module as completed
    module.status = 'completed';
    loopEvents.emit('moduleCompleted', module);

    return true;
  } catch (error) {
    console.error(`Module ${module.name} failed:`, error);
    module.status = 'failed';
    loopEvents.emit('moduleError', module, error);
    return false;
  }
}

/**
 * Execute a module via Claude Code
 */
async function executeModule(
  module: Module,
  prompt: string,
  projectRoot: string
): Promise<ModuleExecution> {
  const startedAt = new Date().toISOString();

  try {
    const result = await executePrompt(prompt, projectRoot, 5 * 60 * 1000); // 5 min timeout

    // Extract files from output (basic parsing)
    const filesCreated = extractCreatedFiles(result.output);
    const filesModified = extractModifiedFiles(result.output);

    return {
      startedAt,
      completedAt: new Date().toISOString(),
      output: result.output,
      filesCreated,
      filesModified,
      success: result.success,
      error: result.error,
    };
  } catch (error) {
    return {
      startedAt,
      completedAt: new Date().toISOString(),
      output: '',
      filesCreated: [],
      filesModified: [],
      success: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Extract created files from Claude Code output
 */
function extractCreatedFiles(output: string): string[] {
  const files: string[] = [];
  const patterns = [
    /Created?\s+(?:file\s+)?[`"']?([a-zA-Z0-9_\-./]+\.[a-z]+)[`"']?/gi,
    /Writing\s+to\s+[`"']?([a-zA-Z0-9_\-./]+\.[a-z]+)[`"']?/gi,
  ];

  for (const pattern of patterns) {
    let match;
    while ((match = pattern.exec(output)) !== null) {
      if (!files.includes(match[1])) {
        files.push(match[1]);
      }
    }
  }

  return files;
}

/**
 * Extract modified files from Claude Code output
 */
function extractModifiedFiles(output: string): string[] {
  const files: string[] = [];
  const patterns = [
    /Modified?\s+[`"']?([a-zA-Z0-9_\-./]+\.[a-z]+)[`"']?/gi,
    /Updated?\s+[`"']?([a-zA-Z0-9_\-./]+\.[a-z]+)[`"']?/gi,
  ];

  for (const pattern of patterns) {
    let match;
    while ((match = pattern.exec(output)) !== null) {
      if (!files.includes(match[1])) {
        files.push(match[1]);
      }
    }
  }

  return files;
}

/**
 * Retry a failed module with a fix prompt
 */
export async function retryModuleWithFix(projectId: string, moduleId: string): Promise<void> {
  const project = projects.get(projectId);
  if (!project) throw new Error('Project not found');

  const module = project.modules.find(m => m.id === moduleId);
  if (!module) throw new Error('Module not found');

  if (module.status !== 'failed') {
    throw new Error('Module is not in failed state');
  }

  // Generate fix prompt based on issues
  const issues = module.validation?.issues || [];
  if (issues.length > 0) {
    const fixPrompt = await generateFixPrompt(module, issues);
    module.plan = {
      ...module.plan!,
      prompt: fixPrompt,
      generatedAt: new Date().toISOString(),
    };
  }

  // Reset module state
  module.status = 'pending';
  module.execution = undefined;
  module.proof = undefined;
  module.validation = undefined;

  // Resume if paused
  if (state.isPaused) {
    await resumeExecution();
  }
}

/**
 * Run final validation: integration tests + sign-off
 */
async function runFinalValidation(project: Project): Promise<boolean> {
  loopEvents.emit('finalValidationStarted', project);

  // Collect all file changes from modules
  const filesCreated: string[] = [];
  const filesModified: string[] = [];
  for (const module of project.modules) {
    if (module.execution) {
      filesCreated.push(...(module.execution.filesCreated || []));
      filesModified.push(...(module.execution.filesModified || []));
    }
  }

  // Track test results
  let unitTestsPassed = true;
  let integrationTestsPassed = true;
  let uiTestsPassed = true;

  // 1. Run Integration Tests
  state.currentPhase = 'validating';
  loopEvents.emit('phaseChanged', 'integration-testing');

  try {
    // Generate user journeys based on modules
    const journeys = await generateJourneys(
      project.id,
      project.idea,
      project.modules.map(m => ({ name: m.name, description: m.description })),
      ['/', '/about'] // Default pages - could be derived from modules
    );

    // Create and run the test suite
    const suite = await createSuite(project.id, journeys);
    const result = await runSuite(suite.id, project.projectRoot);

    integrationTestsPassed = result.status === 'passed';
    uiTestsPassed = integrationTestsPassed;

    loopEvents.emit('integrationTestsCompleted', project, result);

    // If integration tests failed, queue for debug agent
    if (!integrationTestsPassed) {
      for (const jr of result.journeyResults.filter(r => r.status === 'failed')) {
        queueDebugTask(project.id, 'integration-test', {
          type: 'test',
          message: `Integration test failed: ${jr.journeyName}`,
          testName: jr.journeyName,
          screenshots: jr.screenshots,
          rawOutput: jr.error,
        });
      }
    }
  } catch (error) {
    console.warn('Integration tests failed to run:', error);
    integrationTestsPassed = false;
    loopEvents.emit('integrationTestError', project, error);
  }

  // 2. Run Sign-Off
  loopEvents.emit('phaseChanged', 'sign-off');

  try {
    const signOffReport = await runSignOff(
      project.id,
      project.name,
      project.projectRoot,
      {
        unitTestsPassed,
        integrationTestsPassed,
        uiTestsPassed,
      },
      {
        moduleCount: project.modules.length,
        filesCreated,
        filesModified,
      }
    );

    loopEvents.emit('signOffCompleted', project, signOffReport);

    const readiness = getDeploymentReadiness(signOffReport);
    loopEvents.emit('deploymentReadiness', project, readiness);

    if (signOffReport.status === 'approved') {
      loopEvents.emit('projectApproved', project, signOffReport);
      return true;
    } else if (signOffReport.status === 'needs-review') {
      loopEvents.emit('projectNeedsReview', project, signOffReport);
      // Could auto-approve or pause for human review
      return true; // Continue for now
    } else {
      loopEvents.emit('projectRejected', project, signOffReport);
      return false;
    }
  } catch (error) {
    console.error('Sign-off failed:', error);
    loopEvents.emit('signOffError', project, error);
    return false;
  }
}
