import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { bindExternalDocEg2CanaryV1, readExternalDocEg2CanaryQueryBindingV1 } from './external-doc-eg2-canary-binding-v1.mjs';
const sha = v => createHash('sha256').update(v).digest('hex');
const digest = 'a'.repeat(64), revision = `sha256:${digest}`, query = 'test';
const prompts = {'Retrieval-query':'query: ',Document:'document: '};
const citation = {chunkId:'c',pageId:'p',chunkChecksum:sha('abc'),verifiedText:'abc',chunkEvidenceRevision:revision,sourceRevision:revision,startByte:1,endByte:4};
const frozen = {chunkId:'c',pageId:'p',pageDigest:digest,chunkDigest:`sha256:${citation.chunkChecksum}`,chunkEvidenceRevision:revision,pageEvidenceRevision:revision,startByte:1,endByte:4};
const receipt = {schema:'atlas.external-doc-eg2-readonly-probe.v1',writesPerformed:false,productionAdmission:false,
  dimensions:768,profile:'eg2-onnx-q8-mrl-768',artifact:digest,tokenizer:digest,
  query:{textSha256:sha(query),recipe:'Retrieval-query',documentRecipe:'Document',inputSha256:sha('query: test'),vectorF32leSha256:digest},
  rows:[{chunkId:'c',pageId:'p',pageChecksum:digest,chunkChecksum:citation.chunkChecksum,evidenceRevision:revision,pageRevision:revision,
    inputSha256:sha('document: abc'),vectorF32leSha256:digest,queryDocumentCosine:0.8}]};
function run(value = receipt, citations = [citation]) {
  const receiptBytes = Buffer.from(JSON.stringify(value));
  return bindExternalDocEg2CanaryV1({receiptBytes,receiptSha256:sha(receiptBytes),query,citations,prompts,frozenById:new Map([['c',frozen]])});
}
test('binds only independently matching citations and leaves other rows unavailable', () => {
  assert.equal(run()[0].cosine,0.8);
  assert.equal(run(receipt,[{...citation,chunkId:'other'}])[0].cosine,null);
  assert.throws(() => run(receipt,[{...citation,endByte:5}]), /BINDING_MISMATCH/);
});

test('derives query and representation bindings from the validated receipt', () => {
  const receiptBytes = Buffer.from(JSON.stringify(receipt));
  const input = { receiptBytes, receiptSha256: sha(receiptBytes), query, citations: [citation], prompts, frozenById: new Map([['c', frozen]]) };
  const binding = readExternalDocEg2CanaryQueryBindingV1(input);
  assert.equal(binding.queryDigest, sha(query));
  assert.equal(binding.queryVectorChecksum, revision);
  assert.match(binding.queryRecipeRevision, /^Retrieval-query:/);
  assert.match(binding.representationRevision, /^diagnostic-eg2:/);
  assert.throws(() => readExternalDocEg2CanaryQueryBindingV1({ ...input, query: 'other' }), /UNQUALIFIED/);
});
test('rejects substituted receipts, query recipes, duplicate rows and invalid scores', () => {
  assert.throws(() => bindExternalDocEg2CanaryV1({receiptBytes:Buffer.from('{}'),receiptSha256:digest}), /CHECKSUM_MISMATCH/);
  assert.throws(() => run({...receipt,query:{...receipt.query,recipe:'other'}}), /UNQUALIFIED/);
  assert.throws(() => run({...receipt,rows:[...receipt.rows,...receipt.rows]}), /DUPLICATE/);
  assert.throws(() => run({...receipt,rows:[{...receipt.rows[0],queryDocumentCosine:2}]}), /BINDING_MISMATCH/);
  assert.throws(() => run(receipt,[{...citation,verifiedText:'changed'}]), /BINDING_MISMATCH/);
});
