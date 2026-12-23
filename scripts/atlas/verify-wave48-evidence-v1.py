"""Independent readback of Wave 48 source spans and diagnostic artifact bindings."""
import hashlib
import json
from collections import Counter, defaultdict
from pathlib import Path

root = Path(__file__).resolve().parents[2]
review = root / '.tmp/review'
def sha(b):
    return hashlib.sha256(b).hexdigest()
def read(name):
    return (review / name).read_bytes()
def require(ok, reason):
    if not ok:
        raise ValueError(reason)

audit_bytes = read('wave48-task-function-integrity-v3.json')
audit = json.loads(audit_bytes)
counts = Counter(r['classification'] for r in audit['results'])
require(dict(counts) == audit['counts'], 'CLASSIFICATION_COUNTS')
require(len(audit['results']) == audit['rows'], 'ROW_COUNT')
cache, drift, verified = {}, [], 0
for r in audit['results']:
    if r['classification'] != 'SOURCE_BOUND_PROPOSAL':
        continue
    p = (root / r['sourceRef']).resolve()
    require(p.is_relative_to(root), 'SOURCE_SCOPE')
    if p not in cache:
        cache[p] = p.read_bytes()
    raw = cache[p]
    d = r['declaration']
    if 'sha256:' + sha(raw) != r['sourceRevision'] or sha(raw[d['byteStart']:d['byteEnd']]) != d['declarationSha256']:
        drift.append(r['sourceRef'])
    else:
        verified += 1

review_rows = [json.loads(line) for line in read('wave48-candidate-review-v1.jsonl').splitlines()]
splits = defaultdict(set)
for r in review_rows:
    splits[r['sourceRef']].add(r['split'])
    require(r['relevanceLabel'] is None and not r['trainingEligible'], 'UNREVIEWED_LABEL')
require(all(len(s) == 1 for s in splits.values()), 'SOURCE_SPLIT_LEAKAGE')
tokens = json.loads(read('wave48-token-spans-v1.json'))
ace = json.loads(read('wave48-ace-diagnostic-v1.json'))
require(tokens['inputSha256'] == sha(audit_bytes) == ace['inputSha256'], 'INPUT_BINDING')
projection = json.loads(read('wave48-13d-projection-diagnostic-v1.json'))
feature_input = (review / 'wave35-query-feature-proposal-v2-source-bound.json').read_bytes()
require(sha(feature_input) == projection['inputSha256'], 'FEATURE_INPUT_BINDING')
features = json.loads(feature_input)
mask_counts = Counter()
for row in features['rows']:
    mask = row['featureMaskU16']
    require(not mask & ~0x1fff, 'RESERVED_MASK_BITS')
    for i, name in enumerate(features['featureNames']):
        require(bool(mask & (1 << i)) == (row['observations'].get(name) is not None), 'MASK_VALUE_MISMATCH')
    mask_counts[hex(mask)] += 1
report = {'schema':'atlas.wave48.independent-readback.v1', 'auditSha256':sha(audit_bytes),
          'sourceBoundVerified':verified, 'sourceDrift':sorted(set(drift)),
          'reviewRows':len(review_rows), 'pathGroups':len(splits),
          'splitCounts':dict(Counter(r['split'] for r in review_rows)),
          'featureMaskCounts':dict(mask_counts), 'aceTokens':ace['measured']['tokens'],
          'aceWithinBudget':ace['measured']['tokens'] <= 4096,
          'canonicalAuthority':False, 'productionAdmission':False, 'trainingEligible':False}
with (review / 'wave48-independent-readback-v1.json').open('x', encoding='utf8') as f:
    json.dump(report, f, indent=2)
print(json.dumps(report))
