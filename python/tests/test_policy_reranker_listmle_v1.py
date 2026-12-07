"""CPU-only contract tests for the existing Atlas policy reranker's ListMLE."""
from __future__ import annotations

import importlib.util
from pathlib import Path
import unittest

import torch


TRAINER_PATH = Path(__file__).resolve().parents[2] / "scripts" / "atlas" / "train-policy-reranker.py"
SPEC = importlib.util.spec_from_file_location("atlas_policy_reranker", TRAINER_PATH)
if SPEC is None or SPEC.loader is None:
    raise RuntimeError("POLICY_RERANKER_MODULE_UNAVAILABLE")
TRAINER = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(TRAINER)


class PolicyRerankerListMleTests(unittest.TestCase):
    def test_correct_query_order_has_lower_listmle_loss_and_gradients(self):
        labels = torch.tensor([2.0, 1.0, 0.0])
        correct = torch.tensor([3.0, 2.0, 1.0], requires_grad=True)
        reversed_scores = torch.tensor([1.0, 2.0, 3.0])

        correct_loss = TRAINER.list_mle_loss(correct, labels, ["q1"] * 3)
        reversed_loss = TRAINER.list_mle_loss(reversed_scores, labels, ["q1"] * 3)
        correct_loss.backward()

        self.assertLess(correct_loss.detach().item(), reversed_loss.detach().item())
        self.assertIsNotNone(correct.grad)
        self.assertTrue(torch.isfinite(correct.grad).all())

    def test_all_zero_labels_use_mse_fallback(self):
        scores = torch.tensor([0.25, 0.75], requires_grad=True)
        labels = torch.zeros(2)

        loss = TRAINER.list_mle_loss(scores, labels, ["q1", "q1"])

        self.assertAlmostEqual(loss.detach().item(), torch.mean(scores.detach() ** 2).item(), places=7)

    def test_singleton_groups_return_differentiable_zero(self):
        scores = torch.tensor([0.2, 0.8], requires_grad=True)

        loss = TRAINER.list_mle_loss(scores, torch.tensor([1.0, 0.0]), ["q1", "q2"])
        loss.backward()

        self.assertEqual(loss.detach().item(), 0.0)
        self.assertEqual(scores.grad.tolist(), [0.0, 0.0])
        self.assertEqual(loss.device, scores.device)

    def test_query_groups_are_ranked_independently(self):
        scores = torch.tensor([2.0, 1.0, 4.0, 3.0])
        labels = torch.tensor([1.0, 0.0, 1.0, 0.0])

        together = TRAINER.list_mle_loss(scores, labels, ["q1", "q1", "q2", "q2"])
        q1 = TRAINER.list_mle_loss(scores[:2], labels[:2], ["q1", "q1"])
        q2 = TRAINER.list_mle_loss(scores[2:], labels[2:], ["q2", "q2"])

        self.assertAlmostEqual(float(together), (float(q1) + float(q2)) / 2.0, places=7)


if __name__ == "__main__":
    unittest.main()
