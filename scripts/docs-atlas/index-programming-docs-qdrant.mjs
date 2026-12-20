#!/usr/bin/env node
import 'dotenv/config';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { loadRepoEnv, resolveDatabaseUrl, REPO_ROOT } from '../atlas/connection-config.mjs';

const args = process.argv.slice(2);
const SOURCE = args.find(a => a.startsWith('--source='))?.split('=')[1];
const WRITE = args.includes('--write');
const RUN_ID = args.find(a => a.startsWith('--runId='))?.split('=')[1];

const CHUNK_DIR = resolve(process.cwd(), 'data/external-docs/chunks');
const QDRANT_URL = process.env.QDRANT_URL ?? 'http://localhost:6333';

// Validate a 768D vector: finite values, correct length, nonzero norm. Never accept a placeholder.
function assertValidVector(vector) {
  if (!Array.isArray(vector) || vector.length !== 768) throw new Error(`EMBEDDING_DIMENSION_MISMATCH:${vector?.length}`);
  let norm = 0;
  for (const v of vector) {
    if (!Number.isFinite(v)) throw new Error('EMBEDDING_NON_FINITE_VALUE');
    norm += v * v;
  }
  if (!(norm > 0)) throw new Error('EMBEDDING_ZERO_NORM');
  return vector;
}

// Get 768d embedding from local Ollama. Fails closed: no zero-vector fallback.
async function getEmbedding(text, model = 'embeddinggemma:latest') {
  const OLLAMA_URL = process.env.OLLAMA_BASE_URL || 'http://localhost:11434';
  const errors = [];
  try {
    const res = await fetch(`${OLLAMA_URL}/api/embeddings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, prompt: text }),
      signal: AbortSignal.timeout(2000)
    });
    if (res.ok) {
      const data = await res.json();
      if (data.embedding) return assertValidVector(data.embedding);
    } else errors.push(`/api/embeddings HTTP ${res.status}`);
  } catch (e) {
    errors.push(`/api/embeddings ${e.message}`);
  }

  try {
    const res = await fetch(`${OLLAMA_URL}/api/embed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, input: text }),
      signal: AbortSignal.timeout(2000)
    });
    if (res.ok) {
      const data = await res.json();
      if (data.embeddings && data.embeddings[0]) return assertValidVector(data.embeddings[0]);
      if (data.embedding) return assertValidVector(data.embedding);
    } else errors.push(`/api/embed HTTP ${res.status}`);
  } catch (e) {
    errors.push(`/api/embed ${e.message}`);
  }

  throw new Error(`EMBEDDING_UNAVAILABLE: ${errors.join('; ')}`);
}

// Frozen v5 namespace for docs point IDs (proposal, not yet migrated). Changing it changes every ID.
export const DOCS_POINT_NAMESPACE_V1 = '5b7a0f3e-8c1d-5e2a-9f64-2d0c7e4b1a93';
export const DOCS_POINT_NAME_VERSION = 'atlas.docs.point.v1';

