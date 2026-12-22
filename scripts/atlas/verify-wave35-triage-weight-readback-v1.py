"""Check the query-weight feature using the existing term plan and independent summation."""
import hashlib
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path.cwd() / 'python'))
sys.path.insert(0, str(Path.cwd()))
from atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import plan_weighted_user_query_v1
import pyarrow.ipc as ipc

root = Path('.tmp/review')
def raw(name):
    return (root / name).read_bytes()
def read(name):
    return json.loads(raw(name).decode('utf-8-sig'))
def sha(data):
    return hashlib.sha256(data).hexdigest()

receipt = read('wave35-triage-features-v1.json')
wire = raw('wave35-triage-features-v1.arrow')
task = next(t for t in read('wave35-current-program-v2.json')['tasks'] if t['taskKey'] == receipt['taskKey'])
if sha(wire) != receipt['arrowSha256'] or sha(task['text'].encode()) != receipt['querySha256']:
    raise ValueError('RECEIPT_BINDING')
terms = plan_weighted_user_query_v1(task['text'])['weightedTerms']
docs = {r['canonicalId']: r for r in read('wave35-eg2-projection-input-v1.json')['rows']}
members = {r['canonicalId']: r for r in read('lineage-query-replay-v10.json')['corpusManifest']}
batch = ipc.open_stream(wire).read_next_batch()
ids = batch.column('canonical_id').to_pylist()
masks = batch.column('feature_mask_u16').to_pylist()
values = batch.column('rank_features_13d').values.to_numpy().reshape(len(ids), 13)
errors = []
for i, identity in enumerate(ids):
    text = docs[identity]['text']
    if sha(text.encode()) != members[identity]['contentSha256'] or not masks[i] & (1 << 10):
        raise ValueError('SOURCE_OR_MASK')
    expected = min(1, sum(t['weight'] for t in terms if t['term'] in text.lower()) / 6)
    errors.append(abs(float(values[i, 10]) - expected))
if len(ids) != 64 or max(errors) > 1e-6:
    raise ValueError('WEIGHT_PARITY')
report = {'schema': 'atlas.wave35.triage-weight-readback.v1', 'rows': len(ids), 'terms': len(terms),
          'arrowSha256': sha(wire), 'querySha256': receipt['querySha256'], 'maxAbsoluteError': max(errors),
          'termPlanIndependent': False, 'productionAdmission': False, 'writesPerformed': False}
(root / 'wave35-triage-weight-readback-v1.json').write_text(json.dumps(report, indent=2)+'\n', encoding='utf8')
print(json.dumps(report))
