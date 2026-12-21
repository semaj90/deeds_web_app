import { createHash } from 'node:crypto';

const sha = value => createHash('sha256').update(value).digest('hex');
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

/** Extract query identity only after the same receipt and citation checks as the score binding. */
export function readExternalDocEg2CanaryQueryBindingV1(input) {
  bindExternalDocEg2CanaryV1(input);
  const receipt = JSON.parse(Buffer.from(input.receiptBytes).toString('utf8'));
  return { queryDigest: receipt.query.textSha256, queryVectorChecksum: `sha256:${receipt.query.vectorF32leSha256}`,
    queryRecipeRevision: `Retrieval-query:${receipt.artifact}:${receipt.tokenizer}:${sha(input.prompts['Retrieval-query'])}`,
    representationRevision: `diagnostic-eg2:${receipt.artifact}:${receipt.tokenizer}:Document:${sha(input.prompts.Document)}` };
}

/** Bind diagnostic EG2 scores to independently read citation bytes. No admission is conferred. */
export function bindExternalDocEg2CanaryV1({ receiptBytes, receiptSha256, query, citations, frozenById, prompts }) {
  if (!digest(receiptSha256) || sha(receiptBytes) !== receiptSha256) throw new Error('EG2_CANARY_RECEIPT_CHECKSUM_MISMATCH');
  const receipt = JSON.parse(Buffer.from(receiptBytes).toString('utf8'));
  if (receipt?.schema !== 'atlas.external-doc-eg2-readonly-probe.v1'
    || receipt.writesPerformed !== false || receipt.productionAdmission !== false || receipt.dimensions !== 768
    || receipt.profile !== 'eg2-onnx-q8-mrl-768' || !digest(receipt.artifact) || !digest(receipt.tokenizer)
    || receipt.query?.textSha256 !== sha(query) || receipt.query?.recipe !== 'Retrieval-query'
    || receipt.query?.documentRecipe !== 'Document' || !prompts || typeof prompts['Retrieval-query'] !== 'string'
    || typeof prompts.Document !== 'string' || receipt.query?.inputSha256 !== sha(prompts['Retrieval-query'] + query.trim())
    || !digest(receipt.query?.vectorF32leSha256)) throw new Error('EG2_CANARY_RECEIPT_UNQUALIFIED');
  const rows = new Map();
  for (const row of receipt.rows ?? []) {
    if (rows.has(row.chunkId)) throw new Error('EG2_CANARY_DUPLICATE_CHUNK');
    rows.set(row.chunkId, row);
  }
  return citations.map(citation => {
    const row = rows.get(citation.chunkId), frozen = frozenById.get(citation.chunkId);
    if (!row) return { chunkId: citation.chunkId, cosine: null, reason: 'NOT_IN_CANARY' };
    if (!frozen || row.pageId !== citation.pageId || row.chunkChecksum !== citation.chunkChecksum
      || !digest(row.pageChecksum) || frozen.pageDigest !== row.pageChecksum
      || row.evidenceRevision !== citation.chunkEvidenceRevision || row.pageRevision !== citation.sourceRevision
      || frozen.chunkDigest !== `sha256:${citation.chunkChecksum}` || frozen.startByte !== citation.startByte
      || frozen.endByte !== citation.endByte || frozen.pageEvidenceRevision !== citation.sourceRevision
      || frozen.chunkEvidenceRevision !== citation.chunkEvidenceRevision || frozen.pageId !== citation.pageId
      || typeof citation.verifiedText !== 'string' || sha(citation.verifiedText) !== citation.chunkChecksum
      || row.inputSha256 !== sha(prompts.Document + citation.verifiedText.trim()) || !digest(row.vectorF32leSha256)
      || !Number.isFinite(row.queryDocumentCosine) || Math.abs(row.queryDocumentCosine) > 1.0001) {
      throw new Error('EG2_CANARY_CITATION_BINDING_MISMATCH');
    }
    return { chunkId: citation.chunkId, cosine: row.queryDocumentCosine, reason: null,
      receiptSha256, artifact: receipt.artifact, tokenizer: receipt.tokenizer };
  });
}
