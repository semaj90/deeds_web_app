"""Read installed distribution metadata for catalog packages; never import them."""
import argparse
import hashlib
import importlib.metadata
import json
import platform
from pathlib import Path


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--catalog", required=True)
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    raw = Path(args.catalog).read_bytes()
    catalog = json.loads(raw)
    if catalog.get("schema") != "atlas.library-api-doc-catalog.v1":
        raise ValueError("API_CATALOG_SCHEMA_REQUIRED")
    packages = sorted({p for s in catalog["sources"] if "python" in s["ecosystems"]
                       for p in s["packages"] if not p.startswith("@") and "/" not in p})
    records = []
    for package in packages:
        try:
            version = importlib.metadata.version(package)
        except importlib.metadata.PackageNotFoundError:
            version = None
        records.append({"package": package, "version": version,
                        "status": "INSTALLED_METADATA" if version else "NOT_FOUND_IN_THIS_RUNTIME"})
    result = {"schema": "atlas.python-doc-package-inventory.v1", "python": platform.python_version(),
              "catalogDigest": "sha256:" + hashlib.sha256(raw).hexdigest(), "packages": records,
              "canonicalAuthority": False}
    with Path(args.output).open("x", encoding="utf-8", newline="\n") as output:
        json.dump(result, output, indent=2)
        output.write("\n")
    print(json.dumps({"packages": len(records), "installed": sum(r["version"] is not None for r in records)}))


if __name__ == "__main__":
    main()
