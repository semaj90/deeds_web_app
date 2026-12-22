import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const sha = b => createHash('sha256').update(b).digest('hex');
const read = p => { const bytes = readFileSync(p); return { bytes, json: JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')) }; };
const cohort = read('.tmp/review/wave35-hyperedge-cohort-v1.json');
const { sha256, ...body } = cohort.json;
if (sha(JSON.stringify(body)) !== sha256 || body.truncated) throw Error('COHORT_INVALID');
const review = read('.tmp/review/wave35-hyperedge-readback-v1.json');
if (review.json.inputSha256 !== sha(cohort.bytes)) throw Error('READBACK_CHANGED');
const eligible = new Map(review.json.observations.filter(x => x.sourceMatches && x.workspaceMatches && x.uniqueOrdinals && x.lifecycle === 'OBSERVED').map(x => [x.hyperedgeId, x]));
const grouped = new Map();
for (const r of body.rows) if (eligible.has(r.hyperedge_id)) {
  const group = grouped.get(r.hyperedge_id) ?? []; group.push(r); grouped.set(r.hyperedge_id, group);
}
const edges = [...grouped].sort(([a], [b]) => a.localeCompare(b)).map(([id, rows]) => {
  const h = rows[0];
  if (rows.some(r => r.workspace_revision !== h.workspace_revision || r.source_revision !== h.source_revision || r.graph_revision !== h.graph_revision || r.checksum !== h.checksum)) throw Error('EDGE_BINDING_MISMATCH');
  const members = rows.filter(r => r.ordinal !== null).sort((a,b) => a.ordinal-b.ordinal).map(r => ({ id: r.member_id, type: r.member_type, role: r.member_role, ordinal: r.ordinal }));
  return { id, checksum: h.checksum, graphRevision: h.graph_revision, workspaceRevision: h.workspace_revision, sourceRevision: h.source_revision, lifecycle: h.lifecycle, evidenceRefs: h.evidence_refs, members };
});
if (!edges.length || edges.length > 64 || new Set(edges.map(e => e.workspaceRevision)).size !== 1 || new Set(edges.map(e => e.graphRevision)).size !== 1) throw Error('SCOPE_INVALID');
const taskKey = 'parent-atlas-openspec-task-triage-pipeline:41';
const seed = edges.flatMap(e => e.members).filter(m => m.role === 'Task').sort((a,b) => a.id.localeCompare(b.id))[0];
if (!seed) throw Error('TASK_SEED_MISSING');
const output = { schema: 'atlas.observed-hypergraph-input.v1', canonicalAuthority: false, writesPerformed: false,
  workspaceRevision: edges[0].workspaceRevision, graphRevision: edges[0].graphRevision, edges,
  seedEntities: [seed.type + ':' + seed.id],
  // Diagnostic traversal policy only; these transitions do not assert admitted facts.
  allowedRoleTransitions: [['Task', 'SourceChunk'], ['Task', 'PacketLineage'], ['Task', 'SymbolOrKind']] };
const data = JSON.stringify(output, null, 2) + '\n';
writeFileSync('.tmp/review/wave35-observed-ppr-input-v1.json', data);
const binding = { inputSha256: sha(data), cohortSha256: sha(cohort.bytes), readbackSha256: sha(review.bytes), taskKey,
  selectedTaskPresent: edges.some(e => e.members.some(m => m.role === 'Task' && m.id === taskKey)),
  seed: output.seedEntities[0], seedScope: 'OBSERVED_COHORT_DIAGNOSTIC_ONLY', edgeCount: edges.length };
writeFileSync('.tmp/review/wave35-observed-ppr-binding-v1.json', JSON.stringify(binding, null, 2) + '\n');
console.log(JSON.stringify(binding));
