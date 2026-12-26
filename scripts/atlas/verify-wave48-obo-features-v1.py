"""Independently check OBO diagnostic identities, byte witnesses and mask deltas."""
import hashlib
import json
import math
from pathlib import Path
sys_path_dir = str(__import__("pathlib").Path(__file__).resolve().parent)
__import__("sys").path.insert(0, sys_path_dir)
from wave48_run_names import run_name  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
BASE = ROOT / '.tmp/review'
sha = lambda b: hashlib.sha256(b).hexdigest()
read = lambda p: (BASE / p).read_bytes()
prior_raw = read(run_name('wave48-mrl-feature-diagnostic-v1.json'))
prior = json.loads(prior_raw)
report_raw = read(run_name('wave48-obo-feature-diagnostic-v1.json'))
report = json.loads(report_raw)
base = json.loads(read('wave48-frozen-feature-diagnostic-v4.json'))
corpus_raw = read('wave48-frozen-enriched-v4.ndjson')
queries_raw = read('wave48-evaluation-cohorts-v4-queries.ndjson')
if (report['inputSha256'] != sha(prior_raw) or base['corpusSha256'] != sha(corpus_raw)
        or base['querySha256'] != sha(queries_raw) or any(report[k] is not False for k in
        ('canonicalAuthority', 'productionAdmission', 'trainingEligible'))):
    raise ValueError('REPORT_BINDING')
docs = {r['candidateId']: r for r in map(json.loads, corpus_raw.splitlines())}
queries = {r['ordinal']: r['query'] for r in map(json.loads, queries_raw.splitlines())}
snapshots = {}
for s in report['snapshots']:
    path = (ROOT / s['path']).resolve()
    if not path.is_relative_to(ROOT / '.okf/ontologies'):
        raise ValueError('SNAPSHOT_PATH')
    data = path.read_bytes()
    if sha(data) != s['sha256']:
        raise ValueError('SNAPSHOT_DIGEST')
    snapshots['sha256:' + sha(data)] = data

def check_span(data, span, *, literal=False):
    start, end = span['startByte'], span['endByte']
    if not 0 <= start < end <= len(data):
        raise ValueError('SPAN_RANGE')
    digest = sha(data[start:end])
    if (digest if literal else 'sha256:' + digest) != span['spanSha256']:
        raise ValueError('SPAN_DIGEST')
    return data[start:end].decode('utf8')

available = shared_count = witnesses = 0
for old, row, identity in zip(prior['observations'], report['observations'], base['rows'], strict=True):
    if any(old[k] != row[k] or row[k] != identity[k] for k in
           ('candidateId', 'querySha256', 'sourceRevision', 'ordinalEpoch')):
        raise ValueError('IDENTITY')
    doc = docs[row['candidateId']]
    query = queries[identity['queryOrdinal']].encode()
    text = doc['text'].encode()
    if sha(query) != row['querySha256'] or sha(text) != identity['contentSha256'] or doc['sourceRevision'] != row['sourceRevision']:
        raise ValueError('SOURCE')
    obs = row['oboObservation']
    ids = set(obs['queryTermIds'])
    shared = set(obs['sharedTermIds'])
    if (obs['canonicalId'] != row['candidateId'] or obs['sourceRevision'] != row['sourceRevision']
            or obs['workspaceRevision'] is not None or obs['canonicalAuthority'] is not False
            or obs['qualification'] != 'PROPOSAL_ONLY' or not shared <= ids
            or set(obs['ontologyRevisions']) != set(snapshots)):
        raise ValueError('OBSERVATION')
    if {r['ontologyId'] for r in obs['termSpanRefs']} != shared:
        raise ValueError('TERM_REFERENCES')
    for ref in obs['termSpanRefs']:
        span = check_span(snapshots[ref['sourceRevision']], ref)
        if 'id: ' + ref['ontologyId'] not in span.splitlines():
            raise ValueError('TERM_ID')
    if {w['ontologyId'] for w in obs['literalWitnesses']} != shared:
        raise ValueError('WITNESS_IDS')
    for w in obs['literalWitnesses']:
        a = check_span(query, w['querySpan'], literal=True)
        b = check_span(text, w['documentSpan'], literal=True)
        if a.casefold() != b.casefold():
            raise ValueError('WITNESS_TEXT')
        witnesses += 1
    score = len(shared) / len(ids) if ids else None
    mask = old['maskU16'] | (64 if score is not None else 0)
    if obs['score'] != score or row['maskU16'] != mask or old['maskU16'] & 64:
        raise ValueError('MASK_OR_SCORE')
    for i, (a, b) in enumerate(zip(old['values'], row['values'], strict=True)):
        if i == 6 and score is not None:
            if not math.isclose(b, score, abs_tol=1e-7):
                raise ValueError('SCORE')
        elif a != b:
            raise ValueError('UNRELATED_FEATURE')
    available += mask.bit_count()
    shared_count += bool(shared)
if available != report['availableCells']:
    raise ValueError('COUNT')
print(json.dumps({'rowsVerified': len(report['observations']), 'availableCells': available,
                  'sharedRows': shared_count, 'literalWitnesses': witnesses,
                  'reportSha256': sha(report_raw), 'productionAdmission': False}))
