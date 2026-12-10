# Go Retrieval Smoke

Status: PASS
Generated: 2026-12-09T19:59:35.708Z

- HTTP: READY http://127.0.0.1:8100/health (341ms)
- gRPC/TCP: READY 127.0.0.1:50053 (2ms)

## HTTP Health

```json
{
  "codebase_search": {
    "ready": false,
    "reason": "EMBEDDING_RECEIPT_POLICY_NOT_CONFIGURED",
    "representation": "semantic_768"
  },
  "dependencies": {
    "embedding_service": {
      "connected": true,
      "required": true
    },
    "postgres": {
      "connected": true,
      "required": true
    },
    "qdrant": {
      "connected": true,
      "required": true
    },
    "redis": {
      "connected": true,
      "required": false
    }
  },
  "direct_ollama_embedding_fallback": false,
  "eg2_search": {
    "collection": "codebase_chunks_eg2_768_turbo8",
    "model_id": "onnx-community/embeddinggemma2-fp32:epcontext/model_trt_ctx.onnx",
    "ready": true,
    "reason": "READY",
    "representation": "embeddinggemma2-trt-rtx-code-retrieval-doc-v1",
    "service_url": "http://host.docker.internal:18094"
  },
  "embeddingServiceUp": true,
  "pgvectorConnected": true,
  "qdrantConnected": true,
  "readiness_state": "READY_EG2",
  "redisConnected": true,
  "representations": {
    "embeddinggemma2-trt-rtx-code-retrieval-doc-v1": {
      "gpu_execution_proven": null,
      "lane": "EG2",
      "pg_reconciled_count": null,
      "production_ready": false,
      "projection_ready": null,
      "receipt_policy_ready": null,
      "transport_connected": true
    },
    "semantic_768": {
      "lane": "EG1",
      "ready": false,
      "reason": "EMBEDDING_RECEIPT_POLICY_NOT_CONFIGURED"
    }
  },
  "status": "healthy",
  "timestamp": 1796846375822
}
```
