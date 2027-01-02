import gzip, json, os, sys, time
from pathlib import Path
sys.path.insert(0, os.getcwd())
import train_latent_autoencoder as t

manifest = Path(sys.argv[1])
cohort = t.load_cohort_manifest(str(manifest))
started = time.time()
loaded = t.fetch_semantic_768(os.environ["DATABASE_URL"], 0, cohort)
print(f"loader rows={len(loaded[0])} matrix={loaded[-1].shape} seconds={time.time() - started:.0f}", flush=True)
payload, ledger_sha, workspace = t.build_input_row_digest_ledger(*loaded)
print(f"ledger ok sha256={ledger_sha} workspace={workspace}")
body = gzip.decompress((manifest.parent / "cohort-rows.jsonl.gz").read_bytes()).decode().splitlines()
expected = {line[0]: line[4] for line in map(json.loads, body)}
ledger = [json.loads(line) for line in payload.decode().splitlines()]
bad = sum(1 for row in ledger if expected.get(row["codebaseChunkId"]) != row["embeddingSha256"])
print(f"vector digest mismatches={bad} of {len(ledger)}")
