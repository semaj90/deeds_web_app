import test from 'node:test';
import assert from 'node:assert/strict';
import { bindEg2Turbo8CanaryEvidenceV1 } from './eg2-turbo8-canary-proposal-evidence-v1.mjs';
import { eg2Turbo8Mrl512RecipeRevisionV1 } from './eg2-turbo8-projection-input-contract-v1.mjs';

function fixture() {
  const hash = 'a'.repeat(64), rev = 'sha256:' + hash;
  const recipe = eg2Turbo8Mrl512RecipeRevisionV1();
  const proposals = [768,512].map(dimensions => ({ collection:'c'+dimensions, dimensions,
    representationId:'r'+dimensions, proposedRegistryRevision:rev, expectedRecipeRevision:recipe }));
  const results = proposals.map(p => ({ collection:p.collection, dimensions:p.dimensions,
    cases:Array.from({length:8}, (_,i) => ({ chunkRowId:'id'+i, pointId:'id'+i,
      representationId:p.representationId, proposedRepresentationRevision:rev, projectionRevision:recipe,
      sourceRevision:rev, workspaceRevision:rev, sourceRef:'file'+i, inputSha256:hash,
      sourceProofChecksum:hash, referenceSha256:hash, projectedSha256:hash, pointVectorSha256:hash,
      currentSourceReadback:{status:'EXACT_CURRENT_BYTES',spanVerified:true,inputDigestMatches:true},
      cosine:0.9999, proposalState:'PROPOSAL_ONLY', writeAuthorized:false, productionAdmission:false,
      issues:['WORKSPACE_BINDING_REQUIRED'], missing:['projection_revision'] })) }));
  return { proposals, canary:{schema:'atlas.eg2-turbo8-source-bound-canary.v1', identity:{read_only:'on'},
    writesPerformed:false, productionAdmission:false, sourceReceiptSha256:hash, sourceEvidenceSha256:hash,
    recipeRevision:recipe, results} };
}

test('binds both collections without authorizing writes', () => {
  const {canary,proposals}=fixture();
  const bound=bindEg2Turbo8CanaryEvidenceV1(canary,proposals);
  assert.equal(bound[0].cases.length,8);
  assert.equal(bound[1].cases[0].historicalGenerationProven,false);
  assert.equal(bound[1].cases[0].proposedRevisionFields.mrl_transform_revision,'eg2-mrl-prefix-l2-f32-v1');
});
test('rejects substituted, stale, duplicate and nonfinite evidence', () => {
  for (const mutate of [c=>c.results[0].cases[0].pointId='wrong',
    c=>c.results[0].cases[0].cosine=NaN, c=>c.results[0].cases[0].currentSourceReadback.spanVerified=false,
    c=>c.results[0].cases[1]=c.results[0].cases[0], c=>c.results[1].cases[0].sourceRef='other',
    c=>c.results[0].cases[0].issues.push('CANONICAL_LINEAGE_MISMATCH')]) {
    const {canary,proposals}=fixture(); mutate(canary);
    assert.throws(()=>bindEg2Turbo8CanaryEvidenceV1(canary,proposals));
  }
});
