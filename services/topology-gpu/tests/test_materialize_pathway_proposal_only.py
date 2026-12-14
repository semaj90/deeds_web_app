import asyncio
import sys
from pathlib import Path


SERVICE_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVICE_ROOT))

from app import health, materialize_pathway_endpoint  # noqa: E402
from schemas import MaterializePathwayRequest  # noqa: E402


def test_topology_health_does_not_claim_gpu_or_store_readiness():
    status = asyncio.run(health())

    assert status["executionOnly"] is True
    assert status["gpuExecutionProven"] is False
    assert status["qualification"] == "NOT_QUALIFIED"
    assert status["writesPerformed"] is False
    assert status["writes"] == {"postgres": False, "redis": False, "qdrant": False}


def test_materialize_pathway_returns_proposal_without_persistence():
    request = MaterializePathwayRequest(
        query="How does retrieval reach the reranker?",
        path_nodes=["retrieval", "reranker"],
        source_refs=["source:proposal-only"],
    )

    response = asyncio.run(materialize_pathway_endpoint(request))

    assert response.qualification == "PROPOSAL_ONLY"
    assert response.materialized is False
    assert response.persistence == {"postgres": False, "redis": False, "qdrant": False}
    assert response.pathway.path_nodes == ["retrieval", "reranker"]