// UUIDv5 (RFC 9562) over length-framed identity fields. Deterministic: re-running an upsert
// replaces the same point. A lookup key only; it never authorizes an upsert.
export function documentPointIdV5(identity, namespace = DOCS_POINT_NAMESPACE_V1) {
  const fields = ['packetKey', 'chunkId', 'sourceRevision', 'representationRevision', 'embeddingModelRevision'];
  if (fields.some((k) => typeof identity?.[k] !== 'string' || !identity[k].trim())) {
    throw new Error('PROJECTION_IDENTITY_INCOMPLETE');
  }
  const framed = [DOCS_POINT_NAME_VERSION, ...fields.map((k) => identity[k])]
    .map((v) => `${Buffer.byteLength(v, 'utf8')}:${v}`).join('|');
  const nsBytes = Buffer.from(namespace.replace(/-/g, ''), 'hex');
  const bytes = crypto.createHash('sha1').update(nsBytes).update(framed, 'utf8').digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50; // version 5
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant
  const h = bytes.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// Legacy point ID (unchanged). Existing Qdrant points use this scheme; switching it without a
// controlled migration would create duplicate points. The V2 ID scheme needs an approved migration.
export function deterministicPointId(key) {
  const hash = crypto.createHash('md5').update(key).digest();
  return hash.readUInt32BE(0) % 2147483648;
}

export function frozenDocProjectionStatusV1({ write, selectedCount, verifiedCount, pendingCount, readbackCount }) {
  if (![selectedCount, verifiedCount, pendingCount, readbackCount].every(n => Number.isSafeInteger(n) && n >= 0)
    || selectedCount !== verifiedCount + pendingCount || readbackCount > pendingCount) {
    throw new Error('FROZEN_DOC_PROJECTION_COUNTS_INVALID');
  }
  if (!selectedCount) return 'EMPTY_COHORT';
  if (!pendingCount) return 'EXISTING_PROJECTION_READBACK_VERIFIED';
  if (!write) return 'DRY_RUN_READY_FOR_CANARY';
  if (readbackCount !== pendingCount) throw new Error('DOCS_PROJECTION_READBACK_INCOMPLETE');
  return 'PROJECTION_READBACK_VERIFIED';
}

const sha256 = (value) => crypto.createHash('sha256').update(value, 'utf8').digest('hex');
function canonicalEncodeEvidenceValue(value) {
  if (value === null) return 'n;';
  if (typeof value === 'string') {
    const normalized = value.normalize('NFC');
    return `s${Buffer.byteLength(normalized, 'utf8')}:${normalized};`;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    const normalized = Object.is(value, -0) ? 0 : value;
    const bytes = Buffer.allocUnsafe(8);
    bytes.writeDoubleBE(normalized, 0);
    return `f${bytes.toString('hex')};`;
  }
  if (typeof value === 'boolean') return value ? 'b1;' : 'b0;';
  if (Array.isArray(value)) return `a${value.length}[${value.map(canonicalEncodeEvidenceValue).join('')}]`;
  if (typeof value === 'object') {
    const entries = Object.entries(value).map(([key, item]) => [key.normalize('NFC'), item]);
    entries.sort(([left], [right]) => left.localeCompare(right, 'en'));
    return `o${entries.length}{${entries.map(([key, item]) => `k${Buffer.byteLength(key, 'utf8')}:${key};${canonicalEncodeEvidenceValue(item)}`).join('')}}`;
  }
  throw new Error('CANONICAL_EVIDENCE_VALUE_UNSUPPORTED');
}

export function computeExternalDocChunkEvidenceRevision(row) {
  const identity = {
    schema: 'atlas.external-doc-chunk-evidence.v1',
    pageEvidenceRevision: row.page_evidence_revision,
    ordinal: Number(row.ordinal),
    startByte: Number(row.start_byte),
    endByte: Number(row.end_byte),
    chunkChecksum: row.chunk_checksum,
  };
  return `sha256:${sha256(canonicalEncodeEvidenceValue(identity))}`;
}

const FROZEN_DOC_MANIFEST = resolve(REPO_ROOT, 'docs/reports/semantic-doc-01-embedding-cohort-manifest-v1.json');
const DOCS_COLLECTION = 'external_programming_docs_768';

/** Verify the exact old manifest cohort without admitting rows added afterward. */
export function verifyFrozenDocRows(rows, manifest) {
  if (!Array.isArray(rows) || !manifest || !Number.isSafeInteger(manifest.chunkCount)) {
    throw new Error('FROZEN_DOC_COHORT_INPUT_INVALID');
  }
  const ordered = [...rows].sort((a, b) => {
    const left = String(a.evidence_revision);
    const right = String(b.evidence_revision);
    return left < right ? -1 : left > right ? 1 : 0;
  });
  if (ordered.length !== manifest.chunkCount || ordered.some((row) => typeof row.embedding_text !== 'string')) {
    throw new Error('FROZEN_DOC_COHORT_ROW_COUNT_OR_VECTOR_MISMATCH');
  }
  const cohortHash = crypto.createHash('sha256');
  for (const row of ordered) cohortHash.update(`${row.evidence_revision}\n${row.embedding_text}\n`, 'utf8');
  const cohortChecksum = cohortHash.digest('hex');
  const sourceCorpusChecksum = sha256(ordered.map((row) => row.evidence_revision).join('\n'));
  if (cohortChecksum !== manifest.cohortChecksum || sourceCorpusChecksum !== manifest.sourceCorpusChecksum) {
    throw new Error('FROZEN_DOC_COHORT_CHECKSUM_MISMATCH');
  }
  return { rows: ordered, cohortChecksum, sourceCorpusChecksum, representationRevision: manifest.representationRevision };
}

/** Build one exact-vector projection point from a canonical PG18 external-doc row. */
export function buildFrozenDocPoint(row, manifest) {
  if (!row || !manifest) throw new Error('FROZEN_DOC_ROW_INPUT_INVALID');
  const invalidFields = [];
  if (typeof row.chunk_id !== 'string' || !row.chunk_id) invalidFields.push('chunk_id');
  if (typeof row.evidence_revision !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(row.evidence_revision)) invalidFields.push('evidence_revision');
  if (typeof row.page_id !== 'string' || !row.page_id) invalidFields.push('page_id');
  if (typeof row.page_evidence_revision !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(row.page_evidence_revision)) invalidFields.push('page_evidence_revision');
  if (typeof row.url !== 'string' || !/^https?:\/\//i.test(row.url)) invalidFields.push('url');
  if (!['OFFICIAL', 'COMMUNITY', 'THIRD_PARTY'].includes(row.source_authority)) invalidFields.push('source_authority');
  if (typeof row.content_hash !== 'string' || !/^[a-f0-9]{64}$/.test(row.content_hash)) invalidFields.push('content_hash');
  if (typeof row.text !== 'string' || !row.text) invalidFields.push('text');
  if (typeof row.chunk_checksum !== 'string' || !/^[a-f0-9]{64}$/.test(row.chunk_checksum)) invalidFields.push('chunk_checksum');
  if (!Number.isSafeInteger(row.start_byte) || !Number.isSafeInteger(row.end_byte)) invalidFields.push('byte_span');
  if (invalidFields.length) throw new Error(`FROZEN_DOC_ROW_IDENTITY_OR_SPAN_INVALID:${invalidFields.join(',')}`);
  const textChecksum = sha256(row.text);
  if (textChecksum !== row.chunk_checksum) throw new Error(`FROZEN_DOC_CHUNK_CHECKSUM_MISMATCH:${row.chunk_id}`);
  if (Number(row.end_byte) <= Number(row.start_byte)
    || Number(row.end_byte) - Number(row.start_byte) !== Buffer.byteLength(row.text, 'utf8')) {
    throw new Error(`FROZEN_DOC_BYTE_SPAN_INVALID:${row.chunk_id}`);
  }
  if (!Number.isSafeInteger(Number(row.ordinal)) || Number(row.ordinal) < 0
    || computeExternalDocChunkEvidenceRevision(row) !== row.evidence_revision) {
    throw new Error(`FROZEN_DOC_EVIDENCE_REVISION_MISMATCH:${row.chunk_id}`);
  }
  let vector;
  try { vector = JSON.parse(row.embedding_text); } catch { throw new Error(`FROZEN_DOC_VECTOR_PARSE_FAILED:${row.chunk_id}`); }
  assertValidVector(vector);
  const pointId = deterministicPointId(row.chunk_id);
  return {
    id: pointId,
    vector,
    payload: {
      chunk_id: row.chunk_id,
      source_id: row.page_id,
      source_revision: row.page_evidence_revision,
      document_evidence_revision: row.page_evidence_revision,
      chunk_evidence_revision: row.evidence_revision,
      evidence_revision: row.evidence_revision,
      representation_id: manifest.representation,
      representation_revision: manifest.representationRevision,
      embedding_model_revision: manifest.model,
      embedding_executor: manifest.executor,
      semantic_dimension: 768,
      semantic_lane: 'external_docs',
      qdrant_point_id: String(pointId),
      qdrant_point_id_is_canonical: false,
      canonical_authority: false,
      provider: row.provider,
      source_authority: row.source_authority,
      product: row.product,
      product_version: row.product_version,
      architecture: row.architecture,
      language: row.language,
      source_url: row.url,
      document_checksum: row.content_hash,
      chunk_checksum: textChecksum,
      ordinal: Number(row.ordinal),
      heading_path: row.heading_path ?? [],
      section_anchor: row.section_anchor ?? null,
      start_byte: Number(row.start_byte),
      end_byte: Number(row.end_byte),
      start_char: Number(row.start_char),
      end_char: Number(row.end_char),
      domain_class: row.domain_class,
      ontology_classes: row.ontology_classes ?? [],
      domain_tags: row.domain_tags ?? [],
      symbols: row.symbols ?? [],
      api_signatures: row.api_signatures ?? [],
      concept_ids: row.concept_ids ?? [],
      text: row.text,
    },
  };
}

function vectorFromPoint(point) {
  const value = point?.vector;
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object' && Array.isArray(value.content)) return value.content;
  return null;
}

function assertVectorParity(expected, actual, pointId) {
  const vector = vectorFromPoint(actual);
  if (!Array.isArray(vector) || vector.length !== expected.vector.length) throw new Error(`QDRANT_VECTOR_READBACK_INVALID:${pointId}`);
  let maxAbsDelta = 0;
  for (let i = 0; i < vector.length; i += 1) {
    const delta = Math.abs(Number(vector[i]) - expected.vector[i]);
    if (!Number.isFinite(delta)) throw new Error(`QDRANT_VECTOR_READBACK_NONFINITE:${pointId}`);
    maxAbsDelta = Math.max(maxAbsDelta, delta);
  }
  if (maxAbsDelta > 1e-6) throw new Error(`QDRANT_VECTOR_READBACK_MISMATCH:${pointId}:${maxAbsDelta}`);
  return maxAbsDelta;
}

function assertPointPayloadIdentity(expected, actual, pointId) {
  const fields = [
    'chunk_id', 'source_id', 'source_revision', 'document_evidence_revision',
    'chunk_evidence_revision', 'evidence_revision', 'representation_id',
    'representation_revision', 'embedding_model_revision', 'semantic_dimension',
    'semantic_lane', 'source_authority', 'source_url', 'document_checksum',
    'chunk_checksum', 'ordinal', 'start_byte', 'end_byte', 'canonical_authority',
  ];
  for (const field of fields) {
    if (actual?.payload?.[field] !== expected.payload[field]) {
      throw new Error(`DOCS_POINT_PAYLOAD_IDENTITY_MISMATCH:${pointId}:${field}`);
    }
  }
}

async function qdrantJson(url, init = {}) {
  const env = loadRepoEnv(process.env);
  const response = await fetch(url, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(env.QDRANT_API_KEY ? { 'api-key': env.QDRANT_API_KEY } : {}),
      ...(init.headers ?? {}),
    },
    signal: init.signal ?? AbortSignal.timeout(15_000),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`QDRANT_HTTP_${response.status}:${JSON.stringify(body).slice(0, 240)}`);
  return body;
}

async function projectFrozenPgDocCohort() {
  const env = loadRepoEnv(process.env);
  const qdrantBase = String(env.QDRANT_URL ?? QDRANT_URL).replace(/\/$/, '');
  const limitArg = args.find((arg) => arg.startsWith('--limit='))?.slice('--limit='.length);
  const limit = limitArg === undefined ? 1 : Number(limitArg);
  const reportArg = args.find((arg) => arg.startsWith('--report='))?.slice('--report='.length);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 852) throw new Error('FROZEN_DOC_LIMIT_MUST_BE_1_TO_852');
  if (args.includes('--source=')) throw new Error('SOURCE_FILTER_NOT_ALLOWED_FOR_FROZEN_PG_COHORT');
  const manifest = JSON.parse(await readFile(FROZEN_DOC_MANIFEST, 'utf8'));
  if (manifest?.schema !== 'atlas.semantic-doc-embedding-cohort-manifest.v1'
    || manifest.representation !== 'semantic_768'
    || manifest.dimension !== 768
    || manifest.rowLocalProvenance !== false
    || !manifest.generatedAt) throw new Error('FROZEN_DOC_MANIFEST_CONTRACT_INVALID');

  const require = createRequire(join(REPO_ROOT, 'sveltekit-frontend', 'package.json'));
  const { Pool } = require('pg');
  const pool = new Pool({ connectionString: resolveDatabaseUrl(env), max: 1, statement_timeout: 20_000 });
  let rows;
  let currentRowsAfterFreeze = 0;
  try {
    const client = await pool.connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const result = await client.query(`
        SELECT c.chunk_id, c.evidence_revision, c.ordinal, c.heading_path, c.section_anchor,
               c.start_char, c.end_char, c.start_byte, c.end_byte, c.text, c.domain_class,
               c.ontology_classes, c.domain_tags, c.symbols, c.api_signatures, c.concept_ids,
               c.chunk_checksum, c.content_embedding::text AS embedding_text,
               p.id::text AS page_id, p.evidence_revision AS page_evidence_revision,
               p.source_authority,
               p.content_hash, p.provider, p.product, p.product_version, p.architecture,
               p.language, p.url
          FROM public.atlas_external_doc_chunks c
          JOIN public.atlas_external_doc_pages p ON p.id = c.page_id
         WHERE c.created_at <= $1::timestamptz
         ORDER BY c.evidence_revision
      `, [manifest.generatedAt]);
      rows = result.rows;
      const excludedResult = await client.query(`
        SELECT count(*)::int AS count
          FROM public.atlas_external_doc_chunks
         WHERE created_at > $1::timestamptz
      `, [manifest.generatedAt]);
      currentRowsAfterFreeze = Number(excludedResult.rows[0]?.count ?? 0);
      await client.query('ROLLBACK');
    } finally { client.release(); }
  } finally { await pool.end(); }

  const verified = verifyFrozenDocRows(rows, manifest);
  const points = verified.rows.map((row) => buildFrozenDocPoint(row, manifest));
  const pointIds = points.map((point) => String(point.id));
  if (new Set(pointIds).size !== pointIds.length) throw new Error('FROZEN_DOC_QDRANT_POINT_ID_COLLISION');

  const collectionUrl = `${qdrantBase}/collections/${DOCS_COLLECTION}`;
  const collectionResponse = await fetch(collectionUrl, {
    headers: env.QDRANT_API_KEY ? { 'api-key': env.QDRANT_API_KEY } : {},
    signal: AbortSignal.timeout(5_000),
  });
  if (!collectionResponse.ok) throw new Error(`DOCS_COLLECTION_NOT_READY:${collectionResponse.status}`);
  const collection = (await collectionResponse.json())?.result;
  if (collection?.config?.params?.vectors?.size !== 768 || collection?.config?.params?.vectors?.distance !== 'Cosine') {
    throw new Error('DOCS_COLLECTION_VECTOR_CONTRACT_MISMATCH');
  }
  if (collection?.config?.quantization_config?.scalar?.type !== 'int8') throw new Error('DOCS_COLLECTION_INT8_QUANTIZATION_REQUIRED');

  const existing = new Map();
  let offset = null;
  while (true) {
    const page = await qdrantJson(`${collectionUrl}/points/scroll`, {
      method: 'POST',
      body: JSON.stringify({ limit: 256, offset, with_payload: true, with_vector: false }),
    });
    const found = page?.result?.points ?? [];
    for (const item of found) {
      const key = String(item.id);
      const expected = points.find((point) => String(point.id) === key);
      if (!expected || item.payload?.chunk_id !== expected.payload.chunk_id
        || item.payload?.source_id !== expected.payload.source_id
        || item.payload?.source_revision !== expected.payload.source_revision
        || item.payload?.evidence_revision !== expected.payload.evidence_revision
        || item.payload?.representation_revision !== manifest.representationRevision) {
        throw new Error(`DOCS_COLLECTION_FOREIGN_OR_MISMATCHED_POINT:${key}`);
      }
      existing.set(key, item);
    }
    offset = page?.result?.next_page_offset ?? null;
    if (offset === null || found.length === 0) break;
  }

  const selected = points.slice(0, limit);
  const writeCandidates = [];
  const verifiedExisting = [];
  for (const point of selected) {
    const key = String(point.id);
    if (!existing.has(key)) {
      writeCandidates.push(point);
      continue;
    }
    const readback = await qdrantJson(`${collectionUrl}/points/${encodeURIComponent(key)}?with_payload=true&with_vector=true`);
    const stored = readback?.result;
    if (stored?.payload?.chunk_id !== point.payload.chunk_id
      || stored?.payload?.evidence_revision !== point.payload.evidence_revision
      || stored?.payload?.representation_revision !== manifest.representationRevision) {
      throw new Error(`DOCS_POINT_IDENTITY_READBACK_MISMATCH:${key}`);
    }
    if (stored?.payload?.source_authority === undefined || stored?.payload?.source_authority === null) {
      writeCandidates.push(point);
      continue;
    }
    assertPointPayloadIdentity(point, stored, key);
    verifiedExisting.push({ pointId: key, maxAbsVectorDelta: assertVectorParity(point, stored, key) });
  }

  if (WRITE && writeCandidates.length) {
    for (let start = 0; start < writeCandidates.length; start += 128) {
      const batch = writeCandidates.slice(start, start + 128);
      const response = await qdrantJson(`${collectionUrl}/points?wait=true`, {
        method: 'PUT',
        body: JSON.stringify({ points: batch }),
      });
      if (response?.status !== 'ok') throw new Error(`DOCS_QDRANT_UPSERT_NOT_ACKNOWLEDGED:${start}`);
    }
  }

  const readbacks = [];
  if (WRITE) {
    for (const point of writeCandidates) {
      const key = String(point.id);
      const readback = await qdrantJson(`${collectionUrl}/points/${encodeURIComponent(key)}?with_payload=true&with_vector=true`);
      const stored = readback?.result;
      if (stored?.payload?.chunk_id !== point.payload.chunk_id
        || stored?.payload?.evidence_revision !== point.payload.evidence_revision
        || stored?.payload?.representation_revision !== manifest.representationRevision
        || stored?.payload?.chunk_checksum !== point.payload.chunk_checksum) {
        throw new Error(`DOCS_POINT_READBACK_IDENTITY_MISMATCH:${key}`);
      }
      assertPointPayloadIdentity(point, stored, key);
      readbacks.push({ pointId: key, maxAbsVectorDelta: assertVectorParity(point, stored, key) });
    }
  }

  const receipt = {
    schema: 'atlas.external-doc-frozen-pg-vector-projection-receipt.v1',
    status: frozenDocProjectionStatusV1({ write: WRITE, selectedCount: selected.length,
      verifiedCount: verifiedExisting.length, pendingCount: writeCandidates.length, readbackCount: readbacks.length }),
    generatedAt: new Date().toISOString(),
    collection: DOCS_COLLECTION,
    collectionPointsBefore: collection.points_count,
    frozenRepresentation: manifest.representationRevision,
    frozenCohort: {
      rows: verified.rows.length,
      sourceCorpusChecksum: verified.sourceCorpusChecksum,
      cohortChecksum: verified.cohortChecksum,
    },
    sourceAuthorityCounts: verified.rows.reduce((counts, row) => {
      counts[row.source_authority] = (counts[row.source_authority] ?? 0) + 1;
      return counts;
    }, {}),
    currentCorpusRowsExcludedAfterFreeze: currentRowsAfterFreeze,
    selectedRows: selected.length,
    writesPerformed: WRITE ? writeCandidates.length : 0,
    writeBatchCount: WRITE ? Math.ceil(writeCandidates.length / 128) : 0,
    qdrantReadbackCount: readbacks.length,
    existingPointsVerified: verifiedExisting.length,
    pendingProjectionCount: writeCandidates.length,
    maxAbsVectorDelta: Math.max(0, ...[...verifiedExisting, ...readbacks].map((item) => item.maxAbsVectorDelta)),
    canonicalAuthority: false,
    inferencePerformed: false,
    postgresWritesPerformed: false,
    qdrantQuantization: 'scalar-int8',
    pointIdScheme: 'legacy-md5-chunk-id-v1-preserved',
  };
  if (reportArg) {
    const reportPath = resolve(process.cwd(), reportArg);
    await mkdir(resolve(reportPath, '..'), { recursive: true });
    await writeFile(reportPath, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
    receipt.reportPath = reportArg;
  }
  console.log(JSON.stringify(receipt, null, 2));
  if (WRITE && (readbacks.length + verifiedExisting.length !== selected.length)) {
    throw new Error('DOCS_PROJECTION_READBACK_INCOMPLETE');
  }
}

