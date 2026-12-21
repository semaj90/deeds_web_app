import { readFileSync, realpathSync, createWriteStream, writeFileSync } from 'node:fs';
import { resolve, relative, isAbsolute, extname, basename } from 'node:path';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { segmentMarkdownSectionsV1, segmentMarkdownIdentityV1 } from './lib/markdown-section-segmenter-v1.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const raw = readFileSync('.tmp/review/wave35-structural-corpus-v1.json');
const corpus = JSON.parse(raw), root = realpathSync('.');
if (corpus.rows.length !== 2048 || sha(JSON.stringify(corpus.rows)) !== corpus.rowsSha256) throw Error('CORPUS_CHECKSUM');
const languages = { '.ts':'typescript', '.mts':'typescript', '.cts':'typescript', '.tsx':'tsx', '.js':'javascript',
  '.mjs':'javascript', '.cjs':'javascript', '.py':'python', '.go':'go', '.rs':'rust', '.c':'c', '.cpp':'cpp', '.cc':'cpp', '.svelte':'svelte' };
const endpoint = 'http://127.0.0.1:8095';
async function post(route, body) {
  const response = await fetch(endpoint + route, { method:'POST', headers:{'content-type':'application/json'},
    body:JSON.stringify(body), signal:AbortSignal.timeout(20000), redirect:'error' });
  if (!response.ok) throw Error('HTTP_' + response.status);
  return response.json();
}
async function inspect(row) {
  const path = realpathSync(resolve(root, row.sourceRef)), rel = relative(root, path);
  if (rel.startsWith('..') || isAbsolute(rel)) throw Error('SOURCE_SCOPE');
  const bytes = readFileSync(path);
  if ('sha256:' + sha(bytes) !== row.sourceRevision || sha(bytes.subarray(row.byteStart,row.byteEnd)) !== row.contentSha256)
    throw Error('SOURCE_DRIFT');
  const language = languages[extname(path).toLowerCase()] ?? null;
  const text = new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(row.byteStart,row.byteEnd));
  const output = { ordinal:row.ordinal, candidateId:row.rowId, canonicalId:row.canonicalId, sourceRef:row.sourceRef,
    sourceRevision:row.sourceRevision, workspaceRevision:row.workspaceRevision, byteStart:row.byteStart,
    byteEnd:row.byteEnd, contentSha256:row.contentSha256, language, split:row.split,
    canonicalSymbolId:null, symbolVersionId:null, treeNodeId:null, declarations:[], relations:[], sections:[],
    domain:null, concepts:[], entities:[], classification:null, featureMaskU16:0, observations:[], status:'PROPOSAL_ONLY', errors:[] };
  const observe = (ordinal, producer, value, evidence) => {
    if (!Number.isFinite(value)) throw Error('FEATURE_NONFINITE');
    output.featureMaskU16 |= 1 << ordinal;
    output.observations.push({ ordinal, producer, value, evidence });
  };
  // Static span follows the existing rank projection recipe. It is independent of a query.
  observe(12,'byte-span-log-norm-v1',Math.min(1,Math.log1p(row.byteEnd-row.byteStart)/10),row.contentSha256);
  if (extname(path).toLowerCase() === '.md' && bytes.length <= 200000) {
    output.sections = segmentMarkdownSectionsV1({sourceBytes:bytes,sourceRef:row.sourceRef,
      sourceRevision:row.sourceRevision,workspaceRevision:row.workspaceRevision})
      .filter(s => s.startByte < row.byteEnd && s.endByte > row.byteStart).slice(0,32).map(segmentMarkdownIdentityV1);
  }
  if (language && bytes.length <= 50000) {
    try {
      const ast = await post('/ast/chunk',{source:new TextDecoder('utf-8',{fatal:true}).decode(bytes),language,
        filePath:row.sourceRef,sourceRef:row.sourceRef,sourceRevision:row.sourceRevision,workspaceRevision:row.workspaceRevision});
      if (ast.schema !== 'atlas.ast.evidence.v1' || ast.source_revision !== row.sourceRevision ||
          ast.workspace_revision !== row.workspaceRevision || ast.source_ref !== row.sourceRef || ast.scan_completeness !== 'COMPLETE')
        throw Error('AST_IDENTITY_OR_COMPLETENESS');
      output.astProducer = {engine:ast.engine,revision:ast.engine_version,syntax:ast.syntax_status};
      const keys = new Set();
      for (const c of ast.chunks) {
        if (!Number.isSafeInteger(c.start_byte) || !Number.isSafeInteger(c.end_byte) || c.start_byte < 0 ||
            c.end_byte > bytes.length || c.end_byte <= c.start_byte) throw Error('AST_SPAN_INVALID');
        const span = bytes.subarray(c.start_byte,c.end_byte);
        new TextDecoder('utf-8',{fatal:true}).decode(span);
        keys.add(c.upstream_chunk_id);
        if (c.start_byte < row.byteEnd && c.end_byte > row.byteStart) output.declarations.push({
          observationKey:c.upstream_chunk_id, kind:c.kind, nodeType:c.node_type, name:c.name,
          byteStart:c.start_byte,byteEnd:c.end_byte,sha256:sha(span) });
      }
      const selected = new Set(output.declarations.map(c=>c.observationKey));
      output.relations = ast.edges.filter(e=>selected.has(e.from_evidence_key) || selected.has(e.to_evidence_key))
        .map(e=>({from:e.from_evidence_key,to:e.to_evidence_key,type:e.type,resolved:e.resolved,
          resolution:e.resolution,occurrenceByteSpans:e.occurrence_byte_spans??[],
          endpointsObserved:keys.has(e.from_evidence_key)&&keys.has(e.to_evidence_key)}));
    } catch (e) { output.errors.push('AST:' + e.message); output.declarations=[]; output.relations=[]; }
  } else if (language) output.errors.push('AST_SOURCE_SIZE_LIMIT');
  try {
    const p = await post('/classify',{text, title:basename(path),language:language??undefined,sourceRef:row.sourceRef,
      sourceRevision:row.sourceRevision,workspaceRevision:row.workspaceRevision});
    if (p.sourceRef !== row.sourceRef || p.sourceRevision !== row.sourceRevision ||
        p.workspaceRevision !== row.workspaceRevision || p.canonicalAuthority !== false || p.writesPerformed !== false)
      throw Error('CLASSIFICATION_IDENTITY');
    output.domain = p.atlasdomCandidate??null;
    output.classification = {label:p.domain,ruleMatched:p.signal?.ruleMatched,revision:p.signal?.classifierRevision,
      mappingRevision:p.signal?.mappingRevision,checksum:p.proposalChecksum,ontologyLabels:p.ontologyLabels};
    output.concepts = (p.ontologyLabels??[]).map(label=>({label,qualification:'PROPOSED_LABEL'}));
  } catch(e) { output.errors.push('CLASSIFY:' + e.message); }
  return output;
}

