import unittest

from atlas_graph_runtime.contracts import TypedGraphEdge
from atlas_graph_runtime.networkx_executor import export_typed_1_2_hop_neighborhood_v1


class Gnn02NeighborhoodExportTests(unittest.TestCase):
    def test_exports_1_2_hop_neighborhood_separating_edge_families(self):
        edges = [
            TypedGraphEdge(src_ordinal=0, dst_ordinal=1, kind="ast_code", weight=1.0),
            TypedGraphEdge(src_ordinal=1, dst_ordinal=2, kind="hypergraph_incidence", weight=0.8),
            TypedGraphEdge(src_ordinal=0, dst_ordinal=3, kind="ann_hnsw", weight=0.6),
            TypedGraphEdge(src_ordinal=2, dst_ordinal=4, kind="import", weight=1.0),
        ]
        exported = export_typed_1_2_hop_neighborhood_v1(
            graph_revision="graph:rev:gnn02-v1",
            node_ordinals=[0, 1, 2, 3, 4],
            edges=edges,
            source_ordinal=0,
            max_depth=2,
        )
        self.assertEqual(exported["schema"], "atlas.gnn02-typed-neighborhood-export.v1")
        self.assertEqual(exported["graphRevision"], "graph:rev:gnn02-v1")
        self.assertFalse(exported["canonicalAuthority"])
        self.assertFalse(exported["writesPerformed"])
        # Node 4 is 3 hops away (0->1->2->4), so excluded at max_depth=2
        self.assertEqual([n["ordinal"] for n in exported["nodes"]], [0, 1, 3, 2])
        self.assertEqual(len(exported["edgesByFamily"]["AST_CODE"]), 1)
        self.assertEqual(len(exported["edgesByFamily"]["HYPERGRAPH_INCIDENCE"]), 1)
        self.assertEqual(len(exported["edgesByFamily"]["ANN_HNSW_ADJACENCY"]), 1)
        self.assertEqual(exported["receipt"].operation, "GRAPH_BFS_NEIGHBORHOOD")

    def test_rejects_invalid_depth_and_unknown_edge_kind(self):
        with self.assertRaisesRegex(ValueError, "ATLAS_GNN02_MAX_DEPTH_MUST_BE_1_OR_2"):
            export_typed_1_2_hop_neighborhood_v1(
                graph_revision="graph:rev:gnn02-v1",
                node_ordinals=[0, 1],
                edges=[],
                source_ordinal=0,
                max_depth=3,
            )
        with self.assertRaisesRegex(ValueError, "ATLAS_GNN02_UNKNOWN_EDGE_KIND"):
            export_typed_1_2_hop_neighborhood_v1(
                graph_revision="graph:rev:gnn02-v1",
                node_ordinals=[0, 1],
                edges=[TypedGraphEdge(src_ordinal=0, dst_ordinal=1, kind="mystery_edge")],
                source_ordinal=0,
                max_depth=1,
            )


if __name__ == "__main__":
    unittest.main()