async function index() {
  if (!existsSync(CHUNK_DIR)) return;
  const files = await readdir(CHUNK_DIR);

  for (const file of files) {
    if (SOURCE && file !== `${SOURCE}.jsonl`) continue;
    if (file.endsWith('.jsonl')) {
      const content = await readFile(join(CHUNK_DIR, file), 'utf8');
      const chunks = content.split('\n').filter(Boolean).map(JSON.parse);

      console.log(`[qdrant] Indexing ${chunks.length} chunks from ${file}... (RunID: ${RUN_ID || 'none'})`);
      
      if (!WRITE) {
        console.log(`[dry-run] Would upsert ${chunks.length} points to external_programming_docs_768`);
        continue;
      }

      for (const chunk of chunks) {
        const pointId = deterministicPointId(chunk.chunkId);
        let vector;
        try {
          vector = await getEmbedding(chunk.text);
        } catch (err) {
          // Fail closed: a chunk without a valid embedding is never written.
          failures += 1;
          console.error(`  ❌ ${chunk.chunkId} skipped: ${err.message}`);
          continue;
        }

        const res = await fetch(`${QDRANT_URL}/collections/external_programming_docs_768/points`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            points: [{
              id: pointId,
              vector: vector,
              payload: { ...chunk, runId: RUN_ID }
            }]
          })
        });

        if (res.ok) console.log(`  ✅ ${chunk.chunkId} indexed.`);
        else {
          failures += 1;
          console.error(`  ❌ ${chunk.chunkId} failed: ${await res.text()}`);
        }
      }
    }
  }
  if (failures > 0) {
    console.error(`[qdrant] ${failures} chunk(s) not indexed; exiting non-zero.`);
    process.exitCode = 1;
  }
}

let failures = 0;
export { assertValidVector };
// Note: the V2 safety helper (Downloads/atlas-docs-indexer-safety-v2) is not wired here.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (WRITE && !args.includes('--project-frozen-pg-cohort')) {
    console.error('LEGACY_OLLAMA_PROJECTION_WRITE_DISABLED: use the qualified frozen PostgreSQL cohort path');
    process.exitCode = 1;
  } else {
    (args.includes('--project-frozen-pg-cohort') ? projectFrozenPgDocCohort() : index()).catch((err) => {
      console.error(err);
      process.exitCode = 1;
    });
  }
}
