"""Contract checks for the shared EG2 768/MRL512 Qdrant projection recipe."""
from __future__ import annotations

import importlib.util
import pathlib
import unittest

SCRIPT = pathlib.Path(__file__).with_name("project_pg18_to_qdrant_turbo16_v1.py")
SPEC = importlib.util.spec_from_file_location("eg2_qdrant_projector", SCRIPT)
assert SPEC and SPEC.loader
PROJECTOR = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(PROJECTOR)


class Eg2ProjectionRevisionTests(unittest.TestCase):
    def test_768_and_512_share_recipe_family_revision(self) -> None:
        revision_768 = PROJECTOR.eg2_projection_revision_for_output("turbo8", 768)
        revision_512 = PROJECTOR.eg2_projection_revision_for_output("turbo8", 512)
        self.assertEqual(revision_768, revision_512)
        self.assertRegex(revision_768, r"^sha256:[a-f0-9]{64}$")

    def test_quantization_recipe_changes_revision(self) -> None:
        self.assertNotEqual(
            PROJECTOR.eg2_projection_revision("turbo8", 512),
            PROJECTOR.eg2_projection_revision_for_output("turbo16", 512),
        )

    def test_other_mrl_dimension_has_distinct_recipe(self) -> None:
        self.assertNotEqual(
            PROJECTOR.eg2_projection_revision_for_output("turbo8", 512),
            PROJECTOR.eg2_projection_revision_for_output("turbo8", 256),
        )


if __name__ == "__main__":
    unittest.main()
