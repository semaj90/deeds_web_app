/** Diagnostic contextual features. Values require their producer's recipe and provenance. */
export const CONTEXTUAL_FEATURE_DEFINITIONS_25_V1: Record<string, string> = {
  semantic_similarity_768: '768D semantic similarity between query and candidate',
  lexical_score: 'Lexical relevance from the configured scorer',
  exact_symbol_match: 'Exact symbol match indicator',
  ast_signal: 'Aggregate structural evidence score',
  authority_norm: 'Normalized source authority score',
  community_fit: 'Fit to a graph community',
  domain_fit_query: 'Fit to the query domain',
  concept_fit: 'Fit to candidate concepts',
  nary_relation_fit: 'Fit to a qualified n-ary relation',
  kmeans_centroid_similarity: 'Similarity to a KMeans centroid',
  kmeans_cluster_rank: 'Rank of the assigned KMeans cluster',
  som_distance: 'Distance to a self-organizing map cell',
  som_neighbor_radius: 'Neighborhood radius in the self-organizing map',
  hilbert_locality: 'Locality along a Hilbert ordering',
  summary_quality: 'Assessed summary quality',
  summary_provenance: 'Summary provenance score',
  recency: 'Recency under the producer’s time policy',
  retrieval_frequency: 'Observed retrieval frequency',
  execution_utility: 'Observed utility of execution',
  graph_distance: 'Graph distance under the selected traversal',
  process_fit: 'Fit to the target process',
  dependency_fanout: 'Number or normalized measure of outgoing dependencies',
  feature_label_confidence: 'Confidence in a feature label',
  source_revision_match: 'Source revision agreement indicator',
  representation_revision_match: 'Representation revision agreement indicator',
};

/** Definitions for inspection. Normalization remains owned by each versioned producer. */
export const ATLAS_RANK_FEATURE_DEFINITIONS_V1: Record<string, {
  meaning: string;
  evidence: string;
}> = {
  eg2_768_cos: { meaning: 'Canonical 768D query/document cosine', evidence: 'Matched EG2 model, input and representation revisions' },
  eg2_512_cos: { meaning: '512D MRL query/document cosine', evidence: 'Matched normalized MRL512 projection revisions' },
  eg2_256_cos: { meaning: '256D MRL query/document cosine', evidence: 'Matched normalized MRL256 projection revisions' },
  eg2_128_cos: { meaning: '128D MRL query/document cosine', evidence: 'Matched normalized MRL128 projection revisions' },
  bm25_csr_norm: { meaning: 'Normalized BM25 lexical score', evidence: 'Versioned lexical corpus, query and normalization' },
  byte_ngram_csr_norm: { meaning: 'Normalized byte n-gram lexical score', evidence: 'Exact source bytes and versioned n-gram scorer' },
  obo_overlap: { meaning: 'Overlap of qualified ontology concepts', evidence: 'Reviewed concept mappings and ontology revision' },
  tree_graphsage_cos: { meaning: 'GraphSAGE query/candidate embedding cosine', evidence: 'Qualified graph, node and encoder revisions' },
  ppr_score: { meaning: 'Personalized PageRank mass for the candidate', evidence: 'Query seeds, admitted graph and traversal recipe' },
  explicit_symbol_hit: { meaning: 'Exact symbol match indicator, 0 or 1', evidence: 'Canonical symbol version and query match' },
  user_term_weight_norm: { meaning: 'Normalized weight of matched user terms', evidence: 'Versioned dictionary, query and matching recipe' },
  ast_depth_norm: { meaning: 'Normalized structural depth of the AST node', evidence: 'Source-bound AST node and normalization revision' },
  byte_span_log_norm: { meaning: 'Log-normalized source byte span length', evidence: 'Verified UTF-8 byte boundaries and normalization revision' },
};

