import { buildEg2Turbo8RevisionFieldsV1 } from './eg2-turbo8-projection-input-contract-v1.mjs';

const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const revision = value => typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value);

// This checks the saved readback contract. It cannot grant a write or establish
// the historical generation provenance of a point.
export function bindEg2Turbo8CanaryEvidenceV1(canary, proposals) {
  if (canary?.schema !== 'atlas.eg2-turbo8-source-bound-canary.v1' ||
      canary.identity?.read_only !== 'on' || canary.writesPerformed !== false ||
      canary.productionAdmission !== false || !digest(canary.sourceReceiptSha256) ||
      !digest(canary.sourceEvidenceSha256) || !Array.isArray(canary.results) ||
      canary.results.length !== proposals.length) throw new Error('CANARY_CONTRACT_INVALID');
  let cohort;
  return proposals.map(proposal => {
    const groups = canary.results.filter(g => g.collection === proposal.collection);
    if (groups.length !== 1 || groups[0].dimensions !== proposal.dimensions ||
        !Array.isArray(groups[0].cases) || groups[0].cases.length !== 8 ||
        canary.recipeRevision !== proposal.expectedRecipeRevision) throw new Error('CANARY_COLLECTION_MISMATCH');
    const fields = buildEg2Turbo8RevisionFieldsV1({
      representationRevision: proposal.proposedRegistryRevision,
      projectionRevision: proposal.expectedRecipeRevision, dimensions: proposal.dimensions
    });
    const ids = new Set();
    const cases = groups[0].cases.map(c => {
      if (!c.chunkRowId || ids.has(c.chunkRowId) || c.pointId !== c.chunkRowId ||
          c.representationId !== proposal.representationId ||
          c.proposedRepresentationRevision !== proposal.proposedRegistryRevision ||
          c.projectionRevision !== proposal.expectedRecipeRevision ||
          !revision(c.sourceRevision) || !revision(c.workspaceRevision) ||
          !c.sourceRef || !digest(c.inputSha256) || !digest(c.sourceProofChecksum) ||
          !digest(c.referenceSha256) || !digest(c.projectedSha256) || !digest(c.pointVectorSha256) ||
          c.currentSourceReadback?.status !== 'EXACT_CURRENT_BYTES' ||
          c.currentSourceReadback.spanVerified !== true || c.currentSourceReadback.inputDigestMatches !== true ||
          !Number.isFinite(c.cosine) || c.cosine < 0.999 || c.cosine > 1.000001 ||
          c.proposalState !== 'PROPOSAL_ONLY' || c.writeAuthorized !== false || c.productionAdmission !== false ||
          !Array.isArray(c.issues) || c.issues.some(i => !['WORKSPACE_BINDING_REQUIRED','PROJECTION_METADATA_REQUIRED'].includes(i))) {
        throw new Error('CANARY_POINT_UNQUALIFIED');
      }
      ids.add(c.chunkRowId);
      return { chunkRowId: c.chunkRowId, pointId: c.pointId, sourceRef: c.sourceRef,
        sourceRevision: c.sourceRevision, workspaceRevision: c.workspaceRevision,
        observedWorkspaceRevision: c.observedWorkspaceRevision, inputSha256: c.inputSha256,
        sourceProofChecksum: c.sourceProofChecksum, referenceSha256: c.referenceSha256,
        projectedSha256: c.projectedSha256, pointVectorSha256: c.pointVectorSha256,
        cosine: c.cosine, missing: c.missing, proposedRevisionFields: fields,
        historicalGenerationProven: false, writeAuthorized: false };
    });
    const identity = JSON.stringify(cases.map(c => [c.chunkRowId,c.sourceRef,c.sourceRevision,c.workspaceRevision,c.inputSha256]).sort((a,b) => a[0].localeCompare(b[0])));
    if (cohort !== undefined && cohort !== identity) throw new Error('CANARY_COHORT_MISMATCH');
    cohort = identity;
    return { collection: proposal.collection, cases };
  });
}
