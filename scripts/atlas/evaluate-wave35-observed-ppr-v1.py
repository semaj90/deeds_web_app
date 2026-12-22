"""Run the existing observed hypergraph owner on a checksum-bound local cohort."""
import hashlib
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'python'))
from atlas_compute.observed_hypergraph_ppr_v1 import bounded_observed_paths_v1, rank_observed_hypergraph_v1
from atlas_compute.nary_networkx_alignment_v1 import build_snapshot


def bounded_witnesses(data):
    facts = []
    for edge in data['edges']:
        members = edge['members']
        keys = [m['type'] + ':' + m['id'] for m in members]
        facts.append({'fact_id': edge['id'], 'graph_revision': data['graphRevision'],
                      'checksum': edge['checksum'], 'evidence_refs': edge['evidenceRefs'],
                      'participant_ids': keys, 'participant_node_keys': keys,
                      'participant_roles': [m['role'] for m in members]})
    snapshot = build_snapshot(facts, graph_revision=data['graphRevision'])
    paths, capped = bounded_observed_paths_v1(snapshot, data['seedEntities'], max_hops=2,
                                              max_fanout=8, max_paths=512,
                                              allowed_role_transitions=data['allowedRoleTransitions'])
    return {'maxHops': 2, 'maxFanout': 8, 'maxPaths': 512, 'witnesses': paths, 'capped': capped}


def main():
    root = Path('.tmp/review')
    raw = (root / 'wave35-observed-ppr-input-v1.json').read_bytes()
    binding = json.loads((root / 'wave35-observed-ppr-binding-v1.json').read_bytes())
    digest = hashlib.sha256(raw).hexdigest()
    if digest != binding['inputSha256']:
        raise ValueError('OBSERVED_INPUT_CHECKSUM_MISMATCH')
    data = json.loads(raw)
    result = rank_observed_hypergraph_v1(data)
    replay = rank_observed_hypergraph_v1(data)
    if result != replay:
        raise ValueError('NONDETERMINISTIC_REPLAY')
    if result['canonicalAuthority'] or result['writesPerformed']:
        raise ValueError('UNEXPECTED_AUTHORITY')
    bounded = bounded_witnesses(data)
    if bounded != bounded_witnesses(data):
        raise ValueError('NONDETERMINISTIC_WITNESSES')
    report = {'schema': 'atlas.wave35.observed-ppr-replay.v1', 'inputSha256': digest,
              'binding': binding, 'result': result, 'boundedExpansion': bounded, 'deterministicReplay': True,
              'productionAdmission': False, 'trainingEligible': False}
    encoded = (json.dumps(report, indent=2, allow_nan=False) + '\n').encode()
    (root / 'wave35-observed-ppr-replay-v1.json').write_bytes(encoded)
    print(json.dumps({'edges': result['edgeCount'], 'seeds': result['seedCount'],
                      'chunkProposals': len(result['chunkScoreProposals']),
                      'pathCounts': {k: len(v['witnesses']) for k, v in result['pathsByHopLimit'].items()},
                      'boundedWitnesses': len(bounded['witnesses']), 'capped': bounded['capped'],
                      'selectedTaskPresent': binding['selectedTaskPresent'],
                      'sha256': hashlib.sha256(encoded).hexdigest()}))


if __name__ == '__main__':
    main()
