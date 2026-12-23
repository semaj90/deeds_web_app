import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import pg from 'pg';
import { loadRepoEnv, resolveDatabaseUrl } from './connection-config.mjs';
import { readEg2PacketRepresentationV1 } from '../../sveltekit-frontend/src/lib/server/embedding/read-eg2-packet-representation-v1.js';
import { validateEg2BatchExecutionReceiptV1 } from '../../sveltekit-frontend/src/lib/server/atlas/execution/topk-execution-receipt-v1.js';
import { digestEg2PacketRegistryV1, matchEg2ReceiptRegistryV1 } from '../../sveltekit-frontend/src/lib/server/embedding/eg2-packet-representation-binding-v1.js';
import { classifyEg2PacketRecoveryV1 } from './lib/eg2-packet-recovery-classification-v1.mjs';
import { encodeRetrievalDocument } from '../../sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.js';

const input = JSON.parse(readFileSync('.tmp/review/wave35-span-bound-review-v1.json', 'utf8'));
const ids: string[] = input.packets.flatMap((p: {members: {chunkRowId: string}[]}) => p.members.map(m => m.chunkRowId));
if (ids.length !== 33 || new Set(ids).size !== 33) throw Error('FROZEN_SCOPE_MISMATCH');
const pool = new pg.Pool({ connectionString: resolveDatabaseUrl(loadRepoEnv()), connectionTimeoutMillis: 5000, max: 2 });
const sha = (data: string) => createHash('sha256').update(data).digest('hex');
try {
  const registryClient = await pool.connect();
  let registry: Record<string, unknown>;
  try {
    await registryClient.query('BEGIN READ ONLY');
    const rows = (await registryClient.query(`SELECT * FROM public.atlas_representations WHERE representation_id=$1
      AND verification_status IN ('SAMPLE_VERIFIED','PRODUCTION_VERIFIED')`, ['semantic_768_eg2_trt_rtx_v1'])).rows;
    if (rows.length !== 1) throw Error('REGISTRY_NOT_UNIQUE');
    registry = rows[0];
  } finally { try { await registryClient.query('ROLLBACK'); } finally { registryClient.release(); } }
  const registryRevision = digestEg2PacketRegistryV1(registry as never);
  const client = await pool.connect();
  let candidates;
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query("SET LOCAL statement_timeout='15s'");
    candidates = (await client.query(`SELECT DISTINCT c.id::text AS "chunkRowId", c.chunk_id AS "canonicalChunkId",
      l.packet_key AS "packetKey", c.source_ref AS "sourceRef", c.source_revision AS "sourceRevision",
      c.workspace_revision AS "workspaceRevision", c.content_hash AS "contentHash", c.content AS "chunkContent",
      p.lineage_binding_checksum AS "bindingChecksum"
      FROM public.codebase_chunk_index c
      JOIN public.atlas_packet_chunk_lineage l ON l.chunk_row_id=c.id AND l.canonical_chunk_id=c.chunk_id
        AND l.source_ref=c.source_ref AND l.source_revision=c.source_revision
      JOIN public.atlas_packets p ON p.packet_key=l.packet_key AND p.source_ref=l.source_ref
        AND p.source_revision=l.source_revision AND p.workspace_revision_key=c.workspace_revision
        AND p.lineage_binding_checksum=c.lineage_binding_checksum
      WHERE c.id=ANY($1::uuid[]) AND l.revision_status='PROVEN'
        AND l.membership_status IN ('EXACT_SINGLE_MEMBER','EXACT_MULTI_MEMBER')
        AND coalesce(l.lineage_producer_revision,'') <> ''
        AND EXISTS (SELECT 1 FROM public.atlas_workspace_source_bindings b WHERE b.repo_id='deeds-web-app'
          AND b.workspace_revision=c.workspace_revision AND b.canonical_source_ref=c.source_ref
          AND b.source_revision=c.source_revision AND b.content_digest=c.file_content_hash)
      ORDER BY c.id::text LIMIT 8`, [ids])).rows;
  } finally {
    try { await client.query('ROLLBACK'); } finally { client.release(); }
  }
  const results = [];
  for (const row of candidates) {
    // Read the canonical FP32 vector in a separate read-only transaction. The
    // binding resolver repeats the receipt and membership checks before use.
    const client = await pool.connect();
    let vector: number[] | undefined;
    let fp32ReceiptCheck: { matchingReceipts: number; matchingDigests: number; actualSha256: string;
      matchesHalfvecExpansion: boolean | null } | undefined;
    let receiptIdentity: Array<Record<string, unknown>> = [];
    try {
      await client.query('BEGIN READ ONLY');
      await client.query("SET LOCAL statement_timeout='15s'");
      const r = await client.query(`SELECT encode(vector_send(embedding_fp32),'hex') AS wire,
        encode(halfvec_send(embedding),'hex') AS half_wire,
        halfvec_send(embedding_fp32::halfvec(768))=halfvec_send(embedding) AS fp32_cast_matches_half,
        (embedding_fp32 <=> embedding::vector(768))::float8 AS cosine_distance,
        (embedding_fp32 <-> embedding::vector(768))::float8 AS l2_distance,
        vector_send(embedding_fp32)=vector_send(embedding::vector(768)) AS matches_halfvec_expansion
        FROM public.codebase_chunk_eg2_embeddings WHERE source_id=$1::uuid AND representation_id=$2`,
        [row.chunkRowId, 'semantic_768_eg2_trt_rtx_v1']);
      if (r.rows.length === 1 && typeof r.rows[0].wire === 'string') {
        const bytes = Buffer.from(r.rows[0].wire, 'hex');
        if (bytes.length === 3076 && bytes.readUInt16BE(0) === 768 && bytes.readUInt16BE(2) === 0) {
          vector = Array.from({ length: 768 }, (_, i) => bytes.readFloatBE(4 + i * 4));
          const actualSha256 = createHash('sha256').update(Buffer.from(bytes.subarray(4)).swap32()).digest('hex');
          const halfWire = Buffer.from(r.rows[0].half_wire, 'hex');
          const halfWireMatchesCast = r.rows[0].fp32_cast_matches_half === true;
          const receipts = (await client.query(`SELECT r.*, item->>'fp32OutputSha256' AS digest,
            item->>'inputSha256' AS input_digest, item->>'chunkSha256' AS chunk_digest,
            item->>'sourceFileSha256' AS source_file_digest, item->>'bindingChecksum' AS source_binding,
            item->>'sourceRef' AS receipt_source_ref, item->>'sourceRevision' AS receipt_source_revision,
            item->>'chunkId' AS receipt_chunk_id,
            EXISTS (SELECT 1 FROM public.atlas_workspace_source_bindings b
              WHERE b.repo_id='deeds-web-app' AND b.workspace_revision=r.source_snapshot_revision
                AND b.canonical_source_ref=item->>'sourceRef' AND b.source_revision=item->>'sourceRevision'
                AND b.content_digest=item->>'sourceFileSha256'
                AND b.binding_checksum=item->>'bindingChecksum') AS original_binding_verified,
            item->>'persistedHalfvecWireSha256' AS half_digest,
            item->'precisionComparison' AS recorded_comparison,
            r.manifest->>'representationRevision' AS representation_revision,
            r.manifest->>'inputRecipeSha256' AS recipe_digest,
            r.manifest->>'modelArtifactSha256' AS artifact,
            r.manifest->>'tokenizerSha256' AS tokenizer,
            r.manifest->>'modelRevision' AS model,
            r.manifest->'inputRecipe' AS recipe
            FROM public.atlas_algorithm_execution_receipts r
            CROSS JOIN LATERAL jsonb_array_elements(r.manifest->'rows') item
            WHERE r.algorithm_class='embedding_inference' AND r.algorithm='embeddinggemma2'
              AND r.manifest->>'schema'='atlas.eg2-batch-row-provenance.v1'
              AND item->>'sourceId'=$1 AND r.manifest->>'representationId'=$2 LIMIT 16`,
            [row.chunkRowId, 'semantic_768_eg2_trt_rtx_v1'])).rows;
          fp32ReceiptCheck = { matchingReceipts: receipts.length,
            matchingDigests: receipts.filter(x => x.digest === actualSha256).length, actualSha256,
            matchesHalfvecExpansion: r.rows[0].matches_halfvec_expansion ?? null };
          receiptIdentity = receipts.map(x => {
            let receiptValid = false;
            try { validateEg2BatchExecutionReceiptV1(x); receiptValid = true; } catch { /* rejected receipt */ }
            const recipe = x.recipe;
            const sharedIdentityMatches = recipe && matchEg2ReceiptRegistryV1({
              receiptVerified: receiptValid, modelId: 'google/embeddinggemma-2',
              representationRevision: x.representation_revision, inputRecipeSha256: 'sha256:' + x.recipe_digest,
              modelRevision: x.model, modelArtifactSha256: 'sha256:' + x.artifact,
              tokenizerSha256: 'sha256:' + x.tokenizer,
              recipeBinding: { engineSha256: 'sha256:' + recipe.engineSha256,
                contextModelSha256: 'sha256:' + recipe.contextModelSha256,
                corpusPromptRevision: recipe.corpusPromptRevision, maxTokens: recipe.maxTokens }
            } as never, registry as never);
            return {
            receiptValid,
            sharedIdentityMatches: !!sharedIdentityMatches,
            executionId: x.execution_id, manifestChecksum: x.manifest_checksum,
            inputSha256: x.input_digest, chunkSha256: x.chunk_digest,
            sourceFileSha256: x.source_file_digest, sourceBindingChecksum: x.source_binding,
            sourceIdentityMatches: x.receipt_source_ref === row.sourceRef &&
              x.receipt_source_revision === row.sourceRevision && x.receipt_chunk_id === row.canonicalChunkId &&
              'sha256:' + x.source_file_digest === row.sourceRevision && x.original_binding_verified === true,
            chunkAndInputMatch: typeof row.chunkContent === 'string' &&
              sha(row.chunkContent) === x.chunk_digest &&
              encodeRetrievalDocument(row.chunkContent, row.sourceRef).formattedTextChecksum === x.input_digest,
            originalBindingVerified: x.original_binding_verified,
            fp32CastMatchesHalf: halfWireMatchesCast, halfWireBytes: halfWire.length,
            storedCosineDistance: r.rows[0].cosine_distance, storedL2Distance: r.rows[0].l2_distance,
            recordedPrecisionComparison: x.recorded_comparison,
            representationRevision: x.representation_revision, recipeDigest: x.recipe_digest,
            artifact: x.artifact, tokenizer: x.tokenizer, model: x.model,
            recipe: x.recipe, expectedFp32: x.digest, expectedHalf: x.half_digest,
            actualHalf: createHash('sha256').update(Buffer.from((r.rows[0].half_wire ?? ''), 'hex')).digest('hex')
          }; });
        }
      }
    } finally {
      try { await client.query('ROLLBACK'); } finally { client.release(); }
    }
    if (!vector) { results.push({ chunkRowId: row.chunkRowId, status: 'FP32_UNAVAILABLE' }); continue; }
    try {
      const chunk = { ...row, repositoryId: 'deeds-web-app', representationRevision: null, diskSha256Matched: false };
      const { binding, evidence } = await readEg2PacketRepresentationV1(pool, { ...row, chunk, vector });
      results.push({ chunkRowId: row.chunkRowId, fp32ReceiptCheck, receiptIdentity, status: 'BOUND_READ_ONLY',
        representationRevision: binding.sourceRepresentationRevision, vectorSha256: evidence.vectorSha256 });
    } catch (error) {
      const identity = receiptIdentity[0];
      const recovery = classifyEg2PacketRecoveryV1({
        sourceBindingVerified: identity ? identity.sourceIdentityMatches === true && identity.chunkAndInputMatch === true : true,
        receiptCount: fp32ReceiptCheck?.matchingReceipts ?? 0,
        receiptValid: identity?.receiptValid === true,
        sharedIdentityMatches: identity?.sharedIdentityMatches === true,
        halfDigestMatches: !!identity && identity.expectedHalf === identity.actualHalf,
        fp32DigestMatches: (fp32ReceiptCheck?.matchingDigests ?? 0) === 1
      });
      results.push({ chunkRowId: row.chunkRowId, packetKey: row.packetKey, canonicalChunkId: row.canonicalChunkId,
        sourceRef: row.sourceRef, sourceRevision: row.sourceRevision, workspaceRevision: row.workspaceRevision,
        bindingChecksum: row.bindingChecksum, fp32ReceiptCheck, receiptIdentity, recovery,
        status: error instanceof Error ? error.message : 'BINDING_REFUSED' });
    }
  }
  const receipt = { schema: 'atlas.wave35.eg2-packet-binding-readonly.v1',
    frozenInputSha256: sha(JSON.stringify(ids)), registryRevision, candidateLimit: 8, candidates: candidates.length,
    results, writesPerformed: false, productionAdmission: false };
  const path = process.argv[2];
  if (!path) throw Error('OUTPUT_PATH_REQUIRED');
  writeFileSync(path, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ candidates: candidates.length, bound: results.filter(r => r.status === 'BOUND_READ_ONLY').length, writes: 0 }));
} finally { await pool.end(); }
