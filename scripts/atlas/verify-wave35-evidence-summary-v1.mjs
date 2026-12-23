import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { resolve, relative, isAbsolute } from 'node:path';
const sha = b => createHash('sha256').update(b).digest('hex');
const path = process.argv[2] ?? '.tmp/review/wave35-evidence-summary-v3.json';
if (!/^\.tmp\/review\/wave35-evidence-summary-v[0-9]+\.json$/.test(path)) throw Error('SUMMARY_PATH_INVALID');
const raw = readFileSync(path), report = JSON.parse(raw);
const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
if (head !== report.head || report.canonicalAuthority || report.productionAdmission ||
    report.trainingEligible || report.writesPerformed) throw Error('SUMMARY_AUTHORITY_OR_HEAD');
for (const group of [report.artifacts, report.reviewedLocalFiles]) {
  const seen = new Set();
  for (const item of group) {
    const rel = relative(resolve('.'), resolve(item.path));
    if (rel.startsWith('..') || isAbsolute(rel) || seen.has(item.path) ||
        sha(readFileSync(item.path)) !== item.sha256) throw Error('SUMMARY_FILE_INVALID:' + item.path);
    seen.add(item.path);
  }
}
if (report.deployedReadOnlyFollowup) {
  const {bm25,mcp,ace}=report.deployedReadOnlyFollowup;
  if (!bm25.assessment.deployedQualifiedProof || bm25.workspaceAdmission || bm25.requestedPacketMemberships !== 0 ||
      !mcp.surfaces.trace.stable || !mcp.surfaces['atlas-tools'].stable || mcp.authorizationProven ||
      ace.tokens > 4096 || !ace.sourceVerified || ace.graphAdmitted || ace.executionAuthorized)
    throw Error('SUMMARY_DEPLOYED_FOLLOWUP_GATE');
}
if (report.declarationProposal && (report.declarationProposal.verifiedRows !== 32 ||
    report.declarationProposal.depthVerified !== 32 || report.declarationProposal.originalCandidatesModified ||
    report.declarationProposal.productionAdmission)) throw Error('SUMMARY_DECLARATION_GATE');
if (report.triageFixtureFollowup && (report.triageFixtureFollowup.testsPassed !== 16 ||
    report.triageFixtureFollowup.detectedMutations.length !== 4 || report.triageFixtureFollowup.taskClosed ||
    report.triageFixtureFollowup.executionAuthorized)) throw Error('SUMMARY_TRIAGE_FIXTURE_GATE');
if (report.symbolAlignmentFollowup && (report.symbolAlignmentFollowup.results.length !== 2 ||
    report.symbolAlignmentFollowup.results.some(r => !r.bindingVerified || r.targetChunkCount !== 0 || r.casEligible) ||
    report.symbolAlignmentFollowup.writesPerformed)) throw Error('SUMMARY_SYMBOL_ALIGNMENT_GATE');
if (report.symbolVersionToolFollowup && (report.symbolVersionToolFollowup.verified.length !== 5 ||
    report.symbolVersionToolFollowup.productionAdmission)) throw Error('SUMMARY_SYMBOL_VERSION_GATE');
