"""
Naive Bayes & Logistic Regression Unknown-Path / Domain Classifier (v1).

Classifies codebase / evidence chunk paths across the 6 Parent Atlas domain labels
while solving for unknown/ambiguous paths via explicit posterior-confidence and
out-of-vocabulary abstention (`UNKNOWN_PATH`).

Invariants:
- `canonicalAuthority: False` — predictions are proposals only; never auto-promote labels.
- Logistic Regression uses explicit `optimizer.zero_grad(set_to_none=True)` per step.
"""

from __future__ import annotations

from dataclasses import dataclass
import json
import math
from pathlib import Path
import re
from typing import Any, Sequence

import numpy as np
import torch
import torch.nn as nn

DOMAIN_LABELS_V1: tuple[str, ...] = (
    "svelte_ui",
    "server_atlas",
    "retrieval_rag",
    "gpu_native",
    "docs_openspec",
    "scripts_tooling",
)
UNKNOWN_PATH_LABEL = "UNKNOWN_PATH"


def split_path_tokens_v1(relative_path: str) -> list[str]:
    norm = relative_path.replace("\\", "/").lower().strip()
    parts = [p for p in re.split(r"[/._\-:]+", norm) if p and not p.isdigit()]
    ext = Path(norm).suffix
    tokens = list(parts)
    if ext:
        tokens.append(f"ext:{ext}")
    for i in range(len(parts) - 1):
        tokens.append(f"bi:{parts[i]}_{parts[i + 1]}")
    return tokens


def build_vocab_v1(paths: Sequence[str], min_freq: int = 1) -> dict[str, int]:
    counts: dict[str, int] = {}
    for p in paths:
        for tok in split_path_tokens_v1(p):
            counts[tok] = counts.get(tok, 0) + 1
    vocab_tokens = sorted(tok for tok, c in counts.items() if c >= min_freq)
    return {tok: idx for idx, tok in enumerate(vocab_tokens)}


def vectorize_paths_v1(paths: Sequence[str], vocab: dict[str, int]) -> tuple[np.ndarray, np.ndarray]:
    mat = np.zeros((len(paths), len(vocab)), dtype=np.float32)
    oov_only = np.zeros(len(paths), dtype=bool)
    for row_idx, p in enumerate(paths):
        hits = 0
        for tok in split_path_tokens_v1(p):
            col = vocab.get(tok)
            if col is not None:
                mat[row_idx, col] += 1.0
                hits += 1
        oov_only[row_idx] = hits == 0
    return mat, oov_only


@dataclass(frozen=True)
class PathPredictionV1:
    relative_path: str
    predicted_label: str
    raw_top_label: str
    confidence: float
    is_unknown_path: bool
    abstention_reason: str | None
    canonical_authority: bool = False


