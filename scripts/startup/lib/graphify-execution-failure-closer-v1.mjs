/**
 * Closes, or clearly flags, the Graphify execution this run opened when the daily chain fails.
 *
 * Only a snapshot-native receipt written by THIS run is closed, and only as FAILED. Everything else
 * is flagged for an operator. In particular the legacy graphify_runs branch of the completion script
 * ignores the FAILED status and would mark the row COMPLETED, so it is never called for it.
 * This function never throws: it runs inside the wrapper's failure handler.
 */
export const SNAPSHOT_NATIVE_OPEN_SCHEMA_V1 = 'atlas.graphify-daily-snapshot-native-open.v1';
export const DAILY_CHAIN_FAILED_ERROR_CODE_V1 = 'GRAPHIFY_DAILY_CHAIN_FAILED';

function flagged(reason, executionId = null) {
  return { outcome: 'FLAGGED_MAY_BE_RUNNING', reason, executionId };
}

/**
 * @param {object} input
 * @param {boolean} input.openAttempted true once the lifecycle open child was started
 * @param {string | null} input.previousExecutionId executionId in the receipt before the open
 * @param {string | null} input.workspaceRevision admitted workspace revision of this run
 * @param {boolean} input.terminalAuthorized the operator supplied the terminal authorization
 * @param {() => object | null} input.readReceipt reads the lifecycle receipt
 * @param {(env: Record<string, string>) => void} input.runComplete runs the completion script
 */
export function closeFailedGraphifyExecutionV1({
  openAttempted,
  previousExecutionId,
  workspaceRevision,
  terminalAuthorized,
  readReceipt,
  runComplete,
}) {
  if (!openAttempted) return { outcome: 'NOT_OPENED', reason: null, executionId: null };
  let executionId = null;
  try {
    const receipt = readReceipt();
    if (!receipt) return flagged('LIFECYCLE_RECEIPT_MISSING');
    if (receipt.schema !== SNAPSHOT_NATIVE_OPEN_SCHEMA_V1) {
      return receipt.status === 'COMPLETED'
        ? { outcome: 'ALREADY_TERMINAL', reason: receipt.status, executionId: receipt.runId ?? null }
        : flagged('LEGACY_RUN_HAS_NO_FAILED_CLOSE', receipt.runId ?? null);
    }
    executionId = receipt.executionId ?? null;
    if (!executionId || executionId === previousExecutionId || receipt.workspaceRevision !== workspaceRevision) {
      return flagged('RECEIPT_NOT_FROM_THIS_RUN');
    }
    if (['SNAPSHOT_NATIVE_EXECUTION_COMPLETED', 'SNAPSHOT_NATIVE_EXECUTION_FAILED'].includes(receipt.status)) {
      return { outcome: 'ALREADY_TERMINAL', reason: receipt.status, executionId };
    }
    if (receipt.status !== 'SNAPSHOT_NATIVE_EXECUTION_OPENED') return flagged(`RECEIPT_STATUS:${receipt.status}`, executionId);
    // Never supply the authorization here; the completion script requires the operator's own.
    if (!terminalAuthorized) return flagged('TERMINAL_AUTHORIZATION_ABSENT', executionId);
    runComplete({
      ATLAS_GRAPHIFY_SNAPSHOT_TERMINAL_STATUS: 'FAILED',
      ATLAS_GRAPHIFY_SNAPSHOT_TERMINAL_ERROR_CODE: DAILY_CHAIN_FAILED_ERROR_CODE_V1,
    });
    const after = readReceipt();
    return after?.executionId === executionId && after?.status === 'SNAPSHOT_NATIVE_EXECUTION_FAILED'
      ? { outcome: 'CLOSED_FAILED', reason: DAILY_CHAIN_FAILED_ERROR_CODE_V1, executionId }
      : flagged('FAILED_CLOSE_NOT_CONFIRMED', executionId);
  } catch (error) {
    return flagged(`CLOSE_ERROR:${String(error?.message ?? error).split('\n')[0]}`, executionId);
  }
}
