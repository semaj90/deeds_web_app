# Parent Atlas .okf / LDR learning experiment

This folder is a **local planning and Colab shadow-training artifact**, not a repository patch, a crawler, or an approved training model. Nothing here has canonical authority.

## Which notebook to use
| File | Status |
|---|---|
| `Parent_Atlas_OKF_GRU_Shadow_Colab_v2.ipynb` | **Use this.** Three-way split, tuned baseline, data-size gate, fuller receipt. |
| `Parent_Atlas_OKF_GRU_Shadow_Colab.ipynb` | v1, kept for history. Its synthetic fixture leaked the label (`"<DOMAIN> demo"`) and it scored the same split it selected on, so its demo scores are inflated. Do not cite them. |

### What v2 changes
1. Synthetic labels carry no domain information (a hash of the id).
2. Train / validation / test split **by source group** (>= 5 groups per domain). Epoch and regularization are chosen on validation; the test split is scored once.
3. The TF-IDF + logistic baseline is tuned on the same validation set as the GRU, plus a majority-class reference.
4. Data-size gate (>= 200 rows and >= 30 per class, the repo floor): below it the status is `INSUFFICIENT_DATA`, never a held-out result. A synthetic run is `DEMO_ONLY`.
5. Longer GRU training with patience (80 epochs, patience 15).
6. Receipt `atlas.okf.learning-shadow-receipt.v2`: library versions, palette revision, split and class counts, source-group counts, chosen hyperparameters, per-class test report, `calibration: NOT_PERFORMED`.
7. Colab is detected explicitly (`COLAB_RELEASE_TAG` / `google.colab`), not by whether a `/content` folder exists. v1 wrote into an unrelated `C:\content` on a Windows machine that had one.

## Use
1. Open the v2 notebook in https://colab.research.google.com/ (or run its code cells in a clean local Python with torch and scikit-learn).
2. Run once without uploads to smoke-test the synthetic demonstration. The status will be `DEMO_ONLY`; the metrics are chance-level plumbing checks.
3. Produce a **reviewed, nonsensitive** `atlas_reviewed_training_examples.jsonl` with `scripts/atlas/export-okf-reviewed-domain-examples-v1.mjs` (see below). Upload it next to the notebook.
4. Upload the existing `scripts/atlas/data/nes-domain-palette-v1.json` under its existing name. The notebook verifies its SHA-256 checksum and will not synthesize a palette.
5. Read `atlas_okf_shadow_outputs/learning-shadow-receipt.json`, `domain-proposals.jsonl` (test split only) and `byte_gru_proposal_state.safetensors`.

## Producing the reviewed training file
Domain labels come from **human review**, not from rules or from `feature_label`:

1. Build the review sheet with `node scripts/atlas/build-domain-review-sheet-v1.mjs` and label rows in the browser; export the JSONL.
2. Run the exporter on that export:
   `node scripts/atlas/export-okf-reviewed-domain-examples-v1.mjs --input <review-export.jsonl> --out-dir .tmp/atlas/okf-reviewed-export`
3. It writes the notebook's training file and a receipt. It rejects rows without a human review, an allowed palette domain, a `sha256:` source revision, a workspace revision, or a verifiable source span, and it drops a source group that was labelled with two different domains.
4. Status `READY_FOR_HELD_OUT_EVAL` needs the size gate above; otherwise `INSUFFICIENT_DATA`. With no reviewed rows the status is `BLOCKED_NO_REVIEWED_INPUT`.

### Custom offline-review files

Use `custom_file_inventory_v1.py` to inventory additional notes, summaries, feature-label exports, helper outputs, receipts, or JSONL files before deciding whether any are current evidence:

```powershell
py -3 python/atlas_okf_learning_colab/custom_file_inventory_v1.py `
  --input <custom-file> `
  --output .tmp/atlas/custom-file-inventory-v1.json
```

Repeat `--input` for more files. The receipt records each basename and SHA-256 plus aggregate JSONL row/lineage-field counts; it does not include file contents or source values. Every item is `REVIEW_ONLY_NOT_TRAINING_ELIGIBLE`. The command writes only the requested local receipt; `canonical_store_writes_performed` is false. This is an inventory aid, not the reviewed-example exporter, a dataset admission gate, or a path into the notebook's training arrays. Only the existing exporter can produce `atlas_reviewed_training_examples.jsonl`; stale/superseded labels, summaries, and helper outputs need current revision evidence and independent outcome review before reuse. Upload files to Colab only when they are nonsensitive and their external processing is permitted.

The v2 notebook also has a separate, disabled-by-default `UPLOAD_CUSTOM_REVIEW_FILES` cell option. When deliberately enabled, uploaded files are stored under `custom_review_inputs/` (25 MiB per file maximum) and summarized to `atlas_okf_shadow_outputs/custom-file-review-inventory.json`; they remain separate from `atlas_reviewed_training_examples.jsonl` and are never added to the training rows. The receipt reports these local file writes while keeping `canonical_store_writes_performed=false`. Re-running refuses to overwrite an existing custom file or receipt.