class MultinomialNaiveBayesPathClassifierV1:
    def __init__(self, alpha: float = 1.0, abstention_threshold: float = 0.45) -> None:
        self.alpha = float(alpha)
        self.abstention_threshold = float(abstention_threshold)
        self.vocab: dict[str, int] = {}
        self.labels: tuple[str, ...] = DOMAIN_LABELS_V1
        self.log_priors: np.ndarray | None = None
        self.log_likelihoods: np.ndarray | None = None

    def fit(self, paths: Sequence[str], labels: Sequence[str]) -> "MultinomialNaiveBayesPathClassifierV1":
        if len(paths) != len(labels) or not paths:
            raise ValueError("NB_FIT_INPUT_INVALID")
        self.vocab = build_vocab_v1(paths)
        X, _ = vectorize_paths_v1(paths, self.vocab)
        label_to_idx = {lbl: i for i, lbl in enumerate(self.labels)}
        n_classes = len(self.labels)
        n_vocab = max(1, len(self.vocab))

        class_counts = np.zeros(n_classes, dtype=np.float64)
        token_counts = np.zeros((n_classes, n_vocab), dtype=np.float64)
        for row_idx, lbl in enumerate(labels):
            ci = label_to_idx[lbl]
            class_counts[ci] += 1.0
            if len(self.vocab) > 0:
                token_counts[ci] += X[row_idx]

        self.log_priors = np.log((class_counts + 1.0) / (len(paths) + n_classes))
        smoothed = token_counts + self.alpha
        self.log_likelihoods = np.log(smoothed / smoothed.sum(axis=1, keepdims=True))
        return self

    def predict(self, paths: Sequence[str]) -> list[PathPredictionV1]:
        if self.log_priors is None or self.log_likelihoods is None:
            raise RuntimeError("NB_NOT_FITTED")
        X, oov_only = vectorize_paths_v1(paths, self.vocab)
        out: list[PathPredictionV1] = []
        for i, path in enumerate(paths):
            if oov_only[i]:
                out.append(
                    PathPredictionV1(
                        relative_path=path,
                        predicted_label=UNKNOWN_PATH_LABEL,
                        raw_top_label=self.labels[int(np.argmax(self.log_priors))],
                        confidence=0.0,
                        is_unknown_path=True,
                        abstention_reason="OOV_UNSEEN_PATH",
                    )
                )
                continue
            log_post = self.log_priors + X[i] @ self.log_likelihoods.T
            log_post -= np.max(log_post)
            probs = np.exp(log_post)
            probs /= np.sum(probs)
            top_idx = int(np.argmax(probs))
            conf = float(probs[top_idx])
            raw_lbl = self.labels[top_idx]
            is_unk = conf < self.abstention_threshold
            out.append(
                PathPredictionV1(
                    relative_path=path,
                    predicted_label=UNKNOWN_PATH_LABEL if is_unk else raw_lbl,
                    raw_top_label=raw_lbl,
                    confidence=round(conf, 6),
                    is_unknown_path=is_unk,
                    abstention_reason="LOW_POSTERIOR_CONFIDENCE" if is_unk else None,
                )
            )
        return out


class LogisticRegressionPathClassifierV1:
    def __init__(self, abstention_threshold: float = 0.45, l2_weight_decay: float = 1e-3) -> None:
        self.abstention_threshold = float(abstention_threshold)
        self.l2_weight_decay = float(l2_weight_decay)
        self.vocab: dict[str, int] = {}
        self.labels: tuple[str, ...] = DOMAIN_LABELS_V1
        self.linear: nn.Linear | None = None

    def fit(
        self,
        paths: Sequence[str],
        labels: Sequence[str],
        epochs: int = 120,
        lr: float = 0.15,
        seed: int = 42,
    ) -> dict[str, float]:
        if len(paths) != len(labels) or not paths:
            raise ValueError("LOGREG_FIT_INPUT_INVALID")
        torch.manual_seed(seed)
        self.vocab = build_vocab_v1(paths)
        X_np, _ = vectorize_paths_v1(paths, self.vocab)
        label_to_idx = {lbl: i for i, lbl in enumerate(self.labels)}
        y_np = np.array([label_to_idx[lbl] for lbl in labels], dtype=np.int64)

        X_t = torch.from_numpy(X_np)
        y_t = torch.from_numpy(y_np)
        self.linear = nn.Linear(max(1, len(self.vocab)), len(self.labels))
        optimizer = torch.optim.AdamW(self.linear.parameters(), lr=lr, weight_decay=self.l2_weight_decay)
        loss_fn = nn.CrossEntropyLoss()

        final_loss = 0.0
        for _ in range(epochs):
            optimizer.zero_grad(set_to_none=True)
            logits = self.linear(X_t)
            loss = loss_fn(logits, y_t)
            loss.backward()
            optimizer.step()
            final_loss = float(loss.detach().item())
        return {"final_loss": round(final_loss, 6)}

    def predict(self, paths: Sequence[str]) -> list[PathPredictionV1]:
        if self.linear is None:
            raise RuntimeError("LOGREG_NOT_FITTED")
        X_np, oov_only = vectorize_paths_v1(paths, self.vocab)
        with torch.no_grad():
            logits = self.linear(torch.from_numpy(X_np))
            probs = torch.softmax(logits, dim=1).cpu().numpy()
        out: list[PathPredictionV1] = []
        for i, path in enumerate(paths):
            if oov_only[i]:
                out.append(
                    PathPredictionV1(
                        relative_path=path,
                        predicted_label=UNKNOWN_PATH_LABEL,
                        raw_top_label=self.labels[0],
                        confidence=0.0,
                        is_unknown_path=True,
                        abstention_reason="OOV_UNSEEN_PATH",
                    )
                )
                continue
            top_idx = int(np.argmax(probs[i]))
            conf = float(probs[i, top_idx])
            raw_lbl = self.labels[top_idx]
            is_unk = conf < self.abstention_threshold
            out.append(
                PathPredictionV1(
                    relative_path=path,
                    predicted_label=UNKNOWN_PATH_LABEL if is_unk else raw_lbl,
                    raw_top_label=raw_lbl,
                    confidence=round(conf, 6),
                    is_unknown_path=is_unk,
                    abstention_reason="LOW_POSTERIOR_CONFIDENCE" if is_unk else None,
                )
            )
        return out


