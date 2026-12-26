#!/usr/bin/env python3
"""ACEPKT-20: Centroid Registry Owner Recovery & Cache-Use Binding Contract.

Recovers the three canonical centroid/clustering owners in `python/atlas_compute/`:
  - SOM:     `python/atlas_compute/som.py` (`SomReceipt`, `train_deterministic_som`)
  - KMeans:  `python/atlas_compute/rapids_matrix.py` (`RapidsKMeansReceipt`, `RapidsKMeansArtifact`)
  - E-means: `python/atlas_compute/spectral_rf_emeans_isoquant_v1.py` (`run_spectral_rf_emeans_isoquant_alignment_v1`)

Requires immutable binding of `model_revision`, `dimension`, `topology_revision`, and
`checksum` (`sha256:<64hex>`) BEFORE returning a `CACHE_ELIGIBLE_DESCRIPTOR` (<= 4096B,
never embedding raw centroid vectors). Zero DB/Valkey writes; `canonicalAuthority: false`.
"""
from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path
from typing import Any, Literal, Mapping

REPO_ROOT = Path(__file__).resolve().parents[2]
MAX_VALKEY_DESCRIPTOR_BYTES_V1 = 4096
_SHA256_RE = re.compile(r"^sha256:[a-f0-9]{64}$")

CENTROID_OWNERS_V1: dict[str, dict[str, Any]] = {
    "som": {
        "ownerPath": "python/atlas_compute/som.py",
        "primarySymbols": ["SomReceipt", "train_deterministic_som", "build_som_ordinal_assignments_v1", "aggregate_som_lattice"],
        "receiptChecksumFields": ["codebook_checksum", "topology_checksum", "input_checksum"],
        "canonicalAuthority": False,
    },
    "kmeans": {
        "ownerPath": "python/atlas_compute/rapids_matrix.py",
        "primarySymbols": ["RapidsKMeansReceipt", "RapidsKMeansArtifact", "run_cuvs_kmeans_artifact", "build_kmeans_ordinal_assignments_v1"],
        "receiptChecksumFields": ["centroid_checksum", "input_checksum"],
        "canonicalAuthority": False,
    },
    "emeans": {
        "ownerPath": "python/atlas_compute/spectral_rf_emeans_isoquant_v1.py",
        "primarySymbols": ["build_cosine_knn_adjacency_v1", "solve_spectral_label_propagation_v1", "run_spectral_rf_emeans_isoquant_alignment_v1"],
        "receiptChecksumFields": ["output_checksum"],
        "canonicalAuthority": False,
    },
}


def verify_centroid_owners_present_v1(repo_root: Path = REPO_ROOT) -> dict[str, Any]:
    """Read-only check confirming every recovered SOM/KMeans/E-means owner file exists on disk."""
    results: dict[str, Any] = {}
    all_ok = True
    for family, meta in CENTROID_OWNERS_V1.items():
        p = repo_root / meta["ownerPath"]
        exists = p.is_file()
        all_ok = all_ok and exists
        content = p.read_text(encoding="utf-8", errors="replace") if exists else ""
        missing_syms = [s for s in meta["primarySymbols"] if s not in content]
        if missing_syms:
            all_ok = False
        results[family] = {
            "ownerPath": meta["ownerPath"],
            "exists": exists,
            "fileSha256": f"sha256:{hashlib.sha256(p.read_bytes()).hexdigest()}" if exists else None,
            "missingSymbols": missing_syms,
        }
    return {
        "schema": "atlas.acepkt20-centroid-owners-recovery.v1",
        "allOwnersVerified": all_ok,
        "owners": results,
        "canonicalAuthority": False,
    }


def _assert_sha256(value: Any, label: str) -> str:
    s = str(value or "").strip()
    if not _SHA256_RE.match(s):
        raise ValueError(f"CENTROID_BINDING_INVALID_SHA256:{label}")
    return s


def bind_centroid_for_cache_use_v1(
    *,
    family: Literal["som", "kmeans", "emeans"],
    centroid_id: str,
    model_revision: str,
    dimension: int,
    topology_revision: str,
    artifact_checksum: str,
    extra_metadata: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """Bind a centroid descriptor to model, dim, topology revision, and checksum before cache use."""
    if family not in CENTROID_OWNERS_V1:
        raise ValueError(f"CENTROID_FAMILY_UNKNOWN:{family}")
    if not isinstance(centroid_id, str) or not centroid_id.strip():
        raise ValueError("CENTROID_ID_REQUIRED")
    if not isinstance(model_revision, str) or not model_revision.strip():
        raise ValueError("MODEL_REVISION_REQUIRED")
    if isinstance(dimension, bool) or not isinstance(dimension, int) or dimension <= 0:
        raise ValueError(f"CENTROID_DIMENSION_INVALID:{dimension}")

    topo_rev = _assert_sha256(topology_revision, "topology_revision")
    art_sha = _assert_sha256(artifact_checksum, "artifact_checksum")

    if extra_metadata:
        for k in extra_metadata:
            if k.lower() in ("vector", "vectors", "centroid", "centroids", "embedding", "kv_cache"):
                raise ValueError(f"CENTROID_DESCRIPTOR_FORBIDDEN_FIELD:{k}")

    descriptor: dict[str, Any] = {
        "schema": "atlas.acepkt20-centroid-cache-descriptor.v1",
        "status": "CACHE_ELIGIBLE_DESCRIPTOR_PROPOSAL",
        "family": family,
        "ownerPath": CENTROID_OWNERS_V1[family]["ownerPath"],
        "centroidId": centroid_id.strip(),
        "modelRevision": model_revision.strip(),
        "dimension": dimension,
        "topologyRevision": topo_rev,
        "artifactChecksum": art_sha,
        "containsRawVectors": False,
        "canonicalAuthority": False,
        "writesPerformed": False,
    }
    if extra_metadata:
        descriptor["metadata"] = dict(extra_metadata)

    raw = json.dumps(descriptor, sort_keys=True, separators=(",", ":")).encode("utf-8")
    if len(raw) > MAX_VALKEY_DESCRIPTOR_BYTES_V1:
        raise ValueError(f"CENTROID_DESCRIPTOR_EXCEEDS_4096_BYTES:{len(raw)}")
    descriptor["utf8Bytes"] = len(raw)
    descriptor["descriptorSha256"] = f"sha256:{hashlib.sha256(raw).hexdigest()}"
    return descriptor
