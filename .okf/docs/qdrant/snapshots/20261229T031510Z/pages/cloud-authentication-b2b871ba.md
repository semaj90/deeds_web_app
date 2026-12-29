<!-- source: https://qdrant.tech/documentation/cloud/authentication/ -->

# Database Authentication in Qdrant Managed Cloud

Qdrant Cloud uses three kinds of credentials. Each one protects a different surface:

| Credential | Protects | Created in | Sent as |
| --- | --- | --- | --- |
| Database API key | A cluster’s REST and gRPC APIs, plus its `/metrics` and `/sys_metrics` endpoints | **API Keys** on the Cluster Detail page | The `api-key` header, or `Authorization: Bearer <key>` |
| Cloud Management Key | The [Cloud API](https://qdrant.tech/documentation/cloud-automation/cloud-api/), the [`qcloud` CLI](https://qdrant.tech/documentation/cloud-automation/cloud-cli/), [Terraform](https://qdrant.tech/documentation/cloud-automation/terraform/), and the [Qdrant Cloud MCP server](https://qdrant.tech/documentation/qdrant-mcp/cloud/) | **Access Management** > **Cloud Management Keys** | `Authorization: apikey <key>` |
| Console sign-in | The Cloud Console | Email, Google, GitHub, or [SSO](https://qdrant.tech/documentation/cloud-account-setup/#enterprise-single-sign-on-sso) | A session. What a user can do is set by [Cloud RBAC](https://qdrant.tech/documentation/cloud-account-setup/rbac/) |

These credentials are independent: a key from one does not grant access to the others. SSO covers Console sign-in only.

This page covers Database API keys. Creating one needs the `write:api_keys` permission, and revoking one needs `delete:api_keys`. See the [permission reference](https://qdrant.tech/documentation/cloud-account-setup/permission-reference/#api-keys).

## Create Database API Keys

The API key is only shown once after creation. If you lose it, you will need to create a new one.

Cloud Console
qcloud CLI

![API Key](https://qdrant.tech/documentation/cloud/create-api-key.png)

1. Go to the [Cloud Dashboard](https://qdrant.to/cloud).
2. Go to the **API Keys** section of the **Cluster Detail Page**.
3. Click **Create**.
4. Choose a name and an optional expiration (in days, the default is 90 days) for your API key. An empty expiration will result in no expiration.
5. By default, tokens are given cluster-wide permissions, with a choice between manage/write permissions (default) or read-only.  
     
   To restrict a token to a subset of collections, you can select the Collections tab and choose from the collections available in your cluster.
6. Click **Create** and retrieve your API key.

![API Key](https://qdrant.tech/documentation/cloud/api-key.png)

1. Find the ID of the cluster.

   ```
   qcloud cluster list

   ```
2. Create a key with manage access. Without `--access-type`, the key gets manage access.

   ```
   qcloud cluster key create <CLUSTER_ID> --name my-key --expires 2027-06-30 --wait

   ```
3. Create a read-only key.

   ```
   qcloud cluster key create <CLUSTER_ID> --name read-key --access-type read-only --expires 2027-06-30 --wait

   ```

The `--expires` flag takes a date in `YYYY-MM-DD` format, and the key is valid until the end of that day (UTC). The `--wait` flag returns when the key is active on the cluster.

List the keys of a cluster with `qcloud cluster key list <CLUSTER_ID>`. The CLI creates keys with cluster-wide permissions. It does not create keys that are restricted to a subset of collections.

Database API keys with granular access control start with `eyJhb` and require cluster version **v1.11.0** or later. See the [Table of Access](https://qdrant.tech/documentation/security/#table-of-access) for the actions each permission level allows.

A new key can take a few seconds to become active. If the first request returns `403`, retry. Once a key passes its expiration, requests with it also return `403`.

## Authenticate With a Key

Include the key in every request, over REST or gRPC. Use the `api-key` header or the client’s API key parameter:

```
curl -X GET https://xyz-example.eu-central.aws.cloud.qdrant.io:6333 \
  --header 'api-key: your_api_key_here'

```

```
from qdrant_client import QdrantClient

client = QdrantClient(
    url="https://xyz-example.eu-central.aws.cloud.qdrant.io:6333",
    api_key="your_api_key_here",
)

```

```
import { QdrantClient } from "@qdrant/js-client-rest";

const client = new QdrantClient({
  url: "https://xyz-example.eu-central.aws.cloud.qdrant.io",
  port: 6333,
  apiKey: "your_api_key_here",
});

```

```
use qdrant_client::Qdrant;

let client = Qdrant::from_url("https://xyz-example.eu-central.aws.cloud.qdrant.io:6334")
    .api_key("your_api_key_here")
    .build()?;

```

```
import io.qdrant.client.QdrantClient;
import io.qdrant.client.QdrantGrpcClient;

QdrantClient client = new QdrantClient(
    QdrantGrpcClient.newBuilder("xyz-example.eu-central.aws.cloud.qdrant.io", 6334, true)
        .withApiKey("your_api_key_here")
        .build());

```

```
using Qdrant.Client;

var client = new QdrantClient(
    host: "xyz-example.eu-central.aws.cloud.qdrant.io",
    port: 6334,
    https: true,
    apiKey: "your_api_key_here");

```

```
import (
	"github.com/qdrant/go-client/qdrant"
)

client, err := qdrant.NewClient(&qdrant.Config{
	Host:   "xyz-example.eu-central.aws.cloud.qdrant.io",
	Port:   6334,
	APIKey: "your_api_key_here",
	UseTLS: true,
})

```

Alternatively, send the key as a Bearer token in the `Authorization` header:

```
curl -X GET https://xyz-example.eu-central.aws.cloud.qdrant.io:6333 \
  --header 'Authorization: Bearer your_token_here'

```

```
from qdrant_client import QdrantClient

client = QdrantClient(
    url="https://xyz-example.eu-central.aws.cloud.qdrant.io:6333",
    auth_token_provider=lambda: "your_token_here",
)

```

```
import { QdrantClient } from "@qdrant/js-client-rest";

const client = new QdrantClient({
  url: "https://xyz-example.eu-central.aws.cloud.qdrant.io",
  port: 6333,
  headers: {
    authorization: "Bearer your_token_here",
  },
});

```

```
use qdrant_client::Qdrant;

let client = Qdrant::from_url("https://xyz-example.eu-central.aws.cloud.qdrant.io:6334")
    .header("authorization", "Bearer your_token_here")
    .build()?;

```

```
import io.qdrant.client.QdrantClient;
import io.qdrant.client.QdrantGrpcClient;
import java.util.Map;

QdrantClient client = new QdrantClient(
    QdrantGrpcClient.newBuilder("xyz-example.eu-central.aws.cloud.qdrant.io", 6334, true)
        .withHeaders(Map.of("authorization", "Bearer your_token_here"))
        .build());

```

```
using Qdrant.Client;

var client = new QdrantClient(
    host: "xyz-example.eu-central.aws.cloud.qdrant.io",
    port: 6334,
    https: true,
    apiKey: null,
    grpcTimeout: default,
    loggerFactory: null,
    headers: new Dictionary<string, string>
    {
        { "authorization", "Bearer your_token_here" }
    });

```

```
import (
	"github.com/qdrant/go-client/qdrant"
)

client, err := qdrant.NewClient(&qdrant.Config{
	Host:   "xyz-example.eu-central.aws.cloud.qdrant.io",
	Port:   6334,
	UseTLS: true,
	Headers: map[string]string{
		"authorization": "Bearer your_token_here",
	},
})

```

A successful request to the cluster root returns the server title, version, and commit:

```
{"title":"qdrant - vector search engine","version":"<version>","commit":"<commit-hash>"}

```

For the endpoint format, ports, and node-specific endpoints, see [Connect to a Cluster](https://qdrant.tech/documentation/cloud/cluster-access/). If a request fails with `401` or `403`, see [Troubleshooting](https://qdrant.tech/documentation/common-errors/#unauthorized-and-forbidden-http-401-and-403).

## Rotate and Revoke Keys

Set an expiration on every key, and replace keys before they expire:

1. Create a new key with the same permissions.
2. Deploy the new key to your application.
3. Revoke the old key.

Use one key per application or environment, so that revoking one key interrupts only the application that uses it. Give each key the narrowest permission it needs: read-only for query-only services, and collection-restricted keys for tenants or teams.

To find and revoke a key:

Cloud Console
qcloud CLI

Revoke the key in the **API Keys** section of the Cluster Detail Page.

1. Find the ID of the cluster.

   ```
   qcloud cluster list

   ```
2. List the keys of the cluster to find the ID of the key.

   ```
   qcloud cluster key list <CLUSTER_ID>

   ```
3. Delete the key. The command asks for confirmation. Use the `--force` flag to skip it.

   ```
   qcloud cluster key delete <CLUSTER_ID> <KEY_ID>

   ```

### When a User Leaves

A Database API key or Cloud Management Key is **not** deleted or revoked when the user who created it is removed or deleted from the account. The key keeps working with whatever permissions it was granted.

Before or when you [remove a user from an account](https://qdrant.tech/documentation/cloud-account-setup/user-management/#removing-a-user-from-an-account):

Cloud Console
qcloud CLI

1. Revoke every Database API key that the user created, in the **API Keys** section of each cluster.
2. Revoke every Cloud Management Key that the user created, in **Access Management** > **Cloud Management Keys**.
3. Replace the revoked keys in the applications that used them.

The tables that `qcloud` prints do not show who created a key. The JSON output includes the creator’s email address as `createdByEmail`, so filter on it (needs `jq`).

1. List your clusters, to get their IDs.

   ```
   qcloud cluster list

   ```
2. Revoke every Database API key that the user created. For each cluster, find the keys that the user created.

   ```
   qcloud cluster key list <CLUSTER_ID> --json \
     | jq -r '.items[]? | select(.createdByEmail == "<USER_EMAIL>") | .id'

   ```
3. Delete each of those keys.

   ```
   qcloud cluster key delete <CLUSTER_ID> <KEY_ID>

   ```
4. Find the Cloud Management Keys that the user created.

   ```
   qcloud iam key list --json \
     | jq -r '.items[]? | select(.createdByEmail == "<USER_EMAIL>") | .id'

   ```
5. Delete each of those keys.

   ```
   qcloud iam key delete <KEY_ID>

   ```
6. Replace the revoked keys in the applications that used them.

## Admin Database API Keys

The previous iteration of Database API keys, called Admin Database API keys, do not have granular access control. Clusters created before January 27, 2025 will still see the option to create Admin Database API keys. Older Admin Database API keys will continue to work, but we do recommend switching to Database API keys with granular access control to take advantage of better security controls.

Enabling Database API keys with granular access control will trigger a restart of your cluster.

To enable Database API keys with granular access control, click **Enable** on the **API Keys** section of the Cluster detail page.

After enabling Database API keys with granular access control for a cluster, existing Admin Database API keys will continue to work, but you will not be able to create new Admin Database API Keys.