DEFAULT_SEED_CORPUS_V1: list[tuple[str, str]] = [
    ("sveltekit-frontend/src/routes/(app)/admin/scene-studio/+page.svelte", "svelte_ui"),
    ("sveltekit-frontend/src/lib/components/legal-ai/CaseChatPanel.svelte", "svelte_ui"),
    ("sveltekit-frontend/src/lib/server/atlas/contracts/character-theory-v1.ts", "server_atlas"),
    ("packages/parent-atlas/src/core/kernel-bound-dag-planner-v1.ts", "server_atlas"),
    ("sveltekit-frontend/src/lib/server/retrieval/search-runtime.ts", "retrieval_rag"),
    ("sveltekit-frontend/src/lib/server/atlas/embedding/embeddinggemma-task-representation-v1.ts", "retrieval_rag"),
    ("simd-bridge/cpp/nes_lut_avx2.cc", "gpu_native"),
    ("simd-bridge/cpp/qfb_aten_view.h", "gpu_native"),
    ("docs/CODEBASE_DIRECTORY_MAP.md", "docs_openspec"),
    ("sveltekit-frontend/openspec/changes/parent-atlas-gpu-mini-fabric-01/design.md", "docs_openspec"),
    ("scripts/atlas/build-eg2-index-batch-v1.mts", "scripts_tooling"),
    ("scripts/fetch_court_datasets.py", "scripts_tooling"),
]


def classify_paths_with_nb_and_logreg_v1(
    target_paths: Sequence[str],
    abstention_threshold: float = 0.45,
) -> dict[str, Any]:
    seed_paths = [p for p, _ in DEFAULT_SEED_CORPUS_V1]
    seed_labels = [lbl for _, lbl in DEFAULT_SEED_CORPUS_V1]

    nb = MultinomialNaiveBayesPathClassifierV1(abstention_threshold=abstention_threshold).fit(seed_paths, seed_labels)
    lr_clf = LogisticRegressionPathClassifierV1(abstention_threshold=abstention_threshold)
    lr_metrics = lr_clf.fit(seed_paths, seed_labels)

    nb_preds = nb.predict(target_paths)
    lr_preds = lr_clf.predict(target_paths)

    rows = []
    for nb_p, lr_p in zip(nb_preds, lr_preds):
        rows.append(
            {
                "relativePath": nb_p.relative_path,
                "naiveBayes": {
                    "label": nb_p.predicted_label,
                    "rawTopLabel": nb_p.raw_top_label,
                    "confidence": nb_p.confidence,
                    "isUnknownPath": nb_p.is_unknown_path,
                    "abstentionReason": nb_p.abstention_reason,
                },
                "logisticRegression": {
                    "label": lr_p.predicted_label,
                    "rawTopLabel": lr_p.raw_top_label,
                    "confidence": lr_p.confidence,
                    "isUnknownPath": lr_p.is_unknown_path,
                    "abstentionReason": lr_p.abstention_reason,
                },
                "modelsAgree": nb_p.predicted_label == lr_p.predicted_label,
                "canonicalAuthority": False,
            }
        )

    return {
        "schema": "atlas.unknown-path-nb-logreg.v1",
        "abstentionThreshold": abstention_threshold,
        "logregTrainLoss": lr_metrics["final_loss"],
        "count": len(rows),
        "unknownNbCount": sum(1 for r in rows if r["naiveBayes"]["isUnknownPath"]),
        "unknownLogregCount": sum(1 for r in rows if r["logisticRegression"]["isUnknownPath"]),
        "agreementRate": round(sum(1 for r in rows if r["modelsAgree"]) / max(1, len(rows)), 4),
        "rows": rows,
        "canonicalAuthority": False,
    }


