import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { classifyEg2ProjectionLineageV1, measureEg2ProjectionEvidenceV1 } from './lib/eg2-projection-lineage-coverage-v1.mjs';
import { eg2Turbo8Mrl512RecipeRevisionV1, proposeEg2RegistryRepresentationRevisionV1 } from './lib/eg2-turbo8-projection-input-contract-v1.mjs';

const [output, limitArg = '1000'] = process.argv.slice(2);
const limit = Number(limitArg);
if (!/^\.tmp\/review\/[\w.-]+\.json$/.test(output ?? '') || !Number.isSafeInteger(limit) || limit < 1 || limit > 200000)
  throw Error('USAGE_SCRATCH_OUTPUT_AND_LIMIT_1_TO_200000');
const db = new pg.Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)),
  options: '-c default_transaction_read_only=on -c statement_timeout=15000' });
const collections = [['codebase_chunks_eg2_768_turbo8', 768], ['codebase_chunks_eg2_mrl512_turbo8', 512]];
const results = [];
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const identity = (await db.query("SELECT current_database() database,current_setting('transaction_read_only') read_only")).rows[0];
  if (identity.read_only !== 'on') throw Error('READ_ONLY_REQUIRED');
  const mappings = (await db.query(`SELECT m.collection_name,m.representation_id,m.workspace_revision,m.dimensions,
    r.* FROM public.atlas_qdrant_collection_mappings m JOIN public.atlas_representations r ON r.representation_id=m.representation_id
    WHERE m.collection_name=ANY($1::text[])`, [collections.map(([c]) => c)])).rows;
  for (const [collection, dimensions] of collections) {
    const matches = mappings.filter(r => r.collection_name === collection && Number(r.dimensions) === dimensions);
    if (matches.length !== 1 || !matches[0].workspace_revision) throw Error('MAPPING_AMBIGUOUS_OR_MISSING');
    const r = matches[0];
    const mapping = { dimensions, workspaceRevision: r.workspace_revision, representationId: r.representation_id,
      modelRevision: r.upstream_revision, representationRevision: proposeEg2RegistryRepresentationRevisionV1(r),
      projectionRevision: eg2Turbo8Mrl512RecipeRevisionV1() };
    const counts = {}, evidenceCounts = {}, fieldCoverage = {}, digest = createHash('sha256');
    const fields = ['chunk_id','source_ref','source_revision','content_hash','input_sha256','model_revision',
      'workspace_revision','representation_revision','projection_revision','projection_input_owner','projection_input_precision',
      ...(dimensions === 512 ? ['mrl_transform_revision','mrl_parent_representation_id'] : [])];
    for (const field of fields) fieldCoverage[field] = { present: 0, missing: 0 };
    let offset = null, scanned = 0, exhausted = false;
    const offsets = new Set();
    while (scanned < limit) {
      const response = await fetch(`http://127.0.0.1:6333/collections/${collection}/points/scroll`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(30000),
        body: JSON.stringify({ limit: Math.min(500, limit - scanned), offset, with_vector: false,
          with_payload: ['pg_id','chunk_id','source_ref','source_revision','content_hash','input_sha256','model_revision',
            'representation_id','workspace_revision','representation_revision','projection_revision','projection_input_owner',
            'projection_input_precision','mrl_transform_revision','mrl_parent_representation_id'] }) });
      if (!response.ok) throw Error(`QDRANT_READ_${response.status}`);
      const page = (await response.json()).result;
      if (!Array.isArray(page?.points) || (!page.points.length && page.next_page_offset != null)) throw Error('SCROLL_INVALID');
      const points = page.points;
      const ids = points.map(p => p.payload?.pg_id).filter(id => typeof id === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id));
      const rows = (await db.query(`SELECT e.source_id::text id,e.representation_id,e.model_revision,e.input_sha256,e.input_truncated,
        (e.embedding_fp32 IS NOT NULL) has_vector,c.chunk_id,c.source_ref,c.source_revision,c.content_hash
        FROM public.codebase_chunk_eg2_embeddings e JOIN public.codebase_chunk_index c ON c.id=e.source_id
        WHERE e.source_id=ANY($1::uuid[]) AND e.representation_id='semantic_768_eg2_trt_rtx_v1' AND e.model_revision=$2`, [ids, mapping.modelRevision])).rows;
      const refs = [...new Set(rows.map(row => row.source_ref))];
      const bindings = (await db.query(`SELECT canonical_source_ref,source_revision,content_digest,binding_checksum,workspace_revision
        FROM public.atlas_workspace_source_bindings WHERE repo_id='deeds-web-app' AND workspace_revision=$1
        AND canonical_source_ref=ANY($2::text[])`, [mapping.workspaceRevision, refs])).rows;
      for (const point of points) {
        for (const field of fields) fieldCoverage[field][point.payload?.[field] == null || point.payload[field] === '' ? 'missing' : 'present']++;
        for (const [name, matched] of Object.entries(measureEg2ProjectionEvidenceV1(point, rows, bindings, mapping))) {
          evidenceCounts[name] ??= { matched: 0, unverified: 0 };
          evidenceCounts[name][matched ? 'matched' : 'unverified']++;
        }
        const status = classifyEg2ProjectionLineageV1(point, rows, bindings, mapping);
        counts[status] = (counts[status] ?? 0) + 1;
        digest.update(JSON.stringify([point.id, status]) + '\n');
      }
      scanned += points.length;
      offset = page.next_page_offset ?? null;
      if (offset === null) { exhausted = true; break; }
      const key = JSON.stringify(offset);
      if (offsets.has(key)) throw Error('SCROLL_CURSOR_REPEATED');
      offsets.add(key);
    }
    results.push({ collection, mapping, scanned, exhausted, counts, fieldCoverage, evidenceCounts, screeningSha256: digest.digest('hex'),
      numericalParityVerified: false, historicalGenerationProven: false, admitted: 0 });
  }
  await db.query('ROLLBACK');
  const report = { schema: 'atlas.eg2-projection-lineage-coverage.v1', identity, results,
    writesPerformed: false, productionAdmission: false, limitations: ['Metadata screening only; no vector readback or source-byte verification.',
      'Workspace mapping is historical until independently admitted.', 'Qdrant and PostgreSQL reads are not atomic.'] };
  writeFileSync(output, JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(JSON.stringify(report));
} finally { await db.query('ROLLBACK').catch(() => {}); await db.end(); }
