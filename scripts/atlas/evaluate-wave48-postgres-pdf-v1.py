"""Bounded local PDF/OCR and EG2 retrieval evaluation. No canonical writes."""
import hashlib
import json
import re
import subprocess
import sys
import time
from pathlib import Path

import fitz
import numpy as np
import requests
from tokenizers import Tokenizer

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "python"))
from atlas_graph_runtime.eg2_onnx_adapter_v1 import Eg2OnnxClientV1, load_task_prompts
from atlas_graph_runtime.api_document_fact_v1 import extract_api_document_facts_v1

PDF = ROOT / "docs/.okf/dev/raw/postgresql-pgvector/postgresql_18_A4.pdf"
OUT = ROOT / ".tmp/review/wave48-postgresql-pdf-v4"
TOKENIZER = ROOT / "models/embeddinggemma2/onnx-q8/tokenizer.json"
QUERIES = [
    ("How does CREATE INDEX CONCURRENTLY work?", "CREATE INDEX"),
    ("How do multicolumn indexes use leading columns?", "Multicolumn Indexes"),
    ("How do transactions handle serialization failures?", "Serialization"),
    ("How does EXPLAIN ANALYZE report execution?", "EXPLAIN"),
    ("How do PostgreSQL full text search indexes work?", "Preferred Index Types"),
]

def sha(b):
    return hashlib.sha256(b).hexdigest()

