<!-- source: https://qdrant.tech/documentation/ops-monitoring/monitoring/ -->

# Monitoring & Telemetry

On Qdrant Cloud, you can watch a cluster in the Cloud Console, receive email alerts, and scrape metrics into your own monitoring system. Refer to [Monitoring Qdrant Cloud Clusters](https://qdrant.tech/documentation/cloud/cluster-monitoring/) for the Console views and alerts, and [Scrape Metrics with Prometheus and Grafana](https://qdrant.tech/documentation/cloud/cluster-monitoring-prometheus/) for a step-by-step setup. To send metrics to a tool you already run, such as Datadog or New Relic, refer to the [Observability integrations](https://qdrant.tech/documentation/observability/). This page describes the metrics and telemetry endpoints that Qdrant itself provides, on Qdrant Cloud and when self-hosting.

Qdrant exposes its metrics in [Prometheus](https://prometheus.io/docs/instrumenting/exposition_formats/#text-based-format)/[OpenMetrics](https://github.com/OpenObservability/OpenMetrics) format, so you can integrate them easily
with the compatible tools and monitor Qdrant with your own monitoring system. You can
use the `/metrics` endpoint and configure it as a scrape target.

Metrics endpoint: on Qdrant Cloud, the `/metrics` path of each [node endpoint](https://qdrant.tech/documentation/cloud/cluster-access/#node-specific-endpoints), called with a Database API key. When self-hosting, <http://localhost:6333/metrics>.

The integration with Qdrant is easy to
[configure](https://prometheus.io/docs/prometheus/latest/getting_started/#configure-prometheus-to-monitor-the-sample-targets)
with Prometheus and Grafana.

If you would rather have an agent handle this, the Set up monitoring prompt asks it to select the right configuration for your deployment type and recommend the alerts worth wiring up.

Agent Prompt
Set up monitoring

```
Help me set up monitoring for my Qdrant deployment. Read https://skills.qdrant.tech/qdrant-monitoring/setup/SKILL.md first, then ask me whether I am self-hosted, on Qdrant Cloud, or on Hybrid Cloud, since the scrape setup differs. Give me the Prometheus scrape config, the health probes worth wiring up, and the three or four alerts that would actually have caught a real incident. Tell me which metrics to ignore.
```

Uses the
[`qdrant-monitoring/setup`](https://skills.qdrant.tech/qdrant-monitoring/setup/SKILL.md)
agent skill.
[What are agent skills?](https://qdrant.tech/documentation/agentic-tools/skills/)

## Metrics

Qdrant exposes various metrics in Prometheus/OpenMetrics format, commonly used together with Grafana for monitoring.

Two endpoints are available:

* `/sys_metrics` (Qdrant Cloud only) for metrics about your cluster, like CPU, memory, disk utilisation, collection metrics and load balancer telemetry. For more information, see [Qdrant Cloud Monitoring](https://qdrant.tech/documentation/cloud/cluster-monitoring/).
* `/metrics` for metrics of a Qdrant node/peer, refer to [all metrics](#node-metrics-metrics).

Note that `/metrics` only reports metrics for the peer connected to. It is therefore important to scrape from each peer individually, even if a load balancer is involved.

### Node Metrics `/metrics`

Each Qdrant node will expose the following metrics.

Counters - such as the number of created snapshots - are reset when the node is restarted.

**Application Metrics**

| Name | Type | Meaning |
| --- | --- | --- |
| app\_info | gauge | Qdrant server name and version |
| app\_status\_recovery\_mode | gauge | If started in recovery mode |
| quota\_exceeded | gauge | If a configured resource quota is exceeded, per resource (v1.19+) [1](#fn:1) |

**Collection Metrics**

| Name | Type | Meaning |
| --- | --- | --- |
| collections\_total | gauge | Number of collections |
| collection\_points | gauge | Number of points, per collection (v1.16+) |
| collection\_vectors | gauge | Number of vectors, per collection and vector name (v1.16+) |
| collections\_vector\_total | gauge | Number of vectors in all collections |
| collection\_indexed\_only\_excluded\_points | gauge | Number of points excluded in [`indexed_only`](https://qdrant.tech/documentation/search/search/#search-api) search, per collection and vector name (v1.16+) |
| collection\_active\_replicas\_min | gauge | Minimum number of active replicas across all collections and shards (v1.16+) |
| collection\_active\_replicas\_max | gauge | Maximum number of active replicas across all collections and shards (v1.16+) |
| collection\_dead\_replicas | gauge | Number of non-active replicas across all collections and shards (v1.16+) |
| collection\_running\_optimizations | gauge | Number of running optimization tasks, per collection (v1.16+) |
| collection\_hardware\_metric\_cpu | counter | CPU measurements of a collection, per collection (v1.13+) [2](#fn:2) |
| collection\_hardware\_metric\_payload\_io\_read | counter | Payload IO read operations measurement, per collection (v1.13+) [2](#fn:2) |
| collection\_hardware\_metric\_payload\_io\_write | counter | Payload IO write operations measurement, per collection (v1.13+) [2](#fn:2) |
| collection\_hardware\_metric\_payload\_index\_io\_read | counter | Payload index read operations measurement, per collection (v1.13+) [2](#fn:2) |
| collection\_hardware\_metric\_payload\_index\_io\_write | counter | Payload index write operations measurement, per collection (v1.13+) [2](#fn:2) |
| collection\_hardware\_metric\_vector\_io\_read | counter | Vector IO read operations measurement, per collection (v1.13+) [2](#fn:2) |
| collection\_hardware\_metric\_vector\_io\_write | counter | Vector IO write operations measurement, per collection (v1.13+) [2](#fn:2) |

**Snapshot Metrics**

| Name | Type | Meaning |
| --- | --- | --- |
| snapshot\_creation\_running | gauge | Number of snapshots being created, per collection (v1.16+) |
| snapshot\_recovery\_running | gauge | Number of snapshots being recovered, per collection (v1.16+) |
| snapshot\_created\_total | counter | Number of created snapshots since start, per collection (v1.16+) |

**API Response Metrics**

| Name | Type | Meaning |
| --- | --- | --- |
| rest\_responses\_total | counter | Number of responses through REST API [3](#fn:3) |
| rest\_responses\_fail\_total | counter | Number of failed responses through REST API |
| rest\_responses\_avg\_duration\_seconds | gauge | Average response duration in REST API |
| rest\_responses\_min\_duration\_seconds | gauge | Minimum response duration in REST API |
| rest\_responses\_max\_duration\_seconds | gauge | Maximum response duration in REST API |
| rest\_responses\_duration\_seconds | histogram | Histogram of response durations in the REST API (v1.8+) |
| grpc\_responses\_total | counter | Number of responses through gRPC API [3](#fn:3) |
| grpc\_responses\_fail\_total | counter | Number of failed responses through REST API |
| grpc\_responses\_avg\_duration\_seconds | gauge | Average response duration in gRPC API |
| grpc\_responses\_min\_duration\_seconds | gauge | Minimum response duration in gRPC API |
| grpc\_responses\_max\_duration\_seconds | gauge | Maximum response duration in gRPC API |
| grpc\_responses\_duration\_seconds | histogram | Histogram of response durations in the gRPC API (v1.8+) |

The output does not include metrics for the collection info, listing, and snapshot endpoints.

**Process Metrics**

| Name | Type | Meaning |
| --- | --- | --- |
| memory\_active\_bytes | gauge | Total number of bytes in active pages allocated by the application ([ref](https://jemalloc.net/jemalloc.3.html#stats.active)) |
| memory\_allocated\_bytes | gauge | Total number of bytes allocated by the application ([ref](https://jemalloc.net/jemalloc.3.html#stats.allocated)) |
| memory\_metadata\_bytes | gauge | Total number of bytes dedicated to allocator metadata ([ref](https://jemalloc.net/jemalloc.3.html#stats.metadata)) |
| memory\_resident\_bytes | gauge | Maximum number of bytes in physically resident data pages mapped ([ref](https://jemalloc.net/jemalloc.3.html#stats.resident)) |
| memory\_retained\_bytes | gauge | Total number of bytes in virtual memory mappings ([ref](https://jemalloc.net/jemalloc.3.html#stats.retained)) |
| process\_threads | gauge | Number of used system threads (v1.16+) |
| process\_open\_mmaps | gauge | Number of open memory maps (v1.16+) |
| system\_max\_mmaps | gauge | System wide maximum number of open memory maps (v1.16+) |
| process\_open\_fds | gauge | Number of open file descriptors (v1.16+) |
| process\_max\_fds | gauge | Maximum number of open file descriptors (v1.16+) |
| process\_minor\_page\_faults\_total | counter | Number of minor page faults encountered by the process (v1.16+) |
| process\_major\_page\_faults\_total | counter | Number of major page faults encountered by the process (v1.16+) |

**Cluster Metrics (Consensus)**

Metrics reporting the current cluster consensus state of the node. Exposed only
when distributed mode is enabled.

| Name | Type | Meaning |
| --- | --- | --- |
| cluster\_enabled | gauge | If distributed mode is enabled [4](#fn:4) |
| cluster\_peers\_total | gauge | Number of cluster peers [4](#fn:4) |
| cluster\_term | counter | Raft consensus term [4](#fn:4) |
| cluster\_commit | counter | Raft consensus commit - last committed operation [4](#fn:4) |
| cluster\_pending\_operations\_total | gauge | Number of pending consensus operations [4](#fn:4) |
| cluster\_voter | gauge | If a consensus voter (`1`) or learner (`0`) [4](#fn:4) |

### Metrics Configuration

*Available as of v1.16.0.*

In self-hosted environments you have further configuration options for metrics.

By default, all Qdrant metrics have no application namespace prefix. You may set
a prefix with `service.metrics_prefix` in the
[configuration](https://qdrant.tech/documentation/ops-configuration/configuration/).

To achieve this you may use the following environment variable for example:

```
QDRANT__SERVICE__METRICS_PREFIX="qdrant_"

```

### Per-Collection API Metrics

*Available as of v1.18.0.*

By default, the API response metrics (`rest_responses_*`, `grpc_responses_*`) are global — they don’t distinguish between collections. To request per-collection breakdowns, add `?per_collection=true` to the `/metrics` endpoint:

```
curl http://localhost:6333/metrics?per_collection=true

```

Enabling per-collection mode replaces the global metrics entirely. The unlabeled `rest_responses_total` and `grpc_responses_total` are not returned when per-collection data is enabled. Instead, `rest_responses_total` carries four labels (`method`, `endpoint`, `status`, `collection`) and `grpc_responses_total` carries three (`endpoint`, `status`, `collection`):

```
rest_responses_total{method="POST",endpoint="/collections/{collection_name}/points/search",status="200",collection="my-collection"} 42
grpc_responses_total{endpoint="/qdrant.Points/Search",status="0",collection="my-collection"} 17

```

The `endpoint` label uses the route template, not the resolved path. The actual collection name is in the separate `collection` label.

Per-collection metrics increase the cardinality of the `/metrics` output. In deployments with many collections, ensure that your monitoring infrastructure can handle the additional label values.

## Telemetry Endpoint

Qdrant also provides a `/telemetry` endpoint, which provides information about the current state of the database, including the number of vectors, shards, and other useful information. You can find the full documentation for this endpoint in the [API reference](https://api.qdrant.tech/api-reference/service/telemetry).

As of v1.19.0, telemetry includes a top-level `quota` field. See [Monitoring Quotas](https://qdrant.tech/documentation/ops-configuration/quotas/#monitoring-quotas).

## Cluster-Wide Telemetry

The `/telemetry` endpoint reports from the point of view of the peer being queried. Qdrant also provides a `/cluster/telemetry` endpoint, which aggregates telemetry from all peers.

This includes less information than `/telemetry`, but provides information like shard transfer progress more reliably.
You can find the full documentation for this endpoint in the [API reference](https://api.qdrant.tech/api-reference/distributed/cluster-telemetry).

## Kubernetes Health Endpoints

*Available as of v1.5.0.*

Qdrant exposes three endpoints, namely
[`/healthz`](http://localhost:6333/healthz),
[`/livez`](http://localhost:6333/livez) and
[`/readyz`](http://localhost:6333/readyz), to indicate the current status of the
Qdrant server.

These currently provide the most basic status response, returning HTTP 200 if
Qdrant is started and ready to be used.

Regardless of whether an [API key](https://qdrant.tech/documentation/security/#authentication) is configured,
the endpoints are always accessible.

You can read more about Kubernetes health endpoints
[here](https://kubernetes.io/docs/reference/using-api/health-checks/).

---

1. Only reported for resources that have a quota configured. See [Monitoring Quotas](https://qdrant.tech/documentation/ops-configuration/quotas/#monitoring-quotas). [↩︎](#fnref:1)
2. Only reported if hardware metrics are enabled in the configuration. See `service.hardware_reporting` in the [configuration](https://qdrant.tech/documentation/ops-configuration/configuration/). [↩︎](#fnref:2) [↩︎](#fnref1:2) [↩︎](#fnref2:2) [↩︎](#fnref3:2) [↩︎](#fnref4:2) [↩︎](#fnref5:2) [↩︎](#fnref6:2)
3. When `/metrics?per_collection=true` is used, these metrics include a `collection` label. See [Per-Collection API Metrics](#per-collection-api-metrics). [↩︎](#fnref:3) [↩︎](#fnref1:3)
4. Only reported if distributed mode (cluster mode) is enabled. Enabled by default in all Qdrant Cloud environments. See `cluster.enabled` in the [configuration](https://qdrant.tech/documentation/ops-configuration/configuration/). [↩︎](#fnref:4) [↩︎](#fnref1:4) [↩︎](#fnref2:4) [↩︎](#fnref3:4) [↩︎](#fnref4:4) [↩︎](#fnref5:4)
