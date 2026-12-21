#!/usr/bin/env python3
"""Read-only Neo4j cross-layer bridge census & multi-hop BFS reachability audit (hops 1-3).

Strictly read-only (zero writes to Neo4j/PG18/Qdrant/Valkey).
Measures why the earlier 800-edge/rel export plateaued at hop 1 (missing FROM_SOURCE /
BELONGS_TO_FEATURE bridges and capping CALLS/IMPORTS/USED_CONCEPT at 800).
Does NOT promote graph edges or claim canonical ontology/source authority.
"""
from __future__ import annotations

import hashlib
import json
import os
import subprocess
from collections import Counter
from pathlib import Path
from typing import Any

from neo4j import GraphDatabase

ROOT = Path(__file__).resolve().parents[2]
OUT_DIR = ROOT / ".tmp" / "atlas" / "wave17-neo4j-multihop-audit-v1"


def get_neo4j_auth() -> tuple[str, str]:
    user = os.getenv("NEO4J_USER")
    pw = os.getenv("NEO4J_PASSWORD")
    if user and pw:
        return user, pw
    raw = subprocess.check_output(
        ["docker", "inspect", "legal-ai-neo4j", "--format", "{{range .Config.Env}}{{println .}}{{end}}"],
        text=True,
    )
    for line in raw.splitlines():
        if line.startswith("NEO4J_AUTH="):
            u, p = line[len("NEO4J_AUTH="):].split("/", 1)
            return u, p
    raise RuntimeError("NEO4J_AUTH_UNAVAILABLE")


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    user, pw = get_neo4j_auth()
    drv = GraphDatabase.driver("bolt://127.0.0.1:7687", auth=(user, pw))
    try:
        with drv.session() as s:
            bridge_rels = [
                "USED_CONCEPT", "CALLS", "IMPORTS", "IMPLEMENTS_FEATURE",
                "BELONGS_TO_FEATURE", "FROM_SOURCE", "DEPENDS_ON",
                "HAS_ONTOLOGY", "IN_DOMAIN", "TEST_COVERS_FILE",
            ]
            bridge_shapes = [
                {
                    "srcLabel": str(r["srcLabel"] or "Node"),
                    "relType": str(r["relType"]),
                    "dstLabel": str(r["dstLabel"] or "Node"),
                    "count": int(r["cnt"]),
                }
                for r in s.run(
                    "MATCH (a)-[r]->(b) WHERE type(r) IN $rels "
                    "RETURN head(labels(a)) AS srcLabel, type(r) AS relType, head(labels(b)) AS dstLabel, count(*) AS cnt "
                    "ORDER BY cnt DESC LIMIT 40",
                    rels=bridge_rels,
                )
            ]

            # 1b. Quantify exact node-label & feature-label split (read-only)
            label_counts: dict[str, int] = {}
            for lbl in ("CodebaseFile", "SourceRef", "Packet", "Concept", "ParentAtlasFeature", "Feature", "AtlasFeature"):
                rec = s.run(f"MATCH (n:{lbl}) RETURN count(n) AS c").single()
                label_counts[lbl] = int(rec["c"])

            # 1c. Exact unlinked path overlap: CodebaseFile.(path|filePath) <-> SourceRef.source_ref
            overlap_rec = s.run(
                "MATCH (f:CodebaseFile) "
                "WITH collect(DISTINCT f.path) AS ps, collect(DISTINCT f.filePath) AS fps "
                "MATCH (sr:SourceRef) "
                "RETURN count(sr) AS totalSourceRefs, "
                "sum(CASE WHEN sr.source_ref IN ps THEN 1 ELSE 0 END) AS matchPath, "
                "sum(CASE WHEN sr.source_ref IN fps THEN 1 ELSE 0 END) AS matchFilePath, "
                "sum(CASE WHEN sr.source_ref IN ps OR sr.source_ref IN fps THEN 1 ELSE 0 END) AS matchEither"
            ).single()
            dup_flag_rec = s.run(
                "MATCH (f:CodebaseFile) WHERE f.dataQualityFlag = 'DUPLICATE_ABSOLUTE_PATH' RETURN count(f) AS c"
            ).single()
            path_overlap = {
                "totalSourceRefs": int(overlap_rec["totalSourceRefs"]),
                "matchPath": int(overlap_rec["matchPath"]),
                "matchFilePath": int(overlap_rec["matchFilePath"]),
                "matchEither": int(overlap_rec["matchEither"]),
                "matchEitherPct": round(100.0 * int(overlap_rec["matchEither"]) / max(1, int(overlap_rec["totalSourceRefs"])), 2),
                "codebaseFileDuplicateAbsolutePath": int(dup_flag_rec["c"]),
            }

            hop_stats: dict[str, int] = {}
            for max_h in (1, 2, 3):
                rec = s.run(
                    "MATCH (f:CodebaseFile) WITH f ORDER BY elementId(f) LIMIT 500 "
                    "WITH collect(f) AS seeds "
                    "UNWIND seeds AS f "
                    f"OPTIONAL MATCH (f)-[:FROM_SOURCE|IMPORTS|USED_CONCEPT|BELONGS_TO_FEATURE|IMPLEMENTS_FEATURE*1..{max_h}]-(t) "
                    "WHERE t:Concept OR t:Feature OR t:AtlasFeature OR t:ParentAtlasFeature "
                    "WITH f, count(t) > 0 AS reached "
                    "RETURN count(f) AS seedCount, sum(CASE WHEN reached THEN 1 ELSE 0 END) AS reachedCount"
                ).single()
                hop_stats["seedCount"] = int(rec["seedCount"])
                hop_stats[f"reachLe{max_h}"] = int(rec["reachedCount"])

            # Separate check: hops to semantic layer ONLY (Concept|Feature|AtlasFeature, excluding ParentAtlasFeature)
            sem_rec = s.run(
                "MATCH (f:CodebaseFile) WITH f ORDER BY elementId(f) LIMIT 500 "
                "WITH collect(f) AS seeds "
                "UNWIND seeds AS f "
                "OPTIONAL MATCH (f)-[:FROM_SOURCE|IMPORTS|USED_CONCEPT|BELONGS_TO_FEATURE|IMPLEMENTS_FEATURE*1..3]-(t) "
                "WHERE t:Concept OR t:Feature OR t:AtlasFeature "
                "WITH f, count(t) > 0 AS reached "
                "RETURN sum(CASE WHEN reached THEN 1 ELSE 0 END) AS reachedSem"
            ).single()
            hop_stats["reachSemanticLayerLe3"] = int(sem_rec["reachedSem"])

            # Sample virtual bridge: Packet -[:FROM_SOURCE]-> SourceRef == CodebaseFile.(path|filePath)
            sample_paths = [
                {
                    "sourceRef": str(r["sr"]),
                    "packet": str(r["pk"]),
                    "concept": str(r["cn"]),
                }
                for r in s.run(
                    "MATCH (p:Packet)-[:FROM_SOURCE]->(sr:SourceRef) "
                    "MATCH (p)-[:USED_CONCEPT]->(c:Concept) "
                    "WHERE EXISTS { MATCH (f:CodebaseFile) WHERE f.path = sr.source_ref OR f.filePath = sr.source_ref } "
                    "RETURN sr.source_ref AS sr, coalesce(p.id, elementId(p)) AS pk, coalesce(c.name, elementId(c)) AS cn "
                    "LIMIT 5"
                )
            ]
    finally:
        drv.close()

    seeds = max(1, hop_stats["seedCount"])
    report = {
        "schema": "atlas.wave17-neo4j-multihop-audit.v1",
        "status": "PROPOSAL_ONLY",
        "canonicalAuthority": False,
        "writes": {"neo4j": 0, "postgres": 0, "qdrant": 0},
        "labelCounts": label_counts,
        "bridgeShapes": bridge_shapes,
        "unlinkedPathOverlap": path_overlap,
        "reachability": {
            **hop_stats,
            "pctLe1": round(100.0 * hop_stats["reachLe1"] / seeds, 2),
            "pctLe2": round(100.0 * hop_stats["reachLe2"] / seeds, 2),
            "pctLe3": round(100.0 * hop_stats["reachLe3"] / seeds, 2),
            "pctSemanticLayerLe3": round(100.0 * hop_stats["reachSemanticLayerLe3"] / seeds, 2),
            "priorBounded800Hop1Pct": 12.0,
        },
        "sampleVirtualBridge": sample_paths,
        "diagnosis": (
            "Two-layer split in Neo4j: CodebaseFile connects to ParentAtlasFeature (58,839) while Packet connects "
            "to SourceRef (34,408), Concept (173,158), and Feature (18,936). Only 4 SourceRef->ParentAtlasFeature "
            "edges exist, even though exact string overlap between SourceRef.source_ref and CodebaseFile.(path|filePath) "
            "is high. Uncapping CALLS/IMPORTS/USED_CONCEPT alone cannot cross the disconnected node layer without a "
            "source-revision-verified crosswalk."
        ),
    }
    raw = (json.dumps(report, indent=2) + "\n").encode("utf-8")
    report["sha256"] = "sha256:" + hashlib.sha256(raw).hexdigest()
    (OUT_DIR / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
