"""ML-CPU-01: FourHeadAtlasRankerV1 is the only model the scoring entry point accepts."""

import sys
import unittest
from pathlib import Path

import torch

# The ranker imports siblings as `python.…`, as the rank service does, so the repo root must be importable.
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from python.atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import (
    ATLAS_RANK_FEATURE_NAMES_V1,
    FourHeadAtlasRankerV1,
    validate_and_score_rank_feature_request_v1,
)

PAYLOAD = {
    "task_id": "ml-cpu-01",
    "feature_revision": "atlas-rank-features-v1",
    "representation_id": "fixture",
    "candidates": [{"chunk_id": "c1", "tree_node_id": "n1"}],
}


class Substitute(torch.nn.Module):
    def forward(self, x):  # same output shape as the owner
        n = x.shape[0]
        return torch.zeros(n, 11), torch.ones(n), torch.zeros(n), torch.zeros(n, 4)


class Subclass(FourHeadAtlasRankerV1):
    pass


class RankerOwnershipTests(unittest.TestCase):
    def test_owner_is_accepted(self):
        model = FourHeadAtlasRankerV1(input_dim=len(ATLAS_RANK_FEATURE_NAMES_V1))
        validate_and_score_rank_feature_request_v1(PAYLOAD, model=model)

    def test_default_path_builds_the_owner(self):
        validate_and_score_rank_feature_request_v1(PAYLOAD)

    def test_substitutes_are_rejected(self):
        for model in (Substitute(), Subclass(input_dim=len(ATLAS_RANK_FEATURE_NAMES_V1)), torch.nn.Linear(13, 1)):
            with self.subTest(type(model).__name__):
                with self.assertRaisesRegex(ValueError, "RANKER_OWNER_MISMATCH"):
                    validate_and_score_rank_feature_request_v1(PAYLOAD, model=model)


if __name__ == "__main__":
    unittest.main()
