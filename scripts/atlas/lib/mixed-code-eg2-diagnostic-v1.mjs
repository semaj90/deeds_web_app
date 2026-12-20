import { createHash } from 'node:crypto';
import { formatEg2DocumentInputV1 } from './eg2-rechunk-plan-v1.mjs';
import { validateEmbeddingResponseV1, validateTokenizeResponseV1 } from './eg2-reembed-batch-v1.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
// Pinned CPU canary identity, independently measured in the frozen local EG2 canary.
export function assertCpuEg2DiagnosticWorkerV1(health, pin) {
  if (health?.status !== 'ok' || !health.providers?.includes('CPUExecutionProvider')
    || health.providers.some(p => p !== 'CPUExecutionProvider')
    || !pin?.modelId || !/^[a-f0-9]{64}$/.test(pin.artifactManifestSha256 ?? '')
    || !/^[a-f0-9]{64}$/.test(pin.tokenizerSha256 ?? '')
    || health.model_id !== pin.modelId || health.artifact_manifest_sha256 !== pin.artifactManifestSha256
    || health.artifacts?.tokenizer_sha256 !== pin.tokenizerSha256 || health.max_tokens !== 512)
    throw Error('CODE_EG2_WORKER_IDENTITY_MISMATCH');
}

export function projectEg2DiagnosticCosinesV1(queryVector, documentVector) {
  if (![queryVector, documentVector].every(v => Array.isArray(v) && v.length === 768 && v.every(Number.isFinite)))
    throw Error('CODE_EG2_VECTOR_INVALID');
  return Object.fromEntries([768, 512, 256, 128].map(dim => {
    let dot = 0, qa = 0, da = 0;
    for (let i = 0; i < dim; i++) { dot += queryVector[i] * documentVector[i]; qa += queryVector[i] ** 2; da += documentVector[i] ** 2; }
    if (!qa || !da) throw Error('CODE_EG2_ZERO_NORM');
    return [`eg2_${dim}_cos`, dot / Math.sqrt(qa * da)];
  }));
}

/** Bounded CPU-only, ephemeral diagnostic. No vector or source body is returned. */
export async function observeMixedCodeEg2V1({ query, documents, pin, baseUrl, fetchImpl = fetch }) {
  if (typeof query !== 'string' || !query || !Array.isArray(documents) || !documents.length || documents.length > 8)
    throw Error('CODE_EG2_SCOPE_INVALID');
  if (new Set(documents.map(d => d.canonicalId)).size !== documents.length) throw Error('CODE_EG2_DUPLICATE_ID');
  const inputs = documents.map(d => {
    if (![d.canonicalId, d.sourceRef, d.sourceRevision, d.workspaceRevision].every(x => typeof x === 'string' && x)
      || !Buffer.isBuffer(d.sourceBytes) || `sha256:${sha(d.sourceBytes)}` !== d.sourceRevision
      || !Number.isSafeInteger(d.byteStart) || !Number.isSafeInteger(d.byteEnd) || d.byteStart < 0
      || d.byteEnd <= d.byteStart || d.byteEnd > d.sourceBytes.length) throw Error('CODE_EG2_SOURCE_INVALID');
    const span = d.sourceBytes.subarray(d.byteStart, d.byteEnd);
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(span);
    if (sha(span) !== d.contentSha256 || text !== d.text) throw Error('CODE_EG2_SPAN_MISMATCH');
    return formatEg2DocumentInputV1(d.sourceRef, text);
  });
  const request = async (path, body) => {
    const response = await fetchImpl(baseUrl + path, { ...(body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(120000) });
    if (!response.ok) throw Error(`CODE_EG2_HTTP_${response.status}`);
    return response.json();
  };
  const health = await request('/health');
  assertCpuEg2DiagnosticWorkerV1(health, pin);
  const embed = async input => {
    const check = data => {
      if (data.model_id !== pin.modelId || data.artifact_manifest_sha256 !== pin.artifactManifestSha256
        || data.tokenizer_sha256 !== pin.tokenizerSha256) throw Error('CODE_EG2_WORKER_IDENTITY_CHANGED');
      return data;
    };
    const tok = validateTokenizeResponseV1(check(await request('/tokenize', { texts: [input] })), 1, health.max_tokens);
    if (tok.wouldTruncate[0]) throw Error('CODE_EG2_INPUT_TRUNCATED');
    const payload = check(await request('/embed', { texts: [input], dims: [768] }));
    if (payload.input_sha256?.[0] !== sha(input)) throw Error('CODE_EG2_INPUT_DIGEST_MISMATCH');
    return validateEmbeddingResponseV1(payload, 1, tok.wouldTruncate, health.max_tokens)[0];
  };
  const q = await embed(`task: code retrieval | query: ${query}`);
  const rows = [];
  for (let i = 0; i < documents.length; i++) {
    const d = documents[i];
    const vector = await embed(inputs[i]);
    rows.push({ canonicalId: d.canonicalId, sourceRevision: d.sourceRevision, workspaceRevision: d.workspaceRevision,
      contentSha256: d.contentSha256, inputSha256: sha(inputs[i]), cosines: projectEg2DiagnosticCosinesV1(q, vector) });
  }
  return { schema: 'atlas.mixed-code-eg2-diagnostic.v1', querySha256: sha(query), pin, rows,
    qualification: 'DIAGNOSTIC_ONLY', canonicalAuthority: false, writesPerformed: false };
}
