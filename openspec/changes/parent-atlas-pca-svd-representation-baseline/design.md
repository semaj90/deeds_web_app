# Design: Parent Atlas PCA/SVD Representation Baseline

## Objective & Scope Boundary

Build a real PCA/SVD linear projection baseline (`pca_128`, `dimension_method: 'LINEAR_PROJECTION'`) to test whether the trained autoencoder (`latent_64`/`128`/`256`) earns its complexity over linear methods using the existing `compare_representations()` harness.

- **In scope:** Fitting a versioned SVD/PCA basis via `cuml.decomposition.TruncatedSVD` (`wsl::atlas-rapids-cu13`) or CPU `numpy`/`scipy.linalg.svd`, backfilling `pca_128` following `backfill-latent-128-slice.mjs`, evaluating with `compare_representations()`, and archiving (not deleting) broken `scripts/atlas/pca-baseline-768-to-384.mjs`.
- **Non-goals:** Patching `SimplePCA._powerIteration` (it generates random orthonormal vectors via `Math.random()`, not principal components), adding a competing evaluation harness, or running on `loadMockVectors`.

## Canonical Owners

- Reusable comparison harness: `python/atlas_compute/representation_compare.py` (`compare_representations`, `RepresentationComparisonReceipt`).
- Reference backfill pattern: `scripts/atlas/backfill-latent-128-slice.mjs`.
- Registry slot: `dimension_method: 'LINEAR_PROJECTION'` (pending `atlas_representations` migration `0152`).

## Key Decisions & Alternatives

| Decision | Choice | Alternative Rejected |
|---|---|---|
| Linear solver | `cuml.TruncatedSVD` or CPU `numpy`/`scipy.linalg.svd` | Patching random-vector JS `SimplePCA` |
| Evaluation metric | Reuse `compare_representations()` (neighborhood-overlap@k, distance correlation) | Reconstruction MSE alone |
| Old script | Archive `pca-baseline-768-to-384.mjs` after replacement lands | Deleting or leaving broken script active |

## Constraints & Risks

- **Pre-existing defect:** `pca-baseline-768-to-384.mjs` does not compute real principal components.

## Verification

- Verify `RepresentationComparisonReceipt` compares `pca_128` against `latent_64`/`128`/`256` on the same frozen canonical semantic matrix.
- `openspec validate parent-atlas-pca-svd-representation-baseline --type change --strict --no-interactive`.
