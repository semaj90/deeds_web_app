"""Read back Python source spans and declaration names independently."""
import ast
import hashlib
import json
from pathlib import Path

root = Path.cwd().resolve()
review = root / '.tmp/review'
def sha(b):
    return hashlib.sha256(b).hexdigest()
raw = (review / 'wave35-python-symbol-proposals-v1.json').read_bytes()
report = json.loads(raw)
corpus_raw = (review / 'wave35-structural-corpus-v1.json').read_bytes()
if sha(corpus_raw) != report['corpusSha256']:
    raise ValueError('CORPUS_BINDING')
members = {r['canonicalId']: r for r in json.loads(corpus_raw)['rows']}
count = 0
for row in report['results']:
    member = members[row['candidateId']]
    path = (root / row['sourceRef']).resolve()
    if not path.is_relative_to(root) or any(row[k] != member[k] for k in
            ('sourceRef', 'sourceRevision', 'workspaceRevision')):
        raise ValueError('IDENTITY')
    data = path.read_bytes()
    if 'sha256:' + sha(data) != row['sourceRevision']:
        raise ValueError('SOURCE')
    for d in row['declarations']:
        part = data[d['byteStart']:d['byteEnd']]
        leaf = d['name'].split('.')[-1]
        if sha(part) != d['sha256'] or not any(
                (prefix + leaf).encode() in part[:200] for prefix in ('def ', 'class ')):
            raise ValueError('DECLARATION')
        count += 1
result = {'schema': 'atlas.wave35.python-symbol-readback.v1', 'proposalSha256': sha(raw),
          'verifiedRows': len(report['results']), 'verifiedDeclarations': count,
          'canonicalAuthority': False, 'productionAdmission': False}
(review / 'wave35-python-symbol-readback-v1.json').write_text(json.dumps(result, indent=2)+'\n', encoding='utf8')
print(json.dumps(result))
