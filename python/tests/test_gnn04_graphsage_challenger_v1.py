import unittest
import hashlib
import numpy as np

from atlas_graph_runtime.gnn04_graphsage_challenger_v1 import run_gnn04_graphsage_challenger_v1


def edge_records(edges):
    records = []
    for i, (src, dst) in enumerate(edges):
        text = f"fixture edge {src}->{dst}"
        records.append({
            "sourceOrdinal": src, "destinationOrdinal": dst,
            "edgeFamily": "AST_CODE", "sourceRef": f"fixture://gnn04/edge/{i}",
            "sourceRevision": "sha256:" + f"{i + 1:064x}", "sourceText": text,
            "workspaceRevision": "sha256:" + "a" * 64,
            "byteStart": 0, "byteEnd": len(text.encode("utf-8")), "evidenceText": text,
            "sourceSha256": "sha256:" + hashlib.sha256(text.encode("utf-8")).hexdigest(),
        })
    return records


class Gnn04GraphsAgeChallengerTests(unittest.TestCase):
    def test_compares_graphsage_challenger_vs_feature_mlp_and_emits_gnn05_receipt(self):
        # 6 nodes: neighbor features carry the signal for labels
        node_features = np.asarray([
            [1.0, 0.0],
            [0.0, 1.0],
            [1.0, 0.0],
            [0.0, 1.0],
            [1.0, 0.0],
            [0.0, 1.0],
        ], dtype=np.float64)
        edges = [(1, 0), (0, 1), (3, 2), (2, 3), (5, 4), (4, 5)]
        receipt = run_gnn04_graphsage_challenger_v1(
            graph_revision="graph:rev:gnn04-fixture",
            node_features=node_features,
            edge_pairs=edges,
            edge_evidence_records=edge_records(edges),
            feature_layout=["feature_a", "feature_b"],
            query_ids=["q_train_1", "q_train_1", "q_train_2", "q_train_2", "q_eval_1", "q_eval_1"],
            node_ordinals=[0, 1, 2, 3, 4, 5],
            labels=[1.0, 0.0, 1.0, 0.0, 1.0, 0.0],
            train_query_groups=["q_train_1", "q_train_2"],
            eval_query_groups=["q_eval_1"],
            sampler_seed=42,
            neighborhood_budget=2,
        )
        self.assertEqual(receipt["status"], "CHALLENGER_FIXTURE_PROVEN")
        self.assertFalse(receipt["canonicalAuthority"])
        self.assertFalse(receipt["promotionEligible"])
        self.assertFalse(receipt["graphsage128Materialized"])
        self.assertEqual(receipt["trainSplit"]["overlapCount"], 0)
        self.assertTrue(receipt["inputGraphChecksum"].startswith("sha256:"))
        self.assertTrue(receipt["modelChecksum"].startswith("sha256:"))
        self.assertEqual(len(receipt["perQueryReadback"]), 1)
        self.assertEqual(receipt["metrics"]["graphsageEvalMrr"], 1.0)

    def test_rejects_query_group_leakage(self):
        with self.assertRaisesRegex(ValueError, "GNN04_QUERY_GROUP_LEAKAGE"):
            run_gnn04_graphsage_challenger_v1(
                graph_revision="graph:rev:gnn04-fixture",
                node_features=np.eye(2),
                edge_pairs=[(0, 1)],
                edge_evidence_records=edge_records([(0, 1)]),
                feature_layout=["feature_a", "feature_b"],
                query_ids=["q1", "q1"],
                node_ordinals=[0, 1],
                labels=[1.0, 0.0],
                train_query_groups=["q1"],
                eval_query_groups=["q1"],
                sampler_seed=42,
                neighborhood_budget=1,
            )


if __name__ == "__main__":
    unittest.main()
