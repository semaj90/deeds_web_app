#!/usr/bin/env node
// EG2 revalidation actions 1+2 (from docs/reports/eg2-legacy-doc-reconciliation-v1.md): read-only parity between
// Postgres codebase_chunk_eg2_embeddings (truth) and the Qdrant projection atlas_codebase_eg2_mrl_v1.
//   1. collection config: named vectors eg2_768 (768, Cosine) and eg2_256 match the registry representation dims
//   2. per-id identity: every PG row has exactly one point (payload.chunk_id = source_id) with equal
//      representation_id, embedding_revision = model_revision, chunk_hash = content_hash, input_sha256
//   3. vector parity on a sample: cosine(PG embedding, Qdrant eg2_768) >= 0.999
// Postgres rows come from psql \copy files (no DB driver, no credentials here):
//   --pg-tsv <source_id, representation_id, model_revision, content_hash, input_sha256>
//   --pg-vec-tsv <source_id, embedding::text>  (optional sample)
// Writes only --out (a receipt). Qdrant calls are GET collection info and POST points/scroll (read-only).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const QDRANT = process.env.QDRANT_URL || 'http://127.0.0.1:6333';
const COLLECTION = 'atlas_codebase_eg2_mrl_v1';
export const COSINE_FLOOR = 0.999;

export function parsePgRows(tsv) {
  const rows = new Map();
  const dup = [];
  for (const line of tsv.split(/\r?\n/)) {
    if (!line) continue;
    const [sourceId, representationId, modelRevision, contentHash, inputSha256] = line.split('\t').map((v) => (v === '\\N' ? null : v));
    const key = `${sourceId}|${representationId}`;
    if (rows.has(key)) dup.push(key);
    rows.set(key, { sourceId, representationId, modelRevision, contentHash, inputSha256 });
  }
  return { rows, dup };
}

/** Compare PG rows to Qdrant payloads. Pure; returns counts plus up to 20 examples per failure kind. */
export function compareIdentity(pgRows, points, projectedReps) {
  const out = { pgRows: 0, pgRowsInProjectedReps: 0, qdrantPoints: points.length, matched: 0, missingInQdrant: 0, orphanInQdrant: 0, duplicatePoints: 0, fieldMismatch: {}, examples: {} };
  const ex = (k, v) => { (out.examples[k] ||= []).length < 20 && out.examples[k].push(v); };
  const byKey = new Map();
  for (const p of points) {
    const pl = p.payload || {};
    const key = `${pl.chunk_id}|${pl.representation_id}`;
    if (byKey.has(key)) { out.duplicatePoints++; ex('duplicatePoints', key); }
    byKey.set(key, { id: p.id, ...pl });
  }
  const fields = [['modelRevision', 'embedding_revision'], ['contentHash', 'chunk_hash'], ['inputSha256', 'input_sha256']];
  for (const [key, r] of pgRows) {
    out.pgRows++;
    if (!projectedReps.has(r.representationId)) continue;
    out.pgRowsInProjectedReps++;
    const q = byKey.get(key);
    if (!q) { out.missingInQdrant++; ex('missingInQdrant', key); continue; }
    byKey.delete(key);
    let ok = true;
    for (const [pgF, qF] of fields) {
      if ((r[pgF] ?? null) !== (q[qF] ?? null)) {
        ok = false;
        out.fieldMismatch[pgF] = (out.fieldMismatch[pgF] || 0) + 1;
        ex(`mismatch_${pgF}`, { key, pg: r[pgF], qdrant: q[qF] });
      }
    }
    if (ok) out.matched++;
  }
  out.orphanInQdrant = byKey.size;
  for (const k of [...byKey.keys()].slice(0, 20)) ex('orphanInQdrant', k);
  return out;
}

export function cosine(a, b) {
  let d = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return d / Math.sqrt(na * nb);
}

async function qdrant(pathname, body) {
  const res = await fetch(`${QDRANT}${pathname}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  if (!res.ok) throw new Error(`QDRANT_${res.status}:${pathname}`);
  return (await res.json()).result;
}

async function scrollAll() {
  const points = [];
  let offset = null;
  do {
    const r = await qdrant(`/collections/${COLLECTION}/points/scroll`, { limit: 5000, offset, with_vector: false, with_payload: ['chunk_id', 'representation_id', 'embedding_revision', 'chunk_hash', 'input_sha256'] });
    points.push(...r.points);
    offset = r.next_page_offset;
  } while (offset);
  return points;
}

async function vectorSample(vecTsv, byChunk) {
  const lines = readFileSync(vecTsv, 'utf8').split(/\r?\n/).filter(Boolean);
  const ids = [];
  const pg = new Map();
  for (const line of lines) {
    const [sourceId, text] = line.split('\t');
    const pid = byChunk.get(sourceId);
    if (!pid) continue;
    pg.set(pid, JSON.parse(text));
    ids.push(pid);
  }
  const got = await qdrant(`/collections/${COLLECTION}/points`, { ids, with_vector: ['eg2_768'], with_payload: false });
  const cos = got.map((p) => cosine(pg.get(p.id), p.vector.eg2_768));
  return { sampled: lines.length, compared: cos.length, minCosine: Math.min(...cos), belowFloor: cos.filter((c) => c < COSINE_FLOOR).length, floor: COSINE_FLOOR };
}

async function main() {
  const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null; };
  const pgTsv = arg('--pg-tsv');
  const out = arg('--out');
  if (!pgTsv || !out) { console.error('usage: --pg-tsv <file> [--pg-vec-tsv <file>] --out <receipt.json>'); process.exit(2); }
  const info = await qdrant(`/collections/${COLLECTION}`);
  const vectors = info.config.params.vectors;
  const config = {
    eg2_768: vectors.eg2_768?.size === 768 && vectors.eg2_768?.distance === 'Cosine',
    eg2_256: vectors.eg2_256?.size === 256 && vectors.eg2_256?.distance === 'Cosine',
    pointsCount: info.points_count,
  };
  const { rows, dup } = parsePgRows(readFileSync(pgTsv, 'utf8'));
  const points = await scrollAll();
  const projectedReps = new Set(points.map((p) => p.payload?.representation_id));
  const identity = compareIdentity(rows, points, projectedReps);
  const byChunk = new Map(points.map((p) => [p.payload.chunk_id, p.id]));
  const vectorParity = arg('--pg-vec-tsv') && existsSync(arg('--pg-vec-tsv')) ? await vectorSample(arg('--pg-vec-tsv'), byChunk) : null;
  const pass = config.eg2_768 && config.eg2_256 && dup.length === 0 && identity.missingInQdrant === 0 && identity.orphanInQdrant === 0
    && identity.duplicatePoints === 0 && Object.keys(identity.fieldMismatch).length === 0 && (!vectorParity || vectorParity.belowFloor === 0);
  const receipt = {
    schema: 'atlas.eg2-qdrant-projection-parity.v1', collection: COLLECTION, generatedAt: new Date().toISOString(),
    canonicalAuthority: false, writesPerformed: false, verdict: pass ? 'PARITY_PASS' : 'PARITY_FAIL',
    projectedRepresentations: [...projectedReps], unprojectedPgRepresentations: [...new Set([...rows.values()].map((r) => r.representationId))].filter((r) => !projectedReps.has(r)),
    config, pgDuplicateKeys: dup.length, identity, vectorParity,
  };
  writeFileSync(out, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ verdict: receipt.verdict, config, identity: { ...identity, examples: undefined }, vectorParity, unprojected: receipt.unprojectedPgRepresentations }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => { console.error(e); process.exit(1); });
