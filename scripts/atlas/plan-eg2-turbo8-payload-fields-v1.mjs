/**
 * Dry run only: plans the payload fields the b2f3f976 EG2 Turbo8 collections are
 * missing. There is no apply path in this file. PostgreSQL is read in a READ ONLY
 * transaction; Qdrant is only scrolled/retrieved.
 *
 * node scripts/atlas/plan-eg2-turbo8-payload-fields-v1.mjs <receipt.json>
 */
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import {
  EG2_TURBO8_FP32_INPUT_OWNER_V1, EG2_TURBO8_FP32_INPUT_PRECISION_V1,
  MRL512_PARENT_REPRESENTATION_ID, MRL512_TRANSFORM_REVISION,
  eg2Turbo8Mrl512RecipeRevisionV1, proposeEg2RegistryRepresentationRevisionV1,
} from './lib/eg2-turbo8-projection-input-contract-v1.mjs';

const { Client } = createRequire(new URL('../../sveltekit-frontend/package.json', import.meta.url))('pg');
const output = process.argv[2];
if (!output) throw new Error('USAGE: node plan-eg2-turbo8-payload-fields-v1.mjs <receipt.json>');

const QDRANT = process.env.QDRANT_URL ?? 'http://127.0.0.1:6333';
const WORKSPACE_ID = '625743d2-092b-4fa8-abe0-9dc094920c80';
const WORKSPACE_REVISION = 'sha256:b2f3f976a261ce0a949c7cc00ebd92ac476b0a0952ca5c420138a9111cdc6f3f';
const MODEL_REVISION = 'eg2-trt-epcontext@sha256:ca64164a62f26ba55c5115f3d379f59e040adf5025c9ff3ade80c3b30e6027dd';
const REP_768 = MRL512_PARENT_REPRESENTATION_ID;
const REP_512 = `${REP_768}_mrl512`;
const COLLECTIONS = [
  { name: 'codebase_chunks_eg2_768_turbo8_b2f3f976', rep: REP_768, dims: 768, full: true },
  { name: 'codebase_chunks_eg2_mrl512_turbo8_b2f3f976', rep: REP_512, dims: 512, full: true },
  { name: 'codebase_chunks_eg2_768_turbo8_canary_b2f3f976', rep: REP_768, dims: 768, full: false },
  { name: 'codebase_chunks_eg2_mrl512_turbo8_canary_b2f3f976', rep: REP_512, dims: 512, full: false },
];
const SHARED = ['content_hash', 'input_sha256', 'source_revision', 'model_revision', 'workspace_revision'];
const TARGET = ['pg_id', 'source_ref', 'workspace_id', 'projection_revision', 'representation_id',
  'representation_revision', 'projection_input_owner', 'projection_input_precision',
  'mrl_transform_revision', 'mrl_parent_representation_id'];

const sha = (value) => createHash('sha256').update(value).digest('hex');

