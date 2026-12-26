import hashlib
import unittest
from atlas_compute.graph_search_subhelpers_v1 import (cosine,similarity_0_100,manhattan,binary_polynomial,bfs,astar,astar_with_receipt_v1,greedy_best_first,build_revision_bound_structural_adjacency_v1)
from atlas_graph_runtime.graph_projection_manifest import graph_ordinal_map_checksum_v1


def sealed_projection():
    workspace = "sha256:" + "a" * 64
    nodes = [
        {"gpu_node_id": 0, "graph_node_key": "symbol:a", "packet_key": "packet:a", "source_ref": "src/a.py", "source_revision": "sha256:" + "1" * 64, "workspace_revision": workspace},
        {"gpu_node_id": 1, "graph_node_key": "symbol:b", "packet_key": "packet:b", "source_ref": "src/b.py", "source_revision": "sha256:" + "2" * 64, "workspace_revision": workspace},
        {"gpu_node_id": 2, "graph_node_key": "symbol:c", "packet_key": "packet:c", "source_ref": "src/c.py", "source_revision": "sha256:" + "3" * 64, "workspace_revision": workspace},
    ]
    edges = [
        {"src_gpu_node_id": 0, "dst_gpu_node_id": 1, "edge_type": "CALLS", "weight": 1.0},
        {"src_gpu_node_id": 1, "dst_gpu_node_id": 2, "edge_type": "IMPORTS", "weight": 2.0},
        {"src_gpu_node_id": 0, "dst_gpu_node_id": 2, "edge_type": "ANN_HNSW_ADJACENCY", "weight": 0.01},
    ]
    node_text = "\n".join(
        f"{row['gpu_node_id']}|{row['graph_node_key']}|{row['packet_key']}|{row['source_ref']}|{row['source_revision']}|{row['workspace_revision']}"
        for row in nodes
    )
    edge_text = "\n".join(
        f"{row['src_gpu_node_id']}|{row['dst_gpu_node_id']}|{row['edge_type']}|{row['weight']}"
        for row in sorted(edges, key=lambda row: (row['src_gpu_node_id'], row['dst_gpu_node_id'], row['edge_type']))
    )
    node_checksum = "sha256:" + hashlib.sha256(node_text.encode()).hexdigest()
    edge_checksum = "sha256:" + hashlib.sha256(edge_text.encode()).hexdigest()
    graph_revision = "sha256:" + hashlib.sha256(f"{workspace}|{node_checksum}|{edge_checksum}".encode()).hexdigest()
    projection_revision = "sha256:" + hashlib.sha256(f"{graph_revision}|projection-v1".encode()).hexdigest()
    ordinal_rows = [{"graphOrdinal": row["gpu_node_id"], "graphNodeKey": row["graph_node_key"]} for row in nodes]
    manifest = {
        "schema": "atlas.graph-projection-artifact.v1",
        "mode": "NON_PRODUCTION_DERIVED_ARTIFACT",
        "canonicalAuthority": False,
        "writesPerformed": False,
        "workspaceRevision": workspace,
        "graphRevision": graph_revision,
        "projectionRevision": projection_revision,
        "nodeCount": len(nodes),
        "edgeCount": len(edges),
        "nodeChecksum": node_checksum,
        "nodeTableHash": node_checksum,
        "edgeChecksum": edge_checksum,
        "edgeTableHash": edge_checksum,
        "graphOrdinalMapChecksum": graph_ordinal_map_checksum_v1(graph_revision, workspace, ordinal_rows),
    }
    return manifest, nodes, edges