const ppr = report.witnessPprFeatures;
if (report.featureEvidenceDdl) {
  const receipt = JSON.parse(readFileSync('.tmp/review/wave35-feature-evidence-ddl-test-v3.json', 'utf8'));
  if (receipt.ddlApplied || receipt.writesPerformed || receipt.cases.length !== 36 ||
      receipt.upSha256 !== sha(readFileSync('.tmp/review/wave35-feature-evidence-proposed-up.sql')) ||
      receipt.downSha256 !== sha(readFileSync('.tmp/review/wave35-feature-evidence-proposed-down.sql')) ||
      report.featureEvidenceDdl.cases !== receipt.cases.length ||
      receipt.existing.rejected !== '0' || report.featureEvidenceDdl.queryRows !== receipt.existing.query_rows)
    throw Error('SUMMARY_FEATURE_EVIDENCE_DDL_INVALID');
}
if (report.representationAuthority !== undefined) {
  const read = name => JSON.parse(readFileSync('.tmp/review/wave35-' + name + '-v1.json', 'utf8'));
  const bridge = read('representation-bridge-readback'), catalog = read('representation-catalog');
  const refusal = read('packet-revision-refusal'), graph = read('target-graph-manifest');
  const { sha256, ...graphBody } = graph;
  const r = report.representationAuthority;
  const distribution = read('packet-revision-distribution'), positive = read('positive-packet-revision');
  const projectionOwner = read('representation-projection-owner');
  const parity = read('eg2-packet-registry-parity');
  const producerReadback = JSON.parse(readFileSync('.tmp/review/wave35-eg2-packet-binding-readonly-v13.json', 'utf8'));
  const recoveryPlan = JSON.parse(readFileSync('.tmp/review/wave35-eg2-fp32-recovery-plan-v1.json', 'utf8'));
  const scopeReadback = JSON.parse(readFileSync('.tmp/review/wave35-eg2-recompute-scope-readback-v1.json', 'utf8'));
  if (scopeReadback.scopeSha256 !== sha(readFileSync('.tmp/review/wave35-eg2-recompute-scope-v2.json')) ||
      scopeReadback.verified !== 7 || scopeReadback.excluded !== 1 ||
      scopeReadback.executionAuthorized !== false || scopeReadback.writesPerformed !== false ||
      JSON.stringify(r.fp32RecomputeScope) !== JSON.stringify(scopeReadback))
    throw Error('SUMMARY_EG2_RECOMPUTE_SCOPE_INVALID');
  const archiveAudit = JSON.parse(readFileSync('.tmp/review/wave35-eg2-fp32-archive-audit-v1.json', 'utf8'));
  const archiveBytes = readFileSync('.tmp/review/eg2-10240-fp32.f32');
  const archiveIds = JSON.parse(readFileSync('.tmp/review/eg2-10240-ids.json', 'utf8'));
  const archiveReceipt = JSON.parse(readFileSync('.tmp/review/p3-mrl-tournament-10240-v1.json', 'utf8'));
  if (sha(archiveBytes) !== archiveAudit.inputs.archiveSha256 ||
      'sha256:' + sha(Buffer.concat([archiveBytes, Buffer.from(archiveIds.join('\n'))])) !== archiveReceipt.cohortSha256 ||
      archiveAudit.results.some((r,i) => {
        const p = recoveryPlan.proposals[i], n = archiveIds.indexOf(p.chunkRowId);
        return r.chunkRowId !== p.chunkRowId || r.ordinal !== (n < 0 ? null : n) ||
          r.rowSha256 !== (n < 0 ? null : sha(archiveBytes.subarray(n*3072,(n+1)*3072)));
      }) ||
      JSON.stringify(r.fp32ArchiveAudit) !== JSON.stringify(archiveAudit.results.map(x => x.status)))
    throw Error('SUMMARY_EG2_ARCHIVE_READBACK_INVALID');
  if (recoveryPlan.inputSha256 !== sha(readFileSync('.tmp/review/wave35-eg2-packet-binding-readonly-v13.json')) ||
      recoveryPlan.writesPerformed !== false || recoveryPlan.gpuExecuted !== false ||
      recoveryPlan.proposals.length !== producerReadback.results.length ||
      recoveryPlan.proposals.some((p,i) => p.chunkRowId !== producerReadback.results[i].chunkRowId ||
        p.classification !== producerReadback.results[i].recovery))
    throw Error('SUMMARY_EG2_RECOVERY_PLAN_INVALID');
  const recoveryCounts = producerReadback.results.reduce((a,x) => (a[x.recovery ?? 'UNCLASSIFIED'] = (a[x.recovery ?? 'UNCLASSIFIED'] ?? 0) + 1,a), {});
  if (JSON.stringify(recoveryCounts) !== JSON.stringify(r.localProducerReadback?.recovery))
    throw Error('SUMMARY_EG2_RECOVERY_CLASSIFICATION_INVALID');
  if (producerReadback.writesPerformed !== false || producerReadback.productionAdmission !== false ||
      r.localProducerReadback?.candidates !== producerReadback.candidates ||
      r.localProducerReadback?.bound !== producerReadback.results.filter(x => x.status === 'BOUND_READ_ONLY').length ||
      r.localProducerReadback?.digestMismatch !== producerReadback.results.filter(x => x.status === 'EG2_CANONICAL_READBACK_FP32_DIGEST_MISMATCH').length ||
      r.localProducerReadback?.missingReceipt !== producerReadback.results.filter(x => x.status === 'EG2_CANONICAL_READBACK_ROW_MISSING').length)
    throw Error('SUMMARY_EG2_PRODUCER_READBACK_INVALID');
  const bridgeRaw = readFileSync('.tmp/review/wave35-representation-bridge-audit-v1.json');
  const bridgeAudit = JSON.parse(bridgeRaw);
  if (r.localProducerRegistryParity !== true || parity.matchesExistingProjectionOwner !== true ||
      parity.inputSha256 !== sha(bridgeRaw) || parity.registryRevision !== bridgeAudit.registryDigest ||
      parity.invalidDimensionRejected !== true || parity.writesPerformed !== false ||
      r.producerWriteAuthorized !== false) throw Error('SUMMARY_EG2_PACKET_PARITY_INVALID');
  const draft = read('packet-representation-draft-test');
  const draftBase = 'sveltekit-frontend/drizzle/manual/20261223_atlas_packet_source_representation_revision_DRAFT';
  if (JSON.stringify(r.packetRevisionDistribution) !== JSON.stringify(distribution.rows) ||
      r.draftCheckCases !== draft.results.length || r.draftApplied !== false || draft.ddlExecuted !== false ||
      draft.upSha256 !== sha(readFileSync(draftBase+'.sql')) ||
      draft.downSha256 !== sha(readFileSync(draftBase+'.rollback.sql')) ||
      r.positiveRevisionEncoder !== (positive.packets[0]?.encoder_revision ?? null) ||
      r.projectionOwnerColumns !== projectionOwner.columns.length ||
      r.projectionOwnerMatches !== projectionOwner.matches.length || projectionOwner.integerMappingProven !== false ||
      distribution.writesPerformed !== false || positive.integerDigestBridgeProven !== false)
    throw Error('SUMMARY_PACKET_REVISION_DISTRIBUTION_INVALID');
  if (r.matchingEmbeddingMetadata !== bridge.matchingEmbeddingMetadata ||
      r.legacyZeroPackets !== bridge.legacyZeroPackets ||
      r.refusedPackets !== refusal.blocked || refusal.inferredIntegerRevision !== false ||
      catalog.bridgeAuthority !== false || bridge.integerDigestBridgeProven !== false ||
      sha256 !== 'sha256:' + sha(JSON.stringify(graphBody)) ||
      JSON.stringify(r.targetGraphSnapshots) !== JSON.stringify(graph.results.map(x => x.snapshots.length)) ||
      r.graphAdmission !== false || graph.graphAdmission !== false || graph.writesPerformed !== false)
    throw Error('SUMMARY_REPRESENTATION_AUTHORITY_INVALID');
}
if (report.spanBoundReview !== undefined) {
  const r=report.spanBoundReview, raw=readFileSync('.tmp/review/wave35-span-bound-review-v1.json');
  const {proposalChecksum,...proposal}=JSON.parse(raw);
  if (r.inputSha256!==sha(raw) || proposalChecksum!==sha(JSON.stringify(proposal)) ||
      r.packets!==proposal.packets.length || r.members!==proposal.packets.reduce((n,p)=>n+p.members.length,0) ||
      !r.exactSourceSpansVerified || r.executionAllowed || r.productionAdmission || r.writesPerformed)
    throw Error('SUMMARY_SPAN_BOUND_REVIEW_INVALID');
}
if (report.toolObservationReadback !== undefined) {
  const tool=report.toolObservationReadback, span=report.packetSpanReadback;
  const research=readFileSync('.tmp/review/wave35-live-deep-research-v1.json');
  const spans=readFileSync('.tmp/review/wave35-packet-span-uniqueness-v1.json');
  if (tool.sourceSha256!==sha(research) || tool.sample.observedInvocations!==1 ||
      tool.executionUtility!==null || tool.processFit!==null || tool.historicalSuccessRate!==null ||
      span.inputSha256!==sha(spans) || span.exactBytes!==33 || span.normalizedOnly!==0 ||
      span.workspaceAdmission || span.productionAdmission || span.writesPerformed)
    throw Error('SUMMARY_TOOL_OR_SPAN_READBACK_INVALID');
}
if (report.mcpRegistrationProof !== undefined) {
  const rawInventory=readFileSync('.tmp/review/wave35-mcp-live-surface-v1.json');
  const trace=JSON.parse(rawInventory).servers.trace.surface;
  const proof=JSON.parse(readFileSync('.tmp/review/wave35-mcp-registration-proof-v1.json','utf8'));
  const names=new Set(trace.tools.map(t=>t.ref.toolName));
  if (JSON.stringify(report.mcpRegistrationProof)!==JSON.stringify(proof) ||
      proof.inventorySha256!==sha(rawInventory) || proof.traceSurfaceRevision!==trace.toolSurfaceRevision ||
      proof.liveTraceCount!==names.size || proof.sourceRegistrationChecks.length!==2 ||
      proof.sourceRegistrationChecks.some(c=>!names.has(c.name)||!c.sourceReadOnlyHint||c.sourceDestructiveHint!==false||!c.sourceBatchAllowed) ||
      proof.toolCalls!==0 || proof.authorizationProven || proof.productionAdmission)
    throw Error('SUMMARY_MCP_REGISTRATION_PROOF_INVALID');
}
if (report.rebindSymbolJoins !== undefined) {
  const o=JSON.parse(readFileSync('.tmp/review/wave35-rebind-symbol-join-diagnostics-v4.json','utf8'));
  const r=report.rebindSymbolJoins;
  if(r.declarations!==o.results.length || r.sourceMatches!==o.results.filter(x=>x.sourceMatches>0).length ||
    r.byteMatches!==o.results.filter(x=>x.offsets.some(y=>y.registryBytesMatch)).length ||
    r.workspaceMatches!==o.results.filter(x=>x.offsets.some(y=>y.sameWorkspace)).length ||
    r.exactActiveMatches!==o.results.filter(x=>x.exactActiveMatches===1).length ||
    o.writesPerformed!==false) throw Error('SUMMARY_SYMBOL_JOINS_INVALID');
}
if (report.fixtureSensitivity !== undefined) {
  const o=JSON.parse(readFileSync('.tmp/review/wave35-triage-fixture-sensitivity-v1.json','utf8'));
  const r=report.fixtureSensitivity;
  if(r.cases!==o.results.length || r.detected!==o.results.filter(x=>x.expectedFailure&&x.exitCode===1).length ||
    r.canonicalFilesChanged!==false || r.executionGrant!==null || r.taskClosed!==false)
    throw Error('SUMMARY_FIXTURE_SENSITIVITY_INVALID');
}
if (report.rebindFeatures !== undefined) {
  const o=JSON.parse(readFileSync('.tmp/review/wave35-rebind-features-v3.json','utf8'));
  const r=report.rebindFeatures;
  if(r.rows!==o.rows || JSON.stringify(r.availableCounts)!==JSON.stringify(o.availableCounts) ||
    JSON.stringify(r.mask)!==JSON.stringify([...new Set(o.masks)]) || !r.arrowParity || !r.atenCpuParity ||
    o.productionAdmission!==false || o.writesPerformed!==false) throw Error('SUMMARY_REBIND_FEATURES_INVALID');
}
if (report.rebindQuery !== undefined) {
  const o=JSON.parse(readFileSync('.tmp/review/wave35-rebind-query-observations-v2.json','utf8'));
  const r=report.rebindQuery;
  if(r.candidates!==o.observations.length || r.lexicalPositive!==o.observations.filter(x=>x.bm25>0).length ||
    r.identicalModelRevision!==(o.queryModelRevision===o.documentModelRevision) ||
    r.qualification!=='DIAGNOSTIC_ONLY' || o.writesPerformed!==false) throw Error('SUMMARY_QUERY_INVALID');
}
if (report.rebindRepresentation !== undefined) {
  const o=JSON.parse(readFileSync('.tmp/review/wave35-rebind-representation-v1.json','utf8'));
  const r=report.rebindRepresentation;
  if(r.matchingMembers!==o.checks.filter(x=>x.matches).length || r.proposedRevision!==o.proposedRevision ||
    r.packetRevisionBindingVerified!==false || o.writesPerformed!==false) throw Error('SUMMARY_REPRESENTATION_INVALID');
}
if (report.rebindRevisionOwners !== undefined) {
  const o=JSON.parse(readFileSync('.tmp/review/wave35-packet-revision-owner-audit-v1.json','utf8'));
  const e=JSON.parse(readFileSync('.tmp/review/wave35-rebind-eg2-input-v1.json','utf8'));
  const r=report.rebindRevisionOwners, v=report.rebindEg2Input;
  if(r.packets!==o.results.length || r.graphSnapshots!==o.results.reduce((n,x)=>n+x.graphSnapshots.length,0) ||
    r.queryFeatureRows!==o.results.reduce((n,x)=>n+x.featureRows.length,0) ||
    v.members!==e.results.reduce((n,x)=>n+x.members.length,0) || v.inputMatches!==e.inputMatches ||
    v.vectorValid!==e.vectorValid || v.projectionAdmission!==false || e.writesPerformed!==false ||
    o.writesPerformed!==false) throw Error('SUMMARY_REVISION_OWNERS_INVALID');
}
if (report.rebindProjectionPreflight !== undefined) {
  const p=JSON.parse(readFileSync('.tmp/review/wave35-rebind-projection-preflight-v1.json','utf8'));
  const r=report.rebindProjectionPreflight;
  if(r.packets!==p.results.length || r.ready!==p.results.filter(x=>x.projectionReady).length ||
    r.missingChunkProducer!==p.results.reduce((n,x)=>n+x.missingChunkProducer,0) ||
    p.executionAllowed!==false || p.writesPerformed!==false) throw Error('SUMMARY_PROJECTION_PREFLIGHT_INVALID');
}
if (report.packetRebindSimulation !== undefined) {
  const s=JSON.parse(readFileSync('.tmp/review/wave35-packet-rebind-cas-simulation-v1.json','utf8'));
  const p=report.packetRebindSimulation;
  if(p.packets!==s.results.length || p.members!==s.results.reduce((n,r)=>n+r.members,0) ||
    !s.results.every(r=>r.staleRejected && r.abortRejected && r.inputUnchanged) ||
    p.requiredProducerRevision!=='UNRESOLVED' || p.executionAllowed!==false || s.writesPerformed!==false)
    throw Error('SUMMARY_PACKET_SIMULATION_INVALID');
}
if (report.packetRebindReview !== undefined) {
  const p=JSON.parse(readFileSync('.tmp/review/wave35-packet-rebind-review-v1.json','utf8'));
  const r=report.packetRebindReview;
  if(r.packets!==p.reviews.length || r.members!==p.reviews.reduce((n,v)=>n+v.members.length,0) ||
    r.executionAllowed!==false || p.reviews.some(v=>v.executionAllowed!==false) ||
    p.writesPerformed!==false) throw Error('SUMMARY_PACKET_REVIEW_INVALID');
}
if (report.wholePacketRebindReview !== undefined) {
  const p=JSON.parse(readFileSync('.tmp/review/wave35-whole-packet-rebind-plan-v1.json','utf8'));
  const w=report.wholePacketRebindReview;
  if(w.packets!==p.results.length || w.exactHistorical!==p.results.filter(r=>r.exactHistoricalMembership).length ||
    w.members!==p.results.reduce((n,r)=>n+r.memberCount,0) || w.casEligible!==false ||
    p.casEligible!==false || p.writesPerformed!==false) throw Error('SUMMARY_WHOLE_PACKET_REBIND_INVALID');
}
if (report.historicalChunkReuse !== undefined) {
  const plan = JSON.parse(readFileSync('.tmp/review/wave35-historical-chunk-reuse-v2.json','utf8'));
  const policy = JSON.parse(readFileSync('.tmp/review/wave35-historical-reuse-policy-v1.json','utf8'));
  const links = JSON.parse(readFileSync('.tmp/review/wave35-reusable-chunk-memberships-v2.json','utf8'));
  const h = report.historicalChunkReuse;
  if (h.targetWorkspace !== plan.targetWorkspace || h.declarations !== plan.results.length ||
    h.fullyCovered !== plan.results.filter(r=>r.coverage.missingBytes===0).length ||
    h.overlappingChunks !== plan.results.reduce((n,r)=>n+r.chunks.length,0) ||
    h.boundHistoricalMemberships !== links.results.reduce((n,r)=>n+r.sourceBoundMemberships,0) ||
    JSON.stringify(h.policyCounts)!==JSON.stringify(policy.counts) || h.casEligible!==false ||
    plan.writesPerformed!==false || policy.writesPerformed!==false || links.writesPerformed!==false)
    throw Error('SUMMARY_HISTORICAL_REUSE_INVALID');
}
if (report.symbolSourceAuthorityReconciliation !== undefined) {
  const source = JSON.parse(readFileSync('.tmp/review/wave35-symbol-source-authority-v1.json', 'utf8'));
  const s = report.symbolSourceAuthorityReconciliation;
  if (s.admittedWorkspace !== source.admittedWorkspace || s.selectedWorkspace !== source.selectedWorkspace ||
      s.candidates !== source.results.length || s.admittedSourceBindings !== source.results.filter(r => r.sourceBindingQualified).length ||
      s.admittedChunkCount !== source.results.reduce((n,r) => n + r.admittedWorkspaceChunkCount,0) ||
      s.currentWorkspaceAuthorityEstablished !== false || s.casEligible !== false ||
      source.writesPerformed !== false) throw Error('SUMMARY_SYMBOL_SOURCE_AUTHORITY_INVALID');
}
if (report.packetTransactionGuard !== undefined) {
  const tests = JSON.parse(readFileSync('.tmp/review/wave35-packet-transaction-tests-v2.json', 'utf8'));
  if (!tests.success || tests.numFailedTests !== 0 || tests.numPassedTests !== report.packetTransactionGuard ||
      tests.numPassedTests < 22 || tests.testResults.some(s => s.status !== 'passed'))
    throw Error('SUMMARY_PACKET_TRANSACTION_GUARD_INVALID');
}
if (report.completedTopologyDiagnostic && (report.completedTopologyDiagnostic.cohort.checked !== 2048 ||
    report.completedTopologyDiagnostic.cohort.replacementCount !== 22 ||
    report.completedTopologyDiagnostic.cohort.splitConflicts !== 0 ||
    report.completedTopologyDiagnostic.emeans.rows !== 2048 || !report.completedTopologyDiagnostic.emeans.converged ||
    report.completedTopologyDiagnostic.emeans.productionAdmission)) throw Error('SUMMARY_TOPOLOGY_GATE');
