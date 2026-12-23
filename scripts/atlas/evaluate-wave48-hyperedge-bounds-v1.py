"""Exercise bounded role-aware traversal on readback observations only."""
import hashlib
import json
import os
from pathlib import Path
import sys
os.environ['CUDA_VISIBLE_DEVICES'] = ''
ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / 'python'), str(ROOT)]
from atlas_compute.nary_networkx_alignment_v1 import build_snapshot
from atlas_compute.observed_hypergraph_ppr_v1 import bounded_observed_paths_v1
from atlas_graph_runtime.pg18_arrow_ipc_roundtrip_v1 import build_lsb0_bitmask_bytes_v1

base = ROOT / '.tmp/review'
sha = lambda b: hashlib.sha256(b).hexdigest()
raw = (base / 'wave48-live-hyperedge-readback-v1.json').read_bytes()
readback = json.loads(raw)
cohort = (base / 'wave35-hyperedge-cohort-v1.json').read_bytes()
if readback['cohortSha256'] != sha(cohort) or not readback['matchesHistoricalRows'] or readback['graphAdmission']:
    raise ValueError('READBACK_BINDING')
groups = {}
for row in readback['rows']:
    groups.setdefault(row['hyperedge_id'], []).append(row)
revisions = {rows[0]['graph_revision'] for rows in groups.values()}
if len(revisions) != 1:
    raise ValueError('GRAPH_REVISION')
revision = revisions.pop()
facts, seeds, eligible = [], set(), set()
for fid, rows in groups.items():
    h = rows[0]
    if (h['lifecycle'] != 'OBSERVED' or not h['checksum'] or not h['evidence_refs']
            or [r['ordinal'] for r in rows] != list(range(len(rows)))
            or any(any(r[k] != h[k] for k in ('checksum','graph_revision','workspace_revision','source_revision')) for r in rows)):
        raise ValueError('EDGE_BINDING')
    keys = [r['member_type'].lower() + ':' + r['member_id'] for r in rows]
    roles = [r['member_role'] for r in rows]
    if len(keys) != len(set(keys)):
        raise ValueError('DUPLICATE_MEMBER')
    seeds.update(k for k, role in zip(keys, roles) if role == 'Task')
    eligible.update(keys)
    facts.append(dict(fact_id=fid, graph_revision=revision, checksum=h['checksum'], evidence_refs=h['evidence_refs'],
                      participant_ids=keys, participant_node_keys=keys, participant_roles=roles))
snapshot = build_snapshot(facts, graph_revision=revision)
chosen = sorted(seeds)[:100]
if not chosen:
    raise ValueError('NO_TASK_SEEDS')
# The local ordinal map is bound to this observation, never to a live corpus epoch.
ordinal_map = sorted(eligible)
ordinal_digest = sha(json.dumps(ordinal_map, separators=(',', ':')).encode())
allowed_ordinals = [i for i, key in enumerate(ordinal_map) if key in eligible]
bitmap = build_lsb0_bitmask_bytes_v1(allowed_ordinals, len(ordinal_map))
decoded = {key for i, key in enumerate(ordinal_map) if bitmap[i >> 3] & (1 << (i & 7))}
if decoded != eligible or (len(ordinal_map) % 8 and bitmap[-1] >> (len(ordinal_map) % 8)):
    raise ValueError('BITMAP_PARITY')
results = []
for depth in range(3):
    paths, capped = bounded_observed_paths_v1(snapshot, chosen, max_hops=depth, max_fanout=8,
        max_paths=512, max_candidates=512, eligible_entities=decoded)
    if len(chosen) + len(paths) > 512 or any(p['target'] not in eligible for p in paths):
        raise ValueError('BUDGET')
    results.append(dict(depth=depth, paths=paths, capped=capped))
report = dict(schema='atlas.wave48.observed-hyperedge-bounds.v1', inputSha256=sha(raw), graphRevision=revision,
              facts=len(facts), seeds=chosen, eligibility='LOCAL_OBSERVED_DIAGNOSTIC_ONLY',
              ordinalMap=ordinal_map, ordinalMapSha256=ordinal_digest, eligibilityBitmapHex=bitmap.hex(),
              results=results, graphAdmission=False, canonicalAuthority=False, productionAdmission=False)
with (base / 'wave48-observed-hyperedge-bounds-v2.json').open('x', encoding='utf8') as f:
    json.dump(report, f, indent=2); f.write('\n')
print(json.dumps(dict(facts=len(facts), seeds=len(chosen), paths=[len(r['paths']) for r in results], graphAdmission=False)))