async function qdrant(collection, action, body) {
  if (!['scroll', ''].includes(action)) throw new Error('READ_ONLY_ACTIONS_ONLY');
  const response = await fetch(`${QDRANT}/collections/${collection}/points${action ? `/${action}` : ''}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) throw new Error(`QDRANT_${response.status}:${collection}`);
  return (await response.json()).result;
}

function cosine(a, b) {
  let dot = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i]; }
  return dot / Math.sqrt(aa * bb);
}

const db = new Client({ connectionString: resolveDatabaseUrl(loadRepoEnv(process.env)) });
await db.connect();
try {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await db.query("SET LOCAL statement_timeout='300s'");

  const registry = (await db.query('select * from public.atlas_representations where representation_id = any($1::text[])',
    [[REP_768, REP_512]])).rows;
  const representationRevisions = {};
  const blockers = [];
  for (const id of [REP_768, REP_512]) {
    const rows = registry.filter((row) => row.representation_id === id);
    try {
      if (rows.length !== 1) throw new Error(`REGISTRY_ROWS_${rows.length}`);
      representationRevisions[id] = proposeEg2RegistryRepresentationRevisionV1(rows[0]);
    } catch (error) {
      blockers.push(`REPRESENTATION_REVISION_UNAVAILABLE:${id}:${error.message}`);
    }
  }

  const rows = (await db.query(`select c.id::text id, c.source_ref, c.source_revision, c.workspace_revision,
      c.content_hash, e.content_hash eg2_content_hash, e.input_sha256, e.input_truncated,
      e.model_revision, (e.embedding_fp32 is not null) has_fp32
    from public.codebase_chunk_index c
    join public.codebase_chunk_eg2_embeddings e
      on e.source_id = c.id and e.representation_id = $1 and e.model_revision = $2
    where c.workspace_revision = $3`, [REP_768, MODEL_REVISION, WORKSPACE_REVISION])).rows;
  const expected = new Map(rows.map((row) => [row.id, row]));

  const source = {
    rows: rows.length,
    missingSourceRef: rows.filter((r) => !r.source_ref?.trim()).length,
    missingSourceRevision: rows.filter((r) => !r.source_revision).length,
    contentHashMismatch: rows.filter((r) => r.content_hash !== r.eg2_content_hash).length,
    missingInputSha256: rows.filter((r) => !r.input_sha256).length,
    truncatedOrUnknown: rows.filter((r) => r.input_truncated !== false).length,
    missingFp32: rows.filter((r) => !r.has_fp32).length,
  };

  const projectionRevision = `sha256:${sha(JSON.stringify({
    schema: 'atlas.eg2-turbo8-payload-projection.v1', recipe: eg2Turbo8Mrl512RecipeRevisionV1(),
    workspaceRevision: WORKSPACE_REVISION, modelRevision: MODEL_REVISION,
    pointIdsSha256: sha([...expected.keys()].sort().join('\n')),
  }))}`;

  const sampleIds = [...expected.keys()].sort().filter((_, i) => i % Math.ceil(expected.size / 200) === 0);
  const fp32 = new Map((await db.query(`select source_id::text id, embedding_fp32::text v
    from public.codebase_chunk_eg2_embeddings
    where source_id = any($1::uuid[]) and representation_id = $2 and model_revision = $3`,
    [sampleIds, REP_768, MODEL_REVISION])).rows.map((r) => [r.id, JSON.parse(r.v)]));

  const collections = [];
  for (const collection of COLLECTIONS) {
    const result = {
      collection: collection.name, points: 0, unknownIds: 0, missingIds: 0,
      sharedFieldMismatch: {}, sourceRefDiffersFromRelativePath: 0, fieldsToAdd: {}, fieldsToChange: {},
      vectorParity: null,
    };
    const seen = new Set();
    let offset = null;
    do {
      const page = await qdrant(collection.name, 'scroll', {
        limit: 5000, with_vector: false, offset: offset ?? undefined,
        with_payload: [...SHARED, ...TARGET, 'relative_path'],
      });
      for (const point of page.points) {
        result.points++;
        const row = expected.get(String(point.id));
        if (!row) { result.unknownIds++; continue; }
        seen.add(row.id);
        const payload = point.payload ?? {};
        for (const field of SHARED) {
          const truth = field === 'model_revision' ? MODEL_REVISION : row[field];
          if (payload[field] !== truth) result.sharedFieldMismatch[field] = (result.sharedFieldMismatch[field] ?? 0) + 1;
        }
        if (payload.relative_path !== row.source_ref) result.sourceRefDiffersFromRelativePath++;
        const wanted = {
          pg_id: row.id, source_ref: row.source_ref, workspace_id: WORKSPACE_ID,
          projection_revision: projectionRevision, representation_id: collection.rep,
          representation_revision: representationRevisions[collection.rep],
          projection_input_owner: EG2_TURBO8_FP32_INPUT_OWNER_V1,
          projection_input_precision: EG2_TURBO8_FP32_INPUT_PRECISION_V1,
          ...(collection.dims === 512 ? {
            mrl_transform_revision: MRL512_TRANSFORM_REVISION, mrl_parent_representation_id: REP_768,
          } : {}),
        };
        for (const [field, value] of Object.entries(wanted)) {
          if (value === undefined || payload[field] === value) continue;
          const bucket = payload[field] === undefined ? result.fieldsToAdd : result.fieldsToChange;
          bucket[field] = (bucket[field] ?? 0) + 1;
        }
      }
      offset = page.next_page_offset;
    } while (offset);
    if (collection.full) result.missingIds = expected.size - seen.size;

    // The FP32 provenance fields may only be written if stored vectors match PG18.
    const ids = sampleIds.filter((id) => seen.has(id));
    if (ids.length) {
      const points = await qdrant(collection.name, '', { ids, with_payload: false, with_vector: true });
      const scores = points.map((point) => {
        const vector = Array.isArray(point.vector) ? point.vector : point.vector?.content;
        const truth = fp32.get(String(point.id));
        return vector?.length === collection.dims && truth ? cosine(vector, truth.slice(0, collection.dims)) : NaN;
      });
      result.vectorParity = {
        sampled: scores.length, minCosine: Math.min(...scores),
        below0999: scores.filter((s) => !(s >= 0.999)).length,
      };
    }
    collections.push(result);
  }
  await db.query('ROLLBACK');

  for (const [key, value] of Object.entries(source)) {
    if (key !== 'rows' && value) blockers.push(`SOURCE_${key}:${value}`);
  }
  for (const c of collections) {
    if (c.unknownIds || c.missingIds) blockers.push(`POINT_ID_MISMATCH:${c.collection}`);
    if (Object.keys(c.sharedFieldMismatch).length) blockers.push(`SHARED_FIELD_MISMATCH:${c.collection}`);
    if (c.vectorParity?.below0999) blockers.push(`VECTOR_PARITY:${c.collection}`);
  }

  const receipt = {
    schema: 'atlas.eg2-turbo8-payload-field-plan.v1', generatedAt: new Date().toISOString(),
    writesPerformed: false, status: blockers.length ? 'BLOCKED' : 'DRY_RUN_CLEAN',
    workspaceId: WORKSPACE_ID, workspaceRevision: WORKSPACE_REVISION, modelRevision: MODEL_REVISION,
    proposedProjectionRevision: projectionRevision, proposedRepresentationRevisions: representationRevisions,
    source, collections, blockers,
  };
  writeFileSync(output, JSON.stringify(receipt, null, 2), { flag: 'wx' });
  console.log(JSON.stringify(receipt, null, 1));
} finally {
  await db.end();
}
