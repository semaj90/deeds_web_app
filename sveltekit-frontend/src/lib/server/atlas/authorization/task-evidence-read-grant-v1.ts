/**
 * Task-scoped evidence-read grant resolver. Does not create a grant, authorize a
 * task identity, or read source bytes. Call only after authenticating the actor,
 * resolving the exact task, and resolving a TRUSTED workspace revision.
 *
 * Do not pass the general PostgresActorWorkspaceGrantProvider here: unscoped
 * grants and EG2 write grants are never read authorization for an agent.
 */
export const TASK_EVIDENCE_READ_OPERATION_SCOPE_V1 = 'ATLAS_TASK_EVIDENCE_READ' as const;
export const TASK_EVIDENCE_READ_GRANT_REVISION_V1 = 'atlas.task-evidence-read-grant.v1' as const;
const GRANTS_TABLE = 'public.atlas_actor_workspace_source_grants_v1' as const;
const SHA256 = /^sha256:[a-f0-9]{64}$/;

export interface TaskEvidenceReadGrantQueryPortV1 {
  query(sql: string, values: readonly unknown[]): Promise<{ rows: unknown[] }>;
}
export interface TaskEvidenceReadGrantRequestV1 {
  actorId: string;
  workspaceId: string;
  workspaceRevision: string;
  repositoryId: string;
  taskId: string;
  sourceRef: string;
}
export type TaskEvidenceReadGrantDecisionV1 =
  | {
      schema: typeof TASK_EVIDENCE_READ_GRANT_REVISION_V1;
      status: 'BLOCKED';
      reason: 'INVALID_SCOPE_INPUT' | 'GRANT_NOT_FOUND' | 'GRANT_QUERY_FAILED'
        | 'GRANT_ROW_INVALID' | 'GRANT_NOT_ACTIVE' | 'GRANT_SOURCE_NOT_PERMITTED';
      grantRevision: null;
      authorized: false;
      canonicalAuthority: false;
      writesPerformed: false;
    }
  | {
      schema: typeof TASK_EVIDENCE_READ_GRANT_REVISION_V1;
      status: 'TASK_SOURCE_READ_AUTHORIZED';
      grantRevision: string;
      actorId: string;
      taskId: string;
      workspaceRevision: string;
      sourceRef: string;
      authorized: true;
      canonicalAuthority: false;
      writesPerformed: false;
    };

/** Independent scoped lookup. No fallback to general grants or EG2 write grants. */
export async function verifyTaskEvidenceReadGrantV1(
  db: TaskEvidenceReadGrantQueryPortV1 | null,
  input: TaskEvidenceReadGrantRequestV1,
  now: Date = new Date(),
): Promise<TaskEvidenceReadGrantDecisionV1> {
  const block = (reason: Extract<TaskEvidenceReadGrantDecisionV1, {status:'BLOCKED'}>['reason']): TaskEvidenceReadGrantDecisionV1 => ({
    schema: TASK_EVIDENCE_READ_GRANT_REVISION_V1,
    status: 'BLOCKED', reason, grantRevision: null,
    authorized: false, canonicalAuthority: false, writesPerformed: false,
  });
  const values = [input.actorId, input.workspaceId, input.workspaceRevision,
    input.repositoryId, input.taskId, TASK_EVIDENCE_READ_OPERATION_SCOPE_V1];
  if (!db || !Number.isFinite(now.getTime()) ||
      values.some(v => typeof v !== 'string' || v.trim() === '') ||
      !SHA256.test(input.workspaceRevision) ||
      typeof input.sourceRef !== 'string' || input.sourceRef.trim() === '' ||
      input.sourceRef.includes('\0') || input.sourceRef === '*' ||
      input.sourceRef.startsWith('/') || input.sourceRef.startsWith('\\') ||
      /^[A-Za-z]:/.test(input.sourceRef) || input.sourceRef.split(/[\\/]/).includes('..')) {
    return block('INVALID_SCOPE_INPUT');
  }
  let rows: unknown[];
  try {
    // Query the most recent scoped row, including DENIED/revoked rows: never
    // fall back to an older permitted grant when the latest row denies access.
    const result = await db.query(`SELECT actor_id, workspace_id::text AS workspace_id,
        workspace_revision, repository_id, task_id, operation_scope,
        permitted_source_refs, grant_revision, status, issued_at,
        expires_at, revoked_at
      FROM public.atlas_actor_workspace_source_grants_v1
      WHERE actor_id = $1 AND workspace_id = $2 AND workspace_revision = $3
        AND repository_id = $4 AND task_id = $5 AND operation_scope = $6
      ORDER BY issued_at DESC, grant_id DESC LIMIT 1`, values);
    if (!result || !Array.isArray(result.rows)) return block('GRANT_QUERY_FAILED');
    rows = result.rows;
  } catch {
    return block('GRANT_QUERY_FAILED');
  }
  if (rows.length === 0) return block('GRANT_NOT_FOUND');
  if (rows.length !== 1 || !rows[0] || typeof rows[0] !== 'object') return block('GRANT_ROW_INVALID');
  const row = rows[0] as Record<string, unknown>;
  const scopeMatches = row.actor_id === input.actorId &&
    row.workspace_id === input.workspaceId &&
    row.workspace_revision === input.workspaceRevision &&
    row.repository_id === input.repositoryId &&
    row.task_id === input.taskId &&
    row.operation_scope === TASK_EVIDENCE_READ_OPERATION_SCOPE_V1;
  if (!scopeMatches || typeof row.grant_revision !== 'string' || !SHA256.test(row.grant_revision) ||
      !Array.isArray(row.permitted_source_refs) ||
      row.permitted_source_refs.some(r => typeof r !== 'string') ||
      row.expires_at == null || row.issued_at == null ||
      !Number.isFinite(new Date(String(row.expires_at)).getTime()) ||
      !Number.isFinite(new Date(String(row.issued_at)).getTime())) {
    return block('GRANT_ROW_INVALID');
  }
  if (row.status !== 'GRANTED' || row.revoked_at != null ||
      new Date(String(row.expires_at)).getTime() <= now.getTime() ||
      new Date(String(row.issued_at)).getTime() > now.getTime()) {
    return block('GRANT_NOT_ACTIVE');
  }
  if (!row.permitted_source_refs.includes(input.sourceRef)) return block('GRANT_SOURCE_NOT_PERMITTED');
  return {
    schema: TASK_EVIDENCE_READ_GRANT_REVISION_V1,
    status: 'TASK_SOURCE_READ_AUTHORIZED',
    grantRevision: row.grant_revision,
    actorId: input.actorId,
    taskId: input.taskId,
    workspaceRevision: input.workspaceRevision,
    sourceRef: input.sourceRef,
    authorized: true, canonicalAuthority: false, writesPerformed: false,
  };
}
