<!-- source: https://qdrant.tech/documentation/ops-configuration/ -->

# Configuration

These pages cover the settings and runtime options available for customizing and administering a Qdrant deployment. On Qdrant Cloud, you configure a cluster in the Cloud Console. Self-hosted Qdrant is configured through configuration files or environment variables. Refer to [Configure Qdrant Cloud Clusters](https://qdrant.tech/documentation/cloud/configure-cluster/).

## Configuration

[Configuration](https://qdrant.tech/documentation/ops-configuration/configuration/) describes how to customize Qdrant’s behavior using config files and environment variables, covering storage paths, network interfaces, performance parameters, and feature flags.

## Resource Quotas

[Resource Quotas](https://qdrant.tech/documentation/ops-configuration/quotas/) explains how to cap node memory and disk usage across a cluster, what happens when a node reaches a limit, and how to find the node that is full.

## Administration

[Administration](https://qdrant.tech/documentation/ops-configuration/administration/) covers runtime administration tools that let you modify instance behavior without restarting, including recovery mode for resolving out-of-memory situations, low memory mode, and strict mode.

## Memory Tiers

[Memory Tiers](https://qdrant.tech/documentation/ops-configuration/memory-tiers/) explains how the `memory` parameter (`cold`, `cached`, `pinned`) controls RAM residency for vectors, indexes, quantized data, and payloads.

## Usage Statistics

[Usage Statistics](https://qdrant.tech/documentation/ops-configuration/usage-statistics/) explains what anonymized telemetry the open-source Qdrant image collects, why it’s collected, and how to opt out.

## Running with GPU

[Running with GPU](https://qdrant.tech/documentation/ops-configuration/running-with-gpu/) explains how GPUs speed up vector indexing and how to enable them on Managed Cloud, Private Cloud, and self-hosted deployments.
