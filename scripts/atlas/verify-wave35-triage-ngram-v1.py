"""Independent CPU reference for the task-bound byte n-gram wire feature."""
import hashlib
import json
import math
import zlib
from collections import Counter
from pathlib import Path

import numpy as np
import pyarrow.ipc as ipc

root = Path('.tmp/review')
def raw(name):
    return (root / name).read_bytes()
def read(name):
    return json.loads(raw(name).decode('utf-8-sig'))
def sha(data):
    return hashlib.sha256(data).hexdigest()
def buckets(text):
    data = text.lower().encode('utf-8', errors='ignore')
    return Counter(zlib.crc32(data[i:i+n]) % 2048 for n in range(3, 6) for i in range(max(0, len(data)-n+1)))
def normalized(counts):
    norm = math.sqrt(sum(v*v for v in counts.values())) or 1
    return {k: v / norm for k, v in counts.items()}

receipt = read('wave35-triage-features-v1.json')
wire = raw('wave35-triage-features-v1.arrow')
if sha(wire) != receipt['arrowSha256']:
    raise ValueError('ARROW_DIGEST')
board = read('wave35-current-program-v2.json')
task = next(t for t in board['tasks'] if t['taskKey'] == receipt['taskKey'])
if sha(task['text'].encode()) != receipt['querySha256']:
    raise ValueError('QUERY_DIGEST')
query = normalized(buckets(task['text']))
docs = {r['canonicalId']: r for r in read('wave35-eg2-projection-input-v1.json')['rows']}
members = {r['canonicalId']: r for r in read('lineage-query-replay-v10.json')['corpusManifest']}
batch = ipc.open_stream(wire).read_next_batch()
ids = batch.column('canonical_id').to_pylist()
values = batch.column('rank_features_13d').values.to_numpy().reshape(len(ids), 13)
masks = batch.column('feature_mask_u16').to_pylist()
errors = []
for i, identity in enumerate(ids):
    doc = docs[identity]
    if sha(doc['text'].encode()) != members[identity]['contentSha256'] or not masks[i] & (1 << 5):
        raise ValueError('DOCUMENT_OR_MASK')
    expected = normalized(buckets(doc['text']))
    score = sum(v * query.get(k, 0) for k, v in expected.items())
    errors.append(abs(float(values[i, 5]) - score))
if len(ids) != 64 or max(errors) > 2e-6:
    raise ValueError('NGRAM_PARITY')
report = {'schema': 'atlas.wave35.triage-ngram-readback.v1', 'rows': len(ids),
          'arrowSha256': sha(wire), 'querySha256': receipt['querySha256'],
          'maxAbsoluteError': max(errors), 'recipe': 'lowercase-utf8-crc32-3-5-2048-cosine',
          'productionAdmission': False, 'writesPerformed': False}
(root / 'wave35-triage-ngram-readback-v1.json').write_text(json.dumps(report, indent=2)+'\n', encoding='utf8')
print(json.dumps(report))
