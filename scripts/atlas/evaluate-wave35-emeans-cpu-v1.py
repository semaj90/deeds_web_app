"""Bounded CPU challenger on the pinned EG2 matrix; no model or store writes."""
import hashlib
import json
from pathlib import Path

import numpy as np
from threadpoolctl import threadpool_limits
from atlas_compute.unsupervised_topology_tang_pipeline_v1 import fit_emeans_bounded_v1

root = Path(__file__).resolve().parents[2]
source = root / '.tmp/atlas/pass6-eg2-cpu-2026-12-01/eg2-768-document.npy'
expected = '94179fbb0819db81d193c498578e0fb40514a30b3aa9e7e3a089eb0ec01d2311'
h = hashlib.sha256()
with source.open('rb') as f:
    for block in iter(lambda: f.read(1024 * 1024), b''):
        h.update(block)
if h.hexdigest() != expected:
    raise ValueError('INPUT_DIGEST_MISMATCH')
matrix = np.load(source, mmap_mode='r')
if matrix.shape != (6524, 768):
    raise ValueError('INPUT_SHAPE_MISMATCH')
ordinals = np.random.default_rng(42).permutation(len(matrix))[:2048].astype('<u4')
sample = np.asarray(matrix[ordinals])
with threadpool_limits(limits=2):
    result = fit_emeans_bounded_v1(sample, k=64, max_iter=60)
print(json.dumps({'schema':'atlas.wave35-emeans-cpu.v1', 'inputSha256':expected,
    'ordinalSha256':hashlib.sha256(ordinals.tobytes()).hexdigest(), 'rows':len(sample),
    'k':result['k'], 'converged':result['converged'], 'meanCosine':result['mean_cosine'],
    'trace':result['trace'], 'canonicalAuthority':False, 'trainingEligible':False,
    'writesPerformed':False}, indent=2))
