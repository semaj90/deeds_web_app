# Parent Atlas — Corpus Intelligence Studio (proposal-only starter)

This is a standalone local prototype, NOT an installation into deeds-web-app. It never writes PostgreSQL, S3, Qdrant, Neo4j, Valkey or training datasets. It does not restart services. Its packet IDs are local proposal IDs, NOT Atlas chunk V2 or externalDocAnalysisId identities. Do not ingest them as canonical rows.

## Start (Python 3.12 recommended in a separate environment)

```bash
python -m venv .venv
# Windows PowerShell: .\.venv\Scripts\Activate.ps1
# WSL: source .venv/bin/activate
python -m pip install -r requirements-core.txt
python -m unittest discover -s tests -v
python -m atlas_studio ingest examples/retrieval.py examples/reference.md
python -m atlas_studio verify
python -m atlas_studio search retrieve
python -m atlas_studio serve --port 8112
```

Open http://127.0.0.1:8112. The API is read-only and loopback-only; it is not designed for remote or multiuser deployment. Ingest explicit local files using the CLI; data stays in `studio-data` (override with `--store` before the subcommand). Do not commit the data directory. Examples are synthetic.

## Optional integrations (separately qualify and lock)

```bash
python -m pip install -r requirements-optional.txt
python -m atlas_studio ingest path/to/page.html --source https://example.org/docs/version/page
python -m atlas_studio ingest path/to/image.png --engine tesseract
python -m atlas_studio ingest path/to/document.pdf --engine docling
python -m atlas_studio map https://dspy.ai/3.4.0/ map.json
python -m atlas_studio oak-lookup path/to/atlas.obo ATLASDOM:retrieval
```

Install Tesseract executable and language data separately. Firecrawl map uses FIRECRAWL_API_URL and FIRECRAWL_API_KEY, never prints the key, and does not fetch returned links. Use local Firecrawl if acquisition policy requires it. Map/OAK/Docling are optional, not tested live here. Docling default converter exports Markdown and structured layout; it does not select Granite V2. Granite V2 should be a separate pinned worker using upstream model instructions, a frozen model SHA, processor revision, conversion options and GPU lease. Do not pass arbitrary untrusted URLs to a privileged crawler; enforce egress and redirect allowlists in the production owner. Treat documents as untrusted data, never instructions. This prototype does not sandbox parsers, enforce rights/PII policy, handle large corpora efficiently, or guarantee crash-atomic writes. Use trusted local inputs only.

## Integration into Parent Atlas

1. Reuse `.okf/docs/dspy/snapshots/20260928T205007Z-9bd30a9471d9/` from the reported handoff. Verify manifest and raw/normalized checksums; enumerate all 165 pages; preserve URLs, version and page order. Do not recrawl a frozen snapshot. Start with 1/5/20 then all pages. Keep 31-page existing corpus separate.
2. Reuse `atlas_okf_docs_pipeline.py`, `chunk_document` V2 and `summarize-external-doc-chunks-v1.mts` rather than replace them. Establish cross-language ID parity. Existing page/chunk owners insert parents first only after admission; only the existing writer inserts qualified analyses. Add a producer registry with prompt hash, model revision, decoding settings, tool versions and source evidence checksum. No invented model or prompt identity.
3. Add HTML DOM/code/table extraction, PDF native text and layout, OCR word/box alignment, Granite V2 challenger, and separate source-map conversion receipts. The starter uses plain HTML text and normalized-byte spans; it has no raw DOM-to-byte, OCR bbox or page-to-Markdown mapping. Validate all transformations, use process-tree RSS/VRAM caps and bounded queues.
4. Extract function candidates from structured docs and real installed package AST/Tree-sitter/type stubs without executing untrusted code. Join package name/version, repository commit, qualified symbol, signature, overload and evidence revision. Unknown versions, unresolved calls, and unsupported capabilities abstain.
5. OAK resolves explicit IDs against a pinned ontology revision. Propose subject-predicate-object edges with evidence, predicate range/domain validation, and review. No automatic ontology term creation or fuzzy match promotion. Keep candidate evidence distinct from admitted ontology tuples.
6. Content-addressed S3/Parquet artifacts and PostgreSQL 18 manifests, version-qualified indexes, existing EG2 and lexical lanes. Use existing Go Retrieval and SearchRuntime join gates. `contracts/corpus_proposal.proto` is an illustrative read-only RPC contract, not compiled or deployed. Existing ACE packet materializer alone produces ACE packets after admission; no shadow ACE writer.
7. Freeze a training manifest only after quality review, rights/privacy checks, revision readback, and family-level train/validation/test split. Retrieval training, extraction training and tool-selection ranking are different tasks. No synthetic positives from unverified tuples. Compare candidate ranking against BM25/EG2 and the existing 13D custom reranker without silently changing the ABI.

## Qualification

Core tests cover deterministic IDs, UTF-8 spans, Python AST, HTML, empty input, byte cap, search and tampering/authority refusal. Browser API smoke was run locally. Optional dependency versions are suggested pins, not a full resolved lockfile. Production integration and live model performance remain unverified.

## V2 ontology and topology extension

See [INTEGRATION.md](INTEGRATION.md) for setup, limitations and the proposed repository integration sequence. Includes offline draft RDF/OWL export, restricted OBO fixtures, optional SHACL shapes, PCA4/SOM and rotation diagnostics. Run `python -m scripts.knowledge_demo` after ingesting the synthetic `examples/semantic.py` and installing `requirements-knowledge.txt`. No canonical authority or training admission.
