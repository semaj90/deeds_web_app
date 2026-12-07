"""Shadow-only, revision-qualified candidate feature alignment.

No database access, no model promotion. Adapt real rows from existing feature producers.
Missing labels are rejected rather than manufactured from a retrieval score.
"""
from __future__ import annotations
from dataclasses import dataclass
import hashlib
import json
import math
from typing import Iterable, Mapping

FEATURES = (
    "exact_symbol_match", "fts_score", "semantic_similarity", "pagerank",
    "graph_distance", "hyperedge_overlap", "domain_confidence", "source_authority",
)
REVISIONS = ("source_revision", "workspace_revision", "representation_revision")

@dataclass(frozen=True)
class AlignedCandidate:
    qid: str
    candidate_key: str
    label: float
    values: tuple[float, ...]
    missing: tuple[bool, ...]
    revisions: tuple[str, ...]
    source_family: str | None = None

def align_rows(rows: Iterable[Mapping[str, object]]) -> tuple[AlignedCandidate, ...]:
    output = []
    seen = set()
    for row in rows:
        qid, key = (str(row.get(k) or "").strip() for k in ("qid", "packet_key"))
        revs = tuple(str(row.get(k) or "").strip() for k in REVISIONS)
        if not qid or not key or not all(revs):
            raise ValueError("RANK_IDENTITY_OR_REVISION_MISSING")
        if row.get("revision_status") != "PROVEN":
            raise ValueError("RANK_REVISION_NOT_PROVEN")
        if "label" not in row or row["label"] is None:
            raise ValueError("RANK_LABEL_MISSING")
        label = float(row["label"])
        if not math.isfinite(label):
            raise ValueError("RANK_LABEL_NONFINITE")
        graph_values = (row.get("graph_distance"), row.get("hyperedge_overlap"))
        graph_status = row.get("graph_evidence_status")
        if graph_status is not None and graph_status not in ("CONNECTED", "PROVEN") and any(value is not None for value in graph_values):
            raise ValueError("RANK_GRAPH_EVIDENCE_NOT_QUALIFIED")
        identity = (qid, key, *revs)
        if identity in seen:
            raise ValueError("RANK_DUPLICATE_CANDIDATE")
        seen.add(identity)
        values, missing = [], []
        for name in FEATURES:
            raw = row.get(name)
            absent = raw is None
            value = 0.0 if absent else float(raw)
            if not math.isfinite(value):
                raise ValueError("RANK_FEATURE_NONFINITE:" + name)
            values.append(value)
            missing.append(absent)
        raw_source_family = row.get("source_family")
        if raw_source_family is None:
            source_family = None
        elif not isinstance(raw_source_family, str) or not raw_source_family.strip():
            raise ValueError("RANK_SOURCE_FAMILY_INVALID")
        else:
            source_family = raw_source_family.strip()
        output.append(AlignedCandidate(qid, key, label, tuple(values), tuple(missing), revs, source_family))
    return tuple(sorted(output, key=lambda x: (x.qid, x.candidate_key, x.revisions)))

def manifest_digest(rows: tuple[AlignedCandidate, ...]) -> str:
    payload = {"schema": "atlas.ranking-alignment.v1", "features": FEATURES, "rows": [
        {"qid": r.qid, "candidate": r.candidate_key, "label": r.label,
         "values": r.values, "missing": r.missing, "revisions": r.revisions,
         "source_family": r.source_family}
        for r in rows
    ]}
    return hashlib.sha256(json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()).hexdigest()

