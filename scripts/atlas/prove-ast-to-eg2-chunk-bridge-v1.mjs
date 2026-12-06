#!/usr/bin/env node
/**
 * Read-only proof for AST/declaration-to-PG18-EG2 chunk bridge (Section 14).
 * Joins local readCodeRecommendationV1 AST/scope hits against PG18
 * codebase_chunk_index (line_start..line_end + file_content_hash) and
 * codebase_chunk_eg2_embeddings (representation_id, model_revision, input_sha256).
 *
 * Strictly PROPOSAL_ONLY, canonicalAuthority: false, writesPerformed: false.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { resolveCanonicalSourceRefV1 } from './lib/canonical-source-ref-resolver-v1.mjs';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DB_URL = resolveDatabaseUrl(loadRepoEnv(process.env));

async function main() {
  const batchDir = path.join(ROOT, '.tmp/atlas/openspec-okf-proposal-batches-p1-20261204');
  const files = (await fs.readdir(batchDir))
    .filter((f) => f.startsWith('batch-') && f.endsWith('-recommendations.json'))
    .sort();

  const recsByPath = new Map();
  let totalModuleRecs = 0;
  for (const f of files) {
    const j = JSON.parse(await fs.readFile(path.join(batchDir, f), 'utf8'));
    for (const p of j.proposals ?? []) {
      for (const r of p.moduleRecommendations ?? []) {
        totalModuleRecs += 1;
        if (!r.sourceRef) continue;
        const arr = recsByPath.get(r.sourceRef) ?? [];
        arr.push(r);
        recsByPath.set(r.sourceRef, arr);
      }
    }
  }

  const allPaths = [...recsByPath.keys()];
  const client = new pg.Client({ connectionString: DB_URL });
  await client.connect();

  let chunkRows = [];
  let eg2PathRows = [];
  let bindingRows = [];
  try {
    const chunkRes = await client.query(
      `SELECT relative_path, chunk_id, symbol, kind, line_start, line_end, file_content_hash, source_revision, representation_revision
       FROM codebase_chunk_index
       WHERE relative_path = ANY($1::text[])`,
      [allPaths],
    );
    chunkRows = chunkRes.rows;

    const eg2Res = await client.query(
      `SELECT relative_path, source_id, content_hash, representation_id, model_revision, input_sha256
       FROM codebase_chunk_eg2_embeddings
       WHERE relative_path = ANY($1::text[])`,
      [allPaths],
    );
    eg2PathRows = eg2Res.rows;

    const locators = allPaths.map((p) => `workspace:${p}`).concat(allPaths);
    const bindRes = await client.query(
      `SELECT repo_id, workspace_revision, canonical_source_ref, source_revision, content_digest, binding_checksum
       FROM atlas_workspace_source_bindings
       WHERE canonical_source_ref = ANY($1::text[])`,
      [locators],
    );
    bindingRows = bindRes.rows;
  } finally {
    await client.end();
  }

  const bindingsByRef = new Map();
  for (const b of bindingRows) {
    const arr = bindingsByRef.get(b.canonical_source_ref) ?? [];
    arr.push(b);
    bindingsByRef.set(b.canonical_source_ref, arr);
  }
  const sourceRefStatusCounts = {};
  for (const relPath of allPaths) {
    const resolved = await resolveCanonicalSourceRefV1(
      ROOT,
      relPath,
      async (loc, rel) => (bindingsByRef.get(loc) ?? []).concat(bindingsByRef.get(rel) ?? []),
    );
    sourceRefStatusCounts[resolved.status] = (sourceRefStatusCounts[resolved.status] ?? 0) + 1;
  }

  const chunksByPath = new Map();
  for (const c of chunkRows) {
    const arr = chunksByPath.get(c.relative_path) ?? [];
    arr.push(c);
    chunksByPath.set(c.relative_path, arr);
  }

  const eg2ByPath = new Map();
  for (const e of eg2PathRows) {
    const arr = eg2ByPath.get(e.relative_path) ?? [];
    arr.push(e);
    eg2ByPath.set(e.relative_path, arr);
  }

  let hashMatchedLineJoins = 0;
  let hashMatchedWithCompatibleEg2 = 0;
  let staleHashLineOverlaps = 0;
  let noLineOverlap = 0;
  let noPg18ChunkForPath = 0;
  let eg2JoinedPaths = 0;
  const pathDispositions = {
    UNCHANGED_QUALIFIED: 0,
    SOURCE_CONTENT_CHANGED: 0,
    LINE_RANGE_CHANGED: 0,
    MISSING_EG2_REPRESENTATION: 0,
    MISSING_CANONICAL_SOURCE: 0,
  };
  const sampleMatchedJoins = [];
  const sampleStaleOverlaps = [];

  for (const [relPath, recs] of recsByPath.entries()) {
    const pgChunks = chunksByPath.get(relPath) ?? [];
    const pgEg2 = eg2ByPath.get(relPath) ?? [];
    if (pgEg2.length > 0) eg2JoinedPaths += 1;

    const rawFileSha = String(recs[0]?.fileSha256 ?? '').replace(/^sha256:/, '');
    const hasCurrentChunkHash = pgChunks.some((c) => String(c.file_content_hash ?? '').replace(/^sha256:/, '') === rawFileSha);
    const hasCurrentEg2Hash = pgEg2.some((e) => String(e.content_hash ?? '').replace(/^sha256:/, '') === rawFileSha);
    if (pgChunks.length === 0) {
      pathDispositions.MISSING_CANONICAL_SOURCE += 1;
    } else if (!hasCurrentChunkHash) {
      pathDispositions.SOURCE_CONTENT_CHANGED += 1;
    } else if (!hasCurrentEg2Hash) {
      pathDispositions.MISSING_EG2_REPRESENTATION += 1;
    } else {
      pathDispositions.UNCHANGED_QUALIFIED += 1;
    }

    for (const r of recs) {
      if (pgChunks.length === 0) {
        noPg18ChunkForPath += 1;
        continue;
      }
      const lineNum = r.lineNumber;
      const declLine = r.symbolRef?.declarationLine ?? lineNum;
      const overlapping = pgChunks.filter((c) => {
        if (c.line_start == null || c.line_end == null) return false;
        return (lineNum >= c.line_start && lineNum <= c.line_end) || (declLine >= c.line_start && declLine <= c.line_end);
      });
      if (overlapping.length === 0) {
        noLineOverlap += 1;
        continue;
      }
      const recSha = String(r.fileSha256 ?? '').replace(/^sha256:/, '');
      const hashMatches = overlapping.filter((c) => {
        const dbHash = String(c.file_content_hash ?? '').replace(/^sha256:/, '');
        return dbHash && recSha && dbHash === recSha;
      });
      if (hashMatches.length > 0) {
        hashMatchedLineJoins += 1;
        const eg2Matches = pgEg2.some((e) => String(e.content_hash ?? '').replace(/^sha256:/, '') === recSha);
        if (eg2Matches) hashMatchedWithCompatibleEg2 += 1;
        if (sampleMatchedJoins.length < 5) {
          sampleMatchedJoins.push({
            sourceRef: relPath,
            lineNumber: lineNum,
            symbolName: r.symbolRef?.name ?? null,
            matchedChunkIds: hashMatches.map((c) => c.chunk_id),
            eg2EmbeddingCount: pgEg2.length,
            hasCompatibleEg2: eg2Matches,
          });
        }
      } else {
        staleHashLineOverlaps += 1;
        if (sampleStaleOverlaps.length < 5) {
          sampleStaleOverlaps.push({
            sourceRef: relPath,
            lineNumber: lineNum,
            symbolName: r.symbolRef?.name ?? null,
            localSha256: rawFileSha.slice(0, 12),
            pgChunkSha256: String(overlapping[0]?.file_content_hash ?? '').replace(/^sha256:/, '').slice(0, 12),
            overlappingChunkCount: overlapping.length,
          });
        }
      }
    }
  }

  const out = {
    schema: 'atlas.ast-to-eg2-chunk-bridge-proof.v1',
    generatedAt: new Date().toISOString(),
    authority: 'PROPOSAL_ONLY',
    canonicalAuthority: false,
    writesPerformed: false,
    totalModuleRecs,
    uniqueModulePaths: allPaths.length,
    pg18PathsWithChunks: chunksByPath.size,
    pg18PathsWithEg2Embeddings: eg2JoinedPaths,
    pg18ChunkRowsFetched: chunkRows.length,
    pg18Eg2RowsFetched: eg2PathRows.length,
    pg18BindingRowsFetched: bindingRows.length,
    sourceRefStatusCounts,
    joinOutcomes: {
      hashMatchedLineJoins,
      hashMatchedWithCompatibleEg2,
      staleHashLineOverlaps,
      noLineOverlap,
      noPg18ChunkForPath,
    },
    pathDispositions,
    sampleMatchedJoins,
    sampleStaleOverlaps,
  };

  const outPath = path.join(ROOT, '.tmp/atlas/ast-to-eg2-chunk-bridge-proof-v1.json');
  await fs.writeFile(outPath, `${JSON.stringify(out, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify(out, null, 2));
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
