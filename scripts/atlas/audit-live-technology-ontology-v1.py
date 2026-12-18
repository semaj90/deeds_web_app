"""Read-only OAK profile comparison for existing technology vocabulary."""
import argparse
import hashlib
import json
from pathlib import Path
from urllib.request import Request, urlopen


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    terms = ["PostgreSQL", "pgvector", "Valkey", "CUDA", "PyTorch", "cuBLAS", "CUTLASS"]
    results = {}
    for profile in ("configured", "codebase_semantic_proposal"):
        body = json.dumps({"terms": terms, "sourceProfile": profile, "maxCandidatesPerTerm": 4}).encode()
        request = Request("http://127.0.0.1:8095/ontology/oaklib/search", data=body,
                          headers={"Content-Type": "application/json"})
        with urlopen(request, timeout=20) as response:
            data = json.load(response)
        if (data["sourceProfile"] != profile or data["canonicalAuthority"] is not False
                or data["writesPerformed"] is not False or data["status"] != "PROPOSAL_ONLY"):
            raise ValueError("ONTOLOGY_PROFILE_AUTHORITY_MISMATCH")
        if [m["searchText"] for m in data["matches"]] != terms:
            raise ValueError("ONTOLOGY_PROFILE_TERM_ALIGNMENT_MISMATCH")
        results[profile] = {"ontologyRevision": data["ontologyRevision"], "matches": data["matches"]}
    root = Path(__file__).resolve().parents[2]
    files = {"configured": "atlas-domain-and-language-terms-v1.obo",
             "codebase_semantic_proposal": "atlas-codebase-semantic-terms-v1.obo"}
    for profile, name in files.items():
        digest = "sha256:" + hashlib.sha256((root / ".okf/ontologies" / name).read_bytes()).hexdigest()
        if results[profile]["ontologyRevision"] != digest:
            raise ValueError("ONTOLOGY_PROFILE_SOURCE_DIGEST_MISMATCH:" + profile)
    report = {"schema": "atlas.technology-ontology-readback.v1", "profiles": results,
              "canonicalAuthority": False, "writesPerformed": False}
    with args.output.open("x", encoding="utf-8") as out:
        json.dump(report, out, indent=2)
    print(json.dumps({"profiles": len(results), "terms": len(terms), "writesPerformed": False}))


if __name__ == "__main__":
    main()
