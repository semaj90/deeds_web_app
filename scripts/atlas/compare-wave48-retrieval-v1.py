"""Compare actual lexical and EG2 scores on the same frozen diagnostic universe."""
import hashlib
import json
from pathlib import Path
import numpy as np

root = Path(__file__).resolve().parents[2] / '.tmp/review'
sha = lambda b: hashlib.sha256(b).hexdigest()
def read(name):
    raw = (root/name).read_bytes()
    return raw,json.loads(raw)
_, original = read('wave35-query-feature-proposal-v2-source-bound.json')
raw, same = read('wave48-same-model-64-v1.json')
_, feature = read('wave48-same-model-features-v1.json')
if feature['observationSha256'] != sha(raw) or same['querySha256'] != original['identity']['querySha256']:
    raise ValueError('QUERY_BINDING')
rows = original['rows']
scores = {r['canonicalId']:r for r in same['results']}
if len(rows) != 64 or len(scores) != 64 or {r['canonicalId'] for r in rows} != set(scores):
    raise ValueError('CANDIDATE_BINDING')
for row in rows:
    if row['sourceRevision'] != scores[row['canonicalId']]['sourceRevision']:
        raise ValueError('SOURCE_REVISION')
def top(name):
    def value(r):
        return r['observations']['bm25_csr_norm'] if name == 'bm25' else scores[r['canonicalId']]['cosines'][name]
    if any(value(r) is None or not np.isfinite(value(r)) for r in rows):
        raise ValueError('MISSING_SCORE')
    return [r['canonicalId'] for r in sorted(rows,key=lambda r:(-value(r),r['canonicalId']))[:10]]
names = ['bm25','eg2_768_cos','eg2_512_cos','eg2_256_cos','eg2_128_cos']
ranked = {name:top(name) for name in names}
baseline = set(ranked['eg2_768_cos'])
report = {'schema':'atlas.wave48.retrieval-comparison.v1','querySha256':same['querySha256'],
  'modelRevision':same['modelRevision'],'ordinalChecksum':same['ordinalChecksum'],'rows':64,
  'top10':ranked,'overlapWith768':{n:len(set(ranked[n]) & baseline)/10 for n in names},
  'relevanceNdcg':None,'relevanceRecall':None,'graphComparison':'BLOCKED_NO_CURRENT_QUALIFIED_GRAPH',
  'note':'One query, diagnostic CPU document re-encoding; overlap is not relevance recall.',
  'canonicalAuthority':False,'productionAdmission':False,'trainingEligible':False}
with (root/'wave48-retrieval-comparison-v1.json').open('x',encoding='utf8') as f: json.dump(report,f,indent=2)
print(json.dumps(report['overlapWith768']))
