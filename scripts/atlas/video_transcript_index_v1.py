"""Embed transcript packets with EmbeddingGemma 2 (:8094, CPU) into their own Qdrant collection.

The collection is a rebuildable projection of the packet files, never a source of truth.
Dry-run by default; --apply creates the collection if absent, upserts, uploads each packet
file to the video bucket, searches once and snapshots once. A packet whose text and embedding
model already match its point is not embedded again; only its payload is rewritten.

Usage: py -3.13 -X utf8 scripts/atlas/video_transcript_index_v1.py \
         (--packets <file.jsonl> ... | --packets-dir <dir> --catalog <catalog.jsonl>
            (--library <folder> ... | --video <relativePath> ...)) \
         --receipt <receipt.json> [--query "text"] [--apply]
"""
import argparse
import hashlib
import json
import math
import sys
import urllib.error
import urllib.request
import uuid
from pathlib import Path

import jsonschema

from video_catalog_v1 import REPO, Rules

PACKET_SCHEMA_PATH = REPO / ".okf" / "schemas" / "video-transcript-packet-v1.schema.json"
EMBED_URL = "http://127.0.0.1:8094"
QDRANT_URL = "http://127.0.0.1:6333"
COLLECTION = "video_transcripts_eg2_768_turbo8"
VECTOR = "content"
REPRESENTATION_ID = "semantic_768_eg2_q8_cpu_video_transcript_v1"
DOCUMENT_TEMPLATE = "title: {title} | text: {text}"
QUERY_TEMPLATE = "task: search result | query: {text}"
BATCH = 4
BUCKET_URL = "http://127.0.0.1:8888/buckets/atlas-video-corpus/packets"
# A domain describes the whole video when its title names it, or enough of its chunks do.
VIDEO_TAG_MIN_CHUNKS = 2
VIDEO_TAG_MIN_SHARE = 0.2


def call(method: str, url: str, body: dict | None = None) -> dict | None:
    data = json.dumps(body).encode("utf-8") if body is not None else None
    request = urllib.request.Request(url, data=data, method=method, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=300) as response:
            return json.loads(response.read())
    except urllib.error.HTTPError as error:
        if error.code == 404 and method == "GET":
            return None
        raise SystemExit(f"{method} {url} -> {error.code}: {error.read()[:300]!r}")


def embed(texts: list, manifest: str) -> list:
    """Embed in small batches; refuse truncated, unnormalized or wrong-size output."""
    vectors = []
    for start in range(0, len(texts), BATCH):
        batch = texts[start : start + BATCH]
        result = call("POST", f"{EMBED_URL}/embed", {
            "texts": batch,
            "dims": [768],
            "reject_over_context": True,
            "expected_artifact_manifest_sha256": manifest,
        })
        got = result["embeddings"]["768"]
        if result["truncated_count"] or len(got) != len(batch):
            raise SystemExit("embedding worker truncated or dropped input")
        for vector in got:
            if len(vector) != 768 or abs(math.sqrt(sum(x * x for x in vector)) - 1.0) > 1e-3:
                raise SystemExit("embedding is not a normalized 768-d vector")
        vectors.extend(got)
    return vectors


def ensure_collection() -> None:
    url = f"{QDRANT_URL}/collections/{COLLECTION}"
    existing = call("GET", url)
    if existing is None:
        call("PUT", url, {
            "vectors": {VECTOR: {"size": 768, "distance": "Cosine", "datatype": "turbo8", "on_disk": True}},
            "on_disk_payload": True,
        })
        for field in ("videoSha256", "representationId", "suggestedLanguages", "suggestedDomains"):
            call("PUT", f"{url}/index?wait=true", {"field_name": field, "field_schema": "keyword"})
        return
    config = existing["result"]["config"]["params"]["vectors"].get(VECTOR, {})
    if (config.get("size"), config.get("datatype")) != (768, "turbo8"):
        raise SystemExit(f"{COLLECTION} exists with a different vector config: {config}")


def label_video(rules, packets: list) -> tuple[list, dict]:
    """Video-level domain tags, and each chunk's own tags from its text alone."""
    chunk_tags = {p["packetId"]: [d["groupId"] for d in rules.classify(p["text"])["domains"]] for p in packets}
    counts: dict = {}
    for tags in chunk_tags.values():
        for tag in tags:
            counts[tag] = counts.get(tag, 0) + 1
    needed = max(VIDEO_TAG_MIN_CHUNKS, math.ceil(VIDEO_TAG_MIN_SHARE * len(packets)))
    video_tags = {tag for tag, seen in counts.items() if seen >= needed}
    video_tags |= {d["groupId"] for d in rules.classify(packets[0]["title"])["domains"]}
    return sorted(video_tags), chunk_tags


