/**
 * Verify Gate
 *
 * Gap 3: Gate for vibecoder - don't continue to next module until tests pass.
 *
 * This service provides:
 * - A gate that blocks module advancement until verification passes
 * - Status tracking for each module's verification state
 * - Manual override capability for exceptional cases
 * - Integration with the verify loop
 */

import { EventEmitter } from 'events';
import { verify, VerifyInput, VerifyResult } from './verifyLoop.js';

export const gateEvents = new EventEmitter();

export type GateStatus =
  | 'pending'        // Not yet verified
  | 'verifying'      // Verification in progress
  | 'passed'         // Verification passed - can proceed
  | 'failed'         // Verification failed - blocked
  | 'overridden';    // Manually approved despite failures

export interface GateState {
  moduleId: string;
  moduleName: string;
  status: GateStatus;
  verifyResult?: VerifyResult;
  attempts: number;
  lastAttemptAt?: string;
  overrideReason?: string;
  overrideBy?: string;
}

export interface GateConfig {
  // How many times to retry before permanently failing
  maxAttempts: number;

  // Whether to auto-pass if no tests could be generated
  autoPassOnNoTests: boolean;

  // Whether to require all scenarios to pass
  requireAllScenarios: boolean;

  // Minimum pass rate (0-1) if not requiring all
  minPassRate: number;
}

const DEFAULT_CONFIG: GateConfig = {
  maxAttempts: 3,
  autoPassOnNoTests: true,
  requireAllScenarios: false,
  minPassRate: 0.8, // 80% of scenarios must pass
};

// In-memory gate state storage
const gateStates: Map<string, GateState> = new Map();

/**
 * Get the gate key for a module
 */
function getGateKey(projectRoot: string, moduleId: string): string {
  return `${projectRoot}:${moduleId}`;
}

/**
 * Get gate state for a module
 */
export function getGateState(projectRoot: string, moduleId: string): GateState | null {
  return gateStates.get(getGateKey(projectRoot, moduleId)) || null;
}

/**
 * Get all gate states for a project
 */
export function getProjectGates(projectRoot: string): GateState[] {
  const gates: GateState[] = [];
  for (const [key, state] of gateStates.entries()) {
    if (key.startsWith(projectRoot + ':')) {
      gates.push(state);
    }
  }
  return gates;
}

/**
 * Check if a module can proceed (gate is open)
 */
export function canProceed(projectRoot: string, moduleId: string): boolean {
  const state = getGateState(projectRoot, moduleId);
  if (!state) return false;

  return state.status === 'passed' || state.status === 'overridden';
}

/**
 * Initialize a gate for a module
 */
export function initGate(projectRoot: string, moduleId: string, moduleName: string): GateState {
  const key = getGateKey(projectRoot, moduleId);
  const state: GateState = {
    moduleId,
    moduleName,
    status: 'pending',
    attempts: 0,
  };
  gateStates.set(key, state);
  gateEvents.emit('gateInitialized', state);
  return state;
}

/**
 * Run verification for a module and update gate state
 */
export async function verifyAndGate(
  projectRoot: string,
  moduleId: string,
  moduleName: string,
  verifyInput: Omit<VerifyInput, 'moduleName' | 'projectRoot'>,
  config: Partial<GateConfig> = {}
): Promise<GateState> {
  const mergedConfig = { ...DEFAULT_CONFIG, ...config };
  const key = getGateKey(projectRoot, moduleId);

  // Get or create gate state
  let state = gateStates.get(key);
  if (!state) {
    state = initGate(projectRoot, moduleId, moduleName);
  }

  // Check if already passed or overridden
  if (state.status === 'passed' || state.status === 'overridden') {
    return state;
  }

  // Check max attempts
  if (state.attempts >= mergedConfig.maxAttempts) {
    state.status = 'failed';
    gateEvents.emit('gateBlocked', state);
    return state;
  }

  // Run verification
  state.status = 'verifying';
  state.attempts++;
  state.lastAttemptAt = new Date().toISOString();
  gateEvents.emit('gateVerifying', state);

  try {
    const result = await verify({
      ...verifyInput,
      moduleName,
      projectRoot,
      options: {
        ...verifyInput.options,
        blockOnFailure: false, // We handle blocking here
      },
    });

    state.verifyResult = result;

    // Evaluate result
    if (result.success) {
      state.status = 'passed';
      gateEvents.emit('gatePassed', state);
    } else if (result.scenarios.length === 0 && mergedConfig.autoPassOnNoTests) {
      // No tests generated - auto-pass if configured
      state.status = 'passed';
      state.overrideReason = 'No tests generated - auto-passed';
      gateEvents.emit('gatePassed', state);
    } else if (!mergedConfig.requireAllScenarios) {
      // Check pass rate
      const passed = result.scenarios.filter(s => s.success).length;
      const total = result.scenarios.length;
      const passRate = total > 0 ? passed / total : 0;

      if (passRate >= mergedConfig.minPassRate) {
        state.status = 'passed';
        gateEvents.emit('gatePassed', state);
      } else {
        state.status = 'failed';
        gateEvents.emit('gateFailed', state);
      }
    } else {
      state.status = 'failed';
      gateEvents.emit('gateFailed', state);
    }
  } catch (error) {
    state.status = 'failed';
    gateEvents.emit('gateError', state, error);
  }

  gateStates.set(key, state);
  return state;
}

