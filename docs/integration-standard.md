# Independent service integration standard

## Ownership

Ordinary HTTP integrations use **versioned contracts and protected data-only
bindings**, not a new Servinexa TypeScript adapter per provider. The default API
can host multiple independent services through the same executor. Runtime stays
deterministic and performs no HTTP, identity, credential, database or business
calculation work. Importing a workflow neither installs an integration nor
authorizes a real call.

The independent service owns records, authorization, business rules, balances,
money formatting and customer-facing status/receipt interpretation. If its raw
API does not satisfy the published output contract, it must supply a
service-owned contract endpoint or gateway. Servinexa mappings select fields;
they do not execute scripts, calculate money, invent successful responses or
translate provider-specific business states. A genuinely new transport needs a
separately reviewed platform capability, not a provider-name switch in Runtime.

Applications receiving payment receipts implement the shared
[payment receipt callback standard](payment-receipt-callback.md), adopted from
rent-service's existing recording/lookup API. The payment outbox sends that
provider-neutral contract; no rent-specific Servinexa adapter or new event
wrapper is required. Ordinary workflow HTTP actions still use the executor and
bindings described here.

## Tenant-owned connection revisions

Studio **Connections > API actions** lets the tenant's Developer configure a
saved generic-operation contract's HTTPS endpoint, method, authentication,
timeout and input/output field mappings. This also applies to connections first
installed by an operator. Viewer/editor memberships do not gain credential
management permissions. Tenant and environment come from the owned application,
not a client-selected tenant.

`GET` and `PUT`
`/api/v1/control/connect/apps/:appId/managed-actions/:capability/:version/connection`
read settings and append immutable connection revisions. Reads require the exact
capability `digest` query parameter; writes carry `capability_digest`,
`environment`, `expected_revision` and the last observed `registered_revision`.
Concurrent/stale saves fail rather than overwriting another revision. Contracts,
authored IDs, drafts and publications are not rewritten. History retains up to
64 revisions per contract and 1024 managed revisions per application; unrelated
mock/HTTP history does not consume these limits. The UI receives the ten most
recent revision records.

Before installing this API version, the operator must separately approve and run
`pnpm --filter @servinexa/api migrate:scoped-production` in the
[accepted deployment environment](deployment.md), with
`SERVINEXA_SCOPED_PRODUCTION_SCHEMA_APPROVED` matching its configured deployment
identity. This installs `0012_managed_connection_reads.sql` and required additive
`0013_mock_response_reads.sql` through `provisionManagedConnectionReads`, not by
executing either SQL file alone. The helper
uses the caller's transaction, an advisory lock and source-table write locks to
backfill exact capability-digest metadata from existing drafts, immutable
publications, managed revisions and saved mocks. Lossless parsing preserves
escaped NUL and large numbers; original authored documents, publication bytes and
stored references are not rewritten. The independent immutable readiness markers
are inserted only after their complete backfills and commit atomically with them. Subsequent
provisioning verifies the exact migration-byte digest and fails closed on a
mismatch; do not overwrite an existing marker to bypass that check.

Keep old application writers quiesced until both additive migrations and their
backfills have committed and the upgraded API is active: transaction locks
protect the backfills, but old binaries
do not maintain the new metadata after commit. Upgraded authoring writes maintain
the projection atomically, including draft deletion and rollback. Connection
reads use indexed exact-digest lookups and bounded recent revisions, never a GET
backfill or historical scan. The persistent local runner invokes the same helper
inside its existing initialization transaction. Managed revision history is
excluded from HTTP connection picker pagination and Sandbox HTTP integration
limits. These instructions do not authorize a live migration or deployment.
The explicitly approved baseline provisioner also installs this additive schema
before authored seed writes, without changing the historical baseline SQL or its
immutable digest. Every PostgreSQL control-plane host verifies the exact `0012`
and `0013` markers, required projections and mock lookup index at startup and when
serving `/ready`, regardless of scoped Production activation settings. Startup/readiness never runs DDL or
backfills. Legacy metadata-only draft/publication records without a capability
collection contribute no contract authority; malformed authored collections
abort provisioning and leave the readiness marker absent.

