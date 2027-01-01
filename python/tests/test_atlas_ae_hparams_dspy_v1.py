import re
import unittest
from pathlib import Path

from atlas_ae_hparams_dspy_v1 import BOUNDS, admit_hyperparameters, propose_hyperparameters

TRAINER = Path(__file__).resolve().parents[1] / "train_latent_autoencoder.py"


class AeHyperparameterProposalTest(unittest.TestCase):
    def test_defaults_match_the_trainer(self):
        source = TRAINER.read_text(encoding="utf-8")
        for name, (kind, default, _, _) in BOUNDS.items():
            flag = "--" + name.replace("_", "-")
            found = re.search(rf'add_argument\("{flag}", type=\w+, default=([^,)]+)', source)
            self.assertIsNotNone(found, flag)
            text = found.group(1)
            self.assertEqual(kind(int(text, 16) if text.startswith("0x") else float(text)), kind(default), flag)

    def test_only_in_range_known_values_are_taken(self):
        out = admit_hyperparameters({"epochs": 5, "lr": 9, "batch_size": 12.5, "shell": "rm", "seed": True})
        self.assertEqual(out["values"]["epochs"], 5)
        self.assertEqual(out["values"]["lr"], 1e-3)
        self.assertEqual(out["values"]["batch_size"], 256)
        self.assertEqual(out["fromRequest"], ["epochs"])
        self.assertEqual(len(out["rejected"]), 4)
        self.assertFalse(out["trainingPerformed"])

    def test_the_model_reply_goes_through_the_same_admission(self):
        out = propose_hyperparameters("short run", lambda _: {"epochs": 2, "limit": -1})
        self.assertEqual(out["values"]["epochs"], 2)
        self.assertEqual(out["values"]["limit"], 2000)
        with self.assertRaises(ValueError):
            propose_hyperparameters("   ", lambda _: {})


if __name__ == "__main__":
    unittest.main()
