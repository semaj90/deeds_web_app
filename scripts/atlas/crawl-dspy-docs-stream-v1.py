"""Memory-safe, resumable DSPy snapshot -> chunk -> /extract/documentation-facts, DRY-RUN ONLY.

Writes NO database rows. Emits NDJSON, one line per CHUNK (flushed, nothing accumulates):
  kind=chunk_plan  : the atlas_external_doc_chunks identity (chunk_id, evidence_revision, spans)
  kind=analysis    : a planned atlas_external_doc_analyses row (+ insertable flag and blockers)
Chunking reuses python/atlas_external_docs.chunk_document (identity V2) so chunk_id and
evidence_revision match what the real ingest would mint.

Usage: py -3.13 crawl_stream.py <snapshot_dir> <out_ndjson> [--limit N] [--rss-mb 1500] [--plan-only]
  --plan-only : chunk + plan identities, skip the model call (works while :8090 is down)
"""
import hashlib, json, os, sys, time, urllib.request, urllib.error

REPO = os.environ.get("ATLAS_REPO", r"C:\Users\james\Videos\deeds-web-app")
sys.path.insert(0, os.path.join(REPO, "python"))
from atlas_external_docs import chunk_document, _normalize_ws, _sha  # noqa: E402
from atlas_doc_coordinate import build_doc_coordinate  # noqa: E402
from atlas_dspy_corpus_config_v1 import qualified_dspy_snapshot_version_v1  # noqa: E402

SIDECAR = os.environ.get("NLP_SIDECAR_URL", "http://127.0.0.1:8095")
LLAMA = os.environ.get("LLAMA_SERVER_URL", "http://127.0.0.1:8090")
PROVIDER, PRODUCT = "stanfordnlp", "dspy"
PAGE_CHAR_CAP = 400_000  # per page; truncation is recorded, never silent
PRODUCER_ID = "atlas.nlp-sidecar.documentation-facts"


def rss_mb():
    try:
        import ctypes
        from ctypes import wintypes

        class PMC(ctypes.Structure):
            _fields_ = [("cb", wintypes.DWORD), ("PageFaultCount", wintypes.DWORD),
                        ("PeakWorkingSetSize", ctypes.c_size_t), ("WorkingSetSize", ctypes.c_size_t),
                        ("a", ctypes.c_size_t), ("b", ctypes.c_size_t), ("c", ctypes.c_size_t),
                        ("d", ctypes.c_size_t), ("PagefileUsage", ctypes.c_size_t), ("e", ctypes.c_size_t)]
        pmc = PMC(); pmc.cb = ctypes.sizeof(PMC)
        k32 = ctypes.WinDLL("kernel32", use_last_error=True); ps = ctypes.WinDLL("psapi", use_last_error=True)
        k32.GetCurrentProcess.restype = wintypes.HANDLE
        ps.GetProcessMemoryInfo.argtypes = [wintypes.HANDLE, ctypes.POINTER(PMC), wintypes.DWORD]
        ps.GetProcessMemoryInfo.restype = wintypes.BOOL
        if not ps.GetProcessMemoryInfo(k32.GetCurrentProcess(), ctypes.byref(pmc), pmc.cb):
            return -1.0
        return pmc.WorkingSetSize / 1048576
    except Exception:
        return -1.0


def get_json(url, timeout=5):
    with urllib.request.urlopen(url, timeout=timeout) as r:
        return json.loads(r.read())


def model_identity():
    """Live identity from llama-server /props; None if :8090 is down (fail closed)."""
    try:
        p = get_json(LLAMA + "/props")
    except Exception:
        return None
    alias = p.get("model_alias")
    # Same fail-closed rule and revision format as summarize-external-doc-chunks-v1.mts:resolveModel
    import re
    try:
        listed = [m["id"] for m in get_json(LLAMA + "/v1/models").get("data", [])]
    except Exception:
        return None
    if not alias or not re.match(r"^ornith-1[._-]?5", alias, re.I) or alias not in listed:
        print(f"ABORT: SUMMARY_MODEL_NOT_APPROVED:{alias}:{listed}", file=sys.stderr)
        sys.exit(2)
    fname = (p.get("model_path") or "").replace("\\", "/").split("/")[-1] or "unknown.gguf"
    return {"model_id": alias, "model_revision": f"{alias}@{fname}@{p.get('build_info') or 'unknown-build'}"}