`GET /api/v1/control/connect/apps/:appId/mock-responses/:capabilityDigest`
returns the latest stored `ConnectIntegration` mock for that exact canonical
contract, or JSON `null` when none exists. The typed client method is
`latestMockResponse(appId, digest(capability), signal?)`. Reads enforce the same
tenant/application and read-role boundary as integration collections. The indexed
projection orders by revision descending, then integration ID descending; it
does not page through unrelated mocks, load a workspace, take its edit lock or
impose a history-scan quota. Response JSON remains the original string.
Workspace integration ordering uses the same revision/ID tie-breaker, so mock
editors, channel execution and simulator preparation select the same response.
Migration `0013` safely backfills existing mock identities in bounded batches
before its independent immutable marker commits, without SQL JSONB casts of
authored content. Upgraded integration writes maintain that projection in their
existing transaction. Even an already-`0012` installation must run the explicit
provisioner before this API starts; do not apply `0013` SQL without its backfill.

Saved settings must satisfy the protected executor's method and mapping rules:
header authentication only, request paths up to 1,024 characters, at most
32 entries per mapping, and mappings for every required contract field.
An empty output JSON pointer selects the whole response; input mapping values
must remain non-empty.
Authentication headers must also satisfy the executor's shared ownership policy:
`Accept-Encoding`, `X-Servinexa-Invocation-Id`, and headers reserved by the
registered verified-context or request-proof configuration cannot be reassigned.
Tenant authentication also cannot overwrite operator-owned static or
secret-backed connector headers. Bearer and Basic authentication reserve their
effective `Authorization` header even when a different `auth_header` was entered.
Names are matched case-insensitively at save and explicit activation.
Registered XML encoding remains operator-owned: a retained XML root requires a
non-safe HTTP method and valid XML names for every body field. Saving and
activation use the executor's XML validation, so an XML read-only POST cannot
be changed to GET merely by emptying its body.

Credential replacements are write-only, encrypted with tenant/application/
environment/revision/slot scope and an independently domain-separated durable
key. Omitting a credential retains it; explicitly clearing a required credential
is rejected. Neither plaintext nor encrypted credential documents are returned
by the connection API or generic integration collections. Saving performs no
provider request and grants no execution authority.
Public settings are screened against sealed credentials from every retained
managed revision of the same application, including other pending actions and
historical credentials. This uses the already bounded application write
workspace; it does not scan other applications/tenants or add a historical GET
scan. Legacy drafts/publications without a capability collection are skipped
when establishing contract authority; malformed present collections are rejected.
Configured credential classifiers also restrict provider credentials,
subject-mapping keys and additional secret references to the requested
tenant/application and its registered revision.
This scope-level screening runs independently of the selected action's binding:
an authored but unbound action cannot disclose a bound action's environment-backed
credentials through its public settings.
Screening also checks one percent-decoded view of the bounded URL fields against
the same scoped credentials. Malformed URL escapes/UTF-8 are rejected; decoding is
not recursive and never rewrites the authored base URL or path.
Registered settings are screened before returning either the displayed or active
configuration, including source-only/read-only views before any managed revision.
This uses scoped classifiers without loading workspace history. Raw path slots
and their mappings share the protected executor's grammar; percent decoding for
credential screening does not make an encoded slot name valid.
The persistent local rent adapter forwards the same scoped classifier for native
and legacy handoffs. Partial, unreadable or invalid handoffs fail closed, including
handoffs removed after observation. Synthetic authoring remains available when no
handoff files have been observed; this does not enable execution.
Both the authentication secret/password/token **and the Basic username** must
contain at least eight UTF-16 code units. The username is treated as private
credential material, not public metadata: the established executor suppresses
embedded credential echoes only for values of at least eight code units.
Allowing a shorter username would therefore require separately reviewed echo
protection, not merely relaxing form validation. This is a compatibility
constraint, not a password-strength guarantee.

