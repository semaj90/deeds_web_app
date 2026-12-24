"""End-to-end check: task text -> :8094 EG2 embeddings -> sidecar POST /cluster/candidates over HTTP.

Read-only. The sidecar app is served inside the miniforge-nlp-sidecar container on a temporary
loopback port that ends with the request, so the running service is not restarted.
Run from the repo root: py -3.13 scripts/atlas/kmeans-candidates-e2e-v1.py
"""
import collections
import json
import subprocess
import sys
import urllib.request
from pathlib import Path

SAMPLE = Path("docs/reports/task-validation/sample100-20261223/review-sample.jsonl")
SERVER = r'''
import json, sys, threading, time, urllib.request, urllib.error
sys.path.insert(0, "/app/python")
import uvicorn
import miniforge_nlp_sidecar as sidecar

server = uvicorn.Server(uvicorn.Config(sidecar.app, host="127.0.0.1", port=8195, log_level="error"))
thread = threading.Thread(target=server.run, daemon=True)
thread.start()
for _ in range(200):
    if server.started:
        break
    time.sleep(0.05)

def post(body):
    request = urllib.request.Request("http://127.0.0.1:8195/cluster/candidates", body,
                                     {"content-type": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=120) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        return error.code, None

body = sys.stdin.buffer.read()
first, second = post(body), post(body)
bad = post(json.dumps({"items": [{"id": "a", "vector": [0, 0]}, {"id": "b", "vector": [1, 0]}], "k": 2}).encode())
server.should_exit = True
thread.join(10)
print(json.dumps({"status": first[0], "repeat_equal": first == second, "bad_status": bad[0], "body": first[1]}))
'''


def embed(texts):
    body = json.dumps({"texts": [f"title: none | text: {t[:1200]}" for t in texts], "dims": [768],
                       "reject_over_context": False}).encode()
    request = urllib.request.Request("http://127.0.0.1:8094/embed", body, {"content-type": "application/json"})
    with urllib.request.urlopen(request, timeout=300) as response:
        out = json.load(response)
    vectors = out.get("embeddings") or out.get("vectors")
    return vectors["768"] if isinstance(vectors, dict) else vectors


def main():
    tasks = [json.loads(line) for line in SAMPLE.read_text(encoding="utf-8").splitlines() if line]
    vectors = []
    for start in range(0, len(tasks), 4):
        vectors.extend(embed([t["text"] for t in tasks[start:start + 4]]))
    assert len(vectors) == len(tasks) and all(len(v) == 768 for v in vectors), "embedding shape"
    payload = {"items": [{"id": t["taskHash"], "vector": v} for t, v in zip(tasks, vectors)], "k": 8, "top_n": 5}
    run = subprocess.run(["docker", "exec", "-i", "miniforge-nlp-sidecar", "python", "-c", SERVER],
                         input=json.dumps(payload).encode(), capture_output=True, timeout=300)
    if run.returncode != 0:
        sys.exit(run.stderr.decode()[-2000:])
    result = json.loads(run.stdout.decode().strip().splitlines()[-1])
    body = result["body"]
    assert result["status"] == 200 and result["repeat_equal"] and result["bad_status"] == 422, result
    assert body["canonical_authority"] is False and len(body["results"]) == len(tasks)

    stratum = {t["taskHash"]: t["stratum"] for t in tasks}
    pairs = [(r["id"], c["id"]) for r in body["results"] for c in r["candidates"]]
    assert all(a != b for a, b in pairs)
    share = collections.Counter(stratum.values())
    chance = sum(n * (n - 1) for n in share.values()) / (len(tasks) * (len(tasks) - 1))
    print(json.dumps({
        "tasks": len(tasks), "http_status": result["status"], "repeat_equal": result["repeat_equal"],
        "bad_input_status": result["bad_status"], "clusters": body["clusters_used"],
        "cluster_sizes": sorted(collections.Counter(r["cluster"] for r in body["results"]).values(), reverse=True),
        "candidate_pairs": len(pairs),
        "same_keyword_group_share": round(sum(stratum[a] == stratum[b] for a, b in pairs) / len(pairs), 3),
        "chance_share": round(chance, 3),
    }))


if __name__ == "__main__":
    main()
