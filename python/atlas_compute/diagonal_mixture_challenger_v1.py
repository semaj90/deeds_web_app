"""CPU diagonal-GMM routing challenger for a frozen PCA feature space."""
import hashlib

import numpy as np
from sklearn.mixture import GaussianMixture


def fit_diagonal_mixture_v1(train, *, clusters, seed=42, max_iter=100):
    x = np.asarray(train, dtype=np.float64)
    if (x.ndim != 2 or not 2 <= clusters <= min(len(x), 128) or not 1 <= max_iter <= 100
            or not np.isfinite(x).all()):
        raise ValueError("GMM_INPUT_INVALID")
    model = GaussianMixture(n_components=clusters, covariance_type="diag", reg_covar=1e-5,
                            random_state=seed, max_iter=max_iter, tol=1e-3, n_init=1)
    model.fit(x)
    return model


def evaluate_diagonal_mixture_v1(model, held):
    x = np.asarray(held, dtype=np.float64)
    if x.ndim != 2 or not len(x) or not np.isfinite(x).all():
        raise ValueError("GMM_HELD_INPUT_INVALID")
    responsibilities = model.predict_proba(x)
    return {"meanLogLikelihood": float(model.score(x)), "converged": bool(model.converged_),
            "iterations": int(model.n_iter_), "maxResponsibilityError": float(
                np.max(np.abs(responsibilities.sum(axis=1) - 1))),
            "basisSha256": hashlib.sha256(b"".join(np.asarray(a, dtype="<f8").tobytes()
                for a in (model.weights_, model.means_, model.covariances_))).hexdigest()}