Every supplied or retained credential must be non-empty, well-formed Unicode,
and fit within the 4,096-byte UTF-8 limit for its serialized `{"value":...}`
document. A Basic username must not contain `:`. Bearer, header and API-key
credentials use the same header-value policy as request preparation: printable
ASCII (U+0020–U+007E) and horizontal tab only. Other controls, DEL and all
non-ASCII characters, including Latin-1, are rejected. Basic values retain
UTF-8/base64 encoding, so that header-value restriction does not apply to them.
Values are not trimmed or normalized. These checks also apply when
resolving retained references and approving a revision. Invalid values fail
with HTTP 422 `INVALID_MANAGED_CONNECTION`; malformed request bodies can instead
fail HTTP schema validation before these checks.

Studio forms should use `minLength={8}` and matching guidance for both newly
entered credential fields, without requiring re-entry to retain valid existing
values. Omitted credentials are revalidated, so unsupported legacy values must
be replaced before saving or activation. Do not display retained values,
credential-specific error contents or provider response payloads.
Application offboarding erases private credential material from every saved
revision while retaining the settings, contract references and audit history.

A saved revision is **pending activation**, not the installed or healthy binding.
For the default protected HTTP operation host, an operator can approve an exact
immutable revision by adding this optional top-level field to the existing
owner-private HTTP operations configuration:

```json
{
  "managed_revisions": [
    {
      "tenant_id": "approved-workspace",
      "application_id": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "integration_id": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
    }
  ]
}
```

These are structural placeholders, not approved resources. The operator must
retain the complete existing configuration and supply matching exact capability
contracts, a new connection/binding revision, independently approved destination
origin/public IPv4 pins and the existing permission/admission/expiry/proof/result
policies. An inherited environment-backed credential reference must be explicitly
bound in the new approved revision. Tenant settings cannot replace these approval
fields. Both origins use URL-normalized comparisons, accepting a trailing slash
or explicit default port without changing approved pins, scheme, host or port.
Startup resolves only the named immutable revision, validates the complete
binding through the established HTTP executor and refuses invalid approvals;
there is no automatic latest-revision activation. Startup does not call providers.
An approval for an archived or offboarded application disables only that operation
scope, without reverting to the original binding or blocking unrelated tenants.
Newer tenant saves remain pending. Applying/restarting production still requires
current explicit operational approval.

This approval mechanism targets the default **explicit-operation HTTP host**.
Separately configured native-channel or custom operation hosts keep their existing
binding approvals; saving here does not silently replace those bindings.

## Required handoff

1. A schema-versioned Studio workflow and exact capability contracts: stable
   operation IDs, independent contract/operation versions, bounded scalar inputs,
   typed outputs, effect/risk and confirmation policy. Agree sensitive-input
   clearing and private recovery/retention requirements before activation.
2. Service-owned HTTPS routes satisfying those contracts, including pagination,
   documented definitive rejection statuses and write-uncertainty semantics.
3. Operator-approved tenant/app scope, permission, origin/public IPv4 pins,
   credential references and approval interval. Credentials remain private and
   least-privileged; workflow JSON cannot select them.
4. Verified channel admission and an approved identity profile/namespace.
   A provider may require a canonical phone verified by the authenticated
   channel; a typed phone, simulator user ID, lease ID, uploaded field or
   arbitrary header is not authentication. Internal journal identities remain
   scoped opaque identifiers, not raw phone numbers.
5. Isolated synthetic acceptance fixtures, packaging proof and separately
   authorized live acceptance prerequisites. Local proof is not deployment.

Array outputs require schema 1.3. Before importing them into a schema 1.0 or
1.1 flow, explicitly convert the flow to schema 1.2 and review its navigation
and text-template semantics; import never performs that legacy conversion.
Import can then promote schema 1.2 to 1.3 without changing those semantics.
Dynamic-list array bounds must leave room within the 32-choice menu limit for
each enabled Return, Main menu and Goodbye choice. Entry menus omit Return and
Main menu; node navigation overrides determine the remaining capacity. Oversized
bounds are rejected, not silently truncated.

