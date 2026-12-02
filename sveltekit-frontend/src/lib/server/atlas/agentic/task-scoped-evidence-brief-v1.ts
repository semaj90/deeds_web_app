import { createHash } from 'node:crypto';

/** Additive read-only adapter. No retrieval, rank fusion, authorization, sealing or execution.
 * The caller must inject the EXISTING authenticated task/source readback owner; never expose
 * this port or its expected metadata as request-body fields. Synthetic providers prove mechanics only.
 */
export interface EvidenceTaskScopeV1 {
  actorId: string;
  tenantId: string;
  taskId: string;
  taskRevision: string;
  workspaceRevision: string;
  representationId: string;
  representationRevision: string;
  candidateSnapshotRevision: string;
  candidateOrdinalMapChecksum: string;
  featureOrdinalMapChecksum: string;
  featureSchemaRevision: string;
}
export interface EvidenceIdentityV1 extends EvidenceTaskScopeV1 {
  packetKey: string;
  canonicalId: string;
  sourceRef: string;
  sourceRevision: string;
  symbolVersionId: string;
  candidateOrdinal: number;
  featureOrdinal: number;
  startByte: number;
  endByte: number;
  spanSha256: string;
}
export interface RankedEvidenceCandidateV1 extends EvidenceIdentityV1 {
  upstreamScore: number | null;
  /** If supplied, must be the exact span, never an abbreviated preview. */
  exactText?: string;
}
export interface IndependentEvidenceReadbackV1 extends EvidenceIdentityV1 {
  sourceBytes: Uint8Array;
  representationAvailable: boolean;
  /** Opaque receipt from existing scoped readback, not a caller-selected grant. */
  readbackReceiptId: string;
}
export type EvidenceReadbackPortV1 = (scope: Readonly<EvidenceTaskScopeV1>, packetKey: string) => Promise<IndependentEvidenceReadbackV1 | null>;
const MAX_CANDIDATES = 10, MAX_SPAN = 32 * 1024, MAX_SPANS = 256 * 1024;
const MAX_SOURCE = 4 * 1024 * 1024, MAX_READ = 16 * 1024 * 1024;
const SCOPE = ['actorId','tenantId','taskId','taskRevision','workspaceRevision','representationId','representationRevision','candidateSnapshotRevision','candidateOrdinalMapChecksum','featureOrdinalMapChecksum','featureSchemaRevision'] as const;
const IDENTITY = [...SCOPE,'packetKey','canonicalId','sourceRef','sourceRevision','symbolVersionId','candidateOrdinal','featureOrdinal','startByte','endByte','spanSha256'] as const;
const sha = (bytes: Uint8Array | string) => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
function check(condition: unknown, code: string): asserts condition { if (!condition) throw new Error(code); }
const textId = (x: unknown): x is string => typeof x === 'string' && x.trim().length > 0 && x.length <= 4096 && !/[\u0000-\u001f\u007f]/.test(x);
const digest = (x: unknown) => typeof x === 'string' && /^sha256:[a-f0-9]{64}$/.test(x);
const ordinal = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0 && x <= 0xffffffff;
function validateIdentity(x: EvidenceIdentityV1) {
  for (const key of IDENTITY) {
    if (['candidateOrdinal','featureOrdinal','startByte','endByte'].includes(key)) check(ordinal(x[key]), 'EVIDENCE_INVALID_INTEGER');
    else check(textId(x[key]), 'EVIDENCE_IDENTITY_REQUIRED');
  }
  for (const key of ['taskRevision','workspaceRevision','sourceRevision','spanSha256'] as const) check(digest(x[key]), 'EVIDENCE_INVALID_DIGEST');
  check(x.endByte > x.startByte && x.endByte - x.startByte <= MAX_SPAN, 'EVIDENCE_SPAN_BOUNDS');
}
function identity(x: EvidenceIdentityV1): EvidenceIdentityV1 {
  // Explicit field selection: never serialize arbitrary upstream/runtime-state properties.
  return Object.fromEntries(IDENTITY.map(k => [k,x[k]])) as unknown as EvidenceIdentityV1;
}
function terms(s: string): Set<string> { return new Set(s.toLowerCase().match(/[\p{L}\p{M}\p{N}_]+/gu) ?? []); }
function exactSentences(text: string, base: number) {
  // Split at punctuation/newlines, not a parser or a claim of semantic completeness.
  // The exact offsets are computed from ORIGINAL UTF-16 indices -> UTF-8 byte lengths.
  return Array.from(text.matchAll(/[^.!?\n\r]+(?:[.!?]+|(?=[\r\n])|$)/gu)).flatMap(m => {
    const raw = m[0], trimmed = raw.trim();
    if (!trimmed) return [];
    const from = m.index! + (raw.length - raw.trimStart().length);
    const to = from + trimmed.length;
    return [{ text: text.slice(from,to), startByte: base + Buffer.byteLength(text.slice(0,from)), endByte: base + Buffer.byteLength(text.slice(0,to)), sha256: sha(Buffer.from(trimmed)) }];
  });
}
export async function buildTaskScopedEvidenceBriefV1(input: {
  scope: EvidenceTaskScopeV1;
  query: string;
  candidates: readonly RankedEvidenceCandidateV1[];
  readback: EvidenceReadbackPortV1;
}) {
  // Defensive copies before awaits; untrusted results must not change during resolution.
  const scope = Object.freeze(Object.fromEntries(SCOPE.map(k => [k,input.scope[k]])) as unknown as EvidenceTaskScopeV1);
  const query = input.query;
  const readback = input.readback;
  check(typeof query === 'string' && query.trim() && Buffer.byteLength(query) <= 4096, 'EVIDENCE_QUERY_BOUNDS');
  for (const key of SCOPE) check(textId(scope[key]), 'EVIDENCE_SCOPE_REQUIRED');
  check(digest(scope.taskRevision) && digest(scope.workspaceRevision) && digest(scope.candidateSnapshotRevision), 'EVIDENCE_SCOPE_REVISION_INVALID');
  check([scope.candidateOrdinalMapChecksum,scope.featureOrdinalMapChecksum].every(x=>/^[a-f0-9]{64}$/.test(x)), 'EVIDENCE_ORDINAL_MAP_CHECKSUM_INVALID');
  check(Array.isArray(input.candidates) && input.candidates.length >= 1 && input.candidates.length <= MAX_CANDIDATES, 'EVIDENCE_CANDIDATE_COUNT');
  const candidates = input.candidates.map(c => ({...identity(c), upstreamScore:c.upstreamScore, exactText:c.exactText}));
  const keys = new Set<string>(), ids = new Set<string>(), candidateOrdinals = new Set<number>(), featureOrdinals = new Set<number>();
  const ranges = new Map<string, Array<[number,number]>>();
  let spanBytes=0;
  for (const c of candidates) {
    validateIdentity(c);
    for (const key of SCOPE) check(c[key] === scope[key], 'EVIDENCE_SCOPE_MISMATCH');
    check(c.upstreamScore === null || (typeof c.upstreamScore === 'number' && Number.isFinite(c.upstreamScore) && c.upstreamScore >= 0 && c.upstreamScore <= 1), 'EVIDENCE_SCORE_INVALID');
    check(!keys.has(c.packetKey) && !ids.has(c.canonicalId) && !candidateOrdinals.has(c.candidateOrdinal) && !featureOrdinals.has(c.featureOrdinal), 'EVIDENCE_DUPLICATE_IDENTITY');
    keys.add(c.packetKey); ids.add(c.canonicalId); candidateOrdinals.add(c.candidateOrdinal); featureOrdinals.add(c.featureOrdinal);
    const spans = ranges.get(c.sourceRef) ?? [];
    check(!spans.some(([a,b])=>c.startByte < b && a < c.endByte), 'EVIDENCE_OVERLAPPING_SPANS');
    spans.push([c.startByte,c.endByte]); ranges.set(c.sourceRef,spans);
    spanBytes += c.endByte-c.startByte;
    check(spanBytes <= MAX_SPANS, 'EVIDENCE_TOTAL_SPAN_BUDGET');
  }
  const q = terms(query);
  let readBytes=0;
  const verified: Array<EvidenceIdentityV1 & {upstreamScore:number|null;readbackReceiptId:string;expectedSourceSha256:string;actualSourceSha256:string;expectedSpanSha256:string;actualSpanSha256:string}> = [];
  const extracted: Array<ReturnType<typeof exactSentences>[number] & {packetKey:string;sourceRef:string;sourceRevision:string;symbolVersionId:string;overlap:number;rank:number}> = [];
  for (const [i,c] of candidates.entries()) {
    const r = await readback(scope,c.packetKey);
    check(r !== null, 'EVIDENCE_READBACK_UNAVAILABLE');
    validateIdentity(r);
    for (const key of IDENTITY) check(r[key] === c[key], 'EVIDENCE_READBACK_IDENTITY_MISMATCH');
    check(r.representationAvailable === true, 'EVIDENCE_REPRESENTATION_UNAVAILABLE');
    check(textId(r.readbackReceiptId), 'EVIDENCE_READBACK_RECEIPT_REQUIRED');
    check(r.sourceBytes instanceof Uint8Array && r.sourceBytes.byteLength <= MAX_SOURCE, 'EVIDENCE_SOURCE_BUDGET');
    readBytes += r.sourceBytes.byteLength;
    check(readBytes <= MAX_READ, 'EVIDENCE_TOTAL_READ_BUDGET');
    const bytes = Buffer.from(r.sourceBytes); // copy; no shared mutable source buffer
    const actualSourceSha256 = sha(bytes);
    check(actualSourceSha256 === r.sourceRevision, 'EVIDENCE_SOURCE_SHA_MISMATCH');
    check(c.endByte <= bytes.length, 'EVIDENCE_SPAN_BOUNDS');
    const span = bytes.subarray(c.startByte,c.endByte);
    const actualSpanSha256=sha(span);
    check(actualSpanSha256 === r.spanSha256, 'EVIDENCE_SPAN_SHA_MISMATCH');
    let exactText: string;
    try { exactText = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(span); }
    catch { throw new Error('EVIDENCE_INVALID_UTF8'); }
    check(Buffer.from(exactText).equals(span) && exactText.trim(), 'EVIDENCE_INVALID_UTF8');
    check(c.exactText === undefined || c.exactText === exactText, 'EVIDENCE_TRUNCATED_OR_CHANGED_PREVIEW');
    verified.push({...identity(c),upstreamScore:c.upstreamScore,readbackReceiptId:r.readbackReceiptId,expectedSourceSha256:r.sourceRevision,actualSourceSha256,expectedSpanSha256:r.spanSha256,actualSpanSha256});
    for (const s of exactSentences(exactText,c.startByte)) {
      const st=terms(s.text);
      if (!st.size) continue;
      let overlap=0; for (const term of st) if(q.has(term)) overlap++;
      extracted.push({...s,packetKey:c.packetKey,sourceRef:c.sourceRef,sourceRevision:c.sourceRevision,symbolVersionId:c.symbolVersionId,overlap,rank:i});
    }
  }
  // Summary selection only. Never reorder or rescore SearchRuntime candidates.
  extracted.sort((a,b)=>b.overlap-a.overlap || a.rank-b.rank || a.startByte-b.startByte);
  const extractiveSummary = extracted.slice(0,5).map(({overlap,rank,...s})=>({...s,summaryKind:'EXTRACTED_EXACT_SOURCE_SPAN' as const}));
  const refs=verified.slice(0,3).map(c=>({packetKey:c.packetKey,symbolVersionId:c.symbolVersionId,sourceRef:c.sourceRef,sourceRevision:c.sourceRevision}));
  const proposedActions = ['MINIMAL_SCOPE','EXISTING_OWNER_REUSE','COMPATIBILITY_PRESERVING'].map(strategy=>({strategy,evidenceRefs:refs,requiresIndependentReview:true,dispatchAuthorized:false}));
  const payload={schema:'atlas.task-scoped-evidence-brief.v1',scope,query,ranked:verified,extractiveSummary,proposedActions,qualification:'PROPOSAL_ONLY',rankingStage:'UPSTREAM_ORDER_PRESERVED',sourceReadback:'BYTE_CONSISTENCY_VERIFIED',serverAuthorityValidated:false,contextManifestSealed:false,canonicalAuthority:false,dispatchAuthorized:false,canApplyPatch:false,modelCalls:0,gpuCalls:0,databaseWrites:0,learning:{status:'NO_REVIEWED_LABELS_SUPPLIED',reviewedLabels:0,metrics:null,trainingAuthorized:false}};
  return {...payload,receiptSha256:sha(JSON.stringify(payload))};
}
