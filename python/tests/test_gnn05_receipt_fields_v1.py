"""GNN-05: the receipt fields the task names, asserted. Separate from the GNN-04 test so its receipt stays current."""

import hashlib
import json
import unittest

import numpy as np

from atlas_graph_runtime.gnn04_graphsage_challenger_v1 import run_gnn04_graphsage_challenger_v1

# Node 0 has four incoming edges, so a budget of 2 must drop two of them.
EDGES = [(1, 0), (2, 0), (3, 0), (4, 0), (0, 1), (3, 2), (2, 3), (5, 4), (4, 5)]
CHECKSUMS = ["sha256:" + hashlib.sha256(f"{s}->{d}".encode()).hexdigest() for s, d in EDGES]


def receipt(**overrides):
    args = dict(
        graph_revision="graph:rev:gnn05-fixture",
        node_features=np.asarray([[1.0, 0.0], [0.0, 1.0]] * 3, dtype=np.float64),
        edge_pairs=EDGES,
        edge_evidence_checksums=CHECKSUMS,
        query_ids=["q_train_1", "q_train_1", "q_train_2", "q_train_2", "q_eval_1", "q_eval_1"],
        node_ordinals=[0, 1, 2, 3, 4, 5],
        labels=[1.0, 0.0, 1.0, 0.0, 1.0, 0.0],
        train_query_groups=["q_train_1", "q_train_2"],
        eval_query_groups=["q_eval_1"],
        sampler_seed=42,
        neighborhood_budget=2,
    )
    args.update(overrides)
    return run_gnn04_graphsage_challenger_v1(**args)


def graph_checksum(revision, sampled):
    body = {"graphRevision": revision, "nodeCount": 6, "edgeCount": len(EDGES), "sampledEdges": sampled}
    return "sha256:" + hashlib.sha256(json.dumps(body, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def expected_sample(seed, budget):
    rng = np.random.default_rng(seed)
    by_dst = {}
    for src, dst in EDGES:
        by_dst.setdefault(dst, []).append(src)
    out = []
    for dst, srcs in sorted(by_dst.items()):
        ordered = sorted(srcs)
        if len(ordered) > budget:
            ordered = [ordered[int(i)] for i in sorted(rng.choice(len(ordered), size=budget, replace=False))]
        out.extend((src, dst) for src in ordered)
    return out


class Gnn05ReceiptFieldTests(unittest.TestCase):
    def test_records_graph_revision_edge_checksums_seed_and_budget(self):
        out = receipt()
        self.assertEqual(out["graphRevision"], "graph:rev:gnn05-fixture")
        self.assertEqual(out["edgeEvidenceChecksums"], CHECKSUMS)
        self.assertEqual(out["samplerSeed"], 42)
        self.assertEqual(out["neighborhoodBudget"], 2)

    def test_replays_identically_and_applies_the_budget(self):
        self.assertEqual(receipt(), receipt())
        sampled = expected_sample(42, 2)
        self.assertEqual(sum(1 for _, dst in sampled if dst == 0), 2)
        self.assertEqual(receipt()["inputGraphChecksum"], graph_checksum("graph:rev:gnn05-fixture", sampled))

    def test_edge_checksums_and_split_are_bound_to_the_fixture(self):
        out = receipt()
        recomputed = ["sha256:" + hashlib.sha256(f"{src}->{dst}".encode()).hexdigest() for src, dst in EDGES]
        self.assertEqual(out["edgeEvidenceChecksums"], recomputed)
        self.assertEqual(out["trainSplit"], {
            "trainQueryGroups": ["q_train_1", "q_train_2"],
            "evalQueryGroups": ["q_eval_1"],
            "overlapCount": 0,
        })

    def test_model_receipt_and_per_query_rows_are_deterministic_and_eval_only(self):
        out = receipt()
        self.assertRegex(out["modelChecksum"], r"^sha256:[0-9a-f]{64}$")
        self.assertEqual([x["queryGroup"] for x in out["perQueryReadback"]], ["q_eval_1"])
        self.assertEqual([c["nodeOrdinal"] for c in out["perQueryReadback"][0]["candidates"]], [4, 5])
        self.assertEqual(out["perQueryReadback"], receipt()["perQueryReadback"])

    def test_budget_and_revision_change_the_graph_checksum(self):
        base = receipt()["inputGraphChecksum"]
        self.assertNotEqual(base, receipt(neighborhood_budget=4)["inputGraphChecksum"])
        self.assertNotEqual(base, receipt(graph_revision="graph:rev:other")["inputGraphChecksum"])

    def test_rejects_blank_revision_and_nonpositive_budget(self):
        with self.assertRaisesRegex(ValueError, "GNN04_GRAPH_REVISION_REQUIRED"):
            receipt(graph_revision=" ")
        with self.assertRaisesRegex(ValueError, "GNN04_NEIGHBORHOOD_BUDGET_POSITIVE"):
            receipt(neighborhood_budget=0)


if __name__ == "__main__":
    unittest.main()
