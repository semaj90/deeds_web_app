"""Describe the existing rank ABI and its producers for offline review."""
import hashlib
import json
from pathlib import Path
from atlas_graph_runtime.tree_node_ppr_hmm_multihead_ranker_v1 import (
    ATLAS_RANK_FEATURE_NAMES_V1, atlas_rank_feature_schema_sha256_v1,
)

definitions = [
    ('Cosine of canonical 768D query and document vectors', 'EG2 canonical vector and query recipe'),
    ('Cosine of normalized 512D MRL projections', 'EG2 MRL transform'),
    ('Cosine of normalized 256D MRL projections', 'EG2 MRL transform'),
    ('Cosine of normalized 128D MRL projections', 'EG2 MRL transform'),
    ('BM25 score divided by the cohort maximum', 'CPU BM25 CSR reference; deployed ParadeDB is separate'),
    ('Query/document UTF-8 byte n-gram similarity', 'byte n-gram CSR CPU scorer'),
    ('Overlap of query and candidate ontology concepts', 'revision-bound OBO observations'),
    ('Cosine of qualified GraphSAGE node embeddings', 'trained GraphSAGE and graph revision'),
    ('Personalized PageRank score for the query seed', 'admitted graph and PPR executor'),
    ('Exact query match to a bound canonical symbol', 'symbol registry and source span'),
    ('Matched query term weights scaled and capped at one', 'weighted query planner'),
    ('Enclosing declaration depth divided by 16, capped at one', 'AST declaration observation'),
    ('log1p of verified byte span length divided by 10, capped at one', 'source span verifier'),
]
assert len(definitions) == len(ATLAS_RANK_FEATURE_NAMES_V1) == 13
report = {"schema": "atlas.wave35.feature-descriptions.v1", "featureSchema": "atlas-rank-features-v1",
          "featureSchemaSha256": atlas_rank_feature_schema_sha256_v1(), "maskType": "UINT16_LSB0",
          "wireDimensions": 13, "internalPaddingDimensions": 16,
          "features": [{"ordinal": i, "name": name, "bitHex": hex(1 << i), "meaning": definition,
                        "producer": producer} for i, (name, (definition, producer)) in
                       enumerate(zip(ATLAS_RANK_FEATURE_NAMES_V1, definitions, strict=True))],
          "missing": "null observation; bit 0. A verified zero has bit 1.",
          "sourceMetadata": ["title", "language", "declarations", "relations", "domain", "concepts", "entities"],
          "canonicalAuthority": False, "productionAdmission": False, "trainingEligible": False}
out = Path('.tmp/review/wave35-feature-definitions-v1.json')
out.write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')
print(json.dumps({"features": len(report['features']), "sha256": hashlib.sha256(out.read_bytes()).hexdigest()}))
