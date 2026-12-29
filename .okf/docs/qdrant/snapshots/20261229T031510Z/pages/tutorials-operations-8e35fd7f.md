<!-- source: https://qdrant.tech/documentation/tutorials-operations/ -->

# Operations & Scale Tutorials

| Tutorial | What You Build | Stack |
| --- | --- | --- |
| [Secure Self-Hosted Qdrant](https://qdrant.tech/documentation/tutorials-operations/secure-qdrant/) | Harden a self-hosted Qdrant deployment with TLS, an Admin API key, a Read-Only key, and Granular Access Control. | Docker |
| [Backups and Snapshots](https://qdrant.tech/documentation/tutorials-operations/create-snapshot/) | Back up and restore Qdrant collections with snapshots across single-node and distributed multi-node clusters. | Python |
| [Embedding Model Migration](https://qdrant.tech/documentation/tutorials-operations/embedding-model-migration/) | Migrate a Qdrant collection to a new embedding model with zero downtime using a blue-green dual-collection strategy. | Python, TypeScript, Rust, Java, C#, Go |
| [Blue-Green Deployment](https://qdrant.tech/documentation/tutorials-operations/blue-green-deployment/) | Deploy changes to Qdrant with zero production risk using a blue-green cluster strategy: build and test on a new cluster, then switch traffic over. | Python |
| [Incremental Updates](https://qdrant.tech/documentation/tutorials-operations/incremental-embedding-updates/) | Sync embeddings with raw text data that changes over time. | Python, TypeScript, Rust, Java, C#, Go |
| [Fast Search During Bulk Loads](https://qdrant.tech/documentation/tutorials-operations/prevent-unoptimized-usage/) | Defer visibility of unindexed points to stop bulk uploads from slowing down search. | Python |
| [Time-Based Sharding](https://qdrant.tech/documentation/tutorials-operations/time-based-sharding/) | Implement time-based sharding in Qdrant to route fast-moving data by timestamp and prune old shards without expensive re-indexing. | Python |
| [Migrate from Chroma](https://qdrant.tech/documentation/tutorials-operations/chroma-hybrid-retrieval-migration/) | Move a Chroma Cloud hybrid retrieval application to Qdrant Cloud: copy dense and sparse vectors, replace Chroma's embedding functions, and translate the fused query. | Python |
| [Large-Scale Search](https://qdrant.tech/documentation/tutorials-operations/large-scale-search/) | Index and search hundreds of millions of vectors in Qdrant cost-efficiently with minimal hardware and tuned configuration. | Python |
| [Secure Hybrid Cloud](https://qdrant.tech/documentation/tutorials-operations/secure-and-expose-hybrid-cloud/) | Authentication and TLS management for Qdrant Hybrid Cloud clusters | Kubernetes, Qdrant Hybrid Cloud |
| [GPU HNSW Indexing](https://qdrant.tech/documentation/tutorials-operations/gpu-accelerated-hnsw-indexing/) | Speed up HNSW index builds with GPU acceleration on Qdrant Cloud, and measure the effect on indexing time, query latency, and cost. | Python, Qdrant Cloud |
| [Scrape Metrics with Prometheus and Grafana](https://qdrant.tech/documentation/cloud/cluster-monitoring-prometheus/) | Scrape Qdrant Managed Cloud metrics with Prometheus and visualize them in Grafana, running in your own Kubernetes environment. |  |
| [Monitoring with Grafana and Prometheus](https://qdrant.tech/documentation/ops-monitoring/hybrid-cloud-prometheus/) | Monitor Qdrant Hybrid Cloud and Private Cloud deployments by deploying Prometheus and Grafana into your Kubernetes cluster. | Prometheus, Grafana, Kubernetes |
| [Monitoring with Datadog](https://qdrant.tech/documentation/ops-monitoring/hybrid-cloud-datadog/) | Monitor Qdrant Hybrid Cloud and Private Cloud deployments by setting up the Datadog Operator and Agent in your Kubernetes cluster. | Datadog, Kubernetes |
| [Hybrid Cloud Scaling](https://qdrant.tech/documentation/tutorials-operations/scaling-and-monitoring-pods/) | Scale CPU, memory, and disk for Qdrant Hybrid Cloud clusters and monitor pod resource usage. | Kubernetes, Qdrant Hybrid Cloud |
| [Kafka Streaming](https://qdrant.tech/documentation/tutorials-operations/data-streaming-kafka-qdrant/) | Stream real-time data into Qdrant with Apache Kafka and Confluent for change-data-capture pipelines powering semantic search and RAG. | Kafka |
