# Doc Ingest Pipeline Staging Directory

Dedicated local staging root for Firecrawl V2, BeautifulSoup (`lxml`), LDR `:5000`, and W3C/WHATWG spec captures before PostgreSQL `18.7` admission and Qdrant `content` projection.

> **Authority boundary:** Everything in this directory is **non-canonical local staging** (`canonicalAuthority: false`). Large captures, shards, vectors, and receipts are gitignored; only this `README.md` is tracked.

## Layout

```text
data/doc-ingest-pipeline/
├── README.md                     # This guide (tracked)
├── w3c-specs/                    # 12 full W3C/WHATWG browser-API captures + manifest.json
│   ├── *.txt                     # UTF-8 extracted spec text (verified via text_sha256)
│   ├── manifest.json             # raw_sha256, text_sha256, headings, truncated=false
│   └── shards/
│       └── w3c_wasm-core/        # 3 newline-aligned 256 KiB UTF-8 shards (part-000..002.txt)
├── ldr-captures/                 # Raw LDR :5000 captures + atlas.okf.ldr.documentation-capture.v1 manifests
├── ldr-vector-corpus/            # Staged chunks + 768-d vectors (NEVER mix backends!)
│   ├── cpu_q8/                   # :8094 ONNX Q8 (ddb234314f...)
│   └── trt_rtx/                  # :18094 TRT-RTX (ca64164a...)
└── receipts/                     # Verification receipts (e.g., missing-25-eg2-dryrun-receipt.json)
```

## Verification Command

```powershell
py -3.13 -c "import hashlib, json; from pathlib import Path; d=Path('data/doc-ingest-pipeline/w3c-specs'); m=json.loads((d/'manifest.json').read_text(encoding='utf-8')); [None for s in m['specs'] if hashlib.sha256((d/f\"{s['provider']}_{s['product']}.txt\").read_bytes()).hexdigest()==s['text_sha256'] or (_ for _ in ()).throw(AssertionError(s['product']))]; w=[s for s in m['specs'] if s['product']=='wasm-core'][0]; assert hashlib.sha256(b''.join((d/sh['file']).read_bytes() for sh in w['shards'])).hexdigest()==w['text_sha256']; print('ALL_12_SHA_AND_SHARDS_OK')"
```