def analysis_id(chunk_rev, atype, pid, prev, mid, mrev, prompt, inp):
    """Mirror of externalDocAnalysisId(): eda:sha256(JSON.stringify([...])) (JS leaves non-ASCII unescaped)."""
    arr = [chunk_rev, atype, pid, prev, mid, mrev, prompt, inp]
    return "eda:" + hashlib.sha256(json.dumps(arr, ensure_ascii=False, separators=(",", ":")).encode("utf-8")).hexdigest()


def done_keys(out):
    keys = set()
    if os.path.exists(out):
        with open(out, encoding="utf-8") as f:
            for line in f:
                try:
                    r = json.loads(line)
                    if r.get("kind") == "analysis" and r.get("status") == "OK":
                        keys.add(r["resumeKey"])
                except Exception:
                    pass  # torn last line from a kill: that chunk is simply redone
    return keys


def call(text, url, rev, attempts=3):
    body = json.dumps({"text": text, "sourceUrl": url, "sourceRevision": rev}).encode("utf-8")
    last = None
    for i in range(attempts):
        try:
            req = urllib.request.Request(SIDECAR + "/extract/documentation-facts", data=body,
                                         headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=300) as r:
                return json.loads(r.read())
        except urllib.error.HTTPError as e:
            if e.code < 500:  # 4xx (e.g. SOURCE_REVISION_MISMATCH) is deterministic: do not retry
                raise
            last = e
        except Exception as e:
            last = e
        time.sleep(2 ** i)
    raise last