## Protected configuration

Set `SERVINEXA_HTTP_OPERATIONS_CONFIG_FILE` to an **absolute**, API-owner-only
regular JSON file outside Git, mode `0600`; symlinks are rejected. The default
production composition loads it only when explicitly configured. It cannot be
combined with an injected `extensions.operations` host. Absent configuration
leaves this operation registry disabled and does not introduce a provider
dependency.

The following is a structural example, **not an approved origin, pin, identity
namespace or activation**. Replace all example scope, timestamps and references
through operator approval. Supply the public key, independent 32-byte
lowercase-hex subject mapping key and credential through the private API process
environment, never shell arguments, Studio or chat.

This example uses a signed inbound admission profile for explicit operation
tests. It is not a requirement that every external provider accept request-proof
JWTs. Native authenticated channels use their approved channel/session evidence;
provider authentication follows the provider's exact approved contract.

```json
{
  "schema_version": 1,
  "connections": [
    {
      "tenant_id": "approved-workspace",
      "application_id": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "revision": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.r1",
      "permission": "partner.read",
      "approved_at": 2000000000,
      "expires_at": 2000003600,
      "read_only": true,
      "capabilities": [
        {
          "id": "partner.lookup",
          "contract_version": "1.0",
          "inputs": {
            "type": "object",
            "properties": {
              "record_id": { "type": "string", "minLength": 1, "maxLength": 64 }
            },
            "required": ["record_id"],
            "additionalProperties": false
          },
          "outputs": {
            "type": "object",
            "properties": { "status": { "type": "string", "maxLength": 120 } },
            "required": ["status"],
            "additionalProperties": false
          },
          "execution": {
            "kind": "generic_operation",
            "operation_id": "partner.lookup",
            "operation_version": "1.0"
          },
          "policy": {
            "effect": "read",
            "risk": "R0",
            "confirmation_required": false
          }
        }
      ],
      "bindings": [
        {
          "tenant_id": "approved-workspace",
          "capability_id": "partner.lookup",
          "version": "1.0",
          "capability_digest": "<canonical capability SHA-256>",
          "integration_revision": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.r1",
          "transport": { "method": "GET", "path": "/v1/records/{recordId}" },
          "connector": {
            "base_url": "https://api.partner.example",
            "auth_type": "bearer",
            "auth_secret": "CONNECTOR_PARTNER",
            "timeout_seconds": 5
          },
          "egress": {
            "origin": "https://api.partner.example",
            "addresses": ["93.184.216.34"]
          },
          "path_parameters": { "recordId": "record_id" },
          "context_headers": { "x-verified-subject": "subject" },
          "output_parameters": { "status": "/result/status" },
          "success_contract": "HTTP 200 returns the declared authorized status.",
          "definitive_failure_statuses": [403],
          "failure_codes": { "403": "FORBIDDEN" },
          "failure_contract": "HTTP 403 denies access without applying an operation."
        }
      ],
      "admission": {
        "tenant_id": "approved-workspace",
        "application_id": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "permission": "partner.read",
        "admission_issuer": "https://approved-admission.example",
        "admission_audience": "servinexa.operations",
        "admission_public_key_environment": "PARTNER_ADMISSION_PUBLIC_KEY",
        "subject_key_environment": "PARTNER_SUBJECT_MAPPING_KEY",
        "channels": ["ussd"],
        "subject_prefix": "partner.subject.v1",
        "subject_namespace": ["approved-provider-namespace"],
        "claim_bindings": {
          "provider_namespace": "approved-provider-namespace"
        }
      }
    }
  ],
  "secret_references": [
    {
      "tenant": "approved-workspace",
      "revision": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.r1",
      "reference": "CONNECTOR_PARTNER",
      "environment": "SERVINEXA_OPERATION_SECRET_PARTNER"
    }
  ]
}
```

