import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
const base = '.tmp/review/';
const sha = b => createHash('sha256').update(b).digest('hex');
const names = {
  corpus:'wave48-frozen-enriched-v4.json', sources:'wave48-evaluation-source-readback-v1.json',
  evaluation:'wave48-frozen-evaluation-summary-v1.json', wire:'wave48-frozen-query-feature-wire-v2.json',
  provenance:'wave48-frozen-feature-provenance-v2.json', binary:'wave48-frozen-binary-diagnostic-v1.json',
  emeans:'wave48-emeans-diagnostic-v1.json',
  lineage:'wave48-source-lineage-proposal-v2.json', authority:'wave48-trusted-workspace-probe-v1.json',
  ace:'wave48-ranked-ace-readback-v2.json', go:'wave48-go-authenticated-readback-v2.json',
  mcp:'wave48-live-mcp-inventory-v2.json', schema:'wave48-schema-ownership-v1.json',
  repair:'wave48-top10-isolated-readback-v2.json', docs:'wave48-doc-capture-readback-v2.json',
};
const raw = Object.fromEntries(Object.entries(names).map(([k,v])=>[k,readFileSync(base+v)]));
const r = Object.fromEntries(Object.entries(raw).map(([k,v])=>[k,JSON.parse(v)]));
if (r.evaluation.corpusSha256!==r.corpus.payloadSha256 || r.wire.rows!==64 ||
    r.provenance.observationSha256!==r.wire.observationSha256 || r.ace.sourceSpans!==3 ||
    r.go.results.some(x=>!x.pgIdentityMatched || x.localSourceBytes!=='MATCH')) throw Error('GATE_BINDING');
const report = {schema:'atlas.wave48.frozen-gates.v1',
  artifacts:Object.fromEntries(Object.entries(names).map(([k,v])=>[v,sha(raw[k])])),
  corpus:{rows:r.corpus.rows,ordinalEpoch:r.corpus.ordinalEpoch,historicalSymbolRows:r.corpus.historicalSymbolRows,
    historicalTreeRows:r.corpus.historicalTreeRows,reviewedDomain:0,...r.sources.counts},
  retrieval:{positiveQueries:r.evaluation.positiveQueries,metrics:r.evaluation.overall,
    labels:'PROVISIONAL_SOURCE_MATCH',negativeAbstentionMeasured:false},
  features:{rows:r.wire.rows,availableCells:r.wire.availableCells,totalCells:832,
    maskHistogram:r.wire.maskHistogram,arrowCpuBitExact:r.wire.arrowCpuBitExact,
    binaryCpuParity:r.binary.cpuCodecParity,nativeSimdParity:r.binary.nativeSimdParity},
  topology:{matrixSha256:r.emeans.matrixSha256,iterations:r.emeans.iterations,
    meanCosine:r.emeans.meanCosine,somBinding:'UNPROVEN'},
  lineage:{proposals:r.lineage.proposals.length,rejections:r.lineage.rejected.length,
    workspaceAuthority:r.authority.authority?.status,reason:r.authority.authority?.reason},
  ace:{tokens:r.ace.promptTokens,sourceSpans:r.ace.sourceSpans,semanticReview:r.ace.semanticReview},
  go:{historicalWorkspace:r.go.workspaceRevision,matched:r.go.results.filter(x=>x.pgIdentityMatched).length},
  mcp:{toolCount:r.mcp.toolCount,status:r.mcp.status},
  schema:{owners:r.schema.owners.length,migrationApplied:false},
  docs:r.docs.counts,repair:{task:r.repair.task,tests:r.repair.testCounts,canonicalTaskClosed:false},
  canonicalAuthority:false,productionAdmission:false,trainingEligible:false};
writeFileSync(base+'wave48-frozen-gates-v3.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({corpus:report.corpus,features:report.features,lineage:report.lineage,ace:report.ace}));
