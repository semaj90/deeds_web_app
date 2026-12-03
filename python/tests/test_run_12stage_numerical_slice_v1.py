import importlib.util
import unittest
from pathlib import Path

SPEC = importlib.util.spec_from_file_location(
    "run_12stage_numerical_slice_v1",
    Path(__file__).resolve().parents[2] / "scripts" / "atlas" / "run-12stage-numerical-slice-v1.py",
)
MOD = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(MOD)


class Test12StageNumericalSliceV1(unittest.TestCase):
    def test_12stage_slice_preserves_invariants(self):
        receipt = MOD.run_12stage_slice_v1()
        self.assertEqual(receipt["status"], "FIXTURE_PROVEN")
        self.assertEqual(receipt["taskId"], "parent-atlas-retrieval-fusion-reachability:1601")
        self.assertIsNone(receipt["acceptedLabel"])
        self.assertFalse(receipt["graphAddedRetrievalVote"])
        self.assertFalse(receipt["canonicalAuthority"])
        self.assertFalse(receipt["writesPerformed"])
        self.assertFalse(receipt["hiddenStatePersisted"])
        self.assertEqual(receipt["stages"]["07_structural_ppr"]["excludedSimilarityEdgeCount"], 1)
        proposals = receipt["stages"]["08_09_mlp_fsm"]["fsmActionProposals"]
        self.assertTrue(1 <= len(proposals) <= 4)
        self.assertTrue(all(p["acceptedLabel"] is None for p in proposals))

    def test_failure_scenarios_fail_closed(self):
        import numpy as np
        from atlas_graph_runtime.networkx_executor import TypedGraphEdge, run_structural_pagerank_v1
        from atlas_graph_runtime.unknown_path_nb_logreg_classifier_v1 import classify_or_abstain_v1
        from shared_residency import SharedGpuResidencyLease, validate_shared_residency_lease
        from sparse_causal_cosine_v1 import SparseCausalCosineRankRequest, run_sparse_causal_cosine_rank_v1

        # F01/F02: Stale graph revision & missing candidate ordinal
        with self.assertRaisesRegex(ValueError, "PAGERANK_STALE_GRAPH_REVISION"):
            run_structural_pagerank_v1(
                graph_revision="rev:stale",
                expected_graph_revision="rev:current",
                node_ordinals=[1, 2],
                edges=[TypedGraphEdge(src_ordinal=1, dst_ordinal=2, kind="imports", weight=0.9)],
            )

        # F04: Invalid classifier distribution (does not sum to 1)
        with self.assertRaises(ValueError):
            classify_or_abstain_v1([0.8, 0.8], ["A", "B"], source_qualified=True, in_distribution=True)

        # F05: Unknown domain abstention keeps acceptedLabel=None
        abstained = classify_or_abstain_v1([0.55, 0.45], ["A", "B"], source_qualified=True, in_distribution=True)
        self.assertIsNone(abstained["acceptedLabel"])

        # F07: Zero-norm query rejected
        import hashlib
        def _pinned_req(features, query, ordinals, validity_mask):
            m_digest = hashlib.sha256(np.ascontiguousarray(features, dtype=np.float32).tobytes()).hexdigest()
            o_digest = hashlib.sha256(np.asarray(ordinals, dtype="<u4").tobytes()).hexdigest()
            return SparseCausalCosineRankRequest(
                features=features,
                query=query,
                validityMask=validity_mask,
                mode="eligibility_masked",
                workspaceRevision="sha256:" + "a" * 64,
                representationRevision="eg2_768:sha256:" + "b" * 64,
                expectedMatrixDigest=m_digest,
                candidateOrdinals=ordinals,
                candidateOrdinalMapChecksum=o_digest,
                candidateOrdinalSequenceDigest=o_digest,
                shape=(len(features), len(features[0])),
                dtype="float32",
                queryNormalization="L2_NORMALIZE_V1",
                preferGpu=False,
            )

        with self.assertRaisesRegex(ValueError, "INVALID_QUERY_VECTOR"):
            run_sparse_causal_cosine_rank_v1(_pinned_req([[1.0, 0.0]], [0.0, 0.0], [1], [1]))

        # F08: Nonfinite features rejected
        with self.assertRaisesRegex(ValueError, "NONFINITE_FEATURES"):
            run_sparse_causal_cosine_rank_v1(_pinned_req([[float("nan"), 0.0]], [1.0, 0.0], [1], [1]))

        # F10: GPU lease rejected when missing in strict mode
        with self.assertRaisesRegex(ValueError, "GPU_RESIDENCY_LEASE_REQUIRED"):
            validate_shared_residency_lease(None, expected_executor="cutile", required=True)

        # F12: Duplicate candidate ordinals rejected
        with self.assertRaisesRegex(ValueError, "INVALID_CANDIDATE_ORDINALS"):
            run_sparse_causal_cosine_rank_v1(_pinned_req([[1.0, 0.0], [0.0, 1.0]], [1.0, 0.0], [7, 7], [1, 1]))


if __name__ == "__main__":
    unittest.main()
