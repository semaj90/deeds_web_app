"""Export per-observation diagnostic provenance for the frozen 13D sample."""
import hashlib
import json
from pathlib import Path

base = Path(__file__).resolve().parents[2] / '.tmp/review'
def read(name):
    return (base / name).read_bytes()
def sha(data):
    return hashlib.sha256(data).hexdigest()

raw = read('wave48-frozen-feature-diagnostic-v4.json')
obs = json.loads(raw)
dense = json.loads(read('wave48-frozen-eg2-diagnostic-v2.json'))
wire = json.loads(read('wave48-frozen-query-feature-wire-v2.json'))
corpus = read('wave48-frozen-enriched-v4.ndjson')
queries = read('wave48-evaluation-cohorts-v4-queries.ndjson')
sparse = read('wave48-frozen-bm25-diagnostic-v2.json')
if (sha(raw) != wire['observationSha256'] or sha(corpus) != obs['corpusSha256']
        or sha(queries) != obs['querySha256'] or dense['corpusSha256'] != sha(corpus)
        or dense['querySha256'] != sha(queries)):
    raise ValueError('PROVENANCE_BINDING')
docs = {r['candidateId']:r for r in map(json.loads, corpus.splitlines())}
names = obs['featureNames']
owners = ['EG2 CPU cosine', 'EG2 MRL512', 'EG2 MRL256', 'EG2 MRL128',
          'BM25 CSR reference', 'byte n-gram CSR CPU', 'OBO overlap', 'GraphSAGE',
          'query PPR', 'parser symbol match', 'weighted query terms',
          'AST depth', 'source byte span']
records = []
for row in obs['rows']:
    doc = docs[row['candidateId']]
    features = []
    for i, name in enumerate(names):
        available = bool(row['maskU16'] & (1 << i))
        features.append({'name':name, 'available':available, 'value':row['values'][i] if available else None,
            'producer':owners[i] if available else None,
            'queryVectorSha256':row['queryVectorSha256'] if available and i == 0 else None,
            'documentVectorSha256':row['documentVectorSha256'] if available and i == 0 else None,
            'modelManifest':dense['modelManifest'] if available and i == 0 else None,
            'tokenizerSha256':dense['tokenizerSha256'] if available and i == 0 else None,
            'evidenceRefs':[doc['sourceRef'], doc['contentSha256']] if available else [],
            'refusalReason':None if available else 'NO_QUALIFIED_PRODUCER'})
    records.append({'candidateId':row['candidateId'],'sourceRef':doc['sourceRef'],
        'sourceRevision':row['sourceRevision'],'contentSha256':doc['contentSha256'],
        'querySha256':row['querySha256'],'ordinalEpoch':row['ordinalEpoch'],
        'featureSchemaSha256':obs['featureSchemaSha256'],'maskU16':row['maskU16'],
        'workspaceRevision':None,'graphRevision':None,'features':features})
payload = ''.join(json.dumps(r,separators=(',',':'))+'\n' for r in records).encode()
with (base / 'wave48-frozen-feature-provenance-v2.ndjson').open('xb') as out:
    out.write(payload)
report = {'schema':'atlas.frozen-feature-provenance.v1','rows':len(records),
          'payloadSha256':sha(payload),'observationSha256':sha(raw),'sparseReceiptSha256':sha(sparse),
          'availableCells':sum(r['maskU16'].bit_count() for r in records),
          'workspaceAdmission':False,'canonicalAuthority':False,'productionAdmission':False,'trainingEligible':False}
with (base / 'wave48-frozen-feature-provenance-v2.json').open('x', encoding='utf8') as out:
    json.dump(report,out,indent=2)
print(json.dumps(report))
