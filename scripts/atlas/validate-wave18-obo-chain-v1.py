"""Independently verify the proposed Wave 18 OBO tuple and sequence artifacts."""
import argparse
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from parent_atlas_ontology.models import OntologyLinkedTupleV1  # noqa: E402


def sha(data):
    return "sha256:" + hashlib.sha256(data).hexdigest()


def validate(tuples, chain):
    ids = [t["tupleId"] for t in tuples]
    if len(ids) != len(set(ids)) or len(ids) != len(chain):
        raise ValueError("DUPLICATE_OR_MISSING_TUPLE")
    for t in tuples:
        OntologyLinkedTupleV1.from_dict(t)
    if set(ids) != {r["tupleId"] for r in chain}:
        raise ValueError("CHAIN_MEMBERSHIP_MISMATCH")
    previous_hash = "sha256:" + "0" * 64
    for i, row in enumerate(chain):
        prev_id = chain[i - 1]["tupleId"] if i else None
        next_id = chain[i + 1]["tupleId"] if i + 1 < len(chain) else None
        if (row["chainIndex"], row["prevTupleId"], row["nextTupleId"]) != (i, prev_id, next_id):
            raise ValueError(f"CHAIN_LINK_MISMATCH:{i}")
        expected = sha(f"{previous_hash}\0{row['tupleId']}".encode())
        if row["chainHash"] != expected:
            raise ValueError(f"CHAIN_HASH_MISMATCH:{i}")
        previous_hash = expected
    return previous_hash


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--directory", required=True)
    p.add_argument("--output", required=True)
    args = p.parse_args()
    source = (ROOT / args.directory).resolve()
    out = (ROOT / args.output).resolve()
    if not source.is_relative_to((ROOT / ".tmp/atlas").resolve()):
        raise ValueError("REVIEW_SOURCE_REQUIRED")
    if out.parent != (ROOT / ".tmp/review").resolve() or out.exists():
        raise ValueError("NEW_REVIEW_OUTPUT_REQUIRED")
    files = [source / "ontology_linked_tuples.ndjson", source / "obo_kv_linked_list.ndjson"]
    tuples, chain = [[json.loads(l) for l in f.read_text(encoding="utf-8").splitlines() if l] for f in files]
    tail = validate(tuples, chain)
    negatives = {}
    for name, mutate in (
        ("brokenPrevious", lambda c: c[1].update(prevTupleId="invalid")),
        ("cycle", lambda c: c[-1].update(nextTupleId=c[0]["tupleId"])),
        ("badHash", lambda c: c[0].update(chainHash="sha256:bad")),
        ("duplicate", lambda c: c[1].update(tupleId=c[0]["tupleId"])),
    ):
        altered = [dict(r) for r in chain]
        mutate(altered)
        try:
            validate(tuples, altered)
        except ValueError:
            negatives[name] = True
        else:
            raise ValueError(f"NEGATIVE_ACCEPTED:{name}")
    report = {"schema": "atlas.wave18-obo-chain-verification.v1", "tupleCount": len(tuples),
              "chainCount": len(chain), "tailChainHash": tail, "negativeGates": negatives,
              "fileSha256": {f.name: sha(f.read_bytes()) for f in files},
              "canonicalAuthority": False, "trainingEligible": False, "writesPerformed": False}
    with out.open("x", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
        f.write("\n")
    print(json.dumps(report))


if __name__ == "__main__":
    main()
