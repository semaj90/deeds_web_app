import hashlib
import importlib.util
import json
from pathlib import Path

import pytest

spec = importlib.util.spec_from_file_location('ppr_readback', Path(__file__).resolve().parents[2] /
                                              'scripts/atlas/verify-mixed-ppr-readback-v1.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


def test_independent_ppr_checks_query_pin_scores_and_seed(tmp_path):
    nodes = [dict(tree_node_id='a', name='search', byte_start=0, byte_end=4),
             dict(tree_node_id='b', name='lookup', byte_start=4, byte_end=8)]
    scope = dict(sourceRevision='s', workspaceRevision='w')
    graph = dict(**scope, nodes=nodes, edges=[['a', 'b']], candidateSpan=dict(startByte=4, endByte=8))
    # The existing recipe runs 25 iterations from the seed distribution.
    expected = round(.85 / 1.85 * (1 - (-.85) ** 25), 8)
    report = dict(querySha256=hashlib.sha256(b'search').hexdigest(),
                  structuralDiagnostics=[dict(**scope, canonicalId='c', observation=dict(graphObservation=graph))],
                  treeRankDiagnostics=dict(c=dict(seedIds=['a'], ppr=expected)))
    def save():
        data = json.dumps(report).encode()
        path = tmp_path / 'report.json'
        path.write_bytes(data)
        return path, hashlib.sha256(data).hexdigest()
    path, pin = save()
    assert module.verify(path, pin, 'search')['checked'] == 1
    with pytest.raises(ValueError, match='QUERY_PIN'):
        module.verify(path, pin, 'other')
    with pytest.raises(ValueError, match='REPORT_PIN'):
        module.verify(path, '0' * 64, 'search')
    report['treeRankDiagnostics']['c']['ppr'] = .5
    path, pin = save()
    with pytest.raises(ValueError, match='PPR_MISMATCH'):
        module.verify(path, pin, 'search')
    report['treeRankDiagnostics']['c']['seedIds'] = ['b']
    path, pin = save()
    with pytest.raises(ValueError, match='SEED_SET_INVALID'):
        module.verify(path, pin, 'search')