/**
 * Manually override a gate (admin escape hatch)
 */
export function overrideGate(
  projectRoot: string,
  moduleId: string,
  reason: string,
  approvedBy: string = 'manual'
): GateState {
  const key = getGateKey(projectRoot, moduleId);
  let state = gateStates.get(key);

  if (!state) {
    throw new Error('Gate not found');
  }

  state.status = 'overridden';
  state.overrideReason = reason;
  state.overrideBy = approvedBy;

  gateStates.set(key, state);
  gateEvents.emit('gateOverridden', state);

  return state;
}

/**
 * Reset a gate to pending state (for retry)
 */
export function resetGate(projectRoot: string, moduleId: string): GateState {
  const key = getGateKey(projectRoot, moduleId);
  let state = gateStates.get(key);

  if (!state) {
    throw new Error('Gate not found');
  }

  state.status = 'pending';
  state.verifyResult = undefined;
  state.overrideReason = undefined;
  state.overrideBy = undefined;
  // Keep attempts for history

  gateStates.set(key, state);
  gateEvents.emit('gateReset', state);

  return state;
}

/**
 * Clear all gates for a project
 */
export function clearProjectGates(projectRoot: string): void {
  const keysToDelete: string[] = [];
  for (const key of gateStates.keys()) {
    if (key.startsWith(projectRoot + ':')) {
      keysToDelete.push(key);
    }
  }
  keysToDelete.forEach(key => gateStates.delete(key));
  gateEvents.emit('gatesCleared', projectRoot);
}

/**
 * Get a summary of gate statuses for a project
 */
export function getGateSummary(projectRoot: string): {
  total: number;
  passed: number;
  failed: number;
  pending: number;
  verifying: number;
  overridden: number;
  canProceed: boolean;
} {
  const gates = getProjectGates(projectRoot);

  const counts = {
    total: gates.length,
    passed: gates.filter(g => g.status === 'passed').length,
    failed: gates.filter(g => g.status === 'failed').length,
    pending: gates.filter(g => g.status === 'pending').length,
    verifying: gates.filter(g => g.status === 'verifying').length,
    overridden: gates.filter(g => g.status === 'overridden').length,
  };

  return {
    ...counts,
    canProceed: counts.failed === 0 && counts.verifying === 0,
  };
}

/**
 * Express middleware to gate an endpoint
 *
 * Usage:
 * router.post('/execute-next-module', requireGatePassed('moduleId'), handler)
 */
export function requireGatePassed(moduleIdParam: string = 'moduleId') {
  return (req: any, res: any, next: any) => {
    const projectRoot = req.body.projectRoot || req.query.projectRoot;
    const moduleId = req.body[moduleIdParam] || req.params[moduleIdParam] || req.query[moduleIdParam];

    if (!projectRoot || !moduleId) {
      return res.status(400).json({
        error: 'projectRoot and moduleId are required',
        gate: null,
      });
    }

    const state = getGateState(projectRoot, moduleId);

    if (!state) {
      return res.status(404).json({
        error: 'Gate not found - module not yet initialized',
        gate: null,
      });
    }

    if (!canProceed(projectRoot, moduleId)) {
      return res.status(403).json({
        error: `Gate blocked - module "${state.moduleName}" has status "${state.status}"`,
        gate: state,
        suggestion: state.status === 'failed'
          ? 'Fix the issues and retry, or override the gate'
          : 'Wait for verification to complete',
      });
    }

    // Gate passed - attach state to request and continue
    req.gateState = state;
    next();
  };
}

/**
 * Integration with adaptive loop - hook into module lifecycle
 */
export function createAdaptiveLoopIntegration(loopEvents: EventEmitter): void {
  // Initialize gate when module starts
  loopEvents.on('moduleStarted', (module: any) => {
    // Note: projectRoot would need to be passed somehow
    // This is a simplified example
  });

  // Gate after module execution, before moving to next
  loopEvents.on('moduleExecuted', async (module: any, execution: any) => {
    // The actual gating happens in runModule() already
    // This hook is for additional tracking
  });
}