def split_by_query(rows: tuple[AlignedCandidate, ...], *, seed: int = 42, train_fraction: float = .7, validation_fraction: float = .15, require_source_family_isolation: bool = False):
    """Stable query split that can also isolate caller-supplied source families.

    A packet/candidate appearing in more than one query joins those query groups into
    one component. This prevents cross-query leakage through aliases or changed source
    revisions of the same canonical candidate. When source-family isolation is required,
    all rows must carry a nonempty source_family and queries sharing that family join the
    same component. This is a split-control input, not canonical source-family proof.
    Components may make requested proportions approximate; isolation takes precedence.
    """
    if not (0 < train_fraction < 1 and 0 < validation_fraction < 1 and train_fraction + validation_fraction < 1):
        raise ValueError("RANK_INVALID_SPLIT")
    if require_source_family_isolation and any(not r.source_family for r in rows):
        raise ValueError("RANK_SOURCE_FAMILY_REQUIRED")
    query_ids = sorted({r.qid for r in rows})
    parent = {qid: qid for qid in query_ids}

    def find(qid: str) -> str:
        while parent[qid] != qid:
            parent[qid] = parent[parent[qid]]
            qid = parent[qid]
        return qid

    def union(left: str, right: str) -> None:
        a, b = find(left), find(right)
        if a != b:
            # Stable root choice makes the component independent of input ordering.
            parent[max(a, b)] = min(a, b)

    first_query_by_candidate: dict[str, str] = {}
    first_query_by_source_family: dict[str, str] = {}
    for row in rows:
        previous = first_query_by_candidate.setdefault(row.candidate_key, row.qid)
        union(previous, row.qid)
        if row.source_family:
            previous_family_query = first_query_by_source_family.setdefault(row.source_family, row.qid)
            union(previous_family_query, row.qid)

    components: dict[str, set[str]] = {}
    for qid in query_ids:
        components.setdefault(find(qid), set()).add(qid)
    groups = sorted(
        components.values(),
        key=lambda members: hashlib.sha256(f"{seed}:{'|'.join(sorted(members))}".encode()).hexdigest(),
    )
    n = len(groups)
    if n < 3:
        raise ValueError("RANK_NEEDS_THREE_QUERY_GROUPS")
    ntrain = max(1, min(n-2, int(n * train_fraction)))
    nval = max(1, min(n-ntrain-1, int(n * validation_fraction)))
    sets = [set().union(*groups[:ntrain]), set().union(*groups[ntrain:ntrain+nval]), set().union(*groups[ntrain+nval:])]
    return tuple(tuple(r for r in rows if r.qid in s) for s in sets)


