"""Build local sparse task projections from source-verified export rows only."""
import hashlib
import json
import sys
from pathlib import Path

import numpy as np
from scipy.sparse import csr_matrix, save_npz

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'python'))
from atlas_graph_runtime.task_feature_gate_v1 import build_task_keyword_csr_v1, build_task_domain_csr_v1

DIRECTORY = ROOT / '.tmp/review/openspec-task-clusters-v2'


def sha(data):
    return hashlib.sha256(data).hexdigest()


def main():
    audit = json.loads((DIRECTORY / 'taxonomy-audit.json').read_text(encoding='utf8'))
    raw = (ROOT / 'docs/reports/openspec-all-tasks-export-v1.ndjson').read_bytes()
    bindings = (DIRECTORY / 'taxonomy-bindings.ndjson').read_bytes()
    if sha(raw) != audit['inputSha256'] or sha(bindings) != audit['outputSha256']:
        raise ValueError('INPUT_DIGEST_MISMATCH')
    verified = {r['taskId']: r for r in map(json.loads, bindings.decode('utf8').splitlines())
                if r['status'] == 'SOURCE_LINE_VERIFIED'}
    rows = sorted((r for r in map(json.loads, raw.decode('utf-8-sig').splitlines())
                   if r['taskId'] in verified), key=lambda r: r['taskId'])
    for row in rows:
        binding = verified[row['taskId']]
        if any(row[k] != binding[k] for k in ('taskRevision', 'sourceRef', 'sourceSha256')):
            raise ValueError('TASK_IDENTITY_MISMATCH')
    domains = sorted({t['object'].split(':', 1)[1] for b in verified.values() for t in b['tuples']})
    for row in rows:
        row['proposedDomains'] = [t['object'].split(':', 1)[1] for t in verified[row['taskId']]['tuples']]
    manifest = {'schema': 'atlas.openspec-task-sparse-index.v1', 'inputSha256': sha(raw),
                'bindingSha256': sha(bindings), 'orderedTasks': [
                    {k: r[k] for k in ('taskId', 'taskRevision', 'sourceRef', 'sourceSha256')} for r in rows],
                'canonicalAuthority': False, 'databaseWrites': False, 'matrices': {}}
    for name, matrix in [('keywords', build_task_keyword_csr_v1(rows)),
                         ('proposedDomains', build_task_domain_csr_v1(rows, allowed_domains=domains))]:
        sparse = csr_matrix((matrix['data'], matrix['indices'], matrix['indptr']), shape=matrix['shape'])
        file = DIRECTORY / f'{name}.npz'
        save_npz(file, sparse)
        manifest['matrices'][name] = {'shape': list(sparse.shape), 'nnz': sparse.nnz,
                                      'vocabulary': matrix['vocab'], 'csrChecksum': matrix['csrChecksum'],
                                      'fileSha256': sha(file.read_bytes())}
    encoded = json.dumps(manifest['orderedTasks'], sort_keys=True, separators=(',', ':')).encode()
    manifest['ordinalMapSha256'] = sha(encoded)
    (DIRECTORY / 'sparse-index-manifest.json').write_text(json.dumps(manifest, indent=2) + '\n', encoding='utf8')
    print(json.dumps({'rows': len(rows), 'ordinalMapSha256': manifest['ordinalMapSha256'],
                      'matrices': {k: {'shape': v['shape'], 'nnz': v['nnz']} for k, v in manifest['matrices'].items()}}))


if __name__ == '__main__':
    main()
