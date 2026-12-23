"""Diagnostic projection of observed DB rows; never grants graph admission."""
from .nary_networkx_alignment_v1 import build_snapshot, build_role_incidence_csr_v1, rank_snapshot_hypergraph_ppr_v1
from .spectral_reference import hypergraph_spectral_sparse_v1, hypergraph_role_personalized_pagerank_sparse_v1


def bounded_observed_paths_v1(snapshot, seeds, *, max_hops=2, max_paths=128, max_fanout=None,
                              allowed_role_transitions=None, eligible_entities=None, max_candidates=None):
    """Return role-preserving entity→fact→entity witnesses for diagnostics."""
    if not 0 <= max_hops <= 2 or not 1 <= max_paths <= 512:
        raise ValueError("OBSERVED_GRAPH_PATH_BUDGET_INVALID")
    if max_fanout is not None and (type(max_fanout) is not int or not 1 <= max_fanout <= 512):
        raise ValueError("OBSERVED_GRAPH_FANOUT_BUDGET_INVALID")
    if allowed_role_transitions is not None:
        if (not isinstance(allowed_role_transitions, (list, tuple, set, frozenset))
                or not allowed_role_transitions or any(not isinstance(pair, (list, tuple)) or len(pair) != 2
                or any(not isinstance(role, str) or not role.strip() for role in pair)
                for pair in allowed_role_transitions)):
            raise ValueError("OBSERVED_GRAPH_ROLE_TRANSITIONS_INVALID")
        allowed_role_transitions = frozenset(tuple(pair) for pair in allowed_role_transitions)
    if not seeds or len(set(seeds)) != len(seeds):
        raise ValueError("OBSERVED_GRAPH_SEED_IDENTITY_INVALID")
    if max_candidates is not None and (type(max_candidates) is not int or not len(seeds) <= max_candidates <= 512):
        raise ValueError("OBSERVED_GRAPH_CANDIDATE_BUDGET_INVALID")
    if eligible_entities is not None:
        if (not isinstance(eligible_entities, (set, frozenset))
                or any(not isinstance(x, str) or not x for x in eligible_entities)
                or not set(seeds) <= eligible_entities):
            raise ValueError("OBSERVED_GRAPH_ELIGIBILITY_INVALID")
    facts = set(snapshot.fact_nodes)
    by_entity, by_fact = {}, {}
    for fact, entity, role in snapshot.edges:
        if fact not in facts:
            raise ValueError("OBSERVED_GRAPH_INCIDENCE_INVALID")
        by_entity.setdefault(entity, []).append((fact, role))
        by_fact.setdefault(fact, []).append((entity, role))
    if any(seed not in by_entity for seed in seeds):
        raise ValueError("OBSERVED_GRAPH_SEED_IDENTITY_INVALID")
    frontier = [(seed, ()) for seed in sorted(seeds)]
    visited, paths, truncated = set(seeds), [], False
    for hop in range(1, max_hops + 1):
        following = []
        for entity, path in frontier:
            expanded = set()
            for fact, from_role in sorted(by_entity[entity]):
                if any(step["fact"] == fact for step in path):
                    continue
                for target, to_role in sorted(by_fact[fact]):
                    if eligible_entities is not None and target not in eligible_entities:
                        continue
                    if allowed_role_transitions is not None and (from_role, to_role) not in allowed_role_transitions:
                        continue
                    if target in visited or target in expanded:
                        continue
                    if max_fanout is not None and len(expanded) >= max_fanout:
                        truncated = True
                        continue
                    if max_candidates is not None and len(visited) >= max_candidates:
                        return paths, True
                    expanded.add(target)
                    step = {"from": entity, "fromRole": from_role, "fact": fact,
                            "to": target, "toRole": to_role}
                    witness = (*path, step)
                    paths.append({"target": target, "hops": hop, "steps": list(witness)})
                    visited.add(target)
                    following.append((target, witness))
                    if len(paths) == max_paths:
                        return paths, True
        frontier = following
    return paths, truncated


