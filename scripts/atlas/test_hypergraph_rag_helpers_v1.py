import os
import sys
import unittest
import torch

_REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
if _REPO_ROOT not in sys.path:
    sys.path.insert(0, _REPO_ROOT)

from scripts.atlas.hypergraph_rag_helpers_v1 import (
    ClassicalCalibrators,
    EpsilonEllipsoidGate,
    FSMHypergraphRNNScorer,
    HyperedgeTuple,
    HyperRAGRetriever,
    KeywordNaiveBayes,
    NaryFact,
    NaryHypergraphIndex,
    build_ace_chain_proposal_packet,
    build_ace_proposal_packet,
    pack_pfb1_nibble_safetensor,
    pack_safetensor_kernel,
    unpack_safetensor_kernel,
)


class HypergraphRagHelpersTest(unittest.TestCase):
    def test_hypergraph_pagerank_and_nb(self) -> None:
        idx = NaryHypergraphIndex()
        e1 = HyperedgeTuple(
            edge_id="e1",
            doc_ref="docs/svelte5.md",
            symbol="$state",
            domain="svelte5",
            keywords=("runes", "reactivity"),
            kv_pairs=(("mode", "reactive"), ("version", "5")),
            source_revision="sha256:" + ("a" * 64),
        )
        e2 = HyperedgeTuple(
            edge_id="e2",
            doc_ref="docs/drizzle.md",
            symbol="uniqueIndex",
            domain="drizzle",
            keywords=("postgres", "schema"),
            kv_pairs=(("dialect", "pg"),),
            source_revision="sha256:" + ("b" * 64),
        )
        idx.add_tuple(e1)
        idx.add_tuple(e2)

        scores = idx.hypergraph_pagerank(["kw:runes"])
        self.assertGreater(scores["e1"], scores["e2"])

        nb = KeywordNaiveBayes()
        nb.fit([e1, e2])
        post = nb.log_posteriors(["kw:runes", "kv:mode=reactive"])
        self.assertGreater(post["svelte5"], post["drizzle"])

    def test_ellipsoid_safetensor_fsm_and_packet(self) -> None:
        torch.manual_seed(0)
        gate = EpsilonEllipsoidGate(eps_sq=10.0)
        base = torch.randn(32, 8) * 0.1
        gate.fit(base)
        self.assertTrue(bool(gate.is_in_ellipsoid(torch.zeros(8))))
        self.assertFalse(bool(gate.is_in_ellipsoid(torch.ones(8) * 10.0)))

        cal = ClassicalCalibrators(8)
        mse = cal.linear_loss(base, torch.zeros(32))
        bce = cal.logistic_log_loss(base, torch.ones(32))
        self.assertGreaterEqual(float(mse), 0.0)
        self.assertGreaterEqual(float(bce), 0.0)

        t_in = {"nibbles": torch.tensor([1, 2, 3, 4], dtype=torch.uint8)}
        blob = pack_safetensor_kernel(t_in, {"format": "PFB1"})
        t_out, meta = unpack_safetensor_kernel(blob)
        self.assertEqual(meta["format"], "PFB1")
        self.assertTrue(torch.equal(t_in["nibbles"], t_out["nibbles"]))

        pfb1_blob = pack_pfb1_nibble_safetensor([3, 12, 7], {"source": "unit_test"})
        pfb1_out, pfb1_meta = unpack_safetensor_kernel(pfb1_blob)
        self.assertEqual(pfb1_meta["logical_nibble_count"], "3")
        self.assertEqual(list(pfb1_out["nibbles"].tolist()), [0xC3, 0x07])

        scorer = FSMHypergraphRNNScorer(in_dim=16, hidden_dim=8)
        cands = torch.randn(3, 16)
        h0 = torch.zeros(1, 8)
        mask = torch.tensor([True, False, True])
        logits, h1 = scorer(cands, h0, mask)
        self.assertTrue(torch.isneginf(logits[1]))
        self.assertEqual(tuple(h1.shape), (1, 8))

        edge = HyperedgeTuple(
            edge_id="e1",
            doc_ref="docs/svelte5.md",
            symbol="$state",
            domain="svelte5",
            keywords=("runes",),
            kv_pairs=(),
            source_revision="sha256:" + ("a" * 64),
        )
        pkt = build_ace_proposal_packet("task-1", edge, 1, "sha256:" + ("c" * 64), False, blob)
        self.assertEqual(pkt["qualification"], "ABSTAIN")
        self.assertEqual(pkt["status"], "PROPOSAL_ONLY")
        self.assertFalse(pkt["execution_allowed"])
        self.assertIsNone(pkt["confidence"])

    def test_hyper_rag_retriever_and_beam(self) -> None:
        rev = "sha256:" + ("d" * 64)
        f1 = NaryFact("f1", ("sym:Page", "dom:svelte5"), "Svelte 5 component uses $state", 100, rev)
        f2 = NaryFact("f2", ("dom:svelte5", "sym:uniqueIndex"), "uniqueIndex in schema-postgres.ts", 120, rev)
        f3 = NaryFact("f3", ("sym:uniqueIndex", "dom:drizzle"), "qdrant_id unique constraint", 150, rev)
        f4 = NaryFact("f4", ("dom:unrelated",), "unrelated fact", 50, rev)

        retriever = HyperRAGRetriever([f1, f2, f3, f4])
        chain = retriever.hyper_retriever(
            seed_entities={"sym:Page"},
            semantic_score_fn=lambda f: 0.9 if f.edge_id in {"f1", "f2", "f3"} else 0.1,
            max_hops=3,
            token_budget=250,
        )
        self.assertEqual([f.edge_id for f in chain], ["f1", "f2"])

        beams = retriever.hyper_memory_beam(
            query="fix svelte5 drizzle uniqueIndex",
            seed_entities={"sym:Page"},
            parametric_score_fn=lambda q, path, cand: 1.0 if cand.edge_id in {"f1", "f2", "f3"} else 0.0,
            beam_width=2,
            max_depth=3,
            token_budget=400,
        )
        self.assertEqual(beams[0].edge_path, ("f1", "f2", "f3"))

        chain_pkt = build_ace_chain_proposal_packet(
            "task-chain",
            [retriever.facts[eid] for eid in beams[0].edge_path],
            1,
            rev,
            True,
        )
        self.assertEqual(chain_pkt["qualification"], "ADVISORY")
        self.assertEqual(chain_pkt["status"], "PROPOSAL_ONLY")
        self.assertFalse(chain_pkt["execution_allowed"])
        self.assertEqual(len(chain_pkt["evidence_refs"]), 3)


if __name__ == "__main__":
    unittest.main()
