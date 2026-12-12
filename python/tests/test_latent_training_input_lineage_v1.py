from __future__ import annotations

import sys
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from train_latent_autoencoder import (  # noqa: E402
    TARGET_EG2_REPRESENTATION_ID,
    build_input_row_digest_ledger,
)


class TestLatentTrainingInputLineageV1(unittest.TestCase):
    def setUp(self) -> None:
        self.ids = ["chunk-a"]
        self.source_refs = ["repo-a/src/a.ts"]
        self.source_revisions = [f"sha256:{'a' * 64}"]
        self.workspace_revisions = [f"sha256:{'b' * 64}"]
        self.representation_ids = [TARGET_EG2_REPRESENTATION_ID]
        self.model_revisions = ["eg2-model-revision-a"]
        self.input_sha256s = ["c" * 64]
        self.embeddings = np.ones((1, 768), dtype=np.float32)

    def build(self, **overrides):
        fields = {
            "ids": self.ids,
            "source_refs": self.source_refs,
            "source_revisions": self.source_revisions,
            "workspace_revisions": self.workspace_revisions,
            "representation_ids": self.representation_ids,
            "model_revisions": self.model_revisions,
            "input_sha256s": self.input_sha256s,
            "embeddings": self.embeddings,
        }
        fields.update(overrides)
        return build_input_row_digest_ledger(**fields)

    def test_ledger_binds_eg2_recipe_and_input_digest(self) -> None:
        payload, checksum, workspace = self.build()
        self.assertEqual(len(checksum), 64)
        self.assertEqual(workspace, self.workspace_revisions[0])
        self.assertIn(TARGET_EG2_REPRESENTATION_ID, payload.decode())
        self.assertIn(self.model_revisions[0], payload.decode())
        self.assertIn(self.input_sha256s[0], payload.decode())

    def test_rejects_legacy_or_other_representation(self) -> None:
        with self.assertRaisesRegex(ValueError, "EG2_REPRESENTATION_MISMATCH"):
            self.build(representation_ids=["embeddinggemma_300m_768_native_v1"])

    def test_rejects_missing_or_mixed_model_revisions(self) -> None:
        with self.assertRaisesRegex(ValueError, "MODEL_REVISION_MISSING_OR_MIXED"):
            self.build(model_revisions=[""])
        with self.assertRaisesRegex(ValueError, "MODEL_REVISION_MISSING_OR_MIXED"):
            self.build(
                ids=["chunk-a", "chunk-b"],
                source_refs=["repo-a/src/a.ts", "repo-a/src/b.ts"],
                source_revisions=[f"sha256:{'a' * 64}"] * 2,
                workspace_revisions=[f"sha256:{'b' * 64}"] * 2,
                representation_ids=[TARGET_EG2_REPRESENTATION_ID] * 2,
                model_revisions=["model-a", "model-b"],
                input_sha256s=["c" * 64, "d" * 64],
                embeddings=np.ones((2, 768), dtype=np.float32),
            )

    def test_rejects_unqualified_worker_input_digest(self) -> None:
        with self.assertRaisesRegex(ValueError, "INPUT_SHA256_UNQUALIFIED"):
            self.build(input_sha256s=[None])


if __name__ == "__main__":
    unittest.main()
