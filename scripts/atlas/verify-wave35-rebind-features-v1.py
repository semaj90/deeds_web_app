"""Independently inspect the diagnostic Arrow artifact without accessing stores."""
import hashlib
import json
from pathlib import Path
import pyarrow.ipc as ipc

root = Path('.tmp/review')
def sha(b):
    return hashlib.sha256(b).hexdigest()
report = json.loads((root / 'wave35-rebind-features-v3.json').read_bytes())
raw = (root / 'wave35-rebind-query-observations-v2.json').read_bytes()
obs = json.loads(raw)['observations']
same_raw = (root / 'wave35-rebind-same-model-v1.json').read_bytes()
same = json.loads(same_raw)
if (sha(same_raw) != report['sameModelSha256'] or same['queryModelRevision'] != same['documentModelRevision']
        or same['querySha256'] != report['querySha256'] or len(same['results']) != len(obs)):
    raise ValueError('MODEL_BINDING')
ast_raw = (root / 'wave35-rebind-ast-v2.json').read_bytes()
ast = json.loads(ast_raw)
if sha(ast_raw) != report['astSha256'] or len(ast['results']) != len(obs):
    raise ValueError('AST_BINDING')
wire = (root / 'wave35-rebind-features-v3.arrow').read_bytes()
table = ipc.open_stream(wire).read_all()
if (sha(raw) != report['observationSha256'] or sha(wire) != report['arrowSha256']
        or table.num_rows != len(obs) or len(obs) != 33):
    raise ValueError('ARTIFACT_BINDING')
names = report['featureNames']
rows = table.to_pylist()
for i, (row, o) in enumerate(zip(rows, obs, strict=True)):
    mask = row['feature_mask_u16']
    if (row['ordinal'] != i or row['canonical_id'] != o['candidateId']
            or row['source_revision'] != o['sourceRevision']
            or row['workspace_revision'] != o['targetWorkspaceRevision']
            or mask != int(report['masks'][i], 16) or mask not in (0x143f, 0x1c3f)
            or same['results'][i]['candidateId'] != row['canonical_id']
            or ast['results'][i]['candidateId'] != row['canonical_id']
            or bool(mask & (1 << 11)) != bool(ast['results'][i]['observation'])
            or len(row['rank_features_13d']) != 13 or mask >> 13):
        raise ValueError('ROW_BINDING')
counts = [sum(bool(r['feature_mask_u16'] & (1 << i)) for r in rows) for i in range(13)]
if counts != report['availableCounts'] or report['productionAdmission'] or report['writesPerformed']:
    raise ValueError('MASK_COUNTS')
print(json.dumps(dict(rows=len(rows), available=dict(zip(names, counts)), arrowSha256=sha(wire),
                      productionAdmission=False)))
