"""Lazy public exports for Parent Atlas compute helpers.

Importing the CPU sidecar package must not eagerly import optional GPU stacks.
Accessing a GPU-backed export imports only its owning module and surfaces its
dependency error at that use site.
"""

from importlib import import_module as _import_module

_EXPORT_MODULES = {
    'AlignedSnapshotExperimentV2Receipt': '.aligned_snapshot_experiment_v2',
    'AnnComparisonReceipt': '.ann_compare',
    'BfsReceipt': '.graph_programs',
    'CandidateShortlistReceipt': '.low_rank',
    'CanonicalTopKResultV1': '.topk_paginator',
    'CondensationDagReceipt': '.graph_programs',
    'ContextualWindowReceipt': '.contextual_windows',
    'CuGraphPprParityReceipt': '.cugraph_ppr',
    'CuvsAllNeighborsReceipt': '.cuvs_analytics',
    'CuvsBinaryQuantizationReceipt': '.cuvs_analytics',
    'CuvsExactKnnReceipt': '.cuvs_analytics',
    'CuvsPairwiseReceipt': '.cuvs_analytics',
    'CuvsSoftKMeansReceipt': '.cluster_softmax',
    'ExactSemanticSearchReceipt': '.exact_semantic',
    'FeatureBlock': '.feature_alignment',
    'FeatureMatrixAlignmentReceipt': '.feature_alignment',
    'FrozenSemanticRow': '.semantic_snapshot_freeze',
    'FrozenSemanticSnapshotReceipt': '.semantic_snapshot_freeze',
    'GpuMemoryReceipt': '.gpu_memory',
    'GpuMemorySampler': '.gpu_memory',
    'HypergraphTensorPprReceipt': '.hypergraph_tensor',
    'LowRankComparisonReceipt': '.low_rank',
    'ModelTopologyDetection': '.model_topology',
    'MoeGroupedMmReceipt': '.moe_grouped_mm',
    'NaryFeaturePropagationReceipt': '.nary_feature_propagation',
    'NeuralRouterReceipt': '.neural_router',
    'OrderedContextReceipt': '.ordered_context',
    'QdrantExactAlignmentReceipt': '.qdrant_exact_alignment',
    'QdrantScopedAnnReceipt': '.qdrant_scoped_ann',
    'QdrantScopedSweepPoint': '.qdrant_scoped_ann',
    'RFFReceipt': '.rff_transform',
    'RankedCandidateV1': '.topk_paginator',
    'RapidsKMeansArtifact': '.rapids_matrix',
    'RapidsKMeansReceipt': '.rapids_matrix',
    'RapidsPcaReceipt': '.rapids_matrix',
    'RepresentationComparisonReceipt': '.representation_compare',
    'SidecarQdrantAlignmentReceipt': '.qdrant_exact_alignment',
    'SomLatticeReceipt': '.som',
    'SomReceipt': '.som',
    'SparseComputePolicyReceipt': '.sparse_relations',
    'SparseRelationReceipt': '.sparse_relations',
    'SparseSoftmaxReceipt': '.sparse_relations',
    'SparseSpmmReceipt': '.sparse_relations',
    'SpectralReceipt': '.spectral',
    'TensorInterpolationReceipt': '.interpolation',
    'TopKResult': '.topk_paginator',
    'TorchDeterminismReceipt': '.determinism',
    'TorchKernelExperimentReceipt': '.torch_kernel_experiment',
    'aggregate_som_lattice': '.som',
    'align_feature_blocks': '.feature_alignment',
    'audit_model_manifest': '.model_topology',
    'build_binary_incidence': '.sparse_relations',
    'build_kmeans_ordinal_assignments_v1': '.rapids_matrix',
    'build_rff': '.rff_transform',
    'build_same_corpus_filter': '.qdrant_scoped_ann',
    'build_som_ordinal_assignments_v1': '.som',
    'choose_sparse_compute_mode': '.sparse_relations',
    'compare_cuvs_exact_and_cagra': '.ann_compare',
    'compare_low_rank_recommendations': '.low_rank',
    'compare_pytorch_and_qdrant_exact': '.qdrant_exact_alignment',
    'compare_representations': '.representation_compare',
    'compare_sidecar_and_qdrant_exact': '.qdrant_exact_alignment',
    'condense_and_lexicographically_sort': '.graph_programs',
    'configure_torch_determinism': '.determinism',
    'contextualize_explicit_order': '.ordered_context',
    'contextualize_sliding_windows': '.contextual_windows',
    'detect_model_topology': '.model_topology',
    'deterministic_bfs': '.graph_programs',
    'deterministic_farthest_first_ordinals': '.rapids_matrix',
    'evaluate_qdrant_scoped_ann': '.qdrant_scoped_ann',
    'exact_semantic_search': '.exact_semantic',
    'freeze_semantic_snapshot': '.semantic_snapshot_freeze',
    'interpolate_topology_field': '.interpolation',
    'load_and_verify_frozen_snapshot': '.semantic_snapshot_freeze',
    'make_feature_block': '.feature_alignment',
    'propagate_nary_features': '.nary_feature_propagation',
    'rff_transform': '.rff_transform',
    'run_aligned_snapshot_experiment_v2': '.aligned_snapshot_experiment_v2',
    'run_cugraph_ppr_parity': '.cugraph_ppr',
    'run_cuvs_all_neighbors': '.cuvs_analytics',
    'run_cuvs_binary_quantization': '.cuvs_analytics',
    'run_cuvs_exact_knn': '.cuvs_analytics',
    'run_cuvs_kmeans': '.rapids_matrix',
    'run_cuvs_kmeans_artifact': '.rapids_matrix',
    'run_cuvs_pairwise_distance': '.cuvs_analytics',
    'run_cuvs_pca': '.rapids_matrix',
    'run_cuvs_soft_kmeans': '.cluster_softmax',
    'run_grouped_mm_experiment': '.moe_grouped_mm',
    'run_tensor_ppr': '.hypergraph_tensor',
    'run_torch_kernel_experiment': '.torch_kernel_experiment',
    'shortlist_candidate_ordinals': '.low_rank',
    'sparse_relation_softmax': '.sparse_relations',
    'sparse_relation_spmm': '.sparse_relations',
    'stable_topk': '.topk_paginator',
    'symmetric_eigenspace': '.spectral',
    'topk_paginate': '.topk_paginator',
    'train_deterministic_som': '.som',
    'train_receipt_router': '.neural_router',
}


def __getattr__(name: str):
    module_name = _EXPORT_MODULES.get(name)
    if module_name is None:
        raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
    module = _import_module(module_name, __name__)
    value = getattr(module, name)
    globals()[name] = value
    return value


def __dir__() -> list[str]:
    return sorted(set(globals()) | set(_EXPORT_MODULES))


__all__ = sorted(_EXPORT_MODULES)
