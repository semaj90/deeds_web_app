import json, urllib.request, urllib.error
base = "http://127.0.0.1:8098"
art = "sveltekit-frontend/docs/reports/graph-snapshot-parity"
def post(path, body):
    req = urllib.request.Request(base + path, json.dumps(body).encode(), {"content-type": "application/json"})
    try:
        return json.load(urllib.request.urlopen(req, timeout=120))
    except urllib.error.HTTPError as e:
        raise SystemExit(f"{path} HTTP {e.code}: {e.read().decode()[:600]}")
manifest = json.load(open(art + "/manifest.json"))
load = post("/v1/graph/load", {"artifactDir": "/mnt/c/Users/james/Videos/deeds-web-app/" + art,
    "expectedGraphRevision": manifest["graphRevision"], "replaceResident": False})
print("load", json.dumps(load)[:700])
res = post("/v1/graph/pagerank", {"graphRevision": manifest["graphRevision"], "projectionRevision": manifest["projectionRevision"],
    "topK": 100, "alpha": 0.85, "tol": 1e-9, "maxIter": 500})
print("pagerank", json.dumps(res)[:900])
ref = [json.loads(l) for l in open(art + "/networkx-scores.ndjson", encoding="utf-8")]
print("reference keys", list(ref[0])); print("reference sample", json.dumps(ref[0])[:300])
json.dump({"load": load, "pagerank": res}, open(art.replace("sveltekit-frontend/docs/reports/graph-snapshot-parity", "docs/reports") + "/gpu-8098-pagerank-snapshot-2026-12-31.json", "x"), indent=2)
