import type {
  AtlasEvidence,
  FailureWorkflowState,
  ForwardWorkflowState,
  WorkflowState,
} from '../schemas/evidence.js';
import { EvidenceLedger, type LedgerEntry } from './evidence-ledger.js';
import { validateForwardTransition, type TransitionCheckResult } from './transition-policy.js';

export interface RunStateSnapshot {
  runId: string;
  currentState: WorkflowState;
  targetPath: string | null;
  latestContentHash: string | null;
  history: LedgerEntry[];
}

export class RepairStateMachine {
  private readonly states = new Map<string, WorkflowState>();
  private readonly targetPaths = new Map<string, string>();
  private readonly targetHashes = new Map<string, string>();
  readonly ledger: EvidenceLedger;

  constructor(ledger?: EvidenceLedger) {
    this.ledger = ledger ?? new EvidenceLedger();
  }

  initRun(runId: string, targetPath: string, initialEvidence: AtlasEvidence): RunStateSnapshot {
    this.states.set(runId, 'REPORTED');
    this.targetPaths.set(runId, targetPath);
    this.ledger.append(runId, 'REPORTED', initialEvidence);
    return this.getSnapshot(runId);
  }

  getState(runId: string): WorkflowState {
    return this.states.get(runId) ?? 'REPORTED';
  }

  attemptTransition(
    runId: string,
    targetState: ForwardWorkflowState,
    evidence: AtlasEvidence
  ): { transitioned: boolean; state: WorkflowState; check: TransitionCheckResult } {
    const currentState = this.getState(runId);
    const expectedTargetHash = this.targetHashes.get(runId);

    const check = validateForwardTransition(currentState, targetState, evidence, {
      expectedTargetHash,
    });

    if (!check.allowed) {
      const nextState: WorkflowState = check.failureState ?? currentState;
      this.states.set(runId, nextState);
      this.ledger.append(runId, nextState, evidence);
      return { transitioned: false, state: nextState, check };
    }

    this.states.set(runId, targetState);
    if (evidence.content_hash) {
      this.targetHashes.set(runId, evidence.content_hash);
    }
    if (targetState === 'PATCH_APPLIED' && typeof evidence.metadata.after_hash === 'string') {
      this.targetHashes.set(runId, evidence.metadata.after_hash);
    }
    if (evidence.target_path) {
      this.targetPaths.set(runId, evidence.target_path);
    }

    this.ledger.append(runId, targetState, evidence);
    return { transitioned: true, state: targetState, check };
  }

  recordFailure(runId: string, failureState: FailureWorkflowState, evidence: AtlasEvidence): WorkflowState {
    this.states.set(runId, failureState);
    this.ledger.append(runId, failureState, evidence);
    return failureState;
  }

  getSnapshot(runId: string): RunStateSnapshot {
    return {
      runId,
      currentState: this.getState(runId),
      targetPath: this.targetPaths.get(runId) ?? null,
      latestContentHash: this.targetHashes.get(runId) ?? null,
      history: this.ledger.getRunEntries(runId),
    };
  }
}