def build_split_manifest_v1(
    rows: tuple[AlignedCandidate, ...],
    partitions: tuple[tuple[AlignedCandidate, ...], ...],
    *,
    seed: int,
    source_family_isolation: bool,
) -> dict[str, object]:
    """Build a deterministic, non-authoritative receipt for frozen split membership."""
    if not rows:
        raise ValueError("RANK_NO_ROWS")
    if len(partitions) != 3 or any(not partition for partition in partitions):
        raise ValueError("RANK_SPLIT_THREE_PARTITIONS_REQUIRED")

    def row_key(row: AlignedCandidate) -> tuple[object, ...]:
        return (row.qid, row.candidate_key, *row.revisions)

    canonical_rows = tuple(sorted(rows, key=row_key))
    expected_keys = [row_key(row) for row in canonical_rows]
    if len(set(expected_keys)) != len(expected_keys):
        raise ValueError("RANK_SPLIT_INPUT_DUPLICATE")
    expected_key_set = set(expected_keys)
    expected_by_key = {row_key(row): row for row in canonical_rows}

    partition_names = ("train", "validation", "test")
    partition_members: dict[str, list[dict[str, object]]] = {}
    seen_keys: set[tuple[object, ...]] = set()
    query_sets: list[set[str]] = []
    candidate_sets: list[set[str]] = []
    family_sets: list[set[str]] = []

    for name, partition in zip(partition_names, partitions):
        members = []
        qids: set[str] = set()
        candidate_keys: set[str] = set()
        families: set[str] = set()
        for row in partition:
            key = row_key(row)
            if key not in expected_key_set:
                raise ValueError("RANK_SPLIT_UNKNOWN_ROW")
            if key in seen_keys:
                raise ValueError("RANK_SPLIT_ROW_REUSED")
            if expected_by_key[key] != row:
                raise ValueError("RANK_SPLIT_ROW_CONTENT_MISMATCH")
            seen_keys.add(key)
            qids.add(row.qid)
            candidate_keys.add(row.candidate_key)
            if row.source_family:
                families.add(row.source_family)
            elif source_family_isolation:
                raise ValueError("RANK_SOURCE_FAMILY_REQUIRED")
            members.append({
                "qid": row.qid,
                "candidate_key": row.candidate_key,
                "source_family": row.source_family,
                "revisions": row.revisions,
            })
        members.sort(key=lambda member: (str(member["qid"]), str(member["candidate_key"]), tuple(member["revisions"])))
        partition_members[name] = members
        query_sets.append(qids)
        candidate_sets.append(candidate_keys)
        family_sets.append(families)

    if seen_keys != expected_key_set:
        raise ValueError("RANK_SPLIT_PARTITION_COVERAGE")
    for left in range(3):
        for right in range(left + 1, 3):
            if query_sets[left] & query_sets[right]:
                raise ValueError("RANK_SPLIT_QUERY_LEAKAGE")
            if candidate_sets[left] & candidate_sets[right]:
                raise ValueError("RANK_SPLIT_CANDIDATE_LEAKAGE")
            if source_family_isolation and family_sets[left] & family_sets[right]:
                raise ValueError("RANK_SPLIT_SOURCE_FAMILY_LEAKAGE")

    payload: dict[str, object] = {
        "schema": "atlas.ranking-split-manifest.v1",
        "dataset_digest": manifest_digest(canonical_rows),
        "feature_schema": {"schema": "atlas.ranking-alignment.v1", "features": FEATURES},
        "split_seed": int(seed),
        "split_names": partition_names,
        "source_family_isolation": bool(source_family_isolation),
        "source_family_identity_status": "UNVERIFIED_CALLER_INPUT" if source_family_isolation else "NOT_USED",
        "canonical_admission": "NOT_PROVEN",
        "artifact_path": None,
        "partitions": partition_members,
    }
    checksum = hashlib.sha256(json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")).hexdigest()
    return {**payload, "manifest_sha256": checksum}


def build_ranking_dataset_manifest_v1(
    rows: tuple[AlignedCandidate, ...],
    partitions: tuple[tuple[AlignedCandidate, ...], ...],
    *,
    seed: int,
    source_family_isolation: bool,
    exclusion_counts: Mapping[str, int],
    artifact_path: str | None = None,
) -> dict[str, object]:
    """Build a checksummed dataset manifest that never asserts data admission."""
    if not isinstance(exclusion_counts, Mapping) or not exclusion_counts:
        raise ValueError("RANK_EXCLUSION_COUNTS_REQUIRED")
    normalized_exclusions: dict[str, int] = {}
    for name, count in exclusion_counts.items():
        key = str(name).strip()
        if not key or isinstance(count, bool) or not isinstance(count, int) or count < 0:
            raise ValueError("RANK_EXCLUSION_COUNT_INVALID")
        normalized_exclusions[key] = count
    if len(normalized_exclusions) != len(exclusion_counts):
        raise ValueError("RANK_EXCLUSION_KEY_DUPLICATE")
    if artifact_path is not None and (not isinstance(artifact_path, str) or not artifact_path.strip()):
        raise ValueError("RANK_ARTIFACT_PATH_INVALID")

    split_receipt = build_split_manifest_v1(
        rows,
        partitions,
        seed=seed,
        source_family_isolation=source_family_isolation,
    )
    from .ranking_feature_layout_v2 import LAYOUT, SCHEMA as FEATURE_LAYOUT_SCHEMA

    revisions = sorted({
        (row.candidate_key, row.revisions[0], row.revisions[1], row.revisions[2])
        for row in rows
    })
    payload: dict[str, object] = {
        "schema": "atlas.ranking-dataset-manifest.v1",
        "dataset_digest": split_receipt["dataset_digest"],
        "candidate_revision_records": [
            {
                "candidate_key": candidate_key,
                "source_revision": source_revision,
                "workspace_revision": workspace_revision,
                "representation_revision": representation_revision,
            }
            for candidate_key, source_revision, workspace_revision, representation_revision in revisions
        ],
        "feature_schema": {
            "alignment_schema": "atlas.ranking-alignment.v1",
            "feature_layout_schema": FEATURE_LAYOUT_SCHEMA,
            "feature_names": FEATURES,
            "layout_sha256": LAYOUT.schema_sha256,
        },
        "split_manifest_sha256": split_receipt["manifest_sha256"],
        "splits": split_receipt["partitions"],
        "split_seed": int(seed),
        "provenance": {
            "dataset_scope": "UNADMITTED_INPUT",
            "source_binding_status": "UNVERIFIED_CALLER_INPUT",
            "label_review_status": "UNVERIFIED_CALLER_INPUT",
            "source_family_binding_status": "UNVERIFIED_CALLER_INPUT" if source_family_isolation else "NOT_USED",
        },
        "exclusion_counts": dict(sorted(normalized_exclusions.items())),
        "artifact_path": artifact_path.strip() if artifact_path is not None else None,
        "artifact_written": False,
        "canonical_admission": "NOT_PROVEN",
    }
    checksum = hashlib.sha256(json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")).hexdigest()
    return {**payload, "manifest_sha256": checksum}
