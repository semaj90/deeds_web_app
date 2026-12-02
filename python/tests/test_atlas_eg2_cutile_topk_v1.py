from __future__ import annotations

import unittest
import sys
from pathlib import Path

import numpy as np

from atlas_eg2_cutile_topk_v1 import (
    compare_cpu_gpu_topk_v1,
    stable_topk_v1,
    validate_experimental_lease_v1,
)

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "services" / "atlas-gpu-8098"))
from shared_residency import SharedGpuResidencyLease, validate_shared_residency_lease


def lease_descriptor() -> dict[str, object]:
    return {
        "schema": "atlas.gpu-execution-lease.v1",
        "leaseId": "fixture-lease",
        "leaseEpoch": 1,
        "budgetRevision": "fixture-budget-r1",
        "executor": "cutile",
        "requestedBytes": 256,
        "activeReservedBytes": 0,
        "availableBytes": 512,
        "admission": "ALLOW",
        "reason": "Fixture budget admission.",
        "canonicalAuthority": False,
        "writesPerformed": False,
    }


class Eg2CutileTopKContractTests(unittest.TestCase):
    def test_stable_topk_breaks_equal_scores_by_candidate_ordinal(self) -> None:
        ids, scores = stable_topk_v1(
            np.asarray([0.5, 0.8, 0.8, -0.2], dtype=np.float32),
            np.asarray([9, 8, 2, 1], dtype=np.uint32),
            3,
        )
        np.testing.assert_array_equal(ids, [2, 8, 9])
        np.testing.assert_allclose(scores, [0.8, 0.8, 0.5], rtol=0, atol=1e-7)

    def test_stable_topk_rejects_invalid_ordinals_and_nonfinite_scores(self) -> None:
        with self.assertRaisesRegex(ValueError, "TOPK_ORDINAL_VALUE_INVALID"):
            stable_topk_v1([1.0, 0.0], [-1, 2], 1)
        with self.assertRaisesRegex(ValueError, "TOPK_NONFINITE_SCORE"):
            stable_topk_v1([1.0, float("nan")], [1, 2], 1)

    def test_topk_parity_allows_only_tied_boundary_swaps(self) -> None:
        exact = compare_cpu_gpu_topk_v1(
            [[0.9, 0.8, 0.7]], [[0.9, 0.8, 0.7]], [0, 1, 2], 2,
        )
        self.assertEqual(exact["exactTopKSetMatches"], 1)
        tied = compare_cpu_gpu_topk_v1(
            [[0.9, 0.800001, 0.8]], [[0.9, 0.8, 0.800001]], [0, 1, 2], 2,
        )
        self.assertEqual(tied["tieBoundarySetVariances"], 1)
        with self.assertRaisesRegex(RuntimeError, "CUTILE_CPU_TOPK_PARITY_FAILED"):
            compare_cpu_gpu_topk_v1(
                [[0.9, 0.8, 0.5]], [[0.9, 0.5, 0.8]], [0, 1, 2], 2,
            )

    def test_lease_validation_refuses_missing_or_wrong_executor(self) -> None:
        with self.assertRaisesRegex(ValueError, "GPU_RESIDENCY_LEASE_REQUIRED"):
            validate_experimental_lease_v1(None, required_bytes=128)
        invalid = lease_descriptor()
        invalid["executor"] = "pytorch_cuda"
        with self.assertRaisesRegex(ValueError, "GPU_RESIDENCY_EXECUTOR_MISMATCH"):
            validate_experimental_lease_v1(invalid, required_bytes=128)

    def test_lease_validation_checks_budget_but_not_live_ownership(self) -> None:
        accepted = validate_experimental_lease_v1(lease_descriptor(), required_bytes=128)
        self.assertEqual(accepted["executor"], "cutile")
        with self.assertRaisesRegex(ValueError, "GPU_RESIDENCY_BUDGET_EXCEEDED"):
            validate_experimental_lease_v1(lease_descriptor(), required_bytes=300)

    def test_python_sidecar_accepts_the_full_shared_cutile_lease_shape(self) -> None:
        lease = SharedGpuResidencyLease.model_validate(lease_descriptor())
        result = validate_shared_residency_lease(lease, expected_executor="cutile", required=True)
        self.assertEqual(result["status"], "SHARED_LEASE_ACCEPTED")


if __name__ == "__main__":
    unittest.main()
