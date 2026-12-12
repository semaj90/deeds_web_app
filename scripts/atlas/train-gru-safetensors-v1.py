"""Offline GRU trainer for a reviewed, revision-pinned snapshot. Writes safetensors, never .pt.

PROPOSAL_ONLY: writes a checkpoint and a receipt. It never promotes anything and never touches
the database, Valkey, Qdrant or Neo4j. Live agents may not run it against their own weights.

Dataset (JSONL, one row per example):
  {"features": [[f1..fD], ...],   # sequence of D-dim float vectors, finite
   "label": 0|1|...,               # integer class index
   "source_family": "string",      # split grouping key; a family never spans splits
   "reviewed": true}               # only reviewed labels are accepted

Default is a dry run (validation + plan only). Real-data training is disabled
until an independently verified training-admission owner is connected.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import sys
import tempfile
from collections import defaultdict
from pathlib import Path

VRAM_BUDGET_BYTES = 1 * 1024**3  # ~1 GiB: :8090 already holds ~6-7 GiB on this card
RECEIPT_SCHEMA = "atlas.gru-train-receipt.v1"


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for block in iter(lambda: fh.read(1 << 20), b""):
            h.update(block)
    return "sha256:" + h.hexdigest()


def load_dataset(path: Path) -> list[dict]:
    rows: list[dict] = []
    with path.open("r", encoding="utf-8") as fh:
        for line_no, line in enumerate(fh, 1):
            if not line.strip():
                continue
            row = json.loads(line)
            if row.get("reviewed") is not True:
                raise ValueError(f"line {line_no}: unreviewed label refused")
            if not isinstance(row.get("source_family"), str) or not row["source_family"]:
                raise ValueError(f"line {line_no}: source_family required")
            feats = row.get("features")
            if not isinstance(feats, list) or not feats:
                raise ValueError(f"line {line_no}: features must be a non-empty sequence")
            dim = len(feats[0])
            for step in feats:
                if len(step) != dim or not all(isinstance(x, (int, float)) and math.isfinite(x) for x in step):
                    raise ValueError(f"line {line_no}: ragged or non-finite features")
            if not isinstance(row.get("label"), int) or row["label"] < 0:
                raise ValueError(f"line {line_no}: label must be a non-negative integer")
            rows.append(row)
    if not rows:
        raise ValueError("dataset is empty")
    return rows


def split_by_family(rows: list[dict]) -> dict[str, list[dict]]:
    """Deterministic family-grouped split: 70% train, 15% test, 15% held-out (by family hash)."""
    buckets: dict[str, list[dict]] = defaultdict(list)
    for row in rows:
        fam = row["source_family"]
        slot = int(hashlib.sha256(fam.encode("utf-8")).hexdigest(), 16) % 100
        name = "train" if slot < 70 else "test" if slot < 85 else "heldout"
        buckets[name].append(row)
    for name in ("train", "heldout"):
        if not buckets[name]:
            raise ValueError(f"split '{name}' is empty; need more source families")
    return buckets


def synthetic_smoke_rows(count: int = 64) -> list[dict]:
    """Small deterministic labels/features for plumbing smoke only, never training evidence."""
    rows = []
    for i in range(count):
        rows.append({
            "features": [[((i + step * 3 + col) % 17) / 17.0 for col in range(8)] for step in range(3)],
            "label": i % 2,
            "source_family": f"synthetic-smoke-family-{i}",
            "reviewed": False,
        })
    return rows


def is_within_system_temp(path: Path) -> bool:
    try:
        path.resolve().relative_to(Path(tempfile.gettempdir()).resolve())
        return True
    except ValueError:
        return False


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dataset", type=Path)
    ap.add_argument("--snapshot-revision")
    ap.add_argument("--out-dir", type=Path, required=True)
    ap.add_argument("--epochs", type=int, default=20)
    ap.add_argument("--hidden", type=int, default=64)
    ap.add_argument("--batch-size", type=int, default=4)
    ap.add_argument("--lr", type=float, default=1e-3)
    ap.add_argument("--seed", type=int, default=7)
    ap.add_argument("--smoke-synthetic", action="store_true", help="use deterministic synthetic data; outputs are non-evidence and temp-only")
    ap.add_argument("--confirm-run", action="store_true", help="required to train; default is dry run")
    args = ap.parse_args()

    if args.confirm_run and not args.smoke_synthetic:
        raise SystemExit("TRAINING_ADMISSION_ADAPTER_REQUIRED")

    if args.smoke_synthetic:
        if args.dataset or args.snapshot_revision:
            raise SystemExit("SMOKE_SYNTHETIC_REFUSES_EXTERNAL_DATASET_OR_REVISION")
        if not is_within_system_temp(args.out_dir):
            raise SystemExit("SMOKE_SYNTHETIC_OUTPUT_MUST_BE_IN_SYSTEM_TEMP")
        if args.out_dir.exists() and any(args.out_dir.iterdir()):
            raise SystemExit("SMOKE_SYNTHETIC_OUTPUT_DIR_NOT_EMPTY")
        args.epochs, args.hidden, args.batch_size = 1, 8, 4
        rows = synthetic_smoke_rows()
        snapshot_revision = "synthetic-smoke-only"
        dataset_digest = "sha256:" + hashlib.sha256(
            json.dumps(rows, sort_keys=True, separators=(",", ":")).encode("utf-8")
        ).hexdigest()
    else:
        if not args.dataset or not args.snapshot_revision:
            raise SystemExit("REVIEWED_DATASET_AND_SNAPSHOT_REVISION_REQUIRED")
        rows = load_dataset(args.dataset)
        snapshot_revision = args.snapshot_revision
        dataset_digest = sha256_file(args.dataset)
    splits = split_by_family(rows)
    plan = {
        "snapshotRevision": snapshot_revision,
        "datasetSha256": dataset_digest,
        "rows": len(rows),
        "splits": {k: len(v) for k, v in splits.items()},
        "hidden": args.hidden,
        "epochs": args.epochs,
        "batchSize": args.batch_size,
        "vramBudgetBytes": VRAM_BUDGET_BYTES,
        "writesPerformed": 0,
        "promotion": "PROPOSAL_ONLY",
        "syntheticSmoke": bool(args.smoke_synthetic),
        "trainingEligible": False,
    }
    if not args.confirm_run:
        print(json.dumps({"mode": "DRY_RUN", **plan}, indent=2))
        return 0

    import torch
    from safetensors.torch import save_file
    from torch import nn

    torch.manual_seed(args.seed)
    if not torch.cuda.is_available():
        raise SystemExit("CUDA not available; refusing silent CPU training. Use the CPU reference only.")
    device = torch.device("cuda")
    dim = len(rows[0]["features"][0])
    classes = max(r["label"] for r in rows) + 1

    class GruClassifier(nn.Module):
        def __init__(self) -> None:
            super().__init__()
            self.gru = nn.GRU(dim, args.hidden, batch_first=True)
            self.head = nn.Linear(args.hidden, classes)

        def forward(self, x: torch.Tensor) -> torch.Tensor:
            _, h = self.gru(x)
            return self.head(h[-1])

    def tensorize(batch: list[dict]) -> tuple[torch.Tensor, torch.Tensor]:
        maxlen = max(len(r["features"]) for r in batch)
        x = torch.zeros(len(batch), maxlen, dim)
        for i, r in enumerate(batch):
            x[i, : len(r["features"])] = torch.tensor(r["features"], dtype=torch.float32)
        y = torch.tensor([r["label"] for r in batch], dtype=torch.long)
        return x, y

    model = GruClassifier().to(device)
    opt = torch.optim.Adam(model.parameters(), lr=args.lr)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=max(args.epochs, 1))
    loss_fn = nn.CrossEntropyLoss()

    train = splits["train"]
    for _ in range(args.epochs):
        model.train()
        for i in range(0, len(train), args.batch_size):
            x, y = tensorize(train[i : i + args.batch_size])
            opt.zero_grad()
            loss = loss_fn(model(x.to(device)), y.to(device))
            loss.backward()
            opt.step()
        sched.step()
        if torch.cuda.max_memory_allocated() > VRAM_BUDGET_BYTES:
            raise SystemExit("VRAM budget exceeded; abort and reduce hidden size or batch size")

    def accuracy(model_: nn.Module, data: list[dict], dev: torch.device) -> float:
        model_.eval()
        correct = 0
        with torch.no_grad():
            for i in range(0, len(data), args.batch_size):
                x, y = tensorize(data[i : i + args.batch_size])
                correct += (model_(x.to(dev)).argmax(-1).cpu() == y).sum().item()
        return correct / max(len(data), 1)

    held = splits["heldout"]
    gpu_acc = accuracy(model, held, device)

    # CPU reference: same weights, CPU forward; GPU and CPU logits must agree within tolerance.
    cpu_model = GruClassifier()
    cpu_model.load_state_dict({k: v.detach().cpu() for k, v in model.state_dict().items()})
    cpu_model.eval()
    x, _ = tensorize(held[: args.batch_size])
    with torch.no_grad():
        gpu_logits = model.eval()(x.to(device)).cpu()
        cpu_logits = cpu_model(x)
    max_abs_diff = float((gpu_logits - cpu_logits).abs().max())
    cpu_acc = accuracy(cpu_model, held, torch.device("cpu"))

    args.out_dir.mkdir(parents=True, exist_ok=True)
    ckpt = args.out_dir / "gru_classifier.safetensors"
    save_file(
        {k: v.detach().cpu().contiguous() for k, v in model.state_dict().items()},
        str(ckpt),
        metadata={"snapshot_revision": snapshot_revision, "dim": str(dim), "hidden": str(args.hidden),
                  "synthetic_smoke": str(bool(args.smoke_synthetic)).lower(), "promotion": "PROPOSAL_ONLY"},
    )
    receipt = {
        "schema": RECEIPT_SCHEMA,
        **plan,
        "mode": "SMOKE_NOT_EVIDENCE" if args.smoke_synthetic else "TRAINED",
        "checkpoint": str(ckpt),
        "checkpointSha256": sha256_file(ckpt),
        "heldoutAccuracyGpu": gpu_acc,
        "heldoutAccuracyCpuReference": cpu_acc,
        "gpuCpuMaxAbsLogitDiff": max_abs_diff,
        "parityTolerance": 1e-3,
        "parityPass": max_abs_diff <= 1e-3,
        "peakVramBytes": int(torch.cuda.max_memory_allocated()),
        "promotion": "PROPOSAL_ONLY",
        "writesPerformed": 0,
        "syntheticSmoke": bool(args.smoke_synthetic),
        "trainingEligible": not args.smoke_synthetic,
    }
    receipt_path = args.out_dir / "gru_train_receipt.json"
    receipt_path.write_text(json.dumps(receipt, indent=2), encoding="utf-8")
    print(json.dumps({"receipt": str(receipt_path), "parityPass": receipt["parityPass"]}, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
