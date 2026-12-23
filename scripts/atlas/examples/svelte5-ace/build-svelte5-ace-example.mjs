#!/usr/bin/env node
// Offline proposal generator. No DB, network, or canonical admission.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const capturePath = 'docs/.okf/engineering-acquisition/utf8-v2-direct/sveltekit-llms-txt/raw/svelte.dev-docs-kit-llms.txt.md';
const ontologyPath = '.okf/ontologies/atlas-domain-taxonomy-v1.obo';
const metadataPath = capturePath.replace(/\.md$/, '.json');
const sha = x => 'sha256:' + createHash('sha256').update(x).digest('hex');
const stable = x => JSON.stringify(x, (_k, v) =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
const section = (data, status, revision, evidence_refs = []) => ({status, revision, evidence_refs, data});

export function buildExample(capture, ontology, metadata) {
  const sourceRevision = sha(capture);
  if ('sha256:' + metadata.raw_checksum !== sourceRevision) throw new Error('CAPTURE_CHECKSUM_MISMATCH');
  const oboText = ontology.toString('utf8');
  if (!/^id: ATLASDOM:frontend\.sveltekit\r?$/m.test(oboText) ||
      !/^id: ATLASDOM:frontend\r?$/m.test(oboText)) throw new Error('ONTOLOGY_ID_MISSING');
  const ontologyRevision = sha(ontology);
  const manifest = {schema:'atlas.demo-capture-snapshot.v1', canonicalAuthority:false,
    files:[{path:capturePath, sha256:sourceRevision},{path:ontologyPath, sha256:ontologyRevision}]};
  // This identifies only the two-file demo snapshot. It is not an admitted workspace.
  const workspaceRevision = sha(stable(manifest));
  const packetKey = 'demo:svelte5:' + sourceRevision.slice(7, 23);
  const producer = 'atlas.demo-svelte5-llms:v1';
  const ontologyId = 'ATLASDOM:frontend.sveltekit';
  const find = (needle, start = 0) => {
    const bytes = Buffer.from(needle);
    const offset = capture.indexOf(bytes, start);
    if (offset < 0) throw new Error('EVIDENCE_NOT_FOUND:' + needle);
    return {sourceRef:capturePath, start:offset, end:offset + bytes.length};
  };
  const heading = find('## What is SvelteKit?');
  const state = find('$state(0)', heading.end);
  const evidence = [
    {span:find('SvelteKit', heading.start), surface:'SvelteKit'},
    {span:{...state, end:state.start + Buffer.byteLength('$state')}, surface:'$state'},
  ].map(e => ({...e, digest:sha(capture.subarray(e.span.start, e.span.end))}));
  const tuples = evidence.map((e, i) => {
    const tupleId = createHash('sha256').update([
      'demo-ontology-linked-tuple.v1', packetKey, sourceRevision, String(e.span.start),
      ontologyRevision, ontologyId
    ].join('\0')).digest('hex');
    return {
      tupleId, schemaVersion:'ontology-linked-tuple.v1', packetKey, sourceRef:capturePath,
      surfaceText:e.surface, tokenIndex:null, partOfSpeech:null,
      label:ontologyId, labelKind:'ontology', labelSource:'regex', ontologyIds:[ontologyId],
      conceptIds:[], participants:[
        {entityId:capturePath, entityKind:'source_ref', role:'source'},
        {entityId:ontologyId, entityKind:'semantic_concept', role:'target'},
      ], evidenceRefs:[e.digest], relationRevision:'demo:sveltekit-mention:v1',
      evidenceSpan:e.span, confidence:0.5, evidenceState:'GATED', lifecycle:'DERIVED',
      provenance:{sourceTables:[], labelerVersion:null, taggerVersion:null,
        ontologyVersion:ontologyRevision, nlpVersion:null, sourceRevision, workspaceRevision,
        producerId:'atlas.demo-svelte5-llms', producerRevision:producer,
        ontologyRevision, evidenceSpanChecksum:e.digest, inputDigest:sourceRevision}
    };
  });
  const packetRevision = sha(stable({packetKey, sourceRevision, workspaceRevision, producer}));
  const classification = {
    schema:'atlas.domain-classification.v1', canonicalId:packetKey, sourceRevision,
    classifierFamily:'RULES', classifierRevision:'demo:explicit-sveltekit-mention:v1',
    probabilities:{frontend:1}, predictedDomain:'frontend', confidence:1,
    evidenceRefs:[evidence[0].digest], canonicalAuthority:false
  };
  const body = {
    schema:'atlas.ace-packet.v3',
    base:{packet_revision:packetRevision, producer_revision:producer, hypergraph:null,
      envelope:{packet_key:packetKey, source_ref:capturePath, canonical_source_ref:capturePath,
        feature_id:null, source_revision:sourceRevision}},
    identity:{packet_key:packetKey, source_ref:capturePath, workspace_revision:workspaceRevision,
      source_revision:sourceRevision, packet_revision:packetRevision, producer_revision:producer,
      representation_id:'unassigned', representation_revision:null, feature_revision:null,
      graph_revision:null, symbol_version_id:null, tree_node_id:null},
    source:section({language:'markdown', source_digest:sourceRevision, start_byte:null, end_byte:null,
      ast_state:'NOT_APPLICABLE'}, 'HINT', sourceRevision, evidence.map(e => e.digest)),
    semantic:section({
      summary:section({text:null,input_digest:null,model_revision:null},'PENDING',null),
      embedding:section({model:null,dimension:null,input_digest:null,embedding_digest:null,vector_ref:null},'PENDING',null),
      keywords:['SvelteKit','$state'], entities:[], concept_ids:[ontologyId], domain_class:'frontend'
    }, 'HINT', producer, tuples.map(t => t.tupleId)),
    topology:section({community_id:null,pagerank:null,som:null,kmeans_cluster:null,centroid_refs:[]},'PENDING',null),
    residency:section({tier:'COLD',lod:'summary',utility:null,prefetch_reasons:[],cache_identity_checksum:null},'HINT',producer),
    evidence:section({refs:[...evidence.map(e => e.digest),...tuples.map(t => t.tupleId)],contradictions:[],stale_refs:[]},'HINT',producer),
    classification:section(classification,'HINT',classification.classifierRevision,classification.evidenceRefs)
  };
  const packet = {...body, integrity:{packet_checksum:sha(stable(body))}};
  return {schema:'atlas.svelte5-llms-proposal.v1', canonicalAuthority:false, writesPerformed:false,
    trainingEligible:false, productionAdmission:false,
    note:'Demo snapshot only. Rule scores indicate a matched keyword, not calibrated probabilities. Tuples require review.',
    source:{capturePath, sourceRevision, requestedUrl:metadata.requested_url, ontologyPath, ontologyRevision},
    manifest, evidence, tuples, packet};
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const root = path.resolve(process.argv[2] || '.');
  const out = process.argv[3];
  if (!out) throw new Error('Usage: node build-svelte5-ace-example.mjs REPO_ROOT NEW_OUTPUT_DIRECTORY');
  const result = buildExample(readFileSync(path.join(root,capturePath)), readFileSync(path.join(root,ontologyPath)),
    JSON.parse(readFileSync(path.join(root,metadataPath),'utf8')));
  mkdirSync(out, {recursive:true});
  writeFileSync(path.join(out,'svelte5-ace-proposal.json'), JSON.stringify(result,null,2)+'\n', {flag:'wx'});
}
