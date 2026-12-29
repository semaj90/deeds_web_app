<!-- source: https://qdrant.tech/documentation/security/ -->

# Security & Access Control

Securing a Qdrant deployment means controlling who can access your data, encrypting traffic, and keeping an audit trail for compliance. To secure your deployments, Qdrant supports [API key authentication](#authentication) (including [read-only API keys](#read-only-api-key) for query-only consumers and [granular access API keys](#granular-access-api-keys) with per-collection read/write scoping), [network binding](#network-bind), [TLS](#tls) for encrypted connections, and [audit logging](#audit-logging) for compliance. On Qdrant Cloud, these features are enabled by default. On self-hosted open source deployments, they must be explicitly configured before going to production.

> For a hands-on tutorial on securing a self-hosted Qdrant instance, see [Secure a Self-Hosted Qdrant Instance](https://qdrant.tech/documentation/tutorials-operations/secure-qdrant/).

## Secure Your Instance

Self-hosted open source deployments are **not** secure by default and are **not** production-ready. Qdrant Cloud deployments are always secure and production-ready.

By default, all self-deployed Qdrant instances are not secure. They are open to
all network interfaces and do not have any kind of authentication configured. They
may be open to everybody on the internet without any restrictions. You must
therefore take security measures to make your instance production-ready.
Please read this section carefully for instructions on how to secure
your instance.

Qdrant Cloud deployments are always secure by default. Refer to
[Authentication](https://qdrant.tech/documentation/cloud/authentication/) and [Client IP
Restrictions](https://qdrant.tech/documentation/cloud/configure-cluster/#client-ip-restrictions).

To properly secure your own instance, we strongly recommend taking the following steps:

1. [Authentication](#authentication): Set up an API key to prevent unauthorized access.
2. [Audit Logging](#audit-logging): Record all API operations to a log file for compliance and forensics.
3. [Network Bind](#network-bind): Bind to a specific network interface or IP address.  
   When developing locally, bind to `127.0.0.1` to prevent all external access.
   When deploying to production, bind to a private network interface or IP.
4. [TLS](#tls): Encrypt traffic everywhere using TLS.

## Authentication

By default, an open source Qdrant deployment accepts requests from anyone who can reach it. To secure your instance, enable API key authentication. On Qdrant Cloud, API key authentication is enabled by default.

Qdrant supports three types of API key:

* **[Admin API Key](#admin-api-key)**: Grants full access to all operations and collections.
* **[Read-Only API Key](#read-only-api-key)**: Grants read-only access to all operations and collections. This key can be used for services or users that only need to query data.
* **[Granular Access API Keys](#granular-access-api-keys)**: For more granular access control, you can use API keys that specify read or write permissions on individual collections.

### Authenticate with an API Key

To authenticate with an API key, whether it’s an admin key, read-only key, or granular access token, provide it in the `api-key` request header:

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

Alternatively, use the `Authorization: Bearer` header:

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

### Admin API Key

*Available as of v1.2.0.*

The admin API key is the primary key that grants full access to all operations and collections. It is configured with the `api_key` setting in the configuration file.

```
service:
  # Set an api-key.
  # If set, all requests must include a header with the api-key.
  # example header: `api-key: <API-KEY>`
  #
  # If you enable this you should also enable TLS.
  # (Either above or via an external service like nginx.)
  # Sending an api-key over an unencrypted channel is insecure.
  api_key: your_secret_api_key_here

```

Or alternatively, you can use the `QDRANT__SERVICE__API_KEY` environment variable:

```
docker run -p 6333:6333 \
    -e QDRANT__SERVICE__API_KEY=your_secret_api_key_here \
    qdrant/qdrant

```

[TLS](#tls) must be used to prevent leaking the API key over an unencrypted connection.

For using API key based authentication on Qdrant Cloud, see the Cloud
[Authentication](https://qdrant.tech/documentation/cloud/authentication/)
section.

Internal gRPC uses port 6335 by default if running in distributed mode. As of v1.20.0, the internal API requires an API key by default, but only when you configure an API key. Without an API key, internal communication channels are **not** protected. In versions before v1.20.0, they are not protected by an API key nor bearer tokens by default. You must ensure that this port is not publicly reachable and can only be used for node communication. For details, see [Enforce Authentication on Internal Communication](#enforce-authentication-on-internal-communication).

#### Rotate an Admin API Key

*Available as of v1.17.0.*

In a distributed deployment, you can rotate an admin API key without downtime. Use the `alt_api_key` setting to temporarily configure a second API key that acts identically to the primary `api_key`, allowing both the old and new API keys to be active at the same time.

```
service:
  api_key: your_current_api_key_here
  alt_api_key: your_new_api_key_here

```

To rotate an API key without downtime:

1. Configure each peer with the new key set as `alt_api_key`. Restart only one peer at a time to avoid downtime (rolling restart). During the rotation window, requests authenticated with either key are accepted.
2. Switch clients to the new key.
3. Perform another rolling restart of the peers, promoting the new key to `api_key` and removing `alt_api_key`.

JWT tokens are tied to the key they were signed with and are **not** automatically migrated. They must be re-created after switching to the new key. If you sign JWTs with a separate [`jwt_secret`](#sign-jwts-with-a-separate-secret), rotating the API key doesn't affect them.When [internal authentication](#enforce-authentication-on-internal-communication) is enforced, which is the default as of v1.20.0, every peer must accept the key its peers send. Configure both keys on every peer before you promote the new key. Keep the old key as `alt_api_key` until every peer uses the new key. Otherwise, peers can't reach each other during the rotation.

#### Enforce Authentication on Internal Communication

*Available as of v1.18.0.*

*Enabled by default as of v1.20.0.*

In a distributed deployment, peers talk to each other over the internal gRPC API (port 6335 by default). Every peer attaches its admin `api_key` to outgoing internal requests. As of v1.19.2, if `api_key` is unset, peers send `alt_api_key` instead, so a configuration with only an `alt_api_key` works.

As of v1.20.0, the receiving peer checks the key by default, because the `enforce_internal_auth` setting is `true`. The internal gRPC API rejects requests that do not carry a valid `api_key` or `alt_api_key`. As of v1.19.2, it accepts only these two read-write keys. It rejects the [read-only API key](#read-only-api-key) and all JWTs, including JWTs with manage access.

If you don’t configure an API key, Qdrant installs no authentication layer and the setting has no effect. Single-node deployments have no internal API, so they are not affected.

To opt out of enforcement, set `enforce_internal_auth` to `false`:

```
service:
  api_key: your_secret_api_key_here
  enforce_internal_auth: false

```

Or with the environment variable:

```
export QDRANT__SERVICE__ENFORCE_INTERNAL_AUTH=false

```

Every peer must accept the key its peers send. Set the same `api_key` on every peer. Requests to a peer fail if the sending peer has no `api_key` or `alt_api_key` configured, or uses a different one. Rolling upgrades from v1.19.2 are safe, because peers have attached their key to internal requests since v1.18.0. Refer to the following list for the exceptions.

**Upgrading to v1.20.0 can break these setups:**

* **A cluster with only `read_only_api_key` set.** The internal API accepts only read-write keys, so peers have no key to authenticate with and lose peer-to-peer communication. Qdrant logs a warning at startup, but doesn’t fail. To fix this, set `api_key`, or set `enforce_internal_auth` to `false`.
* **A cluster with only `alt_api_key` set, upgrading from v1.19.0 or v1.19.1.** Those versions don’t forward `alt_api_key` on internal requests, so v1.20.0 peers reject them. Upgrade to v1.19.2 first, and then to v1.20.0.
* **External tools that call the internal port.** Any tool that calls port 6335 must send the `api-key` header.
Enforcing authentication does not replace network isolation for the internal port. Keep port 6335 unreachable from outside the cluster, and enable [TLS for internal communication](#tls) so the API key is not sent in plain text between peers.

### Read-Only API Key

*Available as of v1.7.0.*

Qdrant also supports a read-only API key.
This key can be used to access read-only operations on the instance.

```
service:
  read_only_api_key: your_secret_read_only_api_key_here

```

Or with the environment variable:

```
export QDRANT__SERVICE__READ_ONLY_API_KEY=your_secret_read_only_api_key_here

```

Admin and read-only API keys can be used simultaneously.

### Granular Access API Keys

*Available as of v1.9.0.*

Granular access API keys let you assign read or write permissions on individual collections, enabling [Role-based access control (RBAC)](https://en.wikipedia.org/wiki/Role-based_access_control). They’re built on the [JSON Web Tokens (JWT)](https://jwt.io/) standard.

On Qdrant Cloud, granular access API key authentication is enabled by default. To enable granular access API key authentication on open source Qdrant instances, specify an `api-key` and enable the `jwt_rbac` feature in the configuration:

```
service:
  api_key: you_secret_api_key_here
  jwt_rbac: true

```

Or with environment variables:

```
export QDRANT__SERVICE__API_KEY=your_secret_api_key_here
export QDRANT__SERVICE__JWT_RBAC=true

```

The `api_key` you set in the configuration will be used to encode and decode the JWTs, so –needless to say– keep it secure. If your `api_key` changes, all existing tokens will be invalid.

As of 1.21.0, two options harden JWT authentication: `jwt_require_access_claim` rejects tokens without an `access` claim, and `jwt_secret` signs tokens with a secret that is separate from the API key. Refer to [JWT Configuration](#jwt-configuration) and [Sign JWTs with a Separate Secret](#sign-jwts-with-a-separate-secret).

#### Generating JSON Web Tokens

JWTs can be generated with the admin API key, or with the [`jwt_secret`](#sign-jwts-with-a-separate-secret) if you set one. You can use any of the existing libraries and tools to generate tokens. You can also use the Qdrant Web UI to generate JWTs by selecting **Access Tokens**, unless you set `jwt_secret`.

* **JWT Header** - Qdrant uses the `HS256` algorithm to decode the tokens.

  ```
  {
    "alg": "HS256",
    "typ": "JWT"
  }

  ```
* **JWT Payload** - You can include any combination of the [available parameters](#jwt-configuration) in the payload.

  ```
  {
    "exp": 1640995200, // Expiration time
    "value_exists": ..., // Validate this token by looking for a point with a payload value
    "access": "r", // Define the access level.
  }

  ```

**Signing the token** - To confirm that the generated token is valid, it needs to be signed with the `api_key` set in the configuration, or with the `jwt_secret` if you set one.
This means that someone who knows the admin API key can authorize the new token for use with the Qdrant instance.
Qdrant can validate the signature because it knows the admin API key and can decode the token.

The process of token generation can be done on the client side offline and doesn’t require any communication with the Qdrant instance.

Here is an example of libraries that can be used to generate JWT tokens:

* Python: [PyJWT](https://pyjwt.readthedocs.io/en/stable/)
* JavaScript: [jsonwebtoken](https://www.npmjs.com/package/jsonwebtoken)
* Rust: [jsonwebtoken](https://crates.io/crates/jsonwebtoken)
* CLI: [jwt-cli](https://github.com/mike-engel/jwt-cli)

Here is an example using `jwt-cli`:

```
jwt encode --payload '{
  "access": "r",
  "exp": 1766055305
}' --secret 'your-api-key'

```

If you set a `jwt_secret`, use it as the `--secret`.

#### Sign JWTs with a Separate Secret

*Available as of v1.21.0.*

By default, Qdrant signs and verifies JWTs with the `api_key`. Anyone who holds a token can try to guess that key offline, the key also gives access to the internal (peer-to-peer) API, and rotating it invalidates every JWT.

To give JWTs their own secret, set `jwt_secret`:

```
service:
  api_key: your_secret_api_key_here
  jwt_rbac: true
  jwt_secret: your_secret_jwt_signing_key_here

```

Or with an environment variable:

```
export QDRANT__SERVICE__JWT_SECRET=your_secret_jwt_signing_key_here

```

If you set neither `jwt_secret` nor `alt_jwt_secret`, nothing changes, and Qdrant keeps verifying JWTs with the `api_key` or the `alt_api_key`. If you set either of them:

* Qdrant no longer accepts tokens signed with the `api_key` or the `alt_api_key`.
* The Qdrant Web UI hides its token generator, because it signs tokens with the API key. Qdrant sets `hide_jwt_dashboard` to `true`.
* An empty value counts as unset, and Qdrant logs a warning.
* Qdrant logs a warning at startup if a secret is shorter than the recommended length, and names the setting.

To rotate the secret without downtime, use the `alt_jwt_secret` setting, or the `QDRANT__SERVICE__ALT_JWT_SECRET` environment variable:

1. Set the new secret as `alt_jwt_secret` on every peer. Restart one peer at a time (rolling restart). Qdrant accepts tokens signed with either secret.
2. Switch clients to tokens signed with the new secret.
3. Swap the two secrets with another rolling restart, so the new secret becomes the `jwt_secret`, and remove the old one when nothing uses it anymore.

To migrate from tokens signed with the API key, set the new secret as `jwt_secret`, and set the API key that signed the existing tokens as `alt_jwt_secret`. The existing tokens stay valid until you remove `alt_jwt_secret`.

#### JWT Configuration

These are the available options, or **claims** in the JWT lingo. You can use them in the JWT payload to define its functionality.

* **`exp`** - The expiration time of the token. This is a Unix timestamp in seconds. The token will be invalid after this time. The check for this claim includes a 30-second leeway to account for clock skew.

  ```
  {
    "exp": 1640995200, // Expiration time
  }

  ```
* **`value_exists`** - This is a claim that can be used to validate the token against the data stored in a collection. The structure of this claim is as follows:

  ```
  {
    "value_exists": {
      "collection": "my_validation_collection",
      "matches": [
        { "key": "my_key", "value": "value_that_must_exist" }
      ],
    },
  }

  ```

  If this claim is present, Qdrant will check if there is a point in the collection with the specified key-values. If such a point exists, the token is valid.

  This claim is especially useful if you want to have an ability to revoke tokens without changing the `api_key`.
  Consider a case where you have a collection of users, and you want to revoke access to a specific user.

  ```
  {
    "value_exists": {
      "collection": "users",
      "matches": [
        { "key": "user_id", "value": "andrey" },
        { "key": "role", "value": "manager" }
      ],
    },
  }

  ```

  You can create a token with this claim, and when you want to revoke access, you can change the `role` of the user to something else, and the token will become invalid.
* **`access`** - This claim defines the [access level](#table-of-access) of the token. If this claim is present, Qdrant will check if the token has the required access level to perform the operation. If this claim is **not** present, **manage** access is assumed.

  It can provide global access with `r` for read-only, or `m` for manage. For example:

  ```
  {
    "access": "r"
  }

  ```

  It can also be specific to one or more collections. The `access` level for each collection is `r` for read-only, or `rw` for read-write, like this:

  ```
  {
    "access": [
      {
        "collection": "my_collection",
        "access": "rw"
      }
    ]
  }

  ```

  As of 1.21.0, you can set `service.jwt_require_access_claim` to `true`, or the `QDRANT__SERVICE__JWT_REQUIRE_ACCESS_CLAIM` environment variable, to reject tokens without this claim with a 401 error instead. We recommend it as hardening, because a token with a misspelled claim name would otherwise act as an admin token. Claim names are case sensitive, so a claim such as `Access` counts as missing. A token with `"access": null` is rejected either way.

  ```
  service:
    jwt_require_access_claim: true

  ```

  While the option is off, Qdrant logs a warning, at most once every 10 minutes, when it accepts a token that has no `access` claim.

### Table of Access

Check out this table to see which actions are allowed or denied based on the access level.

This is also applicable to using api keys instead of tokens. In that case, `api_key` maps to **manage**, while `read_only_api_key` maps to **read-only**.

**Symbols:** ✅ Allowed | ❌ Denied | 🟡 Allowed, but filtered

| Action | manage | read-only | collection read-write | collection read-only |
| --- | --- | --- | --- | --- |
| list collections | ✅ | ✅ | 🟡 | 🟡 |
| get collection info | ✅ | ✅ | ✅ | ✅ |
| create collection | ✅ | ❌ | ❌ | ❌ |
| delete collection | ✅ | ❌ | ❌ | ❌ |
| update collection params | ✅ | ❌ | ❌ | ❌ |
| get collection cluster info | ✅ | ✅ | ✅ | ✅ |
| collection exists | ✅ | ✅ | ✅ | ✅ |
| update collection cluster setup | ✅ | ❌ | ❌ | ❌ |
| update aliases | ✅ | ❌ | ❌ | ❌ |
| list collection aliases | ✅ | ✅ | 🟡 | 🟡 |
| list aliases | ✅ | ✅ | 🟡 | 🟡 |
| create shard key | ✅ | ❌ | ❌ | ❌ |
| delete shard key | ✅ | ❌ | ❌ | ❌ |
| create payload index | ✅ | ❌ | ✅ | ❌ |
| delete payload index | ✅ | ❌ | ✅ | ❌ |
| list collection snapshots | ✅ | ✅ | ✅ | ✅ |
| create collection snapshot | ✅ | ❌ | ✅ | ❌ |
| delete collection snapshot | ✅ | ❌ | ✅ | ❌ |
| download collection snapshot | ✅ | ✅ | ✅ | ✅ |
| upload collection snapshot | ✅ | ❌ | ❌ | ❌ |
| recover collection snapshot | ✅ | ❌ | ❌ | ❌ |
| list shard snapshots | ✅ | ✅ | ✅ | ✅ |
| create shard snapshot | ✅ | ❌ | ✅ | ❌ |
| delete shard snapshot | ✅ | ❌ | ✅ | ❌ |
| download shard snapshot | ✅ | ✅ | ✅ | ✅ |
| upload shard snapshot | ✅ | ❌ | ❌ | ❌ |
| recover shard snapshot | ✅ | ❌ | ❌ | ❌ |
| list full snapshots | ✅ | ✅ | ❌ | ❌ |
| create full snapshot | ✅ | ❌ | ❌ | ❌ |
| delete full snapshot | ✅ | ❌ | ❌ | ❌ |
| download full snapshot | ✅ | ✅ | ❌ | ❌ |
| get cluster info | ✅ | ✅ | ❌ | ❌ |
| recover raft state | ✅ | ❌ | ❌ | ❌ |
| delete peer | ✅ | ❌ | ❌ | ❌ |
| get quotas | ✅ | ✅ | ❌ | ❌ |
| set quotas | ✅ | ❌ | ❌ | ❌ |
| get point | ✅ | ✅ | ✅ | ✅ |
| get points | ✅ | ✅ | ✅ | ✅ |
| upsert points | ✅ | ❌ | ✅ | ❌ |
| update points batch | ✅ | ❌ | ✅ | ❌ |
| delete points | ✅ | ❌ | ✅ | ❌ |
| update vectors | ✅ | ❌ | ✅ | ❌ |
| delete vectors | ✅ | ❌ | ✅ | ❌ |
| set payload | ✅ | ❌ | ✅ | ❌ |
| overwrite payload | ✅ | ❌ | ✅ | ❌ |
| delete payload | ✅ | ❌ | ✅ | ❌ |
| clear payload | ✅ | ❌ | ✅ | ❌ |
| scroll points | ✅ | ✅ | ✅ | ✅ |
| query points | ✅ | ✅ | ✅ | ✅ |
| search points | ✅ | ✅ | ✅ | ✅ |
| search groups | ✅ | ✅ | ✅ | ✅ |
| recommend points | ✅ | ✅ | ✅ | ✅ |
| recommend groups | ✅ | ✅ | ✅ | ✅ |
| discover points | ✅ | ✅ | ✅ | ✅ |
| count points | ✅ | ✅ | ✅ | ✅ |
| version | ✅ | ✅ | ✅ | ✅ |
| readyz, healthz, livez | ✅ | ✅ | ✅ | ✅ |
| telemetry | ✅ | ✅ | ❌ | ❌ |
| metrics | ✅ | ✅ | ❌ | ❌ |

## Audit Logging

*Available as of v1.17.0.*

Audit logging records all API operations that require authentication or authorization, and writes them in JSON format, by default to log files.

Audit logging is not enabled by default. To enable it, use the following configuration options:

```
audit:
  enabled: false
  dir: ./storage/audit
  rotation: daily
  max_log_files: 7
  # Only enable when Qdrant is behind a trusted reverse proxy or load balancer.
  # When true, the client IP is taken from the X-Forwarded-For header instead of
  # the TCP connection. Enabling this on a publicly reachable instance allows
  # clients to spoof their IP address in audit logs.
  trust_forwarded_headers: false
  # Where to write audit log entries: file, stdout, stderr, file_and_stdout, or file_and_stderr
  output: file

```

By default, audit logs are rotated daily, and the seven most recent log files are kept. To configure hourly rotation, set `rotation` to `hourly`. When the number of log files exceeds `max_log_files`, the oldest log file is deleted.

When Qdrant writes audit logs to files, they are verbose and can grow in size rapidly. Ensure that you have sufficient disk space.

### Audit Log Output

*Available as of v1.20.0.*

The `output` setting controls where Qdrant writes audit log entries:

| Value | Behavior |
| --- | --- |
| `file` (default) | Writes rolling log files in `dir`. |
| `stdout` or `stderr` | Writes only to that stream. Qdrant writes nothing to `dir` and doesn’t create the directory. |
| `file_and_stdout` or `file_and_stderr` | Writes to both the log files and the stream. |

Writing to `stdout` or `stderr` is useful when you collect logs from a container’s output instead of a mounted directory.

`output` is a single value, so you can also set it with an environment variable.

The `rotation` and `max_log_files` settings apply only when Qdrant writes to files.

Qdrant adds `"kind": "audit"` to every audit log line. Use this field to identify audit entries when they share a stream with regular logs. The field appears only in the written logs., not in entries returned by the [`/audit/logs` API](#query-audit-logs). Older log files without this field remain readable.

### Tracing IDs

*Available as of v1.18.0.*

You can attach a tracing ID to individual requests. When audit logging is enabled, Qdrant includes the tracing ID in the audit log entry, enabling the correlation of client-side operations with their corresponding log entries.

Qdrant reads the tracing ID from the first matching header in the following order: `x-request-id`, `x-tracing-id`, `traceparent`. Tracing IDs longer than 256 characters are truncated.

```
curl -X GET http://localhost:6333/collections \
    --header 'api-key: your_api_key_here' \
    --header 'x-request-id: my-trace-id'

```

```
from qdrant_client import QdrantClient
from qdrant_client.context_headers import headers

with headers({"x-request-id": "my-trace-id"}):
    client.get_collections()

```

```
import { QdrantClient, withHeaders } from "@qdrant/js-client-rest";

const result = await withHeaders({ "x-request-id": "my-trace-id" }, () =>
    client.getCollections()
);

```

```
use qdrant_client::Qdrant;

client
    .with_header("x-request-id", "my-trace-id")
    .list_collections()
    .await?;

```

```
import io.qdrant.client.QdrantClient;
import io.qdrant.client.QdrantGrpcClient;
import io.qdrant.client.RequestHeaders;
import io.grpc.Context;

Context ctx = RequestHeaders.withHeader(Context.current(), "x-request-id", "my-trace-id");
ctx.run(() -> client.listCollectionsAsync());

```

```
using Qdrant.Client;

using (RequestHeaders.Use("x-request-id", "my-trace-id"))
    await client.ListCollectionsAsync();

```

```
import (
	"context"

	"github.com/qdrant/go-client/qdrant"
)

ctx := qdrant.WithHeader(context.Background(), "x-request-id", "my-trace-id")
client.ListCollections(ctx)

```

### Query Audit Logs

*Available as of v1.18.0.*

The audit log can be queried via the `/audit/logs` API (requires [manage-level access](#table-of-access)). The API reads the entries that Qdrant wrote to files. If `output` is `stdout` or `stderr`, there are no local files to read, so the API returns no entries for that node. It doesn’t serve old files left over from an earlier `file` configuration. For example:

```
curl -X POST 'https://YOUR-CLUSTER-URL:6333/audit/logs' \
  -H 'api-key: QDRANT_API_KEY' \
  -H 'Content-Type: application/json' \
  -d '{}'

```

By default, the API returns the 100 most recent entries, but you can change this number with the `limit` parameter (max 10,000).

In a distributed cluster, the API aggregates results from all nodes before returning them. An optional `timeout` (seconds) query parameter controls how long to wait for remote peers in a cluster.

Entries are returned in reverse-chronological order (newest first). Each entry has the following fields:

| Field | Type | Description |
| --- | --- | --- |
| `timestamp` | ISO-8601 | When the access check occurred. |
| `method` | string | API method name, for example `upsert_points`, `search_points`. |
| `auth_type` | `"Jwt"` | `"ApiKey"` | `"None"` | How the request was authenticated. |
| `result` | `"ok"` | `"denied"` | Whether access was granted. |
| `subject` | string | JWT `sub` claim. Only present for JWT-authenticated requests. |
| `remote` | string | Client IP address, if available. |
| `collection` | string | Collection name, for collection-scoped operations. |
| `tracing_id` | string | Value of the `x-request-id`, `x-tracing-id`, or `traceparent` request header. |
| `error` | string | Reason access was denied. Only present when `result` is `"denied"`. |

#### Narrowing Results with Time Ranges and Filters

To narrow results to a specific time range, use the `time_from` (inclusive) and `time_to` (exclusive) parameters.

The `filters` parameter enables exact-match filtering of entries based on specific field values. The parameter accepts a dictionary of field-value pairs. When specifying more than one pair, only entries that match all specified criteria are returned (logical AND).

Unknown filter fields silently return no matches. Filter field names are case-sensitive: filtering on a field name with incorrect casing silently returns no matches.

You can filter on any field in the entry fields table except `timestamp`. Use `time_from` and `time_to` for time-range filtering instead.

For example, to retrieve the 50 most recent denied requests to the `my_collection` collection on March 26, 2026:

```
curl -X POST 'https://YOUR-CLUSTER-URL:6333/audit/logs' \
  -H 'api-key: QDRANT_API_KEY' \
  -H 'Content-Type: application/json' \
  -d '{
    "limit": 50,
    "time_from": "2026-03-26T00:00:00Z",
    "time_to": "2026-03-27T00:00:00Z",
    "filters": {
      "result": "denied",
      "collection": "my_collection"
    }
  }'

```

## Network Bind

By default, a custom Qdrant deployment binds to all network interfaces. Your
instance may be open to everybody on the internet. On a local development
machine you likely have a firewall in place to prevent public access, but that
may not be the case on a public VPS or dedicated server.

It is highly recommended to bind to a specific interface or IP address to
prevent unwanted access:

* when developing locally, bind to `127.0.0.1` so no external access is possible
* or, when deploying to production, bind to a private network interface or IP

When using Docker, you may use the publish flag to bind to a specific interface.
For example:

```
docker run -p 127.0.0.1:6333:6333 qdrant/qdrant

```

If using another type of deployment you may configure the bind address in Qdrant
itself. Either set `service.host: 127.0.0.1` in the configuration, or use an
environment variable like this:

```
QDRANT__SERVICE__HOST=127.0.0.1 ./qdrant

```

### Bind the Internal Port

*Available as of v1.19.2.*

In a distributed deployment, peers talk to each other over the internal gRPC port (`6335` by default). By default, the REST, gRPC, and internal ports all bind to `service.host`, so the internal port is reachable on whichever interface serves the public API.

To bind the internal port to a different address, set `cluster.p2p.host`. When it is unset, Qdrant falls back to `service.host`, so existing configurations don’t change. For example, to keep the public API on all interfaces and the internal port on a private IP address:

```
service:
  host: 0.0.0.0

cluster:
  enabled: true
  p2p:
    host: 10.0.0.5

```

Or use an environment variable:

```
QDRANT__CLUSTER__P2P__HOST=10.0.0.5 ./qdrant

```

* The value must be an IP address.
* When you set `cluster.p2p.host`, the node’s peer URI must point to the same address. Set the URI with the `--uri` flag, for example `--uri http://10.0.0.5:6335`.

Binding the internal port to an internal interface doesn’t replace [authentication](#enforce-authentication-on-internal-communication) or [TLS](#tls) for internal communication.

Managed Qdrant Cloud deployments are always secure by default. They are publicly
accessible and bound to the endpoint that is assigned to the cluster. You may
configure authentication with [API keys](https://qdrant.tech/documentation/cloud/authentication/),
and restrict access to specific IP addresses through [Client IP
Restrictions](https://qdrant.tech/documentation/cloud/configure-cluster/#client-ip-restrictions).
[Hybrid Cloud](https://qdrant.tech/documentation/hybrid-cloud/networking-logging-monitoring/) and
[Private
Cloud](https://qdrant.tech/documentation/private-cloud/security-exposure/#exposing-a-cluster)
deployments have their own kind of configuration.

## TLS

*Available as of v1.2.0.*

TLS for encrypted connections can be enabled on your Qdrant instance to secure
connections.

Connections are unencrypted by default. This allows sniffing and [MitM](https://en.wikipedia.org/wiki/Man-in-the-middle_attack) attacks.

First make sure you have a certificate and private key for TLS, usually in
`.pem` format. On your local machine you may use
[mkcert](https://github.com/FiloSottile/mkcert#readme) to generate a self signed
certificate.

To enable TLS, set the following properties in the Qdrant configuration with the
correct paths and restart:

```
service:
  # Enable HTTPS for the REST and gRPC API
  enable_tls: true

# TLS configuration.
# Required if either service.enable_tls or cluster.p2p.enable_tls is true.
tls:
  # Server certificate chain file
  cert: ./tls/cert.pem

  # Server private key file
  key: ./tls/key.pem

```

For internal communication when running cluster mode, TLS can be enabled with:

```
cluster:
  # Configuration of the inter-cluster communication
  p2p:
    # Use TLS for communication between peers
    enable_tls: true

```

With TLS enabled, you must start using HTTPS connections. For example:

```
curl -X GET https://localhost:6333

```

```
from qdrant_client import QdrantClient

client = QdrantClient(
    url="https://localhost:6333",
)

```

```
import { QdrantClient } from "@qdrant/js-client-rest";

const client = new QdrantClient({ url: "https://localhost", port: 6333 });

```

```
use qdrant_client::Qdrant;

let client = Qdrant::from_url("http://localhost:6334").build()?;

```

Certificate rotation is enabled with a default refresh time of one hour. This
reloads certificate files every hour while Qdrant is running. This way changed
certificates are picked up when they get updated externally. The refresh time
can be tuned by changing the `tls.cert_ttl` setting. You can leave this on, even
if you don’t plan to update your certificates. Currently this is only supported
for the REST API.

Optionally, you can enable client certificate validation on the server against a
local certificate authority. Set the following properties and restart:

```
service:
  # Check user HTTPS client certificate against CA file specified in tls config
  verify_https_client_certificate: false

# TLS configuration.
# Required if either service.enable_tls or cluster.p2p.enable_tls is true.
tls:
  # Certificate authority certificate file.
  # This certificate will be used to validate the certificates
  # presented by other nodes during inter-cluster communication.
  #
  # If verify_https_client_certificate is true, it will verify
  # HTTPS client certificate
  #
  # Required if cluster.p2p.enable_tls is true.
  ca_cert: ./tls/cacert.pem

```

## Hardening

We recommend reducing the amount of permissions granted to Qdrant containers so that you can reduce the risk of exploitation. Here are some ways to reduce the permissions of a Qdrant container:

* Run Qdrant as a non-root user. This can help mitigate the risk of future container breakout vulnerabilities. Qdrant does not need the privileges of the root user for any purpose.

  + You can use the image `qdrant/qdrant:<version>-unprivileged` instead of the default Qdrant image.
  + You can use the flag `--user=1000:2000` when running [`docker run`](https://docs.docker.com/reference/cli/docker/container/run/).
  + You can set [`user: 1000`](https://docs.docker.com/compose/compose-file/05-services/#user) when using Docker Compose.
  + You can set [`runAsUser: 1000`](https://kubernetes.io/docs/tasks/configure-pod-container/security-context) when running in Kubernetes (our [Helm chart](https://github.com/qdrant/qdrant-helm) does this by default).
* Run Qdrant with a read-only root filesystem. This can help mitigate vulnerabilities that require the ability to modify system files, which is a permission Qdrant does not need. As long as the container uses mounted volumes for storage (`/qdrant/storage` and `/qdrant/snapshots` by default), Qdrant can continue to operate while being prevented from writing data outside of those volumes.

  + You can use the flag `--read-only` when running [`docker run`](https://docs.docker.com/reference/cli/docker/container/run/).
  + You can set [`read_only: true`](https://docs.docker.com/compose/compose-file/05-services/#read_only) when using Docker Compose.
  + You can set [`readOnlyRootFilesystem: true`](https://kubernetes.io/docs/tasks/configure-pod-container/security-context) when running in Kubernetes (our [Helm chart](https://github.com/qdrant/qdrant-helm) does this by default).
* Block Qdrant’s external network access. This can help mitigate [server side request forgery attacks](https://owasp.org/www-community/attacks/Server_Side_Request_Forgery), like via the [snapshot recovery API](https://api.qdrant.tech/api-reference/snapshots/recover-from-snapshot). Single-node Qdrant clusters do not require any outbound network access. Multi-node Qdrant clusters only need the ability to connect to other Qdrant nodes via TCP ports 6333, 6334, and 6335.

  + You can use [`docker network create --internal <name>`](https://docs.docker.com/reference/cli/docker/network/create/#internal) and use that network when running [`docker run --network <name>`](https://docs.docker.com/reference/cli/docker/container/run/#network).
  + You can create an [internal network](https://docs.docker.com/compose/compose-file/06-networks/#internal) when using Docker Compose.
  + You can create a [NetworkPolicy](https://kubernetes.io/docs/concepts/services-networking/network-policies/) when using Kubernetes. Note that multi-node Qdrant clusters [will also need access to cluster DNS in Kubernetes](https://github.com/ahmetb/kubernetes-network-policy-recipes/blob/master/11-deny-egress-traffic-from-an-application.md#allowing-dns-traffic).

There are other techniques for reducing the permissions such as dropping [Linux capabilities](https://www.man7.org/linux/man-pages/man7/capabilities.7.html) depending on your deployment method, but the methods mentioned above are the most important.