if (report.sameModelDiagnostic && (report.sameModelDiagnostic.features.rows !== 64 ||
    report.sameModelDiagnostic.features.availableCells !== 512 ||
    report.sameModelDiagnostic.dense.checkedScores !== 256 ||
    report.sameModelDiagnostic.dense.maxError > 1e-7 ||
    report.sameModelDiagnostic.dense.canonicalDocumentVectorsVerified ||
    report.admittedSourceCanaries.casEligible !== 0 || report.admittedSourceCanaries.writesPerformed))
  throw Error('SUMMARY_SAME_MODEL_OR_LINEAGE_GATE_INVALID');
if (ppr.afterAvailableCells - ppr.beforeAvailableCells !== ppr.verifiedPprCells ||
    report.taskPpr.readback.graphAdmission || report.taskPpr.ace.taskClosed ||
    report.lineageCanaryFunnel.productionAdmission || report.symbolJoinFunnel.counts.active !== 0)
  throw Error('SUMMARY_GATE_INVALID');
const result = { schema: 'atlas.wave35.evidence-summary-readback.v1', summarySha256: sha(raw),
  head, artifactsVerified: report.artifacts.length, localFilesVerified: report.reviewedLocalFiles.length,
  workspaceAuthority: 'UNVERIFIED', productionAdmission: false, trainingEligible: false };
writeFileSync(path.replace('evidence-summary-', 'evidence-summary-readback-'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result));
