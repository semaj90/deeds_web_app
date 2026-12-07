"""CPU graph aggregation fixture. Optional CUDA parity is a separate proof."""
import unittest
from atlas_compute.graph_tensor_metrics_v1 import (
    compare_tensors,
    benchmark_dense_aggregation,
    mean_incoming_neighbor_aggregation_reference,
    typed_mean_incoming_neighbor_aggregation_fixture_v1,
)
from atlas_graph_runtime.contracts import TypedGraphEdge

class GraphTensorMetricsTests(unittest.TestCase):
    def test_exact_comparison(self):
        a=compare_tensors([3,2,1],[3,2,1],k=2)
        self.assertEqual(a["max_absolute_error"],0.0)
        self.assertEqual(a["topk_overlap"],1.0)
    def test_invalid_pair(self):
        with self.assertRaises(ValueError):
            compare_tensors([1,2],[1])
    def test_cpu_aggregation_fixture(self):
        result=benchmark_dense_aggregation([[1.,0.],[0.,1.],[2.,2.]],[(0,2),(1,2)],graph_revision="fixture-rev",device="cpu")
        self.assertTrue(result.verified)
        self.assertEqual(result.edge_count,2)
        self.assertEqual(result.feature_dimensions,2)

    def test_scalar_oracle_preserves_directed_edges_isolates_duplicates_and_ordinals(self):
        actual = mean_incoming_neighbor_aggregation_reference(
            [[1.0, 0.0], [0.0, 1.0], [2.0, 2.0], [4.0, 5.0]],
            [(0, 2), (1, 2), (1, 2)],
        )
        self.assertEqual(actual[0].tolist(), [1.0, 0.0])
        self.assertEqual(actual[1].tolist(), [0.0, 1.0])
        self.assertAlmostEqual(float(actual[2][0]), 1.0 / 3.0, places=6)
        self.assertAlmostEqual(float(actual[2][1]), 2.0 / 3.0, places=6)
        self.assertEqual(actual[3].tolist(), [4.0, 5.0])

    def test_scalar_oracle_rejects_invalid_ordinals_and_nonfinite_features(self):
        with self.assertRaisesRegex(ValueError, "EDGE_OUT_OF_RANGE"):
            mean_incoming_neighbor_aggregation_reference([[1.0]], [(0, 1)])
        with self.assertRaisesRegex(ValueError, "FEATURES_INVALID"):
            mean_incoming_neighbor_aggregation_reference([[float("nan")]], [])

    def test_typed_aggregation_matches_networkx_for_directed_edges_filters_duplicates_self_loops_and_isolates(self):
        import networkx as nx
        import numpy as np

        ordinals = (30, 10, 99, 20)
        features = np.asarray([[3.0, 0.0], [0.0, 6.0], [9.0, 9.0], [6.0, 3.0]], dtype=np.float32)
        edges = [
            TypedGraphEdge(30, 10, "AST_CODE"),
            TypedGraphEdge(20, 10, "AST_CODE"),
            TypedGraphEdge(20, 10, "AST_CODE"),  # parallel evidence counts twice
            TypedGraphEdge(10, 30, "ANN_HNSW_ADJACENCY"),  # filtered out
            TypedGraphEdge(99, 99, "AST_CODE"),  # self-loop
        ]

        graph = nx.MultiDiGraph()
        graph.add_nodes_from(ordinals)
        graph.add_edges_from(
            (edge.src_ordinal, edge.dst_ordinal)
            for edge in edges
            if edge.kind == "AST_CODE"
        )
        row_by_ordinal = {ordinal: row for row, ordinal in enumerate(ordinals)}
        expected = features.copy()
        for ordinal in ordinals:
            incoming = list(graph.in_edges(ordinal, keys=True))
            if incoming:
                expected[row_by_ordinal[ordinal]] = np.mean(
                    [features[row_by_ordinal[src]] for src, _, _ in incoming], axis=0
                )

        result = typed_mean_incoming_neighbor_aggregation_fixture_v1(
            features,
            ordinals,
            edges,
            graph_revision="fixture-graph-r1",
            feature_revision="fixture-features-r1",
            allowed_edge_kinds=("AST_CODE",),
        )

        np.testing.assert_allclose(result["values"], expected, rtol=0, atol=1e-7)
        self.assertEqual(result["graph_revision"], "fixture-graph-r1")
        self.assertEqual(result["feature_revision"], "fixture-features-r1")
        self.assertEqual(result["node_ordinals"], ordinals)
        self.assertEqual(result["edge_kinds"], ("AST_CODE",))
        self.assertEqual(result["edge_count"], 4)
        self.assertFalse(result["canonical_authority"])

        # Exercise the existing Torch CPU implementation over the exact same
        # row ordering and selected typed edges; CUDA remains a separate gate.
        selected_pairs = [
            (row_by_ordinal[edge.src_ordinal], row_by_ordinal[edge.dst_ordinal])
            for edge in edges
            if edge.kind == "AST_CODE"
        ]
        torch_cpu = benchmark_dense_aggregation(
            features,
            selected_pairs,
            graph_revision="fixture-graph-r1",
            device="cpu",
        )
        self.assertTrue(torch_cpu.verified)
        self.assertEqual(torch_cpu.backend, "cpu")
        self.assertEqual(torch_cpu.edge_count, len(selected_pairs))
        self.assertLessEqual(torch_cpu.max_absolute_error, 1e-6)

    def test_typed_aggregation_rejects_ordinal_or_revision_mismatches(self):
        from atlas_compute.graph_tensor_metrics_v1 import typed_mean_incoming_neighbor_aggregation_fixture_v1
        edges = [TypedGraphEdge(5, 7, "AST_CODE")]

        with self.assertRaisesRegex(ValueError, "ORDINAL_MAP_INVALID"):
            typed_mean_incoming_neighbor_aggregation_fixture_v1(
                [[1.0], [2.0]], [5], edges,
                graph_revision="graph-r1", feature_revision="feature-r1",
            )
        with self.assertRaisesRegex(ValueError, "GRAPH_REVISION_REQUIRED"):
            typed_mean_incoming_neighbor_aggregation_fixture_v1(
                [[1.0], [2.0]], [5, 7], edges,
                graph_revision="", feature_revision="feature-r1",
            )
        with self.assertRaisesRegex(ValueError, "EDGE_OUT_OF_RANGE"):
            typed_mean_incoming_neighbor_aggregation_fixture_v1(
                [[1.0], [2.0]], [5, 7], [TypedGraphEdge(5, 99, "AST_CODE")],
                graph_revision="graph-r1", feature_revision="feature-r1",
            )
if __name__=="__main__":
    unittest.main()
