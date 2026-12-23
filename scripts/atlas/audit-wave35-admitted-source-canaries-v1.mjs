import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { validateCurrentSourceAuthorityInputsV1 } from './lib/current-source-lineage-readback-v1.mjs';
import { readContainedSourceBytesV1 } from './lib/eg2-write-authority-guard-v1.mjs';
import { REPO_ROOT } from './connection-config.mjs';
const sha = b => 'sha256:' + createHash('sha256').update(b).digest('hex');
const read = p => readFileSync(p);
const parse = b => JSON.parse(b.toString('utf8'));
const admissionBytes = read('docs/reports/workspace-revision-tournament-admission-v1.json');
const admission = parse(admissionBytes);
// Resolve the exact archived input paths recorded by the admitted receipt.
const preflightBytes = read(admission.preflightPath), preflight = parse(preflightBytes);
const manifestBytes = read(admission.manifestPath), manifest = parse(manifestBytes);
const authority = validateCurrentSourceAuthorityInputsV1({ admission, preflight, manifest,
  admissionReceiptSha256: sha(admissionBytes), preflightSha256: sha(preflightBytes), manifestSha256: sha(manifestBytes) });
if (!authority.valid) throw Error('SOURCE_AUTHORITY_INVALID:' + authority.reasons.join(','));
const overlapBytes = read('.tmp/review/wave35-historical-workspace-overlap-v1.json'), overlap = parse(overlapBytes);
if (overlap.workspace !== authority.workspaceRevision || overlap.rows.length > 128) throw Error('SCOPE_MISMATCH');
const manifestRows = manifest.sources.filter(s => s.repositoryId === 'repo:root');
const byRef = new Map(manifestRows.map(s => [s.sourceRef, s]));
if (byRef.size !== manifestRows.length) throw Error('DUPLICATE_SOURCE');
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv()), connectionTimeoutMillis: 5000 });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout = '15s'");
  const refs = overlap.rows.map(r => r.source_ref);
  const bindings = (await db.query(`SELECT canonical_source_ref,source_revision,content_digest,byte_length,
    binding_checksum,producer_revision FROM public.atlas_workspace_source_bindings
    WHERE repo_id=$1 AND workspace_revision=$2 AND canonical_source_ref=ANY($3::text[]) LIMIT 129`,
    [overlap.repo, authority.workspaceRevision, refs])).rows;
  if (bindings.length > 128) throw Error('BINDING_LIMIT');
  const results = overlap.rows.map(r => {
    const bytes = readContainedSourceBytesV1(REPO_ROOT, r.source_ref), revision = sha(bytes);
    const m = byRef.get(r.source_ref), matches = bindings.filter(b => b.canonical_source_ref === r.source_ref);
    const b = matches[0];
    const checksum = b && sha(Buffer.from([overlap.repo, authority.workspaceRevision, r.source_ref, revision,
      revision.slice(7), bytes.length, b.producer_revision].join(':'))).slice(7);
    const bindingVerified = matches.length === 1 && revision === r.source_revision &&
      m?.contentDigest === revision.slice(7) && m?.sourceRevision === revision &&
      b.source_revision === revision && b.content_digest?.replace(/^sha256:/,'') === revision.slice(7) &&
      Number(b.byte_length) === bytes.length && !!b.producer_revision && b.binding_checksum === checksum;
    return { packetKey: r.packet_key, sourceRef: r.source_ref, sourceRevision: revision,
      manifestMember: !!m, bindingCount: matches.length, bindingVerified,
      canonicalChunkCount: r.chunkEvidence.length, casEligible: false,
      blocker: bindingVerified ? 'CANONICAL_CHUNK_MATERIALIZATION_REQUIRED' : 'TARGET_SOURCE_BINDING_UNPROVEN' };
  });
  await db.query('ROLLBACK');
  const report = { schema: 'atlas.wave35.admitted-source-canaries.v1', workspaceRevision: authority.workspaceRevision,
    snapshotRevision: authority.snapshotRevision, admissionScope: authority.admissionScope,
    admissionSha256: sha(admissionBytes), preflightSha256: sha(preflightBytes), manifestSha256: sha(manifestBytes),
    overlapSha256: sha(overlapBytes), results, canonicalAuthority: false, productionAdmission: false, writesPerformed: false };
  writeFileSync('.tmp/review/wave35-admitted-source-canaries-v1.json', JSON.stringify(report,null,2)+'\n', {flag:'wx'});
  console.log(JSON.stringify({ rows: results.length, verifiedBindings: results.filter(r => r.bindingVerified).length,
    manifestMembers: results.filter(r => r.manifestMember).length, eligible: 0 }));
} finally { try { await db.query('ROLLBACK'); } finally { await db.end(); } }
