# Atlas Corpus Studio V2 — Integration handoff

This is a standalone offline extension, not a patch against the live repository. Existing identities and admission owners must be reused. No database writes, GPU execution, training, live OAK/Docling integration, or repository push were performed. All demo terms are synthetic ATLASDRAFT identifiers. The restricted OBO fixture reader is intentionally not a general parser; use the existing OAK service for production OWL/OBO. Literal evidence mentions are not verified capability mappings; duplicate AST and documentation observations can point to the same eventual symbol. The topology code implements a generic seeded quaternion rotation and symmetric scalar quantization, not the published IsoQuant algorithm. It uses a 2D SOM grid with 4D input coordinates, not a four-axis lattice. The synthetic evaluation uses 32D vectors, not EG2. The demo is bounded to small cohorts; its pairwise computations must be tiled for larger data.

## Run (from the extracted project directory)

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements-core.txt -r requirements-knowledge.txt
python -m unittest discover -s tests -v
python -m atlas_studio ingest examples/semantic.py
python -m scripts.knowledge_demo
python -m atlas_studio serve --port 8112
```

Optional `pip install -r requirements-ontology-validation.txt`, then `python -m scripts.knowledge_demo --shacl --output studio-shacl`. SHACL shapes are provided but the pySHACL engine was unavailable in the authoring runtime; the RDF export was tested with RDFLib. Production shape validation also requires cross-record identity and byte-span readback, not just RDF shape conformance.

## Repository handoff

1. Inspect and reuse `scripts/atlas/crawl-dspy-docs-stream-v1.py`, `atlas_okf_docs_pipeline.py`, the existing V2 external doc chunker and summary writer. Prove Python/TS IDs agree on fixed UTF-8 fixtures. Resolve prompt revision before model extraction; separate deterministic conversion availability from model availability.
2. Extend `.okf/schemas/agentic-documentation-context-v1.schema.json` by adding separate converter, ontology and evidence schemas (do not replace its Svelte-specific language contract). Validate whole existing YAMLs with their actual schema. Add a proposal-only pipeline policy; example under `policies/` is standalone, not a drop-in verified schema change.
3. Resolve ATLASDOM/ATLASPLAT duplicate-ID conflicts using registry readback, OAK and reviewed mapping receipts. Draft mapping records are not OWL assertions; use SSSOM for reviewed mappings and ROBOT quality checks before release. Check obsolete terms, dangling references, version IRI and license.
4. Bind source and documentation observations to existing symbol versions; retain null with a missing reason when absent. Distinguish external package release from local workspace revision. Reuse n-ary tuple owner. Do not turn SOM cell IDs into ontology IDs.
5. Keep `python/atlas_compute/unsupervised_topology_tang_pipeline_v1.py` as topology owner. Preserve KMeans radix key and 13D scorer ABI. Compare exact source-space cosine to PCA4/PCA16/32, SOM and quantized variants on disjoint source groups, with sampled exact neighbors, calibrated metrics and representation identities. Fit transforms on training only. Use tiled matrix products or cuVS after parity checks. Distinguish 2D SOM with 4D prototypes from actual 4D lattice.
6. Qualify Go Retrieval worker and receipt policy. Verify service profile, canonical identities, source/workspace bindings and SearchRuntime→ACE readback. No search fallback should claim canonical readiness.
7. Freeze dataset membership by source group and license; separate gold labels from weak proposals; evaluate retrieval and tool selection on held-out packages/revisions. Train only after operator admission. Keep TITANS/MIRAS a shadow session-memory experiment; verify package provenance before execution.
8. Integrate SvelteKit pages and existing RPC/ACE owners after these proofs. The included FastAPI web page is the V1 local viewer; new knowledge export is CLI-only.

## Diagnostic interpretation

The reported 16-row/400-cell result cannot occupy more than 16 cells. With 15 occupied, coverage of the theoretical maximum is 93.75%, while occupancy of the grid is 3.75%. Neither proves generalization. Compare held-out QE, topographic error with explicit adjacency, entropy/effective cells, occupancy, retrieval recall and seed stability. Prefer sufficient samples and a grid sweep over maximizing occupancy. The synthetic receipt is illustrative and does not qualify a production grid size or quantizer.

## V3 extension — FP32, feature lookup, media

`pip install -r requirements-latent.txt` then `python -m unittest discover -s tests -v` runs the added tests. The new latent module is a standalone nested AE challenger, not a replacement for the live trainer. Forward/backward only, no optimizer step. `reference_manifest` verifies the local shape, dtype and declared metadata, not the truth of caller claims; require signed/authorized producer receipt readback in production. The lookup module resolves complete keys inside CRC32 buckets, so collisions cannot conflate records. Missing values use an availability mask; keep the legacy 13D ABI unchanged. This is an external LUT inspired by conditional lookup, not model-internal Engram weights.

`python -m scripts.media_fixture` requires ffmpeg, ffprobe, espeak and tesseract. It produces an original short video, one extracted frame, OCR text and a known speech script. The script is a reference, not a measured ASR transcript. Use the official Docling video pipeline under a pinned environment to compare actual Whisper/Granite Speech output against that reference. Frame-to-video hash and timestamp are recorded; word time spans, bounding boxes, model identities and conversion receipts remain required for production.

`policies/upstream-source-registry.yaml` is a discovery list of upstream resources, not a frozen or licensed corpus. `MODEL_CARD_DRAFT.md` lists prerequisites for training and deployment. No live writes or commits.
