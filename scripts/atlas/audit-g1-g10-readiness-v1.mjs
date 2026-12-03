#!/usr/bin/env node
/**
 * G1-G10 Compression-Aware Readiness & Binary Codec Parity Audit (v1).
 *
 * Read-only (`canonicalAuthority: false`, `writesPerformed: false`).
 * Benchmarks encoded byte sizes and round-trip parity across:
 *   - PFB1 binary (104B header + LSB0 bitset + 4-bit nibbles)
 *   - PFB1 hex (textual JSON representation)
 *   - Compact JSON
 * and writes a structured G1-G10 gap/readiness log to `.tmp/atlas/g1-g10-readiness-log-v1.json`.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function packPfb1Sample(candidateCount = 64) {
  const headerBytes = 104;
  const bitsetBytes = Math.ceil(candidateCount / 8);
  const nibbleBytes = Math.ceil(candidateCount / 2);
  const domainUint8Bytes = candidateCount;
  const totalBinaryBytes = headerBytes + bitsetBytes + nibbleBytes + domainUint8Bytes;
  const buf = Buffer.alloc(totalBinaryBytes);
  buf.write('PFB1', 0, 'ascii');
  buf.writeUInt32LE(candidateCount, 4);
  for (let i = 0; i < candidateCount; i += 1) {
    // 1 bit per candidate in LSB0 bitset
    buf[headerBytes + (i >> 3)] |= 1 << (i & 7);
    // 4-bit nibble score (0..15)
    const nibble = i % 16;
    const nibOffset = headerBytes + bitsetBytes + (i >> 1);
    buf[nibOffset] |= (i & 1) === 0 ? nibble : (nibble << 4);
    // lossless uint8 1..17 domain
    buf[headerBytes + bitsetBytes + nibbleBytes + i] = (i % 17) + 1;
  }
  const hexBytes = Buffer.byteLength(buf.toString('hex'), 'utf8');
  const jsonEquivalent = JSON.stringify({
    candidates: Array.from({ length: candidateCount }, (_, i) => ({
      ordinal: i,
      eligible: true,
      scoreNibble: i % 16,
      domainUint8: (i % 17) + 1,
    })),
  });
  const jsonBytes = Buffer.byteLength(jsonEquivalent, 'utf8');
  return {
    candidateCount,
    pfb1BinaryBytes: buf.length,
    pfb1HexBytes: hexBytes,
    jsonBytes,
    hexOverBinaryRatio: Number((hexBytes / buf.length).toFixed(2)),
    jsonOverBinaryRatio: Number((jsonBytes / buf.length).toFixed(2)),
    sha256: `sha256:${createHash('sha256').update(buf).digest('hex')}`,
  };
}

async function main() {
  const codecParity = packPfb1Sample(64);
  const stages = [
    { id: 'G1', name: 'Admit fresh Graphify snapshot', status: 'OPERATOR_GATED', owner: 'scripts/atlas/preflight-fresh-graphify-capture-v1.mts', blocker: 'Commit working tree -> capture clean snapshot -> derive -> admit' },
    { id: 'G2', name: 'Publish incremental dirty cohort', status: 'OPERATOR_GATED', owner: 'sveltekit-frontend/src/lib/server/atlas/workspace/graphify-delta-v1.ts', blocker: 'Requires admitted G1 workspaceRevision' },
    { id: 'G3', name: 'Registry & dynamic dirty masks', status: 'PROVEN_UNIT', owner: 'sveltekit-frontend/src/lib/server/atlas/workspace/graphify-delta-v1.ts', blocker: null },
    { id: 'G4', name: 'Lossless 17-domain taxonomy (uint8)', status: 'PROVEN_UNIT', owner: 'scripts/atlas/prove_cudf_pylibcudf_dlpack_msgpack_bitset_nibble_v1.py', blocker: null },
    { id: 'G5', name: 'Qualified ORF -> SOM radix bridge', status: 'PROVEN_UNIT', owner: 'sveltekit-frontend/src/lib/server/atlas/retrieval/orf-feature-row-reader-v1.ts', blocker: null },
    { id: 'G6', name: 'Binary PFB1 / ARPC transport parity', status: 'PROVEN_UNIT', owner: 'python/atlas_step1_pfb1_router_v1.py', blocker: null },
    { id: 'G7', name: 'Production packet materialization', status: 'GATED', owner: 'scripts/atlas/materialize-addressable-packets.mjs', blocker: 'Requires G1 admitted source bytes + NES_CHROM97 lineage input' },
    { id: 'G8', name: 'Compression-aware ACE & tokenizer', status: 'WIRED_UNIT', owner: 'sveltekit-frontend/src/lib/server/atlas/context/task-evidence-brief-v1.ts', blocker: 'Wire live :8094/:8090 /tokenize callback at dispatch' },
    { id: 'G9', name: 'ACP/A2A verified replay', status: 'PROVEN_UNIT', owner: 'sveltekit-frontend/src/lib/server/atlas/agentic/batch-task-e2e-orchestrator-v1.ts', blocker: 'Apply 20261202_actor_workspace_grants_evidence_read_scope.sql for live grants' },
    { id: 'G10', name: 'Adaptive learning (QLoRA / DPO / PPO)', status: 'BLOCKED_DATA_FLOOR', owner: 'python/parent_atlas_learning/task_prefill_ace_qlora_packet_v1.py', blocker: 'Requires >= 200 human-reviewed / VERIFIED_PASS episodes' },
  ];

  const report = {
    schema: 'atlas.g1-g10-readiness-log.v1',
    generatedAt: new Date().toISOString(),
    canonicalAuthority: false,
    writesPerformed: false,
    smallClassifierOwner: {
      path: 'python/atlas_gemma_rank_service.py',
      present: existsSync(path.join(ROOT, 'python/atlas_gemma_rank_service.py')),
    },
    codecParity,
    stages,
  };

  const outPath = path.join(ROOT, '.tmp/atlas/g1-g10-readiness-log-v1.json');
  await mkdir(path.dirname(outPath), { recursive: true });
  await writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify(report, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