def main():
    snap, out = sys.argv[1], sys.argv[2]
    version = qualified_dspy_snapshot_version_v1(snap)
    arg = lambda k, d: sys.argv[sys.argv.index(k) + 1] if k in sys.argv else d
    limit = int(arg("--limit", 0)) or None
    cap = float(arg("--rss-mb", 1500))
    plan_only = "--plan-only" in sys.argv

    ident = None
    if not plan_only:
        ident = model_identity()
        if ident is None:
            print(f"ABORT: {LLAMA}/props unreachable; refusing to produce error rows. Use --plan-only.", file=sys.stderr)
            sys.exit(2)
        try:
            get_json(SIDECAR + "/health")
        except Exception as e:
            print(f"ABORT: sidecar {SIDECAR}/health unreachable: {e}", file=sys.stderr)
            sys.exit(2)

    seen = done_keys(out)
    stats = {"pages": 0, "truncatedPages": 0, "chunks": 0, "ok": 0, "extractorError": 0, "error": 0,
             "skippedResume": 0, "plannedInsertable": 0, "peakRssMb": 0.0}
    with open(os.path.join(snap, "pages.jsonl"), encoding="utf-8") as idx, open(out, "a", encoding="utf-8") as o:
        for line in idx:
            if limit is not None and stats["pages"] >= limit:
                break
            row = json.loads(line)
            if row.get("status") != "FETCHED":
                continue
            stats["pages"] += 1
            ref = row["artifactRefs"]["normalizedText"]
            with open(os.path.join(snap, ref), encoding="utf-8", newline="") as f:
                text = f.read()
            truncated = len(text) > PAGE_CHAR_CAP
            if truncated:
                stats["truncatedPages"] += 1
                text = text[:PAGE_CHAR_CAP]
            url = row["canonicalUrl"]
            normalized = _normalize_ws(text)
            coord = build_doc_coordinate(provider=PROVIDER, product=PRODUCT, product_version=version,
                                         url=url, content_hash=_sha(normalized))
            chunks = chunk_document(source_id=f"{PROVIDER}:{PRODUCT}:{version}:{url}", source_revision=_sha(normalized),
                                    source_url=url, title=row.get("title") or url, text=text,
                                    doc_coordinate=coord, chunk_identity_version="V2")
            for ch in chunks:
                stats["chunks"] += 1
                ctext = ch.text
                crev = "sha256:" + hashlib.sha256(ctext.encode("utf-8")).hexdigest()
                resume_key = f"{ch.chunk_evidence_revision}|{(ident or {}).get('model_id')}"
                o.write(json.dumps({"kind": "chunk_plan", "pageUrl": url, "pageTruncated": truncated,
                                    "chunkId": ch.chunk_id, "evidenceRevision": ch.chunk_evidence_revision,
                                    "ordinal": ch.ordinal, "startByte": ch.start_byte, "endByte": ch.end_byte,
                                    "chars": len(ctext), "headingPath": list(ch.heading_path)},
                                   ensure_ascii=False) + "\n")
                if plan_only:
                    continue
                if resume_key in seen:
                    stats["skippedResume"] += 1
                    continue
                rec = {"kind": "analysis", "resumeKey": resume_key, "chunkId": ch.chunk_id,
                       "chunkEvidenceRevision": ch.chunk_evidence_revision}
                t0 = time.time()
                try:
                    r = call(ctext, url, crev)
                    facts, rules = r.get("facts", []), r.get("apiRules", [])
                    blockers = []
                    if r.get("error"):
                        blockers.append("EXTRACTOR_ERROR")
                    if not ident.get("model_id") or not ident.get("model_revision"):
                        blockers.append("MODEL_REVISION_UNKNOWN")  # aeda_model_requires_revisions CHECK
                    blockers.append("PROMPT_REVISION_UNKNOWN")      # sidecar does not report one; CHECK needs it
                    blockers.append("PAGE_ROW_NOT_IN_POSTGRES")     # chunk FK needs atlas_external_doc_pages first
                    inp = hashlib.sha256(ctext.encode("utf-8")).hexdigest()
                    rec.update(
                        analysisId=analysis_id(ch.chunk_evidence_revision, "ENTITY_EXTRACTION", PRODUCER_ID,
                                               r.get("producerRevision"), ident["model_id"], ident["model_revision"], None, inp),
                        status="EXTRACTOR_ERROR" if r.get("error") else "OK",
                        error=r.get("error"),
                        planned_row={
                            "analysis_type": "ENTITY_EXTRACTION", "producer_id": PRODUCER_ID,
                            "producer_revision": r.get("producerRevision"),
                            "model_id": ident["model_id"], "model_revision": ident["model_revision"],
                            "prompt_revision": None,
                            "input_checksum": inp,
                            "output_checksum": r.get("outputHash"),
                            "entities": facts, "relations": rules,
                            "metadata": {"alignmentSummary": r.get("alignmentSummary"), "pageUrl": url},
                            "canonical_authority": False},
                        insertable=False, blockers=blockers)
                    stats["extractorError" if r.get("error") else "ok"] += 1
                except urllib.error.HTTPError as e:
                    rec.update(status="ERROR", error=f"HTTP {e.code}: {e.read()[:200].decode('utf-8','replace')}", insertable=False)
                    stats["error"] += 1
                except Exception as e:
                    rec.update(status="ERROR", error=f"{type(e).__name__}: {str(e)[:200]}", insertable=False)
                    stats["error"] += 1
                rec["ms"] = int((time.time() - t0) * 1000)
                rec["rssMb"] = round(rss_mb(), 1)
                stats["peakRssMb"] = max(stats["peakRssMb"], rec["rssMb"])
                o.write(json.dumps(rec, ensure_ascii=False) + "\n")
                o.flush()
                del rec
            o.flush()
            del text, normalized, chunks
            if rss_mb() > cap:
                print(f"RSS guard tripped >{cap} MB; stopping cleanly, rerun to resume", file=sys.stderr)
                break
    print(json.dumps(stats))


main()
