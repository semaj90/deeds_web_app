"""Finish the remaining document-vector and video-transcript steps, unattended and resumable.

CPU lane: document embedding -> rehearsal -> table and rows in PostgreSQL -> transcript index pass.
GPU lane: transcribe ai-ml, then the other libraries.
Then: a last transcript index pass and the transcript text load.

Every step reuses an existing script and can be run again. A step waits while another process
is already running the same script, and waits for free RAM before it starts. A failed step is
retried twice, then its lane stops. Not included: the RTX comparison and the PostgreSQL
transcript vector load, which wait on that comparison.

Usage: py -3.13 -X utf8 scripts/atlas/run-originals-remaining-v1.py [--plan | --status]
"""
import argparse
import ctypes
import importlib.util
import json
import socket
import subprocess
import sys
import threading
import time
import urllib.request
from datetime import datetime
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
OUT = REPO / ".tmp" / "overnight"
LOG = OUT / "run.log"
PACKETS = ".tmp/video-catalog/packets"
VIDEO_ROOT = "D:/video-library"
CATALOG = f"{VIDEO_ROOT}/catalog.jsonl"
DOC_WORK = ".tmp/external-doc-eg2"
GPU_LIBRARIES = [["ai-ml"], [
    "programming-general", "frontend-web", "games-graphics", "systems-design", "api", "graph", "devops",
    "algorithms", "gpu", "cache", "math-science", "unsorted", "law", "debugging", "auth", "testing", "compiler"]]
ALL_LIBRARIES = ["retrieval-rag", "database"] + GPU_LIBRARIES[0] + GPU_LIBRARIES[1]
TRANSCRIBE_MIN_FREE_GB = 3.0
OTHER_MIN_FREE_GB = 0.3  # these are light clients; one ran at 0.3 GB free
LOCK_PORT = 47811  # one runner at a time

log_lock = threading.Lock()


def log(message: str) -> None:
    line = f"{datetime.now():%m-%d %H:%M:%S} {message}"
    with log_lock:
        print(line, flush=True)
        with LOG.open("a", encoding="utf-8") as handle:
            handle.write(line + "\n")


def free_gb() -> float:
    class Status(ctypes.Structure):
        _fields_ = [("length", ctypes.c_ulong), ("load", ctypes.c_ulong)] + [
            (name, ctypes.c_ulonglong) for name in ("total", "free", "a", "b", "c", "d", "e")]
    status = Status(length=ctypes.sizeof(Status))
    ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status))
    return status.free / 2**30


def running(script: str) -> bool:
    query = ("Get-CimInstance Win32_Process -Filter \"Name like 'py%'\" | "
             f"Where-Object {{ $_.CommandLine -match '{script}' }} | Measure-Object | ForEach-Object Count")
    found = subprocess.run(["powershell", "-NoProfile", "-Command", query], capture_output=True, text=True)
    return found.stdout.strip() not in ("", "0")


def step(name: str, script: str, arguments: list, min_free: float) -> bool:
    command = [sys.executable, "-u", "-X", "utf8", f"scripts/atlas/{script}", *arguments]
    for attempt in (1, 2, 3):
        waiting = None
        while True:
            reason = "another process is running it" if running(script) else (
                f"free RAM is under {min_free} GB" if free_gb() < min_free else None)
            if reason is None:
                break
            if reason != waiting:
                log(f"{name}: waiting, {reason}")
                waiting = reason
            time.sleep(120)
        log(f"{name}: start (attempt {attempt}, {free_gb():.1f} GB free)")
        with (OUT / f"{name}.log").open("a", encoding="utf-8") as output:
            code = subprocess.run(command, cwd=REPO, stdout=output, stderr=subprocess.STDOUT).returncode
        log(f"{name}: exit {code}")
        if code == 0:
            return True
        time.sleep(300)
    log(f"{name}: FAILED three times, see {OUT / (name + '.log')}")
    return False


