<!-- source: https://qdrant.tech/documentation/ops-monitoring/memory-usage/ -->

# Monitor Collection Memory Usage

*Available as of v1.18.0.*

Qdrant lets you inspect a collection’s disk space, RAM, and OS page cache usage, summed up across the whole cluster and broken down by component. Use this to plan capacity, diagnose memory pressure, or understand which parts of a collection are resident in memory.

This information is available in the [Qdrant Web UI](https://qdrant.tech/documentation/web-ui/) and through the API.

## Web UI

Open the collection detail page and select the **Memory** tab. It shows the memory breakdown for the collection, updated on demand.

![](https://qdrant.tech/docs/memory-usage.png)

The Memory tab shows the breakdown of disk, RAM, and cached usage for each component of the collection.

## Understanding the Fields

The breakdown covers these components:

| Component | Description |
| --- | --- |
| **Total** | Aggregate across all components. |
| **Vectors** | Per dense and multi-dense vector: storage, index, and optionally quantization. |
| **Sparse Vectors** | Per sparse vector: storage and index. |
| **Payload** | Payload storage. |
| **Payload Index** | Per payload field index. |
| **ID Tracker** | Maps external point IDs to internal ones. |

Each component reports four values:

| Field | Description |
| --- | --- |
| **Disk** | Total file sizes on disk. |
| **RAM** | Non-evictable heap RAM: in-memory data structures not backed by memory-mapped files. |
| **Cached** | Evictable RAM: file pages currently resident in the OS page cache. |
| **Expected Cache** | The amount of data that should ideally be cached for best performance. Compare this against **Cached** to see how much of the working set is warm. |

These roughly map to the [memory tiers](https://qdrant.tech/documentation/ops-configuration/memory-tiers/) available per component:

* `pinned` components report their full size under **RAM**.
* `cached` components are pre-loaded and typically show up under **Cached**, though evicted pages fall back to **Disk** under memory pressure.
* `cold` components mainly show as **Disk**, since Qdrant doesn’t pre-load them, though pages can still appear under **Cached** once the OS warms them up from actual access.

## API

You can retrieve the same data via the `/memory` endpoint:

```
curl https://<cluster-endpoint>:6333/collections/{collection_name}/memory \
  -H "api-key: <your-database-api-key>"

```

The API key needs read access to the collection, so a read-only key is enough.

## Accuracy

The reported values are estimates. RAM usage is typically underestimated by 10–15% because memory allocated by third-party libraries and the allocator itself isn’t accounted for.

On non-Unix systems, **Cached** is always reported as `0`.
