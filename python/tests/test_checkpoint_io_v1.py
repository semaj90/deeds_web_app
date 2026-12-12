from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

import torch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from atlas_compute.checkpoint_io_v1 import (  # noqa: E402
    load_state_dict_checkpoint,
    require_checkpoint_metadata,
    save_state_dict_safetensors,
)


class TestCheckpointIOV1(unittest.TestCase):
    def test_safetensors_round_trip_preserves_tensor_state_and_metadata(self) -> None:
        expected = {"layer.weight": torch.arange(6, dtype=torch.float32).reshape(2, 3)}
        metadata = {
            "architecture_revision": "atlas.latent-ae.768-512-256-128.v2",
            "input_representation": "semantic_768",
            "artifact_kind": "inference_state_dict",
        }
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "model.safetensors"
            save_state_dict_safetensors(expected, path, metadata=metadata)
            actual, actual_metadata = load_state_dict_checkpoint(path)
        self.assertTrue(torch.equal(actual["layer.weight"], expected["layer.weight"]))
        self.assertEqual(actual_metadata, metadata)

    def test_writer_rejects_pt_extension(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            with self.assertRaisesRegex(ValueError, "CHECKPOINT_EXTENSION_MUST_BE_SAFETENSORS"):
                save_state_dict_safetensors({"x": torch.ones(1)}, Path(temp) / "model.pt", metadata={})

    def test_loader_rejects_unrecognized_extension(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "model.bin"
            path.write_bytes(b"not a checkpoint")
            with self.assertRaisesRegex(ValueError, "CHECKPOINT_EXTENSION_UNSUPPORTED"):
                load_state_dict_checkpoint(path)

    def test_metadata_requires_exact_representation_and_architecture(self) -> None:
        expected = {"input_representation": "semantic_768", "architecture_revision": "ae-v2"}
        require_checkpoint_metadata(expected, expected)
        with self.assertRaisesRegex(ValueError, "CHECKPOINT_SAFETENSORS_METADATA_MISMATCH"):
            require_checkpoint_metadata({"input_representation": "legacy_eg1_768"}, expected)


if __name__ == "__main__":
    unittest.main()