class GraphSearchTests(unittest.TestCase):
    def test_metrics(self):
        self.assertAlmostEqual(cosine([1,0],[1,0]),1)
        self.assertAlmostEqual(similarity_0_100([1,0],[-1,0]),0)
        self.assertEqual(manhattan([0,2],[2,1]),3)
    def test_metrics_reject_mismatched_empty_and_nonfinite_vectors(self):
        for metric in (cosine, manhattan):
            with self.subTest(metric=metric.__name__):
                with self.assertRaisesRegex(ValueError,"VECTOR_DIM_MISMATCH"):
                    metric([1.0], [1.0, 2.0])
                with self.assertRaisesRegex(ValueError,"VECTOR_DIM_MISMATCH"):
                    metric([], [])
                for invalid in (float("nan"), float("inf"), -float("inf")):
                    with self.assertRaisesRegex(ValueError,"VECTOR_NONFINITE"):
                        metric([1.0, invalid], [1.0, 0.0])
    def test_zero_norm_is_explicit_and_metric_rankings_can_differ(self):
        self.assertEqual(cosine([0.0, 0.0], [1.0, 1.0]), 0.0)
        self.assertEqual(similarity_0_100([0.0, 0.0], [1.0, 1.0]), 50.0)
        self.assertEqual(manhattan([0.0, 0.0], [1.0, 1.0]), 2.0)
        query = [1.0, 1.0]
        candidate_a = [1.0, 0.0]
        candidate_b = [3.0, 3.0]
        self.assertGreater(cosine(query, candidate_b), cosine(query, candidate_a))
        self.assertLess(manhattan(query, candidate_a), manhattan(query, candidate_b))
    def test_negative_coordinates_are_valid_vectors_but_not_binary_features(self):
        self.assertAlmostEqual(cosine([-1.0, 0.0], [-1.0, 0.0]), 1.0)
        self.assertEqual(manhattan([-1.0, 0.0], [0.0, 0.0]), 1.0)
        for invalid in (-1, 2, float("nan")):
            with self.subTest(invalid=invalid):
                with self.assertRaisesRegex(ValueError,"BINARY_FEATURE_INVALID"):
                    binary_polynomial([invalid])
    def test_polynomial(self):
        self.assertEqual(binary_polynomial([1,0,1]),(1,0,1,0,1,0))
    def test_paths(self):
        adj={"a":["b","c"],"b":["d"],"c":["d"]}
        self.assertEqual(bfs(adj,"a"),("a","b","c","d"))
        weighted={"a":[("b",1),("c",5)],"b":[("d",1)],"c":[("d",1)]}
        self.assertEqual(astar(weighted,"a","d"),("a","b","d"))
        self.assertEqual(greedy_best_first(adj,"a","d",{"a":2,"b":1,"c":3,"d":0}),("a","b","d"))
    def test_revision_bound_typed_edges_feed_paths_and_exclude_hnsw(self):
        manifest, nodes, edges = sealed_projection()
        adjacency, binding = build_revision_bound_structural_adjacency_v1(
            manifest, nodes, edges, allowed_edge_kinds=("CALLS", "IMPORTS")
        )
        self.assertEqual(bfs(adjacency, "0"), ("0", "1", "2"))
        self.assertEqual(astar(binding["weightedAdjacency"], "0", "2"), ("0", "1", "2"))
        self.assertEqual(greedy_best_first(adjacency, "0", "2", {"0": 2, "1": 1, "2": 0}), ("0", "1", "2"))
        self.assertEqual(binding["graphRevision"], manifest["graphRevision"])
        self.assertEqual(binding["workspaceRevision"], manifest["workspaceRevision"])
        self.assertEqual(binding["graphOrdinalMapChecksum"], manifest["graphOrdinalMapChecksum"])
        self.assertEqual(binding["edgeKinds"], ("CALLS", "IMPORTS"))
        self.assertEqual(len(binding["selectedEdges"]), 2)
        self.assertFalse(binding["canonicalAuthority"])
        self.assertFalse(binding["writesPerformed"])
    def test_revision_bound_typed_edges_require_structural_allowlist_and_verified_ordinals(self):
        manifest, nodes, edges = sealed_projection()
        with self.assertRaisesRegex(ValueError, "STRUCTURAL_EDGE_ALLOWLIST_REQUIRED"):
            build_revision_bound_structural_adjacency_v1(manifest, nodes, edges, allowed_edge_kinds=())
        with self.assertRaisesRegex(ValueError, "VECTOR_NEIGHBOR_EDGE_FORBIDDEN"):
            build_revision_bound_structural_adjacency_v1(manifest, nodes, edges, allowed_edge_kinds=("ANN_HNSW_ADJACENCY",))
        tampered_nodes = [*nodes]
        tampered_nodes[1] = {**nodes[1], "graph_node_key": "symbol:reassigned"}
        with self.assertRaisesRegex(ValueError, "GRAPH_PROJECTION_NODE_CHECKSUM_MISMATCH"):
            build_revision_bound_structural_adjacency_v1(manifest, tampered_nodes, edges, allowed_edge_kinds=("CALLS",))
    def test_greedy_rejects_invalid_start_and_unused_heuristics(self):
        adj={"a":["b"],"b":["c"]}
        for bad in (-1, float("nan"), float("inf"), True, "1"):
            with self.subTest(bad=bad):
                with self.assertRaisesRegex(ValueError,"GREEDY_HEURISTIC_INVALID"):
                    greedy_best_first(adj,"a","c",{"a":bad})
                with self.assertRaisesRegex(ValueError,"GREEDY_HEURISTIC_INVALID"):
                    greedy_best_first(adj,"a","c",{"a":0,"unvisited":bad})
    def test_astar_rejects_non_numeric_and_overflowing_heuristics(self):
        weighted={"a":[("b",1)]}
        for bad in (True, "1", 10**10000):
            with self.subTest(bad=type(bad).__name__):
                with self.assertRaisesRegex(ValueError,"ASTAR_HEURISTIC_INVALID"):
                    astar(weighted,"a","b",heuristic={"a":bad})
    def test_astar_receipt_records_graph_evidence_budget_and_proven_zero_heuristic(self):
        weighted={"a":[("b",1)],"b":[("c",2)],"c":[]}
        receipt=astar_with_receipt_v1(
            weighted,"a","c",graph_revision="sha256:graph-v1",
            evidence_ids=("edge:a-b","edge:b-c"),
        )
        self.assertEqual(receipt["status"],"FOUND")
        self.assertEqual(receipt["path"],("a","b","c"))
        self.assertEqual(receipt["pathCost"],3.0)
        self.assertEqual(receipt["graphRevision"],"sha256:graph-v1")
        self.assertEqual(receipt["evidenceIds"],("edge:a-b","edge:b-c"))
        self.assertEqual(receipt["expandedNodeCount"],3)
        self.assertEqual(receipt["visitedNodeCount"],3)
        self.assertFalse(receipt["expansionCutoff"])
        self.assertEqual(receipt["heuristicAdmissibility"],"PROVEN_CONSISTENT_FOR_SUPPLIED_GRAPH")
        self.assertTrue(receipt["optimalityClaim"])
        self.assertEqual(receipt["negativeControl"]["id"],"astar-overestimate-direct-edge-v1")
        self.assertEqual(receipt["negativeControl"]["status"],"DETECTED")
        self.assertFalse(receipt["canonicalAuthority"])
        self.assertFalse(receipt["writesPerformed"])
    def test_astar_receipt_records_cutoff_without_optimality_claim(self):
        receipt=astar_with_receipt_v1(
            {"a":[("b",1)],"b":[("c",1)],"c":[]},"a","c",
            graph_revision="sha256:graph-v1",evidence_ids=("edge:a-b",),
            max_expansions=1,
        )
        self.assertEqual(receipt["status"],"EXPANSION_LIMIT")
        self.assertTrue(receipt["expansionCutoff"])
        self.assertEqual(receipt["visitedNodeCount"],1)
        self.assertFalse(receipt["optimalityClaim"])
    def test_astar_receipt_with_overestimating_heuristic_does_not_claim_admissibility(self):
        receipt=astar_with_receipt_v1(
            {"a":[("b",1)],"b":[("c",1)],"c":[]},"a","c",
            graph_revision="sha256:graph-v1",evidence_ids=("edge:a-b","edge:b-c"),
            heuristic={"a":100,"b":1,"c":0},
        )
        self.assertEqual(receipt["heuristicAdmissibility"],"NOT_PROVEN")
        self.assertFalse(receipt["optimalityClaim"])
    def test_astar_receipt_requires_graph_revision_and_evidence_ids(self):
        with self.assertRaisesRegex(ValueError,"ASTAR_RECEIPT_GRAPH_REVISION_REQUIRED"):
            astar_with_receipt_v1({},"a","b",graph_revision=" ",evidence_ids=("e",))
        with self.assertRaisesRegex(ValueError,"ASTAR_RECEIPT_EVIDENCE_IDS_REQUIRED"):
            astar_with_receipt_v1({},"a","b",graph_revision="g",evidence_ids=())
        with self.assertRaisesRegex(ValueError,"ASTAR_RECEIPT_EVIDENCE_IDS_REQUIRED"):
            astar_with_receipt_v1({},"a","b",graph_revision="g",evidence_ids="evidence")
        with self.assertRaisesRegex(ValueError,"ASTAR_BUDGET"):
            astar_with_receipt_v1({},"a","b",graph_revision="g",evidence_ids=("e",),max_expansions=1.5)
if __name__=="__main__":unittest.main()