def main():
    OUT.mkdir(parents=True, exist_ok=False)
    tok = Tokenizer.from_file(str(TOKENIZER))
    tok_hash = sha(TOKENIZER.read_bytes())
    health = requests.get("http://127.0.0.1:8094/health", timeout=10).json()
    artifact = health.get("artifact_manifest_sha256")
    if not artifact or health["artifacts"]["tokenizer_sha256"] != tok_hash or health["providers"] != ["CPUExecutionProvider"]:
        raise ValueError("EG2_CPU_IDENTITY_MISMATCH")
    if not load_task_prompts().get("Document") or not load_task_prompts().get("Retrieval"):
        raise ValueError("EG2_DOCUMENT_QUERY_RECIPES_UNAVAILABLE")
    doc = fitz.open(PDF)
    # OCR one real page independently of the embedded text layer for a bounded comparison.
    ocr_page = doc[40]
    ocr = subprocess.run(["tesseract", "stdin", "stdout", "-l", "eng"],
        input=ocr_page.get_pixmap(dpi=150).tobytes("png"), capture_output=True, timeout=60, check=True
    ).stdout.decode("utf-8").strip()
    if not ocr:
        raise ValueError("OCR_CANARY_EMPTY")
    pages, ocr_count, empty = [], 0, 0
    for page in doc:
        text = page.get_text(sort=True).strip()
        if len(text) < 20 and page.get_images() and ocr_count < 8:
            image = page.get_pixmap(dpi=150).tobytes("png")
            proc = subprocess.run(["tesseract", "stdin", "stdout", "-l", "eng"], input=image,
                                  capture_output=True, timeout=60, check=True)
            text = proc.stdout.decode("utf-8").strip()
            ocr_count += 1
        if len(text) < 20:
            empty += 1
        pages.append(text)
    # Select substantive pages containing each evaluation anchor; exclude TOC/index.
    selected = set()
    for _, anchor in QUERIES:
        hits = [i for i, t in enumerate(pages) if i > 20 and i < len(pages)-100
                and anchor.lower() in t.lower() and len(t) > 800 and "....." not in t]
        selected.update(hits[:4])
    if len(selected) < 5:
        raise ValueError("INSUFFICIENT_PAGES")
    pdf_hash = sha(PDF.read_bytes())
    chunks = []
    for i in sorted(selected):
        text = pages[i]
        encoded = tok.encode(text, add_special_tokens=False)
        for start in range(0, len(encoded.ids), 416):
            stop = min(start + 480, len(encoded.ids))
            a, b = encoded.offsets[start][0], encoded.offsets[stop-1][1]
            part = text[a:b]
            count = len(tok.encode(part, add_special_tokens=False).ids)
            formatted_count = len(tok.encode(load_task_prompts()["Document"] + part.strip()).ids)
            if formatted_count > health["max_tokens"] or not part.strip():
                raise ValueError("TOKEN_WINDOW_INVALID")
            byte_start = len(text[:a].encode())
            byte_end = len(text[:b].encode())
            if text.encode()[byte_start:byte_end] != part.encode():
                raise ValueError("BYTE_SPAN")
            chunks.append({"page": i+1, "startByte": byte_start, "endByte": byte_end,
                "coordinateSpace": "PDF_PAGE_EXTRACTED_UTF8", "text": part, "tokens": count,
                "formattedTokens": formatted_count,
                "sha256": sha(part.encode()), "sourceRevision": "sha256:" + pdf_hash})
            if stop == len(encoded.ids):
                break
    if len(chunks) > 160:
        raise ValueError("CHUNK_BUDGET")
    client = Eg2OnnxClientV1(base_url="http://127.0.0.1:8094", timeout_seconds=120)
    started = time.perf_counter()
    vectors = []
    for j in range(0, len(chunks), 4):
        r = client.embed([c["text"] for c in chunks[j:j+4]], task_prompt_name="Document",
            expected_artifact_manifest_sha256=artifact, expected_instance_id=health["instance_id"])
        if r.tokenizer_sha256 != tok_hash or not r.all_finite or not r.all_normalized or r.truncated_count:
            raise ValueError("EG2_DOCUMENT_PROOF")
        vectors.extend(r.vectors)
    matrix = np.asarray(vectors, dtype=np.float32)
    if matrix.shape != (len(chunks), 768):
        raise ValueError("VECTOR_SHAPE")
    query_vectors = []
    for j in range(0, len(QUERIES), 4):
        query = client.embed([q for q, _ in QUERIES[j:j+4]], task_prompt_name="Retrieval",
            expected_artifact_manifest_sha256=artifact, expected_instance_id=health["instance_id"])
        if query.tokenizer_sha256 != tok_hash or not query.all_normalized or query.truncated_count:
            raise ValueError("EG2_QUERY_PROOF")
        query_vectors.extend(query.vectors)
    scores = np.asarray(query_vectors, dtype=np.float32) @ matrix.T
    evaluations = []
    for (q, anchor), score in zip(QUERIES, scores):
        relevant = {i for i, c in enumerate(chunks) if anchor.lower() in c["text"].lower()}
        ranked = np.argsort(-score, kind="stable")[:10].tolist()
        gains = [int(i in relevant) for i in ranked]
        dcg = sum(g / np.log2(k+2) for k,g in enumerate(gains))
        ideal = sum(1 / np.log2(k+2) for k in range(min(10,len(relevant))))
        evaluations.append({"query": q, "weakLabelAnchor": anchor, "relevant": len(relevant),
            "recallAt10": sum(gains)/len(relevant) if relevant else None,
            "ndcgAt10": float(dcg/ideal) if ideal else None,
            "top": [{"ordinal": i, "page": chunks[i]["page"], "score": float(score[i]),
                     "sha256": chunks[i]["sha256"]} for i in ranked]})
    with (OUT / "chunks.ndjson").open("x", encoding="utf-8") as f:
        for c in chunks:
            f.write(json.dumps(c, ensure_ascii=True) + "\n")
    report = {"schema": "atlas.wave48.postgres-pdf-evaluation.v1", "sourceSha256": pdf_hash,
        "pages": len(pages), "ocrPages": ocr_count, "ocrCanary": {"page": 41,
            "characters": len(ocr), "sha256": sha(ocr.encode()),
            "textLayerCharacters": len(ocr_page.get_text().strip())}, "lowTextPages": empty,
        "selectedPages": len(selected), "chunks": len(chunks), "maxChunkTokens": max(c["tokens"] for c in chunks),
        "tokenizerSha256": tok_hash, "artifactManifestSha256": artifact, "modelId": health["model_id"],
        "elapsedMs": round((time.perf_counter()-started)*1000), "evaluations": evaluations,
        "labelStatus": "WEAK_ANCHOR_LABELS_NOT_REVIEWED", "persistentWrites": False,
        "productionAdmission": False, "trainingEligible": False}
    (OUT / "receipt.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({k: report[k] for k in ("pages","ocrPages","lowTextPages","selectedPages","chunks","maxChunkTokens","elapsedMs")}))

if __name__ == "__main__":
    main()