def rank_observed_hypergraph_v1(envelope: dict, *, role_max_iterations: int = 50) -> dict:
    if isinstance(role_max_iterations, bool) or not isinstance(role_max_iterations, int) or not 1 <= role_max_iterations <= 1000:
        raise ValueError("OBSERVED_GRAPH_ITERATION_LIMIT_INVALID")
    if (envelope.get("schema") != "atlas.observed-hypergraph-input.v1"
            or envelope.get("canonicalAuthority") is not False
            or envelope.get("writesPerformed") is not False):
        raise ValueError("OBSERVED_GRAPH_ENVELOPE_INVALID")
    revision = envelope.get("graphRevision")
    workspace = envelope.get("workspaceRevision")
    rows = envelope.get("edges")
    if not revision or not workspace or not isinstance(rows, list) or not 1 <= len(rows) <= 64:
        raise ValueError("OBSERVED_GRAPH_SCOPE_INVALID")
    facts, weights, roles, seeds = [], {}, set(), set()
    for row in rows:
        if (row.get("graphRevision") != revision or row.get("workspaceRevision") != workspace
                or row.get("lifecycle") != "OBSERVED" or not row.get("sourceRevision")):
            raise ValueError("OBSERVED_GRAPH_REVISION_OR_LIFECYCLE_INVALID")
        members = row.get("members")
        if not isinstance(members, list) or not 3 <= len(members) <= 64:
            raise ValueError("OBSERVED_GRAPH_ARITY_INVALID")
        ordinals = [m.get("ordinal") for m in members]
        if ordinals != list(range(len(members))):
            raise ValueError("OBSERVED_GRAPH_ORDINAL_INVALID")
        keys, member_roles = [], []
        for member in members:
            identity, kind, role = (member.get(k) for k in ("id", "type", "role"))
            if not all(isinstance(v, str) and v.strip() for v in (identity, kind, role)):
                raise ValueError("OBSERVED_GRAPH_MEMBER_INVALID")
            key = kind + ":" + identity
            keys.append(key)
            member_roles.append(role)
            roles.add(role)
            if role == "Task":
                seeds.add(key)
        if len(set(keys)) != len(keys):
            raise ValueError("OBSERVED_GRAPH_DUPLICATE_MEMBER")
        fid = row.get("id")
        if not isinstance(fid, str) or not fid or "fact:" + fid in weights:
            raise ValueError("OBSERVED_GRAPH_FACT_ID_INVALID")
        weights["fact:" + fid] = 1.0
        facts.append({"fact_id": fid, "graph_revision": revision, "checksum": row.get("checksum"),
                      "evidence_refs": row.get("evidenceRefs"), "participant_ids": keys,
                      "participant_node_keys": keys, "participant_roles": member_roles})
    requested_seeds = envelope.get("seedEntities")
    if requested_seeds is not None:
        known = {key for fact in facts for key in fact["participant_node_keys"]}
        if (not isinstance(requested_seeds, list) or not requested_seeds
                or any(not isinstance(s, str) or s not in known for s in requested_seeds)
                or len(set(requested_seeds)) != len(requested_seeds)):
            raise ValueError("OBSERVED_GRAPH_SEED_IDENTITY_INVALID")
        seeds = set(requested_seeds)
    if not seeds:
        raise ValueError("OBSERVED_GRAPH_TASK_SEED_MISSING")
    snapshot = build_snapshot(facts, graph_revision=revision)
    ranking = rank_snapshot_hypergraph_ppr_v1(snapshot, seed_entities=sorted(seeds),
                                              fact_weights=weights, allowed_roles=sorted(roles))
    paths = {}
    transitions = envelope.get("allowedRoleTransitions")
    if transitions is not None:
        if (not isinstance(transitions, list) or not transitions
                or any(not isinstance(pair, list) or len(pair) != 2
                       or any(not isinstance(role, str) or role not in roles for role in pair)
                       for pair in transitions)):
            raise ValueError("OBSERVED_GRAPH_ROLE_TRANSITIONS_INVALID")
    for hops in (0, 1, 2):
        witnesses, capped = bounded_observed_paths_v1(snapshot, sorted(seeds), max_hops=hops,
                                                     max_fanout=64, allowed_role_transitions=transitions)
        paths[str(hops)] = {"witnesses": witnesses, "capped": capped}
    scores = dict(ranking["scores"])
    chunks = {}
    for row in rows:
        for member in row["members"]:
            if member["role"] != "SourceChunk":
                continue
            if member["type"] != "codebase_chunk_index":
                raise ValueError("OBSERVED_GRAPH_CHUNK_TYPE_INVALID")
            key = member["type"] + ":" + member["id"]
            if key not in scores:
                raise ValueError("OBSERVED_GRAPH_CHUNK_SCORE_MISSING")
            chunks[member["id"]] = {"chunkRowId": member["id"], "score": scores[key],
                                    "feature": "ppr_score", "graphRevision": revision,
                                    "workspaceRevision": workspace, "qualification": "OBSERVED_DIAGNOSTIC_ONLY"}
    chunk_scores = sorted(chunks.values(), key=lambda item: (-item["score"], item["chunkRowId"]))
    from scipy import sparse
    incidence = build_role_incidence_csr_v1(snapshot)
    entities, fact_ids = incidence["entityOrdinals"], incidence["factOrdinals"]
    h = sparse.csr_matrix((len(entities), len(fact_ids)), dtype="float64")
    role_matrices = {}
    for name, role in incidence["roles"].items():
        role_matrices[name] = sparse.csr_matrix((role["data"], role["indices"], role["indptr"]), shape=role["shape"])
        h += role_matrices[name]
    h.data[:] = 1
    role_ranking = None
    if transitions is not None:
        entity_index = {entity: i for i, entity in enumerate(entities)}
        directed = hypergraph_role_personalized_pagerank_sparse_v1(
            role_matrices, [1.0] * len(fact_ids), [entity_index[s] for s in sorted(seeds)],
            transitions=transitions, max_iterations=role_max_iterations)
        scores = dict(zip(entities, map(float, directed["scores"])))
        for key, chunk in chunks.items():
            chunk["score"] = scores["codebase_chunk_index:" + key]
        chunk_scores = sorted(chunks.values(), key=lambda item: (-item["score"], item["chunkRowId"]))
        role_ranking = {"scores": [[entity, scores[entity]] for entity in entities],
                        "iterations": directed["iterations"], "residualL1": directed["residualL1"],
                        "converged": directed["converged"], "incidenceChecksum": incidence["matrixChecksum"],
                        "canonicalAuthority": False}
    if len(entities) <= 5:
        spectral_summary = {"status": "INSUFFICIENT_NODES", "canonicalAuthority": False}
    else:
        spectral = hypergraph_spectral_sparse_v1(h, [1.0] * len(fact_ids), dimensions=4, isolated_policy="exclude")
        spectral_summary = {"status": "DIAGNOSTIC", "eigenvalues": spectral["eigenvalues"].tolist(),
                            "components": spectral["components"], "residualFrobenius": spectral["residualFrobenius"],
                            "boundaryGap": spectral["boundaryGap"],
                            "basisStableAtBoundary": spectral["boundaryStatus"] == "SEPARATED_BOUNDARY",
                            "boundaryStatus": spectral["boundaryStatus"], "boundaryTolerance": spectral["boundaryTolerance"],
                            "orthogonalityError": spectral["orthogonalityError"],
                            "isolatedCount": spectral["isolatedCount"], "isolatedPolicy": spectral["isolatedPolicy"],
                            "canonicalAuthority": False,
                            "incidenceChecksum": incidence["matrixChecksum"]}
    return {"schema": "atlas.observed-hypergraph-ppr.v1", "workspaceRevision": workspace,
            "graphRevision": revision, "edgeCount": len(rows), "seedCount": len(seeds),
            "ranking": ranking, "roleRanking": role_ranking, "pathsByHopLimit": paths, "chunkScoreProposals": chunk_scores,
            "spectral": spectral_summary,
            "pathPolicy": {"maxFanout": 64, "allowedRoleTransitions": transitions,
                           "pprTransition": "DIRECTED_ROLE_PAIRS" if transitions else "UNDIRECTED_INCIDENCE_DIAGNOSTIC"},
            "canonicalAuthority": False, "writesPerformed": False,
            "qualification": "OBSERVED_DIAGNOSTIC_ONLY"}