Use `digest(capability)` from `@servinexa/contracts`, not a hash of pretty-printed
JSON. Include exactly one binding for each approved contract. Revisions start
with the application ID plus `.`. Approval intervals are at most 30 days;
individual request timeouts are at most five seconds. `read_only` must be a
boolean and defaults to `true`. Set it to `false` only after write approval; write contracts still
require workflow confirmation and separate explicit real-call consent.

Credential environment aliases require the dedicated
`SERVINEXA_OPERATION_SECRET_` prefix and cannot alias admission/mapping keys.
Aliases are tenant/revision/reference scoped. Use separate credentials per trust
boundary; do not map unrelated process variables or administrator credentials.
Missing required credentials fail readiness closed without dispatch.

Some provider-owned read contracts use POST. Keep semantic `policy.effect:
"read"` and explicitly approve `transport: {method:"POST",path:"/approved/path",
read_only:true}` in the protected binding. This is limited to generic operations;
it does not weaken existing ordinary HTTP action restrictions. Map bounded
inputs into JSON body fields, not a workflow-selected URL.

When a provider requires request-bound admission attestation, add a protected
`request_proof` with profile `ed25519_request_jwt_v1`, dedicated header,
`private_key_reference`, approved `key_id`, exact `issuer`/origin `audience`,
optional static `claims` (such as approved `client_id`) and `ttl_seconds <= 120`.
Resolve the PKCS8 Ed25519 signer through a distinct scoped secret alias, never
workflow input or connector credentials. The executor supplies trusted subject,
actual method/path/body digest and bounded times; only dispatcher-authorized
confirmed writes receive `confirmation:"confirmed"`. Static claims cannot
override those fields. This is a reusable platform protocol, not a provider SDK.
The proof never outlives upstream admission and is not retained in the journal.
Public-key pinning and activation remain the independent service's responsibility.

This profile hashes recursively key-sorted JSON after JavaScript `JSON.parse`,
not exact wire bytes or lossless numeric tokens. Use it only with a verifier
that processes the same native-JSON values. A lossless-processing provider needs
a separately agreed proof profile; do not silently change this canonicalization.
This does not change Runtime's lossless JSON representation.

`path_parameters`, `query_parameters`, `body_parameters` and
`output_parameters` are validated field mappings. Outputs use JSON pointers;
POST inputs use a bounded JSON/XML body as explicitly configured. Trusted
context headers currently accept only `"subject"`; authorization, hop-by-hop,
forwarding and Servinexa-managed headers cannot be supplied this way. Name
sensitive inputs in `sensitive_inputs` (for example `["invitation_code"]`) and
mark corresponding workflow variables sensitive. Raw and decoded response
echoes of credentials, subjects or those inputs are rejected.
Protected input schemas currently support strings only; numeric, boolean and
array protected inputs are rejected during configuration rather than accepted
without equivalent echo protection. Fixture loopback/plaintext egress bindings
are rejected outside the isolated `NODE_ENV=test` environment.
Every nonempty protected input is checked for raw and decoded scalar echoes,
including short embedded strings, independently of credential-length heuristics.
Configured operation bindings enforce sensitive variables for every protected
input. Sensitive values are encrypted under bounded process-memory-only keys;
the durable execution key opens only sanitized fallbacks. Completion,
cancellation, definitive rejection and uncertain dispatched outcomes retire the
transient key. Restarts expire pending private input rather than reconstructing
it. Cached turns retain no input-bearing outcome. Older encrypted generations
cannot reopen after retirement. Immutable digests, confirmations, attempts and
one-use fences remain intact; never erase uncertainty to make retry possible.
When private output removal changes a retained result, the journal first verifies
the original signed result and authenticates its original digest inside the
identity-bound encrypted envelope. Retention and explicit privacy cleanup can
validate terminal status and that immutable digest without recovering the private
outputs. Older redacted results lacking this evidence remain ineligible rather
than bypassing integrity checks.