def classify_ndjson_cohort_and_three_outliers_v1(
    cohort_ndjson_path: Path,
    three_outlier_paths: Sequence[str],
    abstention_threshold: float = 0.45,
) -> dict[str, Any]:
    cohort_paths = [
        json.loads(line)["relativePath"]
        for line in cohort_ndjson_path.read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]
    cohort_res = classify_paths_with_nb_and_logreg_v1(cohort_paths, abstention_threshold=abstention_threshold)
    three_res = classify_paths_with_nb_and_logreg_v1(three_outlier_paths, abstention_threshold=abstention_threshold)
    return {
        "schema": "atlas.cohort-1000-nb-logreg-audit.v1",
        "cohortCount": cohort_res["count"],
        "cohortUnknownNbCount": cohort_res["unknownNbCount"],
        "cohortUnknownLogregCount": cohort_res["unknownLogregCount"],
        "cohortAgreementRate": cohort_res["agreementRate"],
        "threeOutliers": three_res["rows"],
        "canonicalAuthority": False,
    }


def classify_or_abstain_v1(
    probabilities: Sequence[float],
    classes: Sequence[str],
    *,
    source_qualified: bool,
    in_distribution: bool,
    min_confidence: float = 0.70,
    min_margin: float = 0.15,
) -> dict[str, Any]:
    """Deterministic classifier abstention gate (v1).

    Rejects nonfinite values, invalid probability distributions, and mismatched
    class dimensions. Always returns `acceptedLabel: None` and
    `canonicalAuthority: False` for unreviewed predictions.
    """
    if len(probabilities) != len(classes):
        raise ValueError("CLASSIFIER_CLASS_PROBABILITY_DIMENSION_MISMATCH")
    if len(classes) < 2:
        return {
            "label": "UNKNOWN",
            "reason": "INSUFFICIENT_CLASSES",
            "acceptedLabel": None,
            "canonicalAuthority": False,
        }
    probs = [float(p) for p in probabilities]
    if any(not math.isfinite(p) or p < 0.0 or p > 1.0 for p in probs):
        raise ValueError("CLASSIFIER_NONFINITE_OR_OUT_OF_RANGE_PROBABILITY")
    if abs(sum(probs) - 1.0) > 1e-3:
        raise ValueError("CLASSIFIER_INVALID_PROBABILITY_DISTRIBUTION")

    if not source_qualified:
        return {
            "label": "UNKNOWN",
            "reason": "SOURCE_UNQUALIFIED",
            "acceptedLabel": None,
            "canonicalAuthority": False,
        }
    if not in_distribution:
        return {
            "label": "UNKNOWN",
            "reason": "OUT_OF_DISTRIBUTION",
            "acceptedLabel": None,
            "canonicalAuthority": False,
        }

    ranked = sorted(zip(classes, probs), key=lambda item: item[1], reverse=True)
    label, confidence = ranked[0]
    margin = confidence - ranked[1][1]
    if confidence < min_confidence:
        return {
            "label": "UNKNOWN",
            "reason": "LOW_CONFIDENCE",
            "confidence": round(confidence, 6),
            "margin": round(margin, 6),
            "acceptedLabel": None,
            "canonicalAuthority": False,
        }
    if margin < min_margin:
        return {
            "label": "UNKNOWN",
            "reason": "AMBIGUOUS_DOMAIN",
            "confidence": round(confidence, 6),
            "margin": round(margin, 6),
            "acceptedLabel": None,
            "canonicalAuthority": False,
        }
    return {
        "label": label,
        "reason": "PROPOSAL_ONLY",
        "confidence": round(confidence, 6),
        "margin": round(margin, 6),
        "acceptedLabel": None,
        "canonicalAuthority": False,
    }