const stream = createWriteStream('.tmp/review/wave35-frozen-structural-features-v2.ndjson');
const digest = createHash('sha256'), counts = {rows:0,ast:0,sections:0,domain:0,conceptProposals:0,relations:0,errors:0,canonicalSymbols:0};
for (let offset=0;offset<corpus.rows.length;offset+=4) {
  const batch = await Promise.all(corpus.rows.slice(offset,offset+4).map(inspect));
  for (const r of batch) {
    const line = JSON.stringify(r)+'\n'; digest.update(line);
    if (!stream.write(line)) await once(stream,'drain');
    counts.rows++; counts.ast+=Number(Boolean(r.astProducer)); counts.sections+=r.sections.length;
    counts.domain+=Number(Boolean(r.domain)); counts.conceptProposals+=r.concepts.length;
    counts.relations+=r.relations.length; counts.errors+=Number(r.errors.length>0);
  }
}
stream.end(); await once(stream,'finish');
const receipt = {schema:'atlas.wave35.frozen-structural-features.v1', inputSha256:sha(raw),
  ndjsonSha256:digest.digest('hex'),counts, canonicalAuthority:false,productionAdmission:false,trainingEligible:false,
  limitations:['Entities and LSP symbol versions require independent registry joins','Feature mask contains only static span observations; query scores require a query','Local sidecar observations are proposals']};
writeFileSync('.tmp/review/wave35-frozen-structural-features-v2-receipt.json',JSON.stringify(receipt,null,2)+'\n');
console.log(JSON.stringify(receipt));
