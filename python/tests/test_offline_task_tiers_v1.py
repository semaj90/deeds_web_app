import json
import hashlib

import pytest

from atlas_compute.offline_task_tiers_v1 import run


def row(key, **extra):
    return dict(taskId=key, taskRevision="r1", sourceRef="tasks.md", sourceSha256="a" * 64, **extra)


def write(path, rows):
    path.write_text("".join(json.dumps(r) + "\n" for r in rows), encoding="utf-8")


def test_tiers_and_parquet(tmp_path):
    sha = "a" * 64
    source = tmp_path / "tasks.ndjson"
    write(source, [row("h", currentSourceSha256=sha, lastAccessAt="2026-12-19T00:00:00Z"),
                   row("w", currentSourceSha256=sha, lastAccessAt="2026-12-01T00:00:00Z"),
                   row("c", currentSourceSha256=sha), row("s", currentSourceSha256="b" * 64),
                   row("old", supersededBy="h"), row("unknown")])
    out = tmp_path / "out"
    receipt = run(source, out, as_of="2026-12-20T00:00:00Z")
    assert receipt['tierCounts'] == dict(HOT=1, WARM=1, COLD=1, STALE=1, SUPERSEDED=1, UNKNOWN_FRESHNESS=1)
    assert receipt['gpu'] == 'NOT_REQUESTED'
    assert (out / 'task-tier-proposals.parquet').read_bytes()[:4] == b'PAR1'
    with pytest.raises(ValueError, match="OUTPUT_ALREADY_EXISTS"):
        run(source, out, as_of="2026-12-20T00:00:00Z")


def test_bad_identity_and_cycles(tmp_path):
    source = tmp_path / "tasks.ndjson"
    for rows, error in [([row("a"), row("a")], "DUPLICATE"),
                        ([row("a", supersededBy="b"), row("b", supersededBy="a")], "CYCLE"),
                        ([row("a", supersededBy="b")], "TARGET")]:
        write(source, rows)
        with pytest.raises(ValueError, match=error):
            run(source, tmp_path / "out", as_of="2026-12-20T00:00:00Z")


def test_sparse_diffusion_requires_current_evidence(tmp_path):
    pytest.importorskip("scipy")
    sha = "a" * 64
    source, edges = tmp_path / "tasks.ndjson", tmp_path / "edges.ndjson"
    write(source, [row("seed", currentSourceSha256=sha, reviewedLabel="graph", labelReviewReceipt="fixture-review"),
                   row("unknown", currentSourceSha256=sha), row("stale", currentSourceSha256="b" * 64)])
    write(edges, [dict(sourceTaskId="seed", targetTaskId="unknown", weight=1),
                  dict(sourceTaskId="unknown", targetTaskId="stale", weight=1)])
    out = tmp_path / "out"
    identities = [[key, 'r1', 'tasks.md', sha] for key in ('seed', 'unknown', 'stale')]
    ordinal = hashlib.sha256(json.dumps(identities, separators=(',', ':')).encode()).hexdigest()
    binding = tmp_path / 'graph.json'
    binding.write_text(json.dumps(dict(graphRevision='fixture-g1', ordinalMapSha256=ordinal,
                                       edgeSha256=hashlib.sha256(edges.read_bytes()).hexdigest())))
    receipt = run(source, out, as_of="2026-12-20T00:00:00Z", edges=edges, graph_revision="fixture-g1", graph_receipt=binding)
    rows = [json.loads(s) for s in (out / 'task-tier-proposals.ndjson').read_text().splitlines()]
    assert receipt['diffusion'] == 'SPARSE_CPU'
    assert rows[1]['labelProposals'][0]['label'] == 'graph'
    assert rows[2]['labelProposals'] == []


def test_local_source_hashes_and_graph_binding(tmp_path):
    source_file = tmp_path / 'tasks.md'
    source_file.write_bytes(b'hello')
    task = row('a')
    task['sourceSha256'] = hashlib.sha256(b'hello').hexdigest()
    source = tmp_path / 'input.ndjson'
    write(source, [task])
    receipt = run(source, tmp_path / 'out', as_of='2026-12-20T00:00:00Z', workspace_root=tmp_path)
    assert receipt['tierCounts'] == {'COLD': 1}
    edges, binding = tmp_path / 'edges.ndjson', tmp_path / 'binding.json'
    edges.write_text('', encoding='utf-8')
    binding.write_text('{}', encoding='utf-8')
    with pytest.raises(ValueError, match='GRAPH_RECEIPT_BINDING_MISMATCH'):
        run(source, tmp_path / 'bad', as_of='2026-12-20T00:00:00Z', edges=edges,
            graph_revision='g1', graph_receipt=binding)
