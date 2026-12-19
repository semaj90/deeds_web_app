"""CPU numerical oracle for the organizer's fixed initial domain basis."""
import json
import subprocess

import numpy as np


def test_domain_basis_against_node_initial_assignment():
    x = np.vstack([np.zeros((1, 9)), np.eye(9), np.array([[1, 1, 0, 0, 0, 0, 0, 0, 0]])])
    script = """import {clusterDomainSignaturesV1} from './scripts/atlas/lib/openspec-domain-clustering-v1.mjs';
      import {readFileSync} from 'node:fs';
      console.log(JSON.stringify(clusterDomainSignaturesV1(JSON.parse(readFileSync(0,'utf8')), {maxIter: 1, repulsion: 0}).kmeans.labels));"""
    result = subprocess.run(['node', '--input-type=module', '-e', script], input=json.dumps(x.tolist()),
                            text=True, capture_output=True, check=True, timeout=30)
    active = np.any(x != 0, axis=1)
    unit = x[active] / np.linalg.norm(x[active], axis=1, keepdims=True)
    scores = unit @ np.eye(9).T
    assert np.isfinite(scores).all()
    expected = np.zeros(len(x), dtype=int)
    expected[active] = scores.argmax(axis=1) + 1
    assert json.loads(result.stdout) == expected.tolist()
