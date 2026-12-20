"""Opt-in sparse CuPy diffusion challenger. Never acquires or changes a lease."""
from __future__ import annotations

import json
import subprocess
from pathlib import Path


def verify_lease(path, owner, worker, generation, gpu, max_bytes):
    # Reuse the existing lease descriptor validator, then bind this caller and device.
    module = Path(__file__).resolve().parents[2] / 'scripts/atlas/lib/eg2-reembed-batch-v1.mjs'
    script = """import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const [mod, file, owner] = process.argv.slice(1);
const {validateGpuLeaseV1} = await import(pathToFileURL(mod).href);
const descriptor = JSON.parse(readFileSync(file,'utf8').replace(/^\\uFEFF/,''));
console.log(JSON.stringify({...validateGpuLeaseV1(descriptor, {expectedOwner:owner}), budgetMiB:descriptor.minFreeMiB}));"""
    result = subprocess.run(['node', '--input-type=module', '-e', script, str(module), str(path), owner],
                            capture_output=True, text=True, timeout=20)
    if result.returncode:
        raise ValueError('GPU_LEASE_VALIDATION_FAILED')
    lease = json.loads(result.stdout)
    if (type(max_bytes) is not int or max_bytes <= 0 or not worker or not gpu or not generation or lease['workerInstanceId'] != worker
            or lease['generation'] != generation or lease['gpuIdentity'] != gpu):
        raise ValueError('GPU_LEASE_WORKER_BINDING_MISMATCH')
    lease['maxBytes'] = max_bytes
    return lease


def solve_gpu_checked(adjacency, labels, cpu_result, *, lease_config, max_error=1e-5):
    """Compare sparse GPU solve against the existing CPU oracle after lease checks.

    Caller must supply the operator-bound worker identity and current lease file.
    Descriptor checks do not independently establish live process ownership.
    """
    lease = verify_lease(**lease_config)
    import numpy as np
    from scipy import sparse
    import cupy as cp
    import cupyx.scipy.sparse as cs
    from cupyx.scipy.sparse.linalg import cg

    # Check the visible CUDA device UUID before allocating graph buffers.
    raw_uuid = cp.cuda.runtime.deviceGetUuid(0)
    import uuid
    device_uuid = 'GPU-' + str(uuid.UUID(bytes=bytes(raw_uuid)))
    if device_uuid.lower() != lease['gpuIdentity'].lower():
        raise ValueError('GPU_DEVICE_IDENTITY_MISMATCH')
    free, _ = cp.cuda.runtime.memGetInfo()
    # Conservative bound including CSR, labels, solver workspaces and headroom.
    needed = 8 * (8 * adjacency.nnz + adjacency.shape[0] * (16 + len(cpu_result['classes']) * 4))
    if needed > free or needed > lease['maxBytes']:
        raise ValueError('GPU_MEMORY_BUDGET_INSUFFICIENT')
    a = adjacency.astype(np.float64).tocsr()
    degree = np.asarray(a.sum(axis=1)).ravel()
    inv = np.zeros_like(degree)
    inv[degree > 0] = 1 / np.sqrt(degree[degree > 0])
    s = sparse.diags(inv) @ a @ sparse.diags(inv)
    alpha = 0.85
    system = cs.csr_matrix(sparse.eye(a.shape[0], format='csr') - alpha * s)
    classes = cpu_result['classes']
    rhs = cp.asarray((1 - alpha) * (np.asarray(labels)[:, None] == classes[None, :]))
    columns = []
    for j in range(len(classes)):
        x, info = cg(system, rhs[:, j].astype(cp.float64), rtol=1e-8, atol=0, maxiter=500)
        if info != 0:
            raise ValueError('GPU_SPECTRAL_SOLVER_NOT_CONVERGED')
        columns.append(x)
    scores = cp.maximum(cp.stack(columns, axis=1), 0)
    mass = scores.sum(axis=1)
    available = mass > 1e-8
    probabilities = cp.where(available[:, None], scores / cp.maximum(mass[:, None], 1e-30), 0)
    result = cp.asnumpy(probabilities)
    if not np.array_equal(cp.asnumpy(available), cpu_result['available']):
        raise ValueError('GPU_AVAILABILITY_PARITY_FAILED')
    error = float(np.max(np.abs(result - cpu_result['probabilities'])))
    if not np.isfinite(error) or error > max_error:
        raise ValueError('GPU_SPECTRAL_PARITY_FAILED')
    cp.cuda.get_current_stream().synchronize()
    if verify_lease(**lease_config) != lease:
        raise ValueError('GPU_LEASE_CHANGED_DURING_EXECUTION')
    return {'backend': 'CUPY_SPARSE_CG', 'maxAbsError': error, 'leaseId': lease['leaseId'],
            'generation': lease['generation'], 'workerInstanceId': lease['workerInstanceId'],
            'gpuIdentity': lease['gpuIdentity'], 'canonicalAuthority': False}