An authenticated stale revision or malformed request is not a workflow exit and
must not destroy another in-flight request. Borrowed contexts protect keys through
result recording, including expiration during dispatch. Capacity pressure rejects
new private contexts instead of evicting live work (32 per tenant, 256 per process).
Use a single operation-serving process or approved process affinity: a different
process intentionally cannot recover private input. Deployments/restarts require
re-entry in a new conversation.

Legacy `private1` operation checkpoints are refused, not transparently decrypted.
Any installation with historical legacy private payloads requires an explicitly
approved quarantine/retention and backup/key-retirement assessment before claiming
historical erasure. Immutable unsalted digests remain for fencing: do not claim
this mechanism prevents offline guessing of low-entropy PINs. Tenant invitations
must remain cryptographically strong tokens.

## Admission, execution and recovery

The caller also needs its authenticated Developer session and server-side
tenant/app permissions. `X-Servinexa-Channel-Admission` carries a freshly
verified Ed25519 JWT: exact configured issuer/audience, opaque `sub`/`jti`,
`iat`, `exp`, `verified_at` within the 60-second admission window,
`admission: "verified-channel"`, approved `channel`, and exact `tenant_id`,
`application_id`, `actor_id`, `run_id` and configured extra claim bindings.
Servinexa verifies it again before dispatch. Installing configuration does not
install a verified channel issuer or connect a live channel.

Subjects use HMAC-SHA-256 over JSON encoding of
`[subject_prefix, tenant_id, application_id, ...subject_namespace, verifiedSub]`.
The mapping key and namespace must reproduce the existing approved identity.
Changing them is an identity migration, not ordinary credential rotation.

The shared `OperationRuns` / `TrustedExecutionService` path retains contract
digests, confirmation, tenant permissions, sanitized encrypted history, signed
results and durable one-use fencing. New configured runs pin their integration
fingerprints in immutable creation audit; changing a mapping cannot repurpose an
already-started conversation, even if an operator reuses the revision string.
Historical ordinary HTTP fingerprints remain unchanged.

Transport retains exact origins, public IPv4 pins, original-host TLS, bounded
payloads, safe path encoding and no redirects. Fixture loopback authority is
test-only. There is one attempt, not an automatic retry policy. A write timeout,
lost/malformed response or undeclared ambiguous failure stays **unknown**.
Never declare a generic write's 5xx response definitive or retry an uncertain
write. Reconcile through an independently authorized discovery/read operation.
Where status alone cannot prove rejection, configure `failure_response` as
status-keyed JSON-pointer expectations, for example
`{"409":{"/error/code":["CONFIRMATION_REQUIRED"],"/error/outcome":"not_applied"}}`.
Declare the same status in `definitive_failure_statuses`. The bounded response
must be JSON and match every expectation before it is treated as definitive;
an intermediary response or mismatched envelope keeps a write unknown.
Public failure mappings use the existing vocabulary, not arbitrary provider
messages: `FORBIDDEN`, `PROVIDER_FAILED`, `VALIDATION_FAILED`, `RATE_LIMITED`.

The real-operation panel requires explicit authorization for each read/write;
saving, previewing and editing never send a provider request. The dialing phone
remains USSD/mock-only until a separately approved channel simulator exists.
Payment initiation and callbacks require their own contracts and approvals.

## Acceptance and migration

Run `pnpm verify`, `pnpm test:integrations`, the provider's connected isolated
rehearsal and applicable transport/UI checks. Prove cancellation, forged/missing
identity, cross-scope denial, revocation, pagination, exact values, redaction and
uncertain-write recovery. Prove a clean production-only package works without a
sibling checkout or source overlays. Fixtures may use a provider-owned adapter
read-only as reference; production must not import it from a developer checkout.

Live acceptance separately requires private operator-provisioned scope,
credentials, admitted identities and any designated enrollment records. Do not
create production fixtures or expose secrets to obtain proof. Record local,
provider-integrated, live-accepted, deployed and channel-activated states
separately.

The [rent integration](rent-tenant-integration.md) is the migration example.
Its old raw-API adapter remains an explicitly selected temporary compatibility
path, not the standard for future services and never an automatic fallback.
