"""Source-bound ontology overlap for diagnostic ranking; never admits relations."""
import hashlib
import re
from pathlib import Path

from atlas_graph_runtime.obo_taxonomy_topk_helpers_v1 import (
    build_obo_term_source_evidence_v1, map_keywords_and_relations_v1, parse_obo_terms_v1,
)


def observe_obo_rank_overlap_v1(rows, query, path, expected_sha256):
    path = Path(path)
    raw = path.read_bytes()
    if hashlib.sha256(raw).hexdigest() != expected_sha256:
        raise ValueError('RANK_OBO_REVISION_MISMATCH')
    terms = parse_obo_terms_v1(path)
    evidence = build_obo_term_source_evidence_v1(path)['terms']
    by_id = {e['ontologyId']: e for e in evidence}
    query_ids = set(map_keywords_and_relations_v1(query, '', terms)['matchedTermIds'])

    def literal_span(text, term_id):
        term = terms[term_id]
        forms = [term.name, *term.synonyms, term_id.split(':', 1)[-1].replace('_', ' ')]
        matches = [m for form in forms if len(form) >= 3
                   for m in re.finditer(r'\b' + re.escape(form) + r'\b', text, re.IGNORECASE)]
        if not matches:
            return None
        match = min(matches, key=lambda m: (m.start(), -len(m.group())))
        start = len(text[:match.start()].encode('utf-8'))
        span = match.group().encode('utf-8')
        return {'startByte': start, 'endByte': start + len(span), 'spanSha256': hashlib.sha256(span).hexdigest()}

    query_spans = {tid: literal_span(query, tid) for tid in query_ids}
    query_ids = {tid for tid, span in query_spans.items() if span is not None}
    observations = []
    for row in rows:
        # Only the verified chunk text participates in matching. Paths can contain
        # unrelated taxonomy terms and are intentionally excluded.
        ids = set(map_keywords_and_relations_v1(row['text'], '', terms)['matchedTermIds'])
        document_spans = {tid: literal_span(row['text'], tid) for tid in ids & query_ids}
        shared = sorted(tid for tid, span in document_spans.items() if span is not None)
        observations.append({
            'canonicalId': row['canonicalId'], 'sourceRevision': row['sourceRevision'],
            'workspaceRevision': row['workspaceRevision'], 'queryTermIds': sorted(query_ids),
            'sharedTermIds': shared, 'score': len(shared) / len(query_ids) if query_ids else None,
            'literalWitnesses': [{'ontologyId': tid, 'querySpan': query_spans[tid],
                'documentSpan': document_spans[tid]} for tid in shared],
            'ontologyRevision': 'sha256:' + expected_sha256,
            'termSpanRefs': [{k: by_id[tid][k] for k in ('ontologyId', 'sourceRef', 'sourceRevision',
                'startByte', 'endByte', 'spanSha256')} for tid in shared],
            'qualification': 'PROPOSAL_ONLY', 'canonicalAuthority': False,
        })
    return observations


def observe_obo_rank_snapshots_v1(rows, query, snapshots):
    """Keep vocabulary revisions distinct while comparing exact term IDs."""
    if not isinstance(snapshots, list) or not 1 <= len(snapshots) <= 4:
        raise ValueError('RANK_OBO_SNAPSHOT_SCOPE_INVALID')
    batches = [observe_obo_rank_overlap_v1(rows, query, s['path'], s['sha256']) for s in snapshots]
    combined = []
    for i, row in enumerate(rows):
        query_ids = sorted({term for batch in batches for term in batch[i]['queryTermIds']})
        refs = [ref for batch in batches for ref in batch[i]['termSpanRefs']]
        witnesses = [w for batch in batches for w in batch[i]['literalWitnesses']]
        shared = sorted({ref['ontologyId'] for ref in refs})
        combined.append({**{k: row[k] for k in ('canonicalId', 'sourceRevision', 'workspaceRevision')},
            'queryTermIds': query_ids, 'sharedTermIds': shared, 'termSpanRefs': refs, 'literalWitnesses': witnesses,
            'ontologyRevisions': ['sha256:' + s['sha256'] for s in snapshots],
            'score': len(shared) / len(query_ids) if query_ids else None,
            'qualification': 'PROPOSAL_ONLY', 'canonicalAuthority': False})
    return combined
