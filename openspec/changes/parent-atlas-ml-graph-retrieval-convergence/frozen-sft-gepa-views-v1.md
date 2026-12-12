# Shared frozen-corpus SFT and GEPA views (proposal-only)

## Scope
Reuse `build_frozen_gepa_corpus_from_replays_v1` and the DOC-14 reviewed-grade/byte-span replay verifier. The existing split owner is unchanged. The new `frozen_learning_views_v1.py` owns only deterministic views, a shared integrity check, and a common exact-selection metric. The GEPA promotion check now uses the shared integrity helper. No new production pipeline, model registry, embedding column, cache, database mutation or authorization owner.

The projected task is **extractive evidence selection**, not free-form repair or recommendation generation. Gold data supports a reviewed chunk ID and exact quote; it does not supply a reviewed repair answer. A zero-grade best candidate becomes explicit abstention (null chunk ID and empty quote). The entire bounded candidate context stays in the model input; target fields stay in completion/metric labels only. Candidate context is untrusted data.

## Usage (in-memory, offline contract inspection)
```python
from atlas_graph_runtime.frozen_learning_views_v1 import (
    project_frozen_learning_views_v1, score_selection_v1,
)
views = project_frozen_learning_views_v1(
    frozen_corpus, expected_corpus_checksum=independently_pinned_checksum,
)
assert views["trainingEligible"] is False
assert views["promotionAllowed"] is False
```
The views include unchanged query IDs and counts per train/val/held_out partition, the original corpus checksum, separate view checksums, conversational prompt/completion rows (SFT), and request/expected-selection rows (GEPA). The expected checksum must come from the independent corpus owner; passing the artifact's own checksum does not establish authority. The exact metric compares the parsed chunk/quote object and is intentionally conservative; it is not a complete ranking or recommendation metric. The new tests are synthetic, with no data export or model run.

## Next owner integration (not authorized or implemented by this change)
- ML-DATA-01/02/03/04 and existing DOC-14: independently read back one admitted candidate/ordinal map, workspace/source revision and spans, feature availability/null reasons, EG2/MRL/graph identities, reviewed label and training-use receipts; group source families, query families and near duplicates across splits. Verify currentness at training time. The existing checksum validator proves exact sourceRef disjointness, not semantic/source-family disjointness or production authority. Keep the symbol/domain fixture and unadmitted generic vectors ineligible. Do not make an eligibility flag editable to bypass the receipt owner.
- SFT: the legacy `scripts/train_lora_adapter.py` currently randomly splits examples, uses a fallback tokenizer and does not enforce this corpus's authorization. Do not feed projected rows to that CLI. Connect the existing QLoRA training owner only after persisted validation receipt readback is wired. Use the pinned base/tokenizer and chat template (no fallback), conversational prompt/completion with completion-only supervision, no silent truncation, explicit train and val partitions, separately evaluated held_out, NF4 if supported, safe serialization and private artifact registry. No live runtime or adapter merge.
- GEPA: connect the existing DOC-14 DSPy offline owner to an extractive selection signature, using `request_json` as the only example input and `expected_selection_json` strictly as the target; use the same instruction and exact selection metric as SFT, with bounded reflective feedback. Compile on train/val only, evaluate held_out once after selection. Keep program and weight revisions independent; no persistence of reasoning or automatic promotion.
- Shared evaluation: compare base, SFT-only, GEPA-only and combined challengers on identical held_out queries and context; report exact selection, abstention precision/recall, evidence correctness, ranking metrics separately, resource/latency, model/program/dataset fingerprints and independently approved promotion receipts. A passing fixture is not a live replay.
- Do not alter existing halfvec EG2 storage, MRL derivation or nested AE owner; resolve them through the existing convergence/EG2 tasks. Keep the production retrieval-to-scorer-to-ACE replay blocked until the admitted shared snapshot exists.

## Local fixture verification command
```powershell
$env:PYTHONPATH='python'
python -m unittest discover -s python/tests -p test_frozen_learning_views_v1.py -v
```
The two new source/test blobs were exercised independently in an isolated Python environment (8 tests passed). The integrated DSPy regression suite, actual source admission, SFT/GEPA optimizer execution and production replay were not run. No task checkbox is closed by this change.
