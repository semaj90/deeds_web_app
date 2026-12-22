"""Verify existing DSPy snapshot artifacts without fetching or publishing."""
import argparse
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))
from atlas_dspy_corpus_config_v1 import qualified_dspy_snapshot_version_v1  # noqa: E402


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    out = (ROOT / args.output).resolve()
    if out.parent != (ROOT / ".tmp/review").resolve() or out.exists():
        raise ValueError("NEW_REVIEW_OUTPUT_REQUIRED")
    snapshot = ROOT / ".okf/docs/dspy/snapshots/20261218T045258Z-053564a1211d"
    version = qualified_dspy_snapshot_version_v1(snapshot)
    manifest = json.loads((snapshot / "manifest.json").read_text(encoding="utf-8"))
    pages = [p for p in manifest["pages"] if p["status"] == "FETCHED"]
    report = {"schema": "atlas.wave18-doc-snapshot-audit.v1", "version": version,
        "manifestSha256": "sha256:" + hashlib.sha256((snapshot / "manifest.json").read_bytes()).hexdigest(),
        "verifiedPages": len(pages), "gepaDocumentationPages": [
            {"url": p["canonicalUrl"], "sha256": p["normalizedTextSha256"]}
            for p in pages if "/GEPA/" in p["canonicalUrl"]],
        "gepaPackageVersion": "0.1.4 (host package inventory)",
        "gepaStandaloneSnapshot": "UNVERIFIED", "symbolChunkIndexBinding": "UNVERIFIED",
        "canonicalAuthority": False, "writesPerformed": False}
    with out.open("x", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
        f.write("\n")
    print(json.dumps({"version": version, "verifiedPages": len(pages),
                      "gepaPages": len(report["gepaDocumentationPages"])}))


if __name__ == "__main__":
    main()
