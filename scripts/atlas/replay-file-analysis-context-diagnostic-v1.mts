import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve, relative, isAbsolute } from 'node:path';
import { buildContextManifestV2, computeSelectedOrdinalSetChecksumV1, computeOrderedSelectionChecksumV1,
  verifyContextManifestV2Selection } from '../../sveltekit-frontend/src/lib/server/atlas/graph/context-manifest-v2.js';
import { chooseCandidateBucket } from '../../sveltekit-frontend/src/lib/server/atlas/graph/graph-runtime-contracts.js';
import { canonicalSha256V1 } from '../../sveltekit-frontend/src/lib/server/atlas/prefill/canonical-hash-v1.js';

const [analysisPath, output] = process.argv.slice(2);
if (!analysisPath || !output || !/^\.tmp\/review\/[a-zA-Z0-9._-]+\.json$/.test(output))
  throw new Error('SCRATCH_OUTPUT_AND_ANALYSIS_REQUIRED');
const hash = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');
const raw = readFileSync(analysisPath);
const analysis = JSON.parse(raw.toString()) as any;
const query = process.env.ATLAS_FILE_AUDIT_QUERY ?? 'embedding retrieval source revision';
if (analysis.schema !== 'atlas.file-analysis-before-ace-audit.v1' || analysis.querySha256 !== hash(query))
  throw new Error('ANALYSIS_QUERY_MISMATCH');
const selected = analysis.lexicalSearch.filter((r: any) => r.score > 0).slice(0, 5).map((r: any) => {
  const row = analysis.results.find((x: any) => x.chunkRowId === r.candidateId);
  if (!row || row.sourceRef !== r.sourceRef || row.sourceRevision !== r.sourceRevision ||
      row.startByte !== r.byteStart || row.endByte !== r.byteEnd) throw new Error('CANDIDATE_BINDING_MISMATCH');
  const path = resolve(row.sourceRef), local = relative(process.cwd(), path);
  if (local.startsWith('..') || isAbsolute(local)) throw new Error('SOURCE_OUTSIDE_REPO');
  const bytes = readFileSync(path);
  if ('sha256:' + hash(bytes) !== row.sourceRevision || hash(bytes.subarray(row.startByte, row.endByte)) !== row.chunkSha256)
    throw new Error('SOURCE_CHANGED');
  return { key: 'DIAGNOSTIC_CHUNK:' + row.chunkRowId, sourceRef: row.sourceRef as string,
    sourceRevision: row.sourceRevision as string, structuralStatus: row.structuralStatus as string,
    startByte: row.startByte as number, endByte: row.endByte as number, score: r.score as number };
});
if (!selected.length) throw new Error('NO_POSITIVE_CANDIDATES');
const bindings = [...new Map<string, string>(selected.map((r: any) => [r.sourceRef, r.sourceRevision])).entries()]
  .sort(([a], [b]) => a.localeCompare(b)).map(([sourceRef, sourceRevision]) => ({ sourceRef, sourceRevision }));
const snapshotId = hash(raw), ordinals = selected.map((_: unknown, i: number) => i);
const keys = selected.map((r: any) => r.key as string);
const refs = selected.map((r: any) => r.sourceRef + '#bytes=' + r.startByte + '-' + r.endByte);
const manifest = buildContextManifestV2({
  schema: 'atlas.context-manifest.v1', requestId: 'file-analysis-diagnostic-' + snapshotId.slice(0, 12),
  snapshotId, graphRevision: null, query, candidateBucket: chooseCandidateBucket(keys.length),
  candidateCount: keys.length, tokenBudget: 4096, selectedNodeKeys: keys, evidenceRefs: refs,
  producerRevision: 'atlas.file-analysis-context-diagnostic.v1'
}, {
  ordinalMapChecksum: snapshotId,
  selectedOrdinalSetChecksum: computeSelectedOrdinalSetChecksumV1({ snapshotId, ordinalMapChecksum: snapshotId, selectedOrdinals: ordinals }),
  orderedSelectionChecksum: computeOrderedSelectionChecksumV1({ ordinals, selectedNodeKeys: keys, evidenceRefs: refs }),
  evidenceRevisions: { sourceRevision: null, representationRevision: null, featureRevision: null,
    ontologyRevision: null, modelRevision: null, promptTemplateRevision: null },
  sourceRevisionBindings: bindings,
  sourceRevisionBindingsChecksum: canonicalSha256V1({ schema: 'atlas.context-manifest-source-revision-bindings.v1', bindings }),
  retrievalPolicyRevision: 'diagnostic-source-bm25-v1', acePlaybookRevision: 'diagnostic-only-v1'
});
verifyContextManifestV2Selection(manifest, { snapshotId, ordinalMapChecksum: snapshotId, selectedOrdinals: ordinals });
writeFileSync(output, JSON.stringify({ schema: 'atlas.file-analysis-context-diagnostic.v1',
  analysisSha256: snapshotId, selected, manifest, sourceBytesReadback: true,
  productionAdmission: false, canonicalWrites: false, limitation: 'Diagnostic keys and source-byte checks only; canonical packet/symbol admission and live dense retrieval remain unproven.'
}, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ selected: selected.length, manifestChecksum: manifest.identityChecksum, productionAdmission: false }));
