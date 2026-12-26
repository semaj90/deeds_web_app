## OAKLIB / OBO helper review and live OAK kernel state (2026-12-12)

Read-only review. No code, data, or service changed.

| Item | Verified finding |
|---|---|
| Port 8095 | Docker container `miniforge-nlp-sidecar` (image `deeds-miniforge-nlp-sidecar`). Python 3.13.15 with `oaklib` 0.7.4 inside. The `127.0.0.1:8095` socket is `wslrelay.exe` (Docker port forward), not a second app. |
| Live OAK adapter | `ATLAS_OAK_ADAPTER_TYPE=atlas-postgres`. The OBO file mounted at `/workspace/.okf/ontologies` is not read by the live kernel. |
| Live OAK data | `atlas_ontology_concepts` 0 rows, `atlas_ontology_relations` 0 rows, `atlas_ontology_tuples` 0 rows. `atlas_domain_ontology` 17 rows. |
| Live OAK behaviour | `POST /oak/lookup` returns `label: null` and `POST /oak/search` returns no matches, for `CL:0000540` and for `associated_language` (a term in the mounted OBO file). The live path returns empty results. |
| Adapter fixture proof | `python/parent_atlas_ontology/oaklib_external_adapter_check.py` exits 0 on host Python 3.13 and inside the container. Fixture only: no network, no live oaklib calls. |
| Container imports | OK: `oaklib_external_adapter`, `atlas_oak_kernel`, `obo_taxonomy_topk_helpers_v1`, `neo4j_bounded_expansion_v1`, `pca_svd_representation_baseline_v1`, `atlas_compute.spectral`, `parent_atlas_pagerank_reference`, `parent_atlas_spectral_multihop`, `atlas_rapids_sidecar_graph`. |
| Container import failure | `atlas_graph_runtime.feature_label_linked_batch_fixer_v1` needs `torch`, which the container does not have (`torchAvailable: false`). |
| Port 8098 | `atlas-gpu-8098` healthy: `cudaAvailable: true`, `torchAvailable: false`, `executionOnly: true`, no writes. Not exercised by this review. |
| Random forest | No random-forest helper exists in the repo. The closest is `scripts/atlas/train-xgboost-classifier.py`, which has uncommitted edits. |
| Requirements | `python/requirements-oaklib-adapter.txt` pins `oaklib==0.7.4` as an optional dependency. The 8095 container already has it. Core ontology modules do not need it. |

**Open gates before the OAK path counts as working:**
- Populate `atlas_ontology_concepts` (and relations/tuples) from a reviewed source, or switch the kernel to the OBO-backed oaklib locator. Both need an operator decision on source authority. Neither is done.
- Add `torch` to the container, or move the feature-label fixer's torch dependency behind a guard.
- Run the bundle's tests from the repo root, not from the copied bundle.