def doc_module():
    spec = importlib.util.spec_from_file_location("doc_vectors", REPO / "scripts/atlas/external_doc_eg2_vectors_v1.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def doc_table_exists(module) -> bool:
    with module.psycopg.connect(module.database_url(), connect_timeout=10) as connection:
        return connection.execute("SELECT to_regclass(%s) IS NOT NULL", (module.TABLE,)).fetchone()[0]


def load_document_vectors() -> bool:
    script, work = "external_doc_eg2_vectors_v1.py", ["--work", DOC_WORK]
    if not step("doc-embed", script, work, OTHER_MIN_FREE_GB):
        return False
    module = doc_module()
    if not doc_table_exists(module):
        if not step("doc-rehearse", script, work + ["--rehearse"], OTHER_MIN_FREE_GB):
            return False
        receipt = json.loads((REPO / DOC_WORK / "rehearsal-receipt.json").read_text("utf-8"))
        if receipt.get("writesPerformed") or not receipt.get("rolledBack") or receipt.get("withoutNewVector"):
            log(f"doc-rehearse: REFUSED to create the table, check {DOC_WORK}/rehearsal-receipt.json")
            return False
        with module.psycopg.connect(module.database_url(), connect_timeout=10) as connection:
            connection.execute(module.DDL.read_text("utf-8"))  # commits on leaving the block
        log(f"doc-table: created {module.TABLE}")
    return step("doc-apply", script, work + ["--apply"], OTHER_MIN_FREE_GB)


def index_transcripts(name: str) -> bool:
    arguments = ["--packets-dir", PACKETS, "--catalog", CATALOG,
                 "--receipt", str(OUT / f"{name}-{datetime.now():%m%d-%H%M}.json"), "--apply"]
    for library in ALL_LIBRARIES:
        arguments += ["--library", library]
    return step(name, "video_transcript_index_v1.py", arguments, OTHER_MIN_FREE_GB)


def transcribe() -> bool:
    ok = True
    for number, libraries in enumerate(GPU_LIBRARIES, 1):
        arguments = ["--root", VIDEO_ROOT, "--catalog", CATALOG, "--out", PACKETS, "--device", "cuda"]
        for library in libraries:
            arguments += ["--library", library]
        ok = step(f"transcribe-{number}", "video_transcript_packet_v1.py", arguments, TRANSCRIBE_MIN_FREE_GB) and ok
    return ok


def status() -> None:
    def count(sql: str) -> str:
        done = subprocess.run(["docker", "exec", "legal-ai-postgres", "psql", "-U", "legal_admin", "-d",
                               "legal_ai_db", "-At", "-c", sql], capture_output=True, text=True)
        return done.stdout.strip() if done.returncode == 0 else "not available"

    files = list((REPO / PACKETS).glob("*.packets.jsonl"))
    print("transcribed videos:", len(files))
    print("transcript chunks:", sum(sum(1 for _ in f.open(encoding="utf-8")) for f in files))
    try:
        request = urllib.request.Request(
            "http://127.0.0.1:6333/collections/video_transcripts_eg2_768_turbo8/points/count",
            json.dumps({"exact": True}).encode(), {"Content-Type": "application/json"})
        print("indexed in Qdrant:", json.load(urllib.request.urlopen(request, timeout=10))["result"]["count"])
    except OSError as error:
        print("indexed in Qdrant: not available", error)
    print("transcript rows in PostgreSQL:", count("SELECT count(*) FROM library_video_transcript_chunks_v1"))
    print("document vector rows:", count("SELECT count(*) FROM atlas_external_doc_chunk_eg2_embeddings"))
    print(f"free RAM: {free_gb():.1f} GB")
    if LOG.exists():
        print("--- last log lines", *LOG.read_text("utf-8").splitlines()[-8:], sep="\n")


def main() -> int:
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--plan", action="store_true", help="print the steps and check the services, run nothing")
    mode.add_argument("--status", action="store_true")
    args = parser.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)

    if args.status:
        status()
        return 0
    if args.plan:
        for url in ("http://127.0.0.1:8094/health", "http://127.0.0.1:6333/collections"):
            try:
                urllib.request.urlopen(url, timeout=10)
                print("up  ", url)
            except OSError as error:
                print("DOWN", url, error)
        module = doc_module()
        print("document vector table exists:", doc_table_exists(module), "| DDL file:", module.DDL.is_file())
        print("video catalog:", Path(CATALOG).is_file(), "| libraries:", len(ALL_LIBRARIES))
        for script in ("external_doc_eg2_vectors_v1.py", "video_transcript_packet_v1.py"):
            print("already running" if running(script) else "not running    ", script)
        print(f"free RAM: {free_gb():.1f} GB")
        return 0

    lock = socket.socket()
    try:
        lock.bind(("127.0.0.1", LOCK_PORT))
    except OSError:
        print("another runner is already active")
        return 1

    log("run: start")
    results = {}

    def lane(name: str, work) -> None:
        try:
            results[name] = work()
        except BaseException as error:  # includes SystemExit from the reused modules
            log(f"{name}: stopped, {error!r}")
            results[name] = False

    lanes = [
        threading.Thread(target=lane, args=("cpu", lambda: load_document_vectors() and index_transcripts("index-early"))),
        threading.Thread(target=lane, args=("gpu", transcribe)),
    ]
    for lane in lanes:
        lane.start()
    for lane in lanes:
        lane.join()

    results["index"] = index_transcripts("index-final")
    load = ["--packets-dir", PACKETS, "--catalog", CATALOG,
            "--receipt", str(OUT / f"pg-text-{datetime.now():%m%d-%H%M}.json"), "--apply"]
    for library in ALL_LIBRARIES:
        load += ["--library", library]
    results["text"] = step("pg-text", "video_transcript_pg_load_v1.py", load, OTHER_MIN_FREE_GB)
    log(f"run: finished {results}")
    return 0 if len(results) == 4 and all(results.values()) else 1


if __name__ == "__main__":
    sys.exit(main())
