"""Bounded sparse lexical SVD challenger over a frozen ordinal vocabulary."""
import hashlib

import numpy as np
from scipy import sparse
from sklearn.decomposition import TruncatedSVD


def fit_lexical_svd_v1(csr, vocabulary, *, rank, seed=42):
    if not sparse.issparse(csr) or not 1 <= rank < min(csr.shape):
        raise ValueError("LEXICAL_SVD_RANK_INVALID")
    x = csr.astype(np.float64).tocsr()
    if (x.shape[1] != len(vocabulary) or len(set(vocabulary)) != len(vocabulary)
            or not np.isfinite(x.data).all() or np.any(x.data < 0)):
        raise ValueError("LEXICAL_SVD_VOCABULARY_INVALID")
    model = TruncatedSVD(n_components=rank, random_state=seed)
    documents = model.fit_transform(x)
    return {"model": model, "documents": documents, "vocabulary": tuple(vocabulary),
            "basisSha256": hashlib.sha256(model.components_.astype("<f8").tobytes()).hexdigest()}


def score_lexical_svd_v1(basis, query_tokens):
    vocabulary = basis["vocabulary"]
    lookup = {term: i for i, term in enumerate(vocabulary)}
    columns = [lookup[t] for t in query_tokens if t in lookup]
    q = sparse.csr_matrix((np.ones(len(columns)), (np.zeros(len(columns), dtype=int), columns)),
                          shape=(1, len(vocabulary)))
    model, documents = basis["model"], basis["documents"]
    query = model.transform(q)[0]
    norms = np.linalg.norm(documents, axis=1) * np.linalg.norm(query)
    scores = np.divide(documents @ query, norms, out=np.zeros(len(documents)), where=norms > 1e-12)
    return {"scores": scores, "queryAvailable": bool(np.linalg.norm(query) > 1e-12),
            "components": model.components_, "singularValues": model.singular_values_,
            "basisSha256": basis["basisSha256"],
            "canonicalAuthority": False}


def lexical_svd_projection_v1(csr, vocabulary, query_tokens, *, rank, seed=42):
    return score_lexical_svd_v1(fit_lexical_svd_v1(csr, vocabulary, rank=rank, seed=seed), query_tokens)
