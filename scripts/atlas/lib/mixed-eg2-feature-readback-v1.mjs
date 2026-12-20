import { createHash } from 'node:crypto';
import { formatEg2DocumentInputV1 } from './eg2-rechunk-plan-v1.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');

// Checks persisted diagnostic bindings against independently read source bytes.
// The score values are compared with the worker receipt; this does not rerun inference.
export function verifyMixedEg2FeatureReadbackV1(report, query, readSource) {
  const receipt = report?.codeEg2Receipt, features = report?.lexicalRankFeatures;
  if (receipt?.qualification !== 'DIAGNOSTIC_ONLY' || receipt.canonicalAuthority !== false ||
      receipt.writesPerformed !== false || receipt.querySha256 !== sha(query) ||
      report.querySha256 !== sha(query) || !Array.isArray(receipt.rows) || !receipt.rows.length ||
      !Array.isArray(features?.rows) || !Array.isArray(features.featureNames)) throw Error('EG2_READBACK_SCOPE_INVALID');
  const seen = new Set(), verified = [];
  for (const row of receipt.rows) {
    if (seen.has(row.canonicalId)) throw Error('EG2_READBACK_DUPLICATE');
    seen.add(row.canonicalId);
    const spans = report.verifiedCodeSpans.filter(s => s.canonicalChunkId === row.canonicalId && s.sourceRevision === row.sourceRevision);
    const refs = report.code.refs.filter(r => r.canonicalChunkId === row.canonicalId && r.sourceRevision === row.sourceRevision && r.workspaceRevision === row.workspaceRevision);
    const matches = features.rows.filter(f => f.canonicalId === row.canonicalId && f.sourceRevision === row.sourceRevision && f.workspaceRevision === row.workspaceRevision);
    if (spans.length !== 1 || refs.length !== 1 || matches.length !== 1 || refs[0].sourceRef !== spans[0].sourceRef) throw Error('EG2_READBACK_IDENTITY_MISMATCH');
    const span = spans[0], bytes = readSource(span.sourceRef);
    if (!(bytes instanceof Uint8Array) || `sha256:${sha(bytes)}` !== row.sourceRevision ||
        !Number.isSafeInteger(span.byteStart) || !Number.isSafeInteger(span.byteEnd) || span.byteStart < 0 ||
        span.byteEnd <= span.byteStart || span.byteEnd > bytes.length) throw Error('EG2_READBACK_SOURCE_MISMATCH');
    const raw = Buffer.from(bytes).subarray(span.byteStart, span.byteEnd);
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw);
    if (`sha256:${sha(raw)}` !== span.sourceSpanDigest || sha(raw) !== row.contentSha256 ||
        sha(formatEg2DocumentInputV1(span.sourceRef, text)) !== row.inputSha256) throw Error('EG2_READBACK_INPUT_MISMATCH');
    for (const dim of [768, 512, 256, 128]) {
      const name = `eg2_${dim}_cos`, i = features.featureNames.indexOf(name), value = row.cosines?.[name];
      if (i < 0 || matches[0].availability?.[i] !== true || !Number.isFinite(value) ||
          Math.abs(value) > 1.000001 || matches[0].values?.[i] !== Math.fround(value)) throw Error('EG2_READBACK_SCORE_MISMATCH');
    }
    verified.push(row.canonicalId);
  }
  return { verified, scope: 'SOURCE_INPUT_AND_RECEIPT_BINDING_ONLY', inferenceRecomputed: false, servingAdmitted: false };
}