def select_packet_files(packets_dir: Path, catalog: list, libraries: list, videos: list) -> tuple[list, list]:
    """(packet file, library folder) for the chosen catalog entries, and the videos with no packet file."""
    by_path = {e["relativePath"]: e for e in catalog}
    unknown = [v for v in videos if v not in by_path]
    if unknown:
        raise SystemExit(f"video is not in the catalog: {unknown[0]}")
    prefixes = tuple(name.strip("/") + "/" for name in libraries)
    found, missing, seen = [], [], set()
    for entry in catalog:
        path, sha = entry["relativePath"], entry["videoSha256"]
        if sha in seen or not (path in videos or (prefixes and path.startswith(prefixes))):
            continue
        seen.add(sha)
        file = packets_dir / f"{sha[7:19]}.packets.jsonl"
        if file.exists():
            found.append((file, path.split("/")[0] if "/" in path else ""))
        else:
            missing.append(path)
    return found, missing


def read_packets(path: Path, validator) -> tuple[bytes, list]:
    raw = path.read_bytes()
    packets = [json.loads(line) for line in raw.decode("utf-8").splitlines() if line]
    for packet in packets:
        validator.validate(packet)
        if "sha256:" + hashlib.sha256(packet["text"].encode("utf-8")).hexdigest() != packet["textSha256"]:
            raise SystemExit(f"text checksum mismatch in {packet['packetId']}")
    return raw, packets


def upload(name: str, raw: bytes) -> str:
    """Store the packet file in the video bucket and read it back byte for byte."""
    url = f"{BUCKET_URL}/{name}"

    def read() -> bytes | None:
        try:
            with urllib.request.urlopen(url, timeout=60) as response:
                return response.read()
        except urllib.error.HTTPError as error:
            if error.code == 404:
                return None
            raise

    state = "unchanged"
    if read() != raw:
        request = urllib.request.Request(url, data=raw, method="PUT",
                                         headers={"Content-Type": "application/x-ndjson"})
        with urllib.request.urlopen(request, timeout=60) as response:
            response.read()
        if read() != raw:
            raise SystemExit(f"bucket copy of {name} does not match the local file")
        state = "uploaded"
    return state