The RTX PRO 6000 QLoRA notebook's `SMOKE` mode uses generated synthetic examples only; it does not train on historical pairs. Its reviewed-data gate now requires the existing export schema, candidate/source identity, exact SHA-256 source and workspace revisions, grade, and human reviewer kind, and blocks source/ref split leakage. The gate validates declared fields; independent source-byte and reviewer readback remain upstream evidence requirements. The bundle builder no longer includes the historical datasets by default; an optional `--reviewed` export must pass the canonical gate before bundling.

### Existing project owners to reuse
- `python/atlas_okf_docs_pipeline.py` owns bounded docs crawling; use `--help` before choosing the validated manifest shape.
- `scripts/atlas/ldr-report-v1.mjs` owns bounded LDR reports; research output is advisory.
- `.okf/corpora/keyword-corpus.schema.json` defines the **reference_only** vocabulary; do not modify it to add training labels.
- `scripts/atlas/data/nes-domain-palette-v1.json` is the only domain to NES byte owner.
- PostgreSQL/OpenSpec and the feature registry own actual `feature_label`, task identities and admission.

### Important limitations
- A passing smoke run proves the notebook executes. It is not evidence of classifier quality.
- Grouped split prevents exact group leakage but cannot replace time-based or repository-held-out validation.
- Softmax confidence is uncalibrated; the 0.70 threshold is an illustrative abstention rule.
- The v2 notebook exports weights-only `byte_gru_proposal_state.safetensors`; install `safetensors` in the Colab/local environment. Verify `model_sha256` in the receipt before loading it.
- No PostgreSQL, Qdrant, Neo4j, Valkey or model-server action is performed.
- Keep private legal evidence and code out of Colab unless third-party cloud processing is permitted.
- `research-sources.example.yaml` is illustrative and must be adapted to the crawler's real schema before use. LDR connectivity is not a completed research job.
- Keep GPU learning experiments on Colab or CPU: the local card has only a few hundred MiB free while `:8090` is resident.
This bundle is a **local planning and Colab shadow-training artifact**, not a repository patch, a crawler, or an approved training model.

## Use
1. Open `Parent_Atlas_OKF_GRU_Shadow_Colab_v2.ipynb` at https://colab.research.google.com/.
2. Run once without uploads to smoke-test the synthetic demonstration. It makes no network calls to Atlas and writes only Colab-local proposal files.
3. Export a **reviewed, nonsensitive** `atlas_reviewed_training_examples.jsonl` with the columns described in the notebook. Upload it to `/content/` (or the notebook working directory).
4. Upload the existing `scripts/atlas/data/nes-domain-palette-v1.json` under its existing name. The notebook verifies its SHA-256 checksum; it will not synthesize a palette.
5. Optionally upload `.okf/corpora/keyword-corpus.yaml` and `.okf/corpora/keyword-corpus.schema.json` to inspect the reference corpus. The notebook never treats corpus topics as reviewed domain labels.
6. Compare `tfidf_logistic_macro_f1` against `gru_macro_f1`. The results are only valid for the held-out selection and source groups used; require a larger judged set before promotion.
7. Read local outputs `atlas_okf_shadow_outputs/learning-shadow-receipt.json`, `domain-proposals.jsonl`, and `byte_gru_proposal_state.safetensors`.

### Existing project owners to reuse
- `python/atlas_okf_docs_pipeline.py` owns bounded docs crawling; use `--help` before choosing the repository's validated manifest shape.
- `scripts/atlas/ldr-report-v1.mjs` owns bounded LDR reports; research output is advisory.
- `.okf/corpora/keyword-corpus.schema.json` defines the existing **reference_only** vocabulary; do not modify that schema just to add training labels.
- `scripts/atlas/data/nes-domain-palette-v1.json` is the only domain→NES byte owner.
- PostgreSQL/OpenSpec and the feature registry own actual `feature_label`, task identities and admission.

### Important limitations
- The example fixture is synthetic; output metrics do not demonstrate quality.
- Grouped split prevents exact group leakage but cannot substitute for time-based, repository-held-out validation.
- Confidence from softmax is uncalibrated; the 0.70 threshold is an illustrative abstention rule.
- The historical v1 notebook uses `torch.save()` and writes a Python/PyTorch checkpoint; load it only from trusted sources. The v2 notebook exports weights-only Safetensors instead.
- No live PostgreSQL, Qdrant, Neo4j, Valkey or model server action is performed.
- Keep actual legal evidence/private code out of Colab unless permitted for third-party cloud processing.
- `research-sources.example.yaml` is illustrative only and must be adapted to the existing crawler's actual schema before use.
