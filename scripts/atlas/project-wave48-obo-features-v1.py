"""Read-only OBO overlap diagnostic for the frozen query/candidate pairs."""
import hashlib
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'python'))
from atlas_compute.readonly_obo_rank_observation_v1 import observe_obo_rank_snapshots_v1
sys_path_dir = str(__import__("pathlib").Path(__file__).resolve().parent)
__import__("sys").path.insert(0, sys_path_dir)
from wave48_run_names import run_name  # noqa: E402

BASE = ROOT / '.tmp/review'
sha = lambda data: hashlib.sha256(data).hexdigest()
read = lambda name: (BASE / name).read_bytes()
prior_raw = read(run_name('wave48-mrl-feature-diagnostic-v1.json'))
prior = json.loads(prior_raw)
base = json.loads(read('wave48-frozen-feature-diagnostic-v4.json'))
corpus_raw = read('wave48-frozen-enriched-v4.ndjson')
queries_raw = read('wave48-evaluation-cohorts-v4-queries.ndjson')
if sha(corpus_raw) != base['corpusSha256'] or sha(queries_raw) != base['querySha256']:
    raise ValueError('FROZEN_INPUT_BINDING')
docs = {r['candidateId']: r for r in map(json.loads, corpus_raw.splitlines())}
queries = {r['ordinal']: r for r in map(json.loads, queries_raw.splitlines())}
snapshots = []
for name in ('atlas-domain-and-language-terms-v1.obo', 'atlas-codebase-semantic-terms-v1.obo'):
    path = ROOT / '.okf/ontologies' / name
    snapshots.append({'path': path, 'sha256': sha(path.read_bytes())})
out_rows = []
for identity, old in zip(base['rows'], prior['observations'], strict=True):
    if any(identity[k] != old[k] for k in ('candidateId', 'querySha256', 'sourceRevision', 'ordinalEpoch')):
        raise ValueError('PRIOR_IDENTITY')
    doc = docs[identity['candidateId']]
    query = queries[identity['queryOrdinal']]['query']
    if (sha(doc['text'].encode()) != doc['contentSha256'] or doc['contentSha256'] != identity['contentSha256']
            or doc['sourceRevision'] != identity['sourceRevision'] or sha(query.encode()) != identity['querySha256']):
        raise ValueError('SOURCE_BINDING')
    # The observation owner carries workspace identity through without asserting admission.
    row = dict(canonicalId=doc['candidateId'], sourceRevision=doc['sourceRevision'],
               workspaceRevision=None, text=doc['text'])
    observation = observe_obo_rank_snapshots_v1([row], query, snapshots)[0]
    values, mask = list(old['values']), old['maskU16']
    if mask & (1 << 6):
        raise ValueError('OBO_ALREADY_PRESENT')
    if observation['score'] is not None:
        values[6] = observation['score']
        mask |= 1 << 6
    out_rows.append({**old, 'maskU16': mask, 'values': values, 'oboObservation': observation})
result = {'schema': 'atlas.wave48.obo-feature-diagnostic.v1', 'inputSha256': sha(prior_raw),
          'snapshots': [{ 'path': str(s['path'].relative_to(ROOT)), 'sha256': s['sha256']} for s in snapshots],
          'observations': out_rows, 'availableCells': sum(r['maskU16'].bit_count() for r in out_rows),
          'canonicalAuthority': False, 'productionAdmission': False, 'trainingEligible': False}
with (BASE / run_name('wave48-obo-feature-diagnostic-v1.json')).open('x', encoding='utf8') as f:
    json.dump(result, f, indent=2)
    f.write('\n')
print(json.dumps({'rows': len(out_rows), 'availableCells': result['availableCells'],
                  'oboAvailable': sum(bool(r['maskU16'] & 64) for r in out_rows),
                  'literalShared': sum(bool(r['oboObservation']['sharedTermIds']) for r in out_rows)}))