def load_file(packets: list, library: str, rules, manifest: str) -> tuple[list, int]:
    """Upsert one video's packets; embed only those that are new or changed."""
    base = f"{QDRANT_URL}/collections/{COLLECTION}"
    video_tags, chunk_tags = label_video(rules, packets)
    rows = []
    for packet in packets:
        document = DOCUMENT_TEMPLATE.format(title=packet["title"], text=packet["text"])
        payload = {
            key: packet[key]
            for key in ("packetId", "videoSha256", "title", "startMs", "endMs", "text", "textSha256",
                        "suggestedLanguages", "classificationStatus", "canonicalAuthority")
        }
        payload.update({
            "library": library,
            "videoDomainTags": video_tags,
            "chunkTopicTags": chunk_tags[packet["packetId"]],
            "labelRulesRevision": rules.revision,
            "representationId": REPRESENTATION_ID,
            "embeddingArtifactManifestSha256": manifest,
            "embeddingInputSha256": "sha256:" + hashlib.sha256(document.encode("utf-8")).hexdigest(),
        })
        point_id = str(uuid.uuid5(uuid.NAMESPACE_URL, f"{REPRESENTATION_ID}/{packet['packetId']}"))
        rows.append((point_id, document, payload))

    ids = [row[0] for row in rows]
    stored = call("POST", f"{base}/points", {"ids": ids, "with_payload": True})["result"]
    existing = {s["id"]: s["payload"] for s in stored}
    same = ("embeddingInputSha256", "embeddingArtifactManifestSha256")
    fresh = [r for r in rows if any(existing.get(r[0], {}).get(k) != r[2][k] for k in same)]
    kept = [r for r in rows if r not in fresh]
    if fresh:
        vectors = embed([r[1] for r in fresh], manifest)
        points = [{"id": r[0], "vector": {VECTOR: v}, "payload": r[2]} for r, v in zip(fresh, vectors)]
        call("PUT", f"{base}/points?wait=true", {"points": points})
    if kept:
        operations = [{"overwrite_payload": {"payload": r[2], "points": [r[0]]}} for r in kept]
        call("POST", f"{base}/points/batch?wait=true", {"operations": operations})

    stored = call("POST", f"{base}/points", {"ids": ids, "with_payload": True})["result"]
    hashes = {s["id"]: s["payload"]["textSha256"] for s in stored}
    if any(hashes.get(r[0]) != r[2]["textSha256"] for r in rows):
        raise SystemExit("readback does not match what was written")
    return rows, len(fresh)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--packets", nargs="+", type=Path, default=[])
    parser.add_argument("--packets-dir", type=Path)
    parser.add_argument("--catalog", type=Path)
    parser.add_argument("--library", action="append", default=[])
    parser.add_argument("--video", action="append", default=[])
    parser.add_argument("--receipt", required=True, type=Path)
    parser.add_argument("--query", default="how do I jump from an element on the page to its source code")
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--no-snapshot", action="store_true", help="for single uploads; batch loads keep theirs")
    args = parser.parse_args()

    selected, missing = [(path, "") for path in args.packets], []
    if args.packets_dir:
        if not (args.catalog and (args.library or args.video)):
            parser.error("--packets-dir needs --catalog and --library or --video")
        catalog = [json.loads(line) for line in args.catalog.read_text("utf-8").splitlines() if line]
        found, missing = select_packet_files(args.packets_dir, catalog, args.library, args.video)
        selected += found
    if not selected:
        parser.error("no packet files selected")

    validator = jsonschema.Draft202012Validator(json.loads(PACKET_SCHEMA_PATH.read_text("utf-8")))
    loaded = [(path, library, *read_packets(path, validator)) for path, library in selected]
    loaded = [row for row in loaded if row[3]]  # a video with no speech has an empty file
    total = sum(len(row[3]) for row in loaded)
    if not args.apply:
        print(json.dumps({"dryRun": True, "collection": COLLECTION, "files": len(loaded),
                          "packets": total, "videosWithoutPacketFile": len(missing)}))
        return 0

    manifest = call("GET", f"{EMBED_URL}/health")["artifact_manifest_sha256"]
    rules = Rules()
    ensure_collection()
    base = f"{QDRANT_URL}/collections/{COLLECTION}"
    for field in ("library", "videoDomainTags", "chunkTopicTags"):
        call("PUT", f"{base}/index?wait=true", {"field_name": field, "field_schema": "keyword"})

    files, written = [], 0
    for number, (path, library, raw, packets) in enumerate(loaded, 1):
        rows, embedded = load_file(packets, library, rules, manifest)
        files.append({
            "file": path.name,
            "sha256": "sha256:" + hashlib.sha256(raw).hexdigest(),
            "packets": len(rows),
            "embedded": embedded,
            "bucket": upload(path.name, raw),
        })
        written += len(rows)
        print(f"{number}/{len(loaded)} {path.name} packets={len(rows)} embedded={embedded}", flush=True)

    count = call("POST", f"{base}/points/count", {"exact": True})["result"]["count"]
    query = embed([QUERY_TEMPLATE.format(text=args.query)], manifest)[0]
    hits = call("POST", f"{base}/points/query", {
        "query": query, "using": VECTOR, "limit": 3,
        "with_payload": ["packetId", "title", "startMs", "endMs", "chunkTopicTags"],
    })["result"]["points"]
    snapshot = None if args.no_snapshot else call("POST", f"{base}/snapshots?wait=true")["result"]

    receipt = {
        "schemaVersion": "atlas.video-transcript-index-receipt.v2",
        "collection": COLLECTION,
        "representationId": REPRESENTATION_ID,
        "embeddingArtifactManifestSha256": manifest,
        "labelRulesRevision": rules.revision,
        "files": files,
        "videosWithoutPacketFile": missing,
        "pointsWritten": written,
        "pointsInCollection": count,
        "readbackMatched": True,
        "query": args.query,
        "topHits": [{"score": round(h["score"], 4), **h["payload"]} for h in hits],
        "snapshot": snapshot,
        "writesPerformed": True,
        "canonicalAuthority": False,
    }
    args.receipt.write_text(json.dumps(receipt, indent=2), "utf-8")
    print(json.dumps({k: v for k, v in receipt.items() if k != "files"}, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
