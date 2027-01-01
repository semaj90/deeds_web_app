"""Turn a plain-language request into bounded autoencoder trainer arguments.

PROPOSAL_ONLY: this never starts training, reads the database or writes a file.
The defaults mirror python/train_latent_autoencoder.py; the spec checks that.

    py -3.13 atlas_ae_hparams_dspy_v1.py "quick smoke run, small batch"
"""
from __future__ import annotations

import json
import math
import os
import sys
from typing import Any, Callable, Mapping

# name: (type, default, lowest, highest)
BOUNDS: dict[str, tuple[type, float, float, float]] = {
    "limit": (int, 2000, 0, 300_000),  # 0 means the full corpus
    "epochs": (int, 20, 1, 200),
    "batch_size": (int, 256, 8, 2048),
    "lr": (float, 1e-3, 1e-6, 1e-1),
    "weight_decay": (float, 1e-4, 0.0, 0.5),
    "val_fraction": (float, 0.1, 0.05, 0.4),
    "seed": (int, 0xA71A5, 0, 2**31 - 1),
}


def admit_hyperparameters(raw: Mapping[str, Any]) -> dict[str, Any]:
    """Keep only known, in-range values. Anything else is reported and left at its default."""
    values = {name: kind(default) for name, (kind, default, _, _) in BOUNDS.items()}
    from_request: list[str] = []
    rejected: list[str] = []
    for name, value in raw.items():
        if name not in BOUNDS:
            rejected.append(f"{name}: unknown argument")
            continue
        if value is None:
            continue
        kind, _, low, high = BOUNDS[name]
        try:
            number = float(value)
        except (TypeError, ValueError):
            rejected.append(f"{name}: not a number")
            continue
        if isinstance(value, bool) or not math.isfinite(number) or not low <= number <= high:
            rejected.append(f"{name}: outside {low}..{high}")
        elif kind is int and number != int(number):
            rejected.append(f"{name}: not a whole number")
        else:
            values[name] = kind(number)
            from_request.append(name)
    args = [part for name in BOUNDS for part in (f"--{name.replace('_', '-')}", str(values[name]))]
    return {
        "schema": "atlas.ae-hparam-proposal.v1",
        "status": "PROPOSAL_ONLY",
        "canonicalAuthority": False,
        "trainingPerformed": False,
        "values": values,
        "fromRequest": sorted(from_request),
        "rejected": rejected,
        "trainerArgs": args,
    }


def _predict_with_dspy(request: str) -> Mapping[str, Any]:
    import dspy

    class ExtractAeHyperparameters(dspy.Signature):
        """Extract autoencoder training hyperparameters that the request states or clearly implies.
        Return a JSON object using only the allowed names. Omit every value the request gives no reason to change."""

        request: str = dspy.InputField()
        allowed: str = dspy.InputField(desc="allowed names with their defaults and ranges")
        hyperparameters: dict[str, float] = dspy.OutputField()

    lm = dspy.LM(
        "openai/ornith-1.5-9b",
        api_base=os.environ.get("DSPY_LM_API_BASE", "http://127.0.0.1:8090/v1"),
        api_key="local",
        temperature=0.0,
        max_tokens=512,
        cache=False,
        extra_body={"chat_template_kwargs": {"enable_thinking": False}},
    )
    allowed = "; ".join(f"{n}: default {d}, range {lo}..{hi}" for n, (_, d, lo, hi) in BOUNDS.items())
    with dspy.context(lm=lm):
        return dspy.Predict(ExtractAeHyperparameters)(request=request, allowed=allowed).hyperparameters


def propose_hyperparameters(
    request: str, predict: Callable[[str], Mapping[str, Any]] = _predict_with_dspy
) -> dict[str, Any]:
    text = request.strip()
    if not text or len(text) > 2000:
        raise ValueError("REQUEST_MUST_BE_1_TO_2000_CHARACTERS")
    return admit_hyperparameters(predict(text))


if __name__ == "__main__":
    print(json.dumps(propose_hyperparameters(" ".join(sys.argv[1:])), indent=2))
