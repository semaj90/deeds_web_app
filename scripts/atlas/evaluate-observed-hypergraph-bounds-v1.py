"""Bounded diagnostic over a checksummed observed graph; never admits facts."""
import hashlib
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'python'))
from atlas_compute.observed_hypergraph_ppr_v1 import bounded_observed_paths_v1
from atlas_compute.nary_networkx_alignment_v1 import build_snapshot

source, expected, output = sys.argv[1:]
if not output.startswith('.tmp/review/') or Path(output).exists():
    raise ValueError('NEW_SCRATCH_OUTPUT_REQUIRED')
raw = Path(source).read_bytes()
if hashlib.sha256(raw).hexdigest() != expected:
    raise ValueError('INPUT_CHECKSUM_MISMATCH')
envelope = json.loads(raw)
if envelope.get('schema') != 'atlas.observed-hypergraph-input.v1' or envelope.get('canonicalAuthority') is not False:
    raise ValueError('OBSERVED_GRAPH_REQUIRED')
edges = envelope['edges']
if not 1 <= len(edges) <= 64:
    raise ValueError('GRAPH_BUDGET_INVALID')
facts, seeds = [], set()
for edge in edges:
    if edge['lifecycle'] != 'OBSERVED' or edge['graphRevision'] != envelope['graphRevision'] or edge['workspaceRevision'] != envelope['workspaceRevision']:
        raise ValueError('GRAPH_SCOPE_MISMATCH')
    members = edge['members']
    keys = [m['type'] + ':' + m['id'] for m in members]
    roles = [m['role'] for m in members]
    seeds.update(key for key, role in zip(keys, roles) if role == 'Task')
    facts.append({'fact_id': edge['id'], 'graph_revision': envelope['graphRevision'],
                  'checksum': edge['checksum'], 'evidence_refs': edge['evidenceRefs'],
                  'participant_ids': keys, 'participant_node_keys': keys, 'participant_roles': roles})
snapshot = build_snapshot(facts, graph_revision=envelope['graphRevision'])
if not seeds:
    raise ValueError('TASK_SEED_MISSING')
cases = []
for hops in (0, 1, 2):
    for fanout in (8, 16, 32):
        paths, capped = bounded_observed_paths_v1(snapshot, sorted(seeds), max_hops=hops, max_paths=512, max_fanout=fanout)
        cases.append({'hops': hops, 'fanout': fanout, 'pathCap': 512, 'paths': len(paths), 'capped': capped,
                      'roleWitnesses': sum(len(p['steps']) for p in paths),
                      'sourceChunkTargets': sum(p['target'].startswith('codebase_chunk_index:') for p in paths)})
report = {'schema': 'atlas.observed-hypergraph-bounds-diagnostic.v1', 'inputSha256': expected,
          'graphRevision': envelope['graphRevision'], 'workspaceRevision': envelope['workspaceRevision'],
          'edgeCount': len(edges), 'seedCount': len(seeds), 'cases': cases,
          'canonicalAuthority': False, 'writesPerformed': False,
          'limitations': ['Observed relations only. Path coverage is not relevance or graph admission.',
                          'Fanout is bounded per expanded entity; ordering is deterministic and unweighted.']}
data = (json.dumps(report, sort_keys=True, allow_nan=False, indent=2) + '\n').encode()
with Path(output).open('xb') as out:
    out.write(data)
print(json.dumps({'edges': len(edges), 'seeds': len(seeds), 'cases': len(cases),
                  'sha256': hashlib.sha256(data).hexdigest(), 'output': output}))
