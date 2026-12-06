import { createEvidence } from '../schemas/evidence.js';
import { buildToolResponse, type McpToolResponse } from '../schemas/tool-results.js';
import type { RepairStateMachine, RunStateSnapshot } from '../orchestrator/repair-state-machine.js';

export function getEvidenceStatus(
  runId: string,
  stateMachine: RepairStateMachine
): McpToolResponse<RunStateSnapshot> {
  const snapshot = stateMachine.getSnapshot(runId);
  const evidence = createEvidence({
    runId,
    toolName: 'atlas_get_evidence_status',
    targetPath: snapshot.targetPath,
    contentHash: snapshot.latestContentHash,
    verified: true,
    metadata: {
      current_state: snapshot.currentState,
      history_count: snapshot.history.length,
    },
  });

  return buildToolResponse(true, snapshot, evidence, false);
}

export interface ServiceHealthResult {
  service: string;
  status: 'SERVING';
  uptimeSeconds: number;
  nodeVersion: string;
}

export function getServiceHealth(runId: string): McpToolResponse<ServiceHealthResult> {
  const result: ServiceHealthResult = {
    service: '@deeds/atlas-mcp',
    status: 'SERVING',
    uptimeSeconds: Math.round(process.uptime()),
    nodeVersion: process.version,
  };

  const evidence = createEvidence({
    runId,
    toolName: 'atlas_service_health',
    verified: true,
    metadata: { ...result },
  });

  return buildToolResponse(true, result, evidence, false);
}
