# QLoRA frozen corpus review package

Status: **REVIEW_ONLY_NOT_TRAINING_ELIGIBLE**. This directory freezes a metadata-only inventory of existing candidate files; it is not a training dataset and is not ready for Google Colab.

## Contents

- `candidate-inventory.json` records source paths, byte lengths, SHA-256 checksums, row counts, record shape, and the presence of required eligibility fields. Source JSONL contents were not copied.
- `manifest.json` pins this inventory and records the closed training/export gates.
- `manifest.sha256` is the detached SHA-256 checksum for `manifest.json`.

## Audit result

The scan covered 29 JSONL candidate files and 6296 parsed rows (4567 distinct canonical row hashes; 1729 repeated rows across files). It found 0 rows with a validation-receipt reference, 0 with source/workspace revision fields, 0 with source-family fields, and 0 explicitly marked training eligible. Therefore **0 rows qualify for train, validation, or held-out splits**.

The legacy warning-fix packet file, when present in the inventory, is separately marked candidate-only and is not promoted by this freeze. Similarity, retrieval scores, generated rationale, and historical dataset totals do not count as independent validation receipts or reviewed labels.

## Training and transfer boundary

No model training, adapter export, Colab upload, or external transfer was performed or authorized by this package. No train/validation/test JSONL files are emitted while the eligibility count is zero.

Before building splits, the existing export path must be repaired/wired to require persisted validation-receipt readback and each example must carry exact source/workspace/content and representation lineage, a source-family identity, an independently verified outcome/label source, and a leakage-safe split assignment. Build the eventual export through the existing QLoRA dataset export owner, then pin and independently verify the dataset artifact checksum and receipt.
