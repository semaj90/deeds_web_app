import unittest
from python.atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import (
    assemble_13d_candidate_feature_batch_v1,
    prioritize_unembedded_eg2_candidates_by_ppr_v1,
)


class UnembeddedEg2PprPriorityTest(unittest.TestCase):
    def test_orders_unembedded_by_ppr_and_keeps_missing_cosine_null_with_mask_zero(self):
        candidates = [
            {"sourceId": "s1", "sourceRef": "src/a.ts", "hasEg2Embedding": False, "pprScore": 0.12},
            {"sourceId": "s2", "sourceRef": "src/b.ts", "hasEg2Embedding": True, "pprScore": 0.99},
            {"sourceId": "s3", "sourceRef": "src/c.ts", "hasEg2Embedding": False, "pprScore": 0.75},
        ]
        ordered = prioritize_unembedded_eg2_candidates_by_ppr_v1(candidates)
        self.assertEqual([item["sourceId"] for item in ordered], ["s3", "s1"])
        for item in ordered:
            self.assertIsNone(item["cosineScore"])
            self.assertEqual(item["cosinePresenceMask"], 0)
            self.assertEqual(item["status"], "BACKFILL_PRIORITY_ONLY")
            self.assertFalse(item["canonicalAuthority"])
            self.assertFalse(item["retrievalVote"])

        values, mask = assemble_13d_candidate_feature_batch_v1([
            {
                "dense_sim": None,
                "lexical_bm25": 0.4,
                "ast_score": 0.5,
                "pagerank": 0.75,
                "authority_score": 0.2,
                "som_distance": 0.1,
                "kmeans_distance": 0.1,
                "path_overlap": 0.5,
                "recency_score": 0.8,
                "symbol_match": 1.0,
                "domain_affinity": 0.6,
                "cross_encoder_score": None,
                "ppr_affinity": 0.75,
            }
        ])
        self.assertFalse(bool(mask[0][0]))
        self.assertEqual(float(values[0][0]), 0.0)


if __name__ == "__main__":
    unittest.main()
