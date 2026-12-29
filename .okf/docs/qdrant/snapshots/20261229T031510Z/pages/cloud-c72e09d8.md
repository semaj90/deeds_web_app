<!-- source: https://qdrant.tech/documentation/cloud/ -->

# About Qdrant Managed Cloud

Qdrant Managed Cloud runs Qdrant clusters for you on AWS, GCP, or Azure. You use the same APIs and client libraries as with open source Qdrant. The only differences are the cluster URL and a [Database API key](https://qdrant.tech/documentation/cloud/authentication/) on every request.

To create your first cluster, start with [Getting Started](https://qdrant.tech/documentation/cloud/getting-started/).

## Choose a Deployment Model

|  | Managed Cloud | Hybrid Cloud | Private Cloud |
| --- | --- | --- | --- |
| Where clusters run | Qdrant-owned infrastructure on AWS, GCP, or Azure | Your Kubernetes clusters, in any environment | Your Kubernetes clusters, in any environment |
| Who operates the database | Qdrant | Qdrant Cloud, through an Operator in your cluster | You, with the Qdrant Operator |
| Management | Cloud Console, [Cloud API](https://qdrant.tech/documentation/cloud-automation/cloud-api/), [CLI](https://qdrant.tech/documentation/cloud-automation/cloud-cli/), and [Terraform](https://qdrant.tech/documentation/cloud-automation/terraform/) | The same tools as Managed Cloud | Kubernetes resources, with no connection to Qdrant Cloud |
| Where your data lives | Qdrant-managed volumes, [encrypted at rest](https://qdrant.tech/documentation/cloud-security/) | Inside your network | Inside your network |
| Read more | This section | [Hybrid Cloud](https://qdrant.tech/documentation/hybrid-cloud/) | [Private Cloud](https://qdrant.tech/documentation/private-cloud/) |

For who is responsible for what in each model, see [Shared Responsibility](https://qdrant.tech/documentation/shared-responsibility/).

## Choose a Tier

|  | Free | Standard | Premium |
| --- | --- | --- | --- |
| Use it for | Prototypes and tests | Production workloads | Production workloads with enterprise requirements |
| Cluster | 1 node, 1 GB RAM, 4 GB disk | Dedicated, multi-node, scalable | Dedicated, multi-node, scalable |
| Uptime SLA | Not included | 99.5% | 99.9%, or 99.95% for multi-AZ |
| Support | Best effort | Business hours | 24/7 for Severity 1 and 2 issues |

See [Create a Cluster](https://qdrant.tech/documentation/cloud/create-cluster/) for the free tier limits and [Premium Tier](https://qdrant.tech/documentation/cloud-premium/) for the full comparison. Billing is usage-based on CPU, memory, and disk. See [Billing & Payments](https://qdrant.tech/documentation/cloud-pricing-payments/).

## What Each Cluster Includes

| Capability | What you get | Details |
| --- | --- | --- |
| High availability | Automatic failover on clusters with 3 or more nodes and replicated collections | [Create a Cluster](https://qdrant.tech/documentation/cloud/create-cluster/#creating-a-production-ready-cluster) |
| Scaling | Vertical and horizontal scaling, automatic shard rebalancing, and resharding | [Scale Clusters](https://qdrant.tech/documentation/cloud/cluster-scaling/) |
| Upgrades | Rolling, zero-downtime upgrades when collections have a replication factor of 2 or more | [Update Clusters](https://qdrant.tech/documentation/cloud/cluster-upgrades/) |
| Backups | Scheduled backups with retention, restored in place or into a new cluster | [Backup Clusters](https://qdrant.tech/documentation/cloud/backups/) |
| Monitoring | Metrics, logs, email alerts, and a Prometheus-compatible endpoint with a Grafana dashboard | [Monitor Clusters](https://qdrant.tech/documentation/cloud/cluster-monitoring/) |
| Access control | Database API keys with per-collection permissions, IP allowlists, and role-based access to the Console | [Authentication](https://qdrant.tech/documentation/cloud/authentication/), [Cloud RBAC](https://qdrant.tech/documentation/cloud-account-setup/rbac/) |
| Audit logging | A record of API calls on paid clusters | [Configure Clusters](https://qdrant.tech/documentation/cloud/configure-cluster/#audit-logging) |
| Inference | Embedding models hosted by Qdrant, or proxied to external providers | [Inference](https://qdrant.tech/documentation/cloud/inference/) |
| Encryption | Storage volumes encrypted at rest, with customer-managed keys on Premium | [Encryption at Rest](https://qdrant.tech/documentation/cloud/encryption/) |

## Cluster Lifecycle

1. [Create a cluster](https://qdrant.tech/documentation/cloud/create-cluster/) and verify it against the [production checklist](https://qdrant.tech/documentation/cloud/production-checklist/).
2. [Create a Database API key](https://qdrant.tech/documentation/cloud/authentication/) and [connect](https://qdrant.tech/documentation/cloud/cluster-access/).
3. [Configure the cluster](https://qdrant.tech/documentation/cloud/configure-cluster/) for your workload.
4. [Scale](https://qdrant.tech/documentation/cloud/cluster-scaling/), [monitor](https://qdrant.tech/documentation/cloud/cluster-monitoring/), and [update](https://qdrant.tech/documentation/cloud/cluster-upgrades/) it as it grows.
5. [Back it up](https://qdrant.tech/documentation/cloud/backups/) on a schedule.
