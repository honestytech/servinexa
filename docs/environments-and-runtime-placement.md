# Environments and Runtime placement

## Two independent choices

| Dimension               | Options                                   | Rule                                                                    |
| ----------------------- | ----------------------------------------- | ----------------------------------------------------------------------- |
| Application environment | Sandbox / Production                      | Isolated app IDs, drafts, versions, integrations, bindings and sessions |
| Runtime placement       | Servinexa-managed GCP / customer premises | Only the Runtime moves; Studio remains on Servinexa's GCP               |

Neither an environment selector nor an on-premises installation is a production
authorization. External workspace verification, operator approval and publication controls apply
regardless of where execution runs.

## Customer journey

1. Sign in and create a Sandbox app. No business documents or production
   approval are required to design, save, publish a sandbox version or run the
   authenticated, mock-only Studio preview. A separate bounded Sandbox HTTPS
   integration-test path can exercise configured provider test APIs with isolated
   credentials; see [Sandbox API integrations](sandbox-http-integrations.md).
2. Arrange business verification externally when requesting Production.
   Servinexa records an operator-only workspace decision with a non-secret
   external reference, reason and expiry, not a mandatory profile/upload journey.
   Missing, expired or revoked workspace approval cannot authorize promotion.
   Approval is reused across apps, versions, channels and Runtime placement;
   commercial admission and exact technical release remain independent.
3. Explicitly promote an immutable sandbox version. This creates a draft in its
   separate Production counterpart, not a deployment or automatic publication.
   Review and publish it, configure production connections separately, and
   obtain the existing exact-publication operator approval.

Promotion copies the definition, capability contracts and canvas, with source
version/fingerprint provenance. It never copies mock responses, integrations,
credentials, bindings, sessions, customer data or production approvals. Repeating
the same promotion returns its existing draft; later versions create new drafts
in the same Production counterpart without overwriting existing work.

The app's environment cannot be edited or changed by renaming it. Existing apps
without environment metadata retain Production classification; they are not
silently moved or newly approved. New apps default to Sandbox. Logical isolation
uses the existing tenant/application storage boundaries, not dedicated databases
or infrastructure per environment.

The phone preview cannot contact real providers or external APIs. Separate
explicit Sandbox API tests use real pinned HTTPS to operator-configured test
origins and are metered durably before dispatch. They do not enable public
website chat, a live carrier or a qualified WhatsApp adapter. Production drafts
may also be previewed safely; preview never invokes the production executor.

## Sandbox abuse controls

Current source enforces workspace-wide Sandbox limits atomically in PostgreSQL,
shared by members and API replicas. Defaults are three apps (including archived
apps), 100 preview starts per UTC day, 60 mutating preview requests per minute,
20 saved drafts per app and 20 MiB of authoring metadata. Starts consume both
daily and minute budgets; input, confirmation, execution and retry attempts
consume the minute budget, not another daily start. Read-only inspection does
not consume that minute budget. Production apps do not consume Sandbox counters.

Counters survive process restarts and archive operations; failed workspace
transactions roll back their quota changes. Cleanup that reduces storage remains
available when a workspace exceeds a lowered limit. Authenticated Studio displays
usage/reset times and preserves working input when a request is declined.
Production startup requires separately approved provisioning of the immutable
Sandbox extension; this source increment is **not deployed**. Owned browser
fixtures use explicit generous synthetic limits, not the production defaults.

The metadata cap is not a complete Runtime-journal storage cap. Account/IP/global
throttling, active-preview concurrency leases, journal retention and an audited
per-workspace increase workflow remain gates for preview. The separate HTTPS
test path has bounded retained reservations, conservative journal-storage
reservations and scoped credentials; it is disabled until explicitly configured
and provisioned. Keep unqualified provider/channel traffic disabled
and AI usage under its separate credit budget. Qualify effective limits against
pilot usage; a quota increase must not require Production KYC.

## Channel-provider responsibility

Current source has a bounded **Integrations → Channel providers** registry for
USSD XML-RPC, WhatsApp Meta Cloud and WhatsApp BSP configurations. A Developer
records provider-specific assets, a non-secret agreement reference, an external
provider attestation and expiry. App/environment scope comes from the server,
not the submitted metadata. Credentials are write-only AES-256-GCM ciphertext
with tenant/app/environment/connection/slot authentication; rotation/revocation
uses compare-and-swap revisions and immutable, secret-free audit events.
The workspace cap is 20 connections, with bounded credential slots and sizes.

This registry is disabled by default. A separately authorized rollout must
explicitly provision the new `providers/0001_onboarding.sql` extension using
`dist/bootstrap/provision-providers.js` with
`SERVINEXA_PROVIDER_SCHEMA_APPROVED` matching `DEPLOY_ID`, then enable
`SERVINEXA_PROVIDER_ONBOARDING=workspace`. Startup verifies immutable schema
and original-key digests; it never creates tables. Keep the existing execution
key for encrypted-credential recovery. No provisioning or rollout is authorized
by this source change.

Configuration and stored credentials **do not connect or activate a native
adapter**. There is no implicit provider test or outbound request, and the
registry always reports `execution_enabled: false`. Native adapter integration,
qualified test routing and exact technical release remain separate work.

The current native Meta pilot can explicitly resolve a pinned provider revision
from this encrypted registry instead of protected-file secrets. It rechecks exact
app/environment/assets, approval, expiry and actual credential rows, including at
readiness. This does not relax its separately approved mock-only business scope.
Configuration storage alone does not implement native execution.
[Native USSD](native-ussd-production.md) and
[Twilio WhatsApp BSP](native-whatsapp-production.md) now have separate,
disabled-default Production adapters with exact market/publication approval,
provider authentication and confirmed canonical HTTPS actions. Other BSP
protocols remain unsupported; no adapter is activated by storing credentials.

The authenticated Sandbox Web Chat path now offers explicitly selected real
Sandbox HTTPS execution in addition to the unchanged mock preview. Real mode
uses the existing workflow engine, isolated pinned test origins, durable quotas
and replay protection, and requires the customer's real Twilio verification
immediately before execution. Mock OTP cannot authorize that path. It does not
enable anonymous public website chat or native carrier/Meta Production traffic.

The customer completes channel-specific registration, contracts, KYC and access
approval directly with its telecom, messaging or other channel provider.
Servinexa does not repeat that provider's business-verification process.

Servinexa configures and validates the technical connection: assigned identifiers,
scoped credentials, authenticated requests, routing, retries and publication
authorization. A provider sends requests to the selected Runtime, whether managed
on GCP or on premises, not to the Studio authoring interface. Provider approval
does not replace Servinexa workspace verification or grant execution authority;
technical publication approval does not start another KYC case.
Replies and outbound messages also belong to the Runtime: channels are not
necessarily inbound-only. Authenticate provider requests independently of the
customer's provider approval and derive tenant routing from trusted bindings.

## Placement architecture

```mermaid
flowchart LR
  Author[Customer authors] --> Studio
  subgraph GCP[Servinexa GCP]
    Studio[Studio and control plane]
    KYC[External workspace approval]
    Releases[Reviewed immutable releases]
    Managed[Managed Runtime]
    Studio --> KYC
    Studio --> Releases
    Releases --> Managed
  end
  subgraph Customer[Customer premises - optional Runtime placement]
    Agent[Release admission boundary]
    Runtime[Customer Runtime]
    Carrier[Customer USSD gateway]
    Local[Local credentials, sessions and business integrations]
    Agent --> Runtime
    Carrier --> Runtime
    Runtime --> Local
  end
  Releases -. Approved transfer contract .-> Agent
```

The managed GCP Runtime remains an option; on-premises is not mandatory for
telecoms or any other customer. Customers may require USSD gateway connectivity,
execution, provider credentials and session/business data to remain on premises.
Cloud Studio must not become a proxy for those credentials or session payloads.
Draft definitions, approved release metadata and optional historical verification
documents have distinct purposes and retention/access policies. Historical
documents do not establish current external workspace approval.

## Hybrid delivery status and gates

The current deployment remains the managed GCP composition described in
[OS deployment](deployment.md). Source now includes a **bounded Runtime-only
package, signed-file admission, durable one-shot HTTPS synchronization,
signed lease renewal and an optional dedicated TLS delivery composition**.
The deployment remains disabled unless explicitly configured and approved; source
composition is not an installed customer Runtime or production-qualified service.
Studio/Admin/API, providers, billing, credentials and database
migrations are not packaged. No deployment or external traffic is authorized.

### Runnable local package

Use the existing Node 26/pnpm toolchain; no dependency installation or registry
access is needed when the workspace dependencies are already present:

```sh
pnpm --filter @servinexa/runtime... build
pnpm exec tsc -p tests/hybrid/tsconfig.json
pnpm exec eslint packages/runtime/src/hybrid.ts scripts/hybrid/*.ts tests/hybrid/*.ts --max-warnings 0
node --test tests/hybrid/*.test.ts
pnpm exec vitest run --config tests/hybrid/vitest.config.ts
node scripts/hybrid/proof.ts scripts/hybrid-artifacts/manual-proof-UNIQUE
```

Choose a new owned output directory for each proof. The proof creates a
`runtime.tar.gz` archive and `proof.json`; synthetic signing keys remain in memory
only. It extracts the archive and runs separate Node processes with a proof-only
module resolver that rejects code outside the package. A negative-control import
proves repository modules cannot fill missing dependencies. Filesystem fsync
remains enabled. The proof backs up a waiting canonical
checkpoint, restores it into another file and proves identical completion.
It also exercises signed rollback, stale-release rejection, durable revocation,
invalid input preservation, locking and interrupted-write refusal. These are
local filesystem/source proofs, not Linux-host or power-loss certification.

To package without generating synthetic authority:

```sh
node scripts/hybrid/package.ts scripts/hybrid-artifacts/runtime-UNIQUE
```

The packager copies built Runtime/Contracts plus their installed production
dependency closure, preserving dependency licenses. It refuses incompatible
duplicate dependency versions and optional dependencies. Its manifest records
every packaged file's SHA-256, exact package versions, ABI and required Node
major. The SHA-256 of the **manifest bytes** is the `runtimeDigest`. The archive
requires an independently installed Node 26; it is not a container or OS image.

### Enrollment and signed delivery contract

`packages/runtime/src/hybrid.ts` is deterministic policy only: callers inject
time, trust and signature verification. Node Ed25519 signing/verification,
packaging and durable local I/O live under `scripts/hybrid/`. Existing canonical
hash/JSON/experience validation and the canonical `TransitionEngine` are reused.
Signatures cover canonical JSON including the versioned `kind`; key IDs are
SHA-256 of Ed25519 public-key SPKI DER. Control-plane private signing keys never enter Runtime. A separately enrolled
Runtime authentication private key is local to the outbound synchronization tool.

Every scope contains exact `tenantId`, `environment`, `runtimeId` **and**
`applicationId`. The bounded installation owns one application/checkpoint.
Unknown envelope/policy fields, wrong signers, scope changes and incompatible
ABI/code/payload hashes fail closed. Three independently signed records are used:

| Record                   | Signer and purpose                                                                                                                                                                                |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `servinexa.enrollment/1` | Operator-pinned root delegates one release public key, exact package digest, scope and enrollment ID; enrollment lasts at most 30 days.                                                           |
| `servinexa.authority/1`  | Root issues a monotonically sequenced freshness/revocation snapshot for that enrollment; lease is at most the enrollment's offline limit (1–86,400 seconds).                                      |
| `servinexa.release/1`    | Enrolled release key authorizes exact publication ID/sequence, provenance digest, payload digest, package digest, ABI and delivery sequence; lease is at most seven days.                         |
| `servinexa.renewal/1`    | The existing pinned root authorizes an exact enrollment-digest transition and exact release lease replacement; it cannot change identity, scope, code, delegate, publication or release sequence. |

The managed issuer still defaults to a canonical experience and an **empty
capability catalog**. Action nodes require the separate signed, bounded
operator-machine operation grants described below; an ordinary publication or
machine-supplied channel claim cannot enable them. This is not production
carrier/end-user execution. Exact installed dependency bytes are covered by the signed
package digest; the exact workflow is covered by `payloadDigest`. Provenance is
a signed reference, not independent evidence that approval actually occurred.

Public trust is provisioned out of band in an operator-owned file:
`{scope, rootKeyId, runtimeDigest, keys: { [keyId]: publicKeyPem }}`.
The root and delegated release public keys are separately pinned; an enrollment
cannot introduce an arbitrary key. The operator must compare the package manifest
digest against an authenticated trusted source **before running package code**.
Self-integrity checks are defense in depth, not a way to trust an untrusted
executable. Runtime identity is a pinned installation scope, not device attestation.

Extract the archive into an immutable directory. Keep public trust, transferred
JSON files and mutable state outside it. Run `node <package>/runner.ts` with:

```text
enroll  <public-trust.json> <new-state.json> <enrollment.json> <authority.json>
renew   <public-trust.json> <state.json>     <renewal-bundle.json>
refresh <public-trust.json> <state.json>     <new-authority.json>
install <public-trust.json> <state.json>     <release.json> <payload.json>
start   <public-trust.json> <state.json>
step    <public-trust.json> <state.json>     <canonical-input.json>
status  <public-trust.json> <state.json>
```

Inputs use lossless canonical JSON, not ordinary JSON stringify for workflow
numeric values. Enroll/refresh/install do not start a session. No command opens
a listener, fetches a release, sends telemetry or invokes a provider. Output
contains release/status metadata and the canonical redacted state summary, not
entered values or authored messages. State/checkpoints stay local, mode `0600`.

The separate packaged `sync.ts` command explicitly fetches one delivery:

```text
node <package>/sync.ts <public-trust.json> <state.json> <https-origin> <runtime-private-key.pem> [ca.pem]
```

Enroll the state first using the independently transferred root-signed enrollment
and authority. Provision a separate Ed25519 Runtime request key outside the
immutable package, in a regular owner-private file (no group/other permission
bits), and enroll only its public SPKI PEM with the platform. This key is not a
root/release signer. The optional CA file is local trust for the exact HTTPS
origin, never a TLS-verification bypass.

Synchronization holds the same state lock as execution, fsyncs a strictly
increasing request-sequence reservation **before** sending, verifies the
unchanged enrollment and fresh signed authority, and commits authority before
considering a release. A timeout, refused response or process restart never
reuses the reserved sequence; an explicit subsequent invocation makes a new
reservation. There is no automatic retry, polling, session start or effect
dispatch. Keys, workflow input and checkpoints are never sent in requests.
The authentication key is read locally but never copied into installation state
or the archive.
Root-signed renewal chains are bounded to eight links and are verified before
fresh-authority admission. A lease-only replacement updates the checkpoint's
release-envelope pin without changing its outcome or entered values. Historical
links can catch up a disconnected installation, but never refresh execution
authority: the latest enrollment/release and a fresh authority must still pass.

`releaseStatus: installed` means a newly admitted release was committed;
`unchanged` revalidates the identical active release without resetting its
checkpoint; `session-pinned` keeps an incomplete session on its current release.
No new payload is retained for a pinned session: finish/reconcile it and explicitly
synchronize again. `no-release` may mean pending issuance **or a signed stop**;
it never asserts execution permission. Every subsequent start/step still applies
the normal authorization checks. A valid stop remains committed even if the
response also contains an invalid release/payload and synchronization refuses.

The existing Studio `ExperienceDocument`/`StudioVersion` export stores canonical
`definition` and `capabilities` strings plus editor canvas metadata.
`hybridPayloadFromDocument` projects those existing strings into the minimal
Runtime payload, preserving lossless numbers and excluding canvas. It does not
export integrations, credentials, mock responses, sessions or approval records,
and does not perform approval or signing.

### Explicit operator-machine business operations

The package can execute a bounded signed `generic_operation` using the existing
canonical `TransitionEngine`, not a second workflow engine. This initial authority
is **operator-machine only**: it does not authenticate a customer, phone owner,
Web Chat user or telecom subscriber. No caller-supplied channel/context field can
grant execution or waive verification. The signed `phonePolicy:
not-applicable-machine` describes the absence of an end-user identity, not a
phone-verification exemption. Human/channel execution must continue through its
server-derived identity and verification policy; it is not supported by this
machine command.

An action payload must include at most 16 exact capability versions and one
`operations` grant per capability. Grants pin operation ID/version, full capability
digest (including input/output schemas), permission, approved machine public-key
ID, exact local credential reference, HTTPS origin/public IPv4 addresses,
POST path, request/response sizes (at most 64 KiB), and deadline (100–5,000 ms).
Every capability/action requires confirmation. Unknown fields, alternative
authority/phone policies, unregistered operations and permission/version changes
are rejected. `hybridPayloadFromDocument(document, approvedOperations)` can
project such an explicitly approved canonical document; its default still
refuses capability documents.

The current managed `HybridDeliveryService`/`ProductionService` deliberately
remains capability-free. The opt-in governed publication path below adds signed
business provenance for that supported subset; it does not authorize business
API/provider actions. The local proof issues sandbox-only synthetic signed
operation releases using its own in-memory fixture authority; it does not create
a managed Production approval or silently bypass that gate. No production
composition change is required or authorized by this package feature.

Customer-side action configuration is an absolute **owner-private regular file**
outside the immutable package:

```text
{
  scope, payloadDigest,
  resultKey: "<64 hex characters; independent local result-authentication key>",
  machinePublicKey: "<approved Ed25519 public SPKI PEM>",
  credentials: { "<exact signed credential reference>": "<absolute private file>" }
}
```

Only exact approved credential references are allowed. Each credential file is
owned by the runtime UID, has no group/other permissions, is bounded to 4 KiB
and is opened without following a final symlink. Neither configuration, private
machine keys nor credential values enter the signed release/archive or delivery
requests. Preserve the independent result key across restarts/recovery.

For an action-enabled installation, append `<private-actions.json>` to
`start`, `step` and `status`. Start/step still never send HTTP. Confirmation must
first produce the canonical pending invocation. Then:

```text
node <package>/runner.ts authorize <trust.json> <state.json> <private-actions.json> <private-machine-key.pem>
node <package>/runner.ts execute   <trust.json> <state.json> <private-actions.json> <signed-proof.json>
node <package>/runner.ts usage     <trust.json> <state.json> <private-actions.json> <private-machine-key.pem>
```

`authorize` returns a `proof` envelope; transfer that envelope unchanged to
`signed-proof.json`. Alternatively an approved external machine signer can issue
the same `servinexa.machine-action/1` contract. Its signature covers exact scope,
enrollment, current release-envelope digest, invocation/request digests,
monotonic command sequence and an at-most-60-second window. Proof generation
does not reserve execution or make a network call.

`execute` rechecks package/release/freshness/revocation, confirmation and proof,
then validates input and all local configuration before fsyncing a one-send
reservation. It reuses the existing `ConnectorClient` and `PinnedTransport`;
the archive contains only these narrow transport adapters, not the API service.
Normal execution rejects private/loopback/metadata destinations, uses original
host certificate verification against pinned public IPv4 addresses, and never
follows redirects. Inputs are serialized as values, never credential templates.
Only bounded HTTP 200 JSON matching the exact output schema is terminal success.
All ambiguous/invalid/oversized/nonterminal replies become **unknown**, never
automatic retries or invented provider failures/success.

The reservation is persisted before any possible send, and the authenticated
result is persisted before applying it to the canonical engine. A process death
after dispatch leaves an unknown fence; after explicit owned lock recovery,
another fresh machine proof returns unknown without resending. Even reads are
one-send in this initial composition. No reconciliation command can synthesize
a successful business result: independent provider evidence and a separately
governed reconciliation workflow would be needed. Unknown actions keep the
checkpoint pinned and block release replacement. The retained invocation ledger
is bounded to 1,024 entries; exhaustion refuses another dispatch.

Each successfully persisted `start` also records **one conversation** event,
not one event per HTTP action, step, result or retry. Random execution IDs prevent
successive sessions from sharing invocation identities. Usage event IDs are
stable and retained with the state; repeated `usage` returns the same machine-
signed `servinexa.hybrid-usage/1` report without duplicates or entered values.
The ledger is capped at 256 conversations and refuses another start rather than
discarding unacknowledged evidence.

These reports are explicitly **nonbillable telemetry**. They do not feed the
central invoice ledger, settle customer overage, or enforce a central remote
spend cap. No billable HTTP-action metric is invented. The optional central
collector below authenticates exact approved collectors and pinned machine
signatures, durably deduplicates events and returns signed acknowledgements.
It does **not** apply any business/channel authority, accepted commercial
metric/period/rate, entitlement, spend allowance or invoice mutation.
Restoring an old disk image still requires high-water
reconciliation; local files cannot prove remote usage completeness.

### Optional central nonbillable telemetry collector

Source includes the canonical API path `POST /control/api/hybrid/usage` and
authenticated `GET /control/api/hybrid/usage/config`. The production factory
wires them only when explicitly configured; the config endpoint reports
`configured: false` by default. A configured endpoint is not a healthy/approved
deployment claim. This path does not depend on or enable billing, providers,
business publication, end-user authority, payment collection or hybrid delivery.
No live activation, provisioning or customer-network acceptance is implied.

Activation requires **all** of:

- `SERVINEXA_HYBRID_USAGE=nonbillable-telemetry`;
- `SERVINEXA_HYBRID_USAGE_APPROVED` exactly equal to existing `DEPLOY_ID`;
- `SERVINEXA_HYBRID_USAGE_CONFIG_FILE`: absolute operator-owned regular file,
  at most 64 KiB, mode `0600`/stricter, owned by root or the API effective user,
  and not a symlink.

The file is strict, duplicate-key-refusing JSON with exactly these fields
(placeholders are not authority):

```json
{
  "schemaVersion": 1,
  "deployment": "<exact DEPLOY_ID>",
  "acknowledgementKey": {
    "path": "/protected/operator-owned/root-private.pem",
    "keyId": "<SHA-256 of Ed25519 public SPKI DER>"
  },
  "pins": [{
    "scope": {
      "tenantId": "<exact tenant>",
      "applicationId": "<exact application>",
      "runtimeId": "<exact runtime>",
      "environment": "production"
    },
    "enrollmentId": "<exact enrollment>",
    "bindingId": "<existing binding in this application>",
    "keyId": "<SHA-256 of approved machine public SPKI DER>",
    "publicKey": "<approved machine Ed25519 public PEM>",
    "releaseIds": ["<explicitly approved release>"],
    "collectors": [{"actorId": "<existing exact server-issued actor ID>", "role": "admin"}],
    "approval": {
      "reference": "<external telemetry approval reference>",
      "approvedBy": "<approving operator reference>",
      "approvedAt": 100,
      "expiresAt": 200
    }
  }]
}
```

There are at most 32 distinct scope/enrollment pins, 256 release IDs per pin and
16 exact collector actor/role pairs per pin. Environment must be exactly
`sandbox` or `production`, and must match the persisted application's environment;
the existing binding must belong to that tenant/application. Windows last at
most 30 days, start inclusively and expire exclusively. Every event's integer
`startedAt` must fall within that window and not in the future. The `/1` export
has no signed issue/expiry timestamp, sequence, channel or deployment field:
the operator-owned configuration supplies central deployment, enrollment,
binding, allowed releases and acceptance/event-time limits. It does not derive
trust from a public key supplied beside an export, infer an underlying business
channel, or independently prove a conversation happened.

Collectors use the existing Bearer Google session verifier and transactional
session revalidation. A configured customer `admin` must belong to the exact
tenant; a configured Servinexa `operator` must have no customer tenant. Both
require an explicitly listed exact actor ID and non-development identity.
Another Developer in the same workspace is **not** implicitly authorized.
No unattended machine-collector authentication or new service-token permission
is implemented. Never put a customer/operator session into the Runtime package.
The package still performs no automatic telemetry upload or polling.

Each POST accepts **one raw signed export envelope**, not the surrounding CLI
output or a batch: body at most 64 KiB, at most 256 events, no duplicate JSON
keys, unknown fields, duplicate event/execution IDs, ambiguous numbers or
non-telemetry purposes. Signatures verify against the protected machine pin.
Scope, enrollment, event data and release changes cannot be hidden behind a
valid signature over another payload. Existing canonical HTTPS ingress protects
collector Bearer credentials; do not expose the plaintext backend directly.

Persistence is separate from billing: `hybrid-usage/0001_nonbillable_receipts.sql`
adds immutable event fingerprints and exact signed receipt documents. There is
no startup DDL. After separate explicit schema authorization, the existing
deployment/database identity guards protect the additive provisioner:

```sh
# Requires the existing production environment and separately approved DEPLOY_ID.
SERVINEXA_HYBRID_USAGE_SCHEMA_APPROVED="$DEPLOY_ID" \
  node apps/api/dist/bootstrap/provision-hybrid-usage.js
```

Schema provisioning alone leaves telemetry disabled. When enabled, startup
verifies the source digest. Transactions serialize one central
deployment/tenant/application/runtime/environment scope, deduplicate event **and execution**
IDs, and reject changed content, enrollment or binding for an existing event.
Any conflict rolls back the entire export, including otherwise new events.
The API acknowledges only after commit; lost replies, concurrent replay,
overlapping exports and reconstructed API instances reuse durable receipts.
Approval/session checks remain mandatory on retries; expired/revoked collector
authority does not grant access merely because a receipt exists. Immutable
receipt/event history is retained; no automatic deletion/retention policy or
remote completeness guarantee is introduced.

Acknowledgements are root-signed `servinexa.hybrid-usage-ack/1` envelopes over
the exact export digest, scope, enrollment, receipt ID, acceptance time and all
accepted event IDs, explicitly marked `nonbillable-telemetry`. The protected
acknowledgement private-key file has the same owner/private/no-symlink bounds
and an exact Ed25519 public-key pin, independent of every pinned machine signer.
For the packaged consumer, this must be the
root already pinned in `public-trust.json`; an arbitrary key included with a
response is never trusted. Retain the old trusted root and accepted receipts
when planning signing-key rotation; changing the Runtime's pinned root requires
separately governed trust distribution.

An authorized collector transfers `.report` from the `usage` output and saves
the canonical API's complete signed response. Only then run:

```sh
node <package>/runner.ts usage-ack <public-trust.json> <state.json> \
  <raw-usage-export.json> <signed-central-ack.json>
```

`usage-ack` checks the pinned root signature, exact report digest, complete
accepted-ID list, scope/enrollment and local event contents before an atomic
state-file replacement. It removes **only unchanged events from that accepted
export**, preserving later/unaccepted conversations. Repeated consumption is
safe; invalid, forged, partial or conflicting acknowledgements remove nothing.
It never changes execution, release, commercial or end-user authority. Operators
must retain exports until a valid receipt is consumed; a network failure is not
an acknowledgement.

Focused source verification (owned disposable PostgreSQL only):

```sh
pnpm exec vitest run tests/http/hybrid-usage.test.ts
node tests/postgres/run.ts --hybrid-usage
node --test tests/hybrid/actions.test.ts
```

This `/1` path still does not support billable ingestion or period/rate
allocation. The independently approved `/2` subset below is separate.
This collector does not confer business-action/end-user channel authorization;
the separately governed online WebChat broker below supplies one bounded path.
Completeness/reconciliation,
autonomous collector credentials and customer-network operational qualification
remain unsupported. Never relabel `/1` telemetry as billable or use an
acknowledgement as production/business authority.

To retain an actual extracted-package HTTPS action/restart/usage proof:

```sh
SERVINEXA_HYBRID_ACTION_PROOF_OUTPUT=scripts/hybrid-artifacts/actions-proof-UNIQUE \
  node --test tests/hybrid/actions.test.ts
```

The owned synthetic server verifies the real request and credential, returns a
schema-valid or invalid response, and holds a request while its client process
is killed. Separate package processes prove confirmation, machine-proof
rejection, unknown fencing after restart and duplicate-free conversation
telemetry. The injected loopback CA/transport is sandbox-fixture-only and has no
CLI flag; normal CLI execution refuses that destination. Synthetic credential,
action configuration and private-key files are removed from retained evidence.
This is not customer-network or phone-verification acceptance.

### Expiry, revocation, rollback and recovery

- Every start, step and status rechecks enrollment, signed authority freshness,
  release expiry, package integrity and payload hash. Expiry is exclusive;
  future-issued records and clock regression below the committed high-water
  time are refused. There is no expiry grace or implicit offline fallback.
- A newer root snapshot can refresh an expired authority lease. Older or
  same-sequence conflicting snapshots are rejected; an identical snapshot is
  idempotent and does not extend its signed expiry.
- Refresh durably records enrollment/release/key revocations even when the
  active release becomes unusable. Observed revocations accumulate and cannot
  be cleared by omission in later snapshots. Capacity is bounded to 1,024 IDs
  per category; exhaustion durably disables the enrollment instead of retaining
  usable stale authority, and requires operator-led re-enrollment/reconciliation.
  Disconnected Runtime cannot learn new revocations before transfer; the
  freshness lease bounds that exposure. Root revocation also stops execution.
- Release delivery sequence must strictly increase. Normal publication sequence
  must advance; rollback requires a **newly signed** higher delivery sequence
  with `mode: rollback`, the exact current signed-envelope digest in
  `rollbackFrom`, and the exact target publication/payload. Replaying a previous
  release is never rollback authority. Revocation/expiry never auto-selects an
  older release. An incomplete checkpoint blocks changing releases.
- A per-state exclusive directory lock serializes local commands. Writes use an
  exclusive `.next`, file fsync, atomic rename and directory fsync; no provider
  writes exist to redispatch. Interrupted `.lock`/`.next` markers fail closed.
  Installation files are bounded to 1 MiB; oversized candidate writes are refused
  before creating `.next`, preserving the last readable committed checkpoint.
  Do not auto-remove them or automatically retry an ambiguous operation.
  An operator must establish that no writer exists, inspect the committed state
  and reconcile/quarantine only that installation's markers before recovery.
- Back up the entire state file while quiesced, plus immutable package and public
  trust. Restore under the same pins, then transfer a **fresh** signed authority
  snapshot before resuming; never start two writers against the same state.
  A local backup preserves its own sequence/revocation history, not later
  history. Trusted reconciliation against independently retained latest
  high-water/revocation records is mandatory after restoring an older backup.
  A malicious host administrator, restored disk image or rolled-back system
  clock is not defeated by a local file: there is no TPM/remote monotonic counter.

### Approval-gated platform handoff

`HybridDeliveryService` calls the **existing** `ProductionService` guarded
publication callback: current external workspace approval, bound administrator,
unexpired activation and the exact current binding/version/fingerprint grant
must all pass. It separately calls `BillingService.assertEntitled` using the
guard's scoped entitlement reader, even if the existing optional production
billing hook is absent. This is commercial admission only, not a payment or
usage mutation. Issuance does not introduce another approval record or customer
role. Developer accounts cannot enroll, issue or revoke; authenticated Operators
are revalidated through the existing production identity port.

The issuer selects the current immutable publication through the existing
`ControlRepository`; caller-supplied publication approval, fingerprint, payload
or grants are not accepted. The initial supported scope is **Production and the
existing capability-free Web Chat publication gate**, not an approval to enable
USSD, WhatsApp or external provider execution. Runtime placement does not change
that gate.

The optional TLS composition registers these routes:

| Route                                                                                 | Authorization                                                                                                                            |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /control/api/hybrid/enrollments`                                                | Verified Operator; current production/commercial admission; public SPKI Runtime key only                                                 |
| `GET /control/api/hybrid/tenants/:tenant/applications/:application/runtimes/:runtime` | Verified Operator; bounded recovery/status metadata, not workflow or credentials                                                         |
| `POST .../releases`                                                                   | Verified Operator; expected revision, explicit mode/reason and fresh production/commercial checks                                        |
| `POST .../renewals`                                                                   | Verified Operator; expected revision/reason, fresh production/commercial checks, unchanged approved publication and unexpired enrollment |
| `POST .../revocations`                                                                | Verified Operator; expected revision/reason; remains available after commercial/business withdrawal                                      |
| `POST /runtime/api/hybrid/delivery`                                                   | Actual TLS socket plus signed enrolled-machine request; no Developer/Operator session impersonation                                      |

Enrollment uses the existing signed contract, binds one public Runtime
authentication key in the server's scoped record, and lasts no longer than
24 hours, the current workspace/activation approval or the admitted commercial
period. Root, release-signing and
Runtime authentication keys must be separate. Private PEM input is rejected.
Runtime requests sign `servinexa.delivery-request/1`, exact scope/enrollment ID,
a strictly increasing safe-integer sequence and an at-most-60-second validity
window. The server persists the accepted sequence before replying; concurrent
and post-restart replay cannot retrieve another bundle. Pending authenticated
retrieval before issuance returns no release and does not revoke enrollment.

Every retrieval rechecks the existing production/publication/commercial gates
and issues a fresh root freshness snapshot of at most 300 seconds, bounded by
current approval, commercial period and enrollment expiry. A release never
outlives its enrollment, admitted commercial period, approval or seven-day
contract limit. A scoped entitlement reader is mandatory so that expiry is
derived from the same existing admission snapshot. Retrieval does **not** extend the signed
release's expiry. Policy denial, publication drift or explicit revocation
durably revokes that enrollment and returns only a signed stop snapshot, never
the workflow. Recovery of eligibility does not automatically undo revocation.
Transient infrastructure errors do not mint fresh authority.

An Operator can explicitly renew a still-live, non-revoked enrollment before its
deadline, after extending the existing business/technical/commercial approvals
as needed. Renewal must strictly increase expiry. The pinned root signs an exact
old-to-new enrollment digest transition and, when active, a newly signed lease
for the **same** release ID/sequence, publication, provenance and payload.
Runtime ID, machine key, enrollment ID, package digest, delegated key, offline
limit, request sequence and accumulated revocations are unchanged. Renewal is
audited and revision-fenced; publication drift, expiry, suspension and revocation
refuse it. There are at most eight retained renewal links per installation.
Beyond that bound, or after expiry/revocation, explicitly provision a new
installation scope with trusted reconciliation; never reset an existing record.

Signing-key rotation is staged, not an automatic trust replacement. Configuration
pins one active root/release pair plus at most four retained private keys per
role. Existing enrollments continue signing with their original pinned root and
delegate; new enrollments use the active pair. Runtime-authentication enrollment
rejects **all** current/retained signing keys. Removing a retained signer makes
operations needing it fail closed without advancing replay state. Move to a new
root/delegate only through an explicitly enrolled new installation scope and
independently distributed public pins; neither renewal nor an HTTPS response
can silently replace trust or move an incomplete session to different code.

`FileHybridDeliveryRepository` provides a bounded single-host control-plane
adapter: per-scope atomic/fsynced commits, exclusive locks, retained replay
high-water and the last 128 operator audit entries. It refuses interrupted
writes and scope mismatches. It is not a multi-replica database, immutable audit
archive or protection against administrator/disk rollback. Reconcile retained
high-water/revocations before restoring its backup, just as for Runtime state.

The package also includes `retrieveHybrid` in `retrieve.ts`: an explicit
outbound HTTPS POST to one operator-provisioned origin, normal certificate
verification or an explicitly supplied CA, five-second total deadline, bounded
request/response sizes, no redirects and no credential/session export. The
returned records remain untrusted until the existing Runtime checkpoint
admission verifies them. This low-level helper does not read private keys,
reserve sequences or automatically poll/retry. The packaged `sync.ts` command
owns key-file validation, durable reservation and checkpoint admission when used
instead of calling the transport helper directly.

The sequence reservation is part of the local state backup. Never restore an old
counter or initialize a second counter for the same enrollment. Before migrating
manual/helper-based retrieval to synchronization, reconcile against the server's
Operator-only `requestSequence` status and independently retained high-water
records while quiesced. Older installation files without a client counter start
at zero; that is safe only when no request was previously sent for that enrollment.
Server replay refusal does not authorize resetting either ledger or silent
re-enrollment. Lease renewal follows the signed transition procedure above;
expiry, revocation and trust replacement require the new-scope procedure.

The focused API tests use real production/commercial policy services with
isolated synthetic repositories, not supplied approval booleans. A real
loopback TLS test enrolls/issues through the HTTP adapter, retrieves with an
Ed25519 Runtime request and a verified synthetic certificate, admits the release
through the packaged synchronization CLI into the durable checkpoint, then proves
a commercial stop prevents the next transition. A synthetic post-commit HTTP
failure proves the next fresh CLI process reserves a higher request sequence;
repeated delivery preserves the waiting checkpoint. Other focused tests cover
exact rollback, auth, scoping, request/revision replay, lost replies, pinned
release changes, stop persistence despite malformed payload and capacity refusal
without stranding unreadable state. Node contract/package tests remain a separate
runner.

To retain a fresh synthetic HTTPS handoff archive and `proof.json`:

```sh
pnpm exec vitest run --config tests/hybrid/proof.config.ts
```

The printed directory under `scripts/hybrid-artifacts/platform-handoff-*` is
owned by that proof. Synthetic TLS and local Runtime request-key files are removed
after the listener closes. The protected-key composition proof also creates
synthetic control-plane signing-key files and removes them on completion.
This proves local
TLS and guarded handoff, **not customer connectivity, internet exposure, GCP
registration or a customer installation**.

### Callable composition and configuration

`apps/api/src/config/hybrid-delivery.ts` exports
`HybridDeliveryConfiguration` and `hybridDeliveryConfiguration(env)`.
Unset/`disabled` `SERVINEXA_HYBRID` returns `undefined` without opening files.
Enabling requires `SERVINEXA_HYBRID=delivery` and
`SERVINEXA_HYBRID_APPROVED` exactly matching the existing `DEPLOY_ID`, plus:

- `SERVINEXA_HYBRID_STORE_DIRECTORY`: preprovisioned absolute private directory.
- `SERVINEXA_HYBRID_ROOT_KEY_FILE` / `SERVINEXA_HYBRID_ROOT_KEY_ID` and
  `SERVINEXA_HYBRID_RELEASE_KEY_FILE` / `SERVINEXA_HYBRID_RELEASE_KEY_ID`:
  independent Ed25519 private PEM files and their exact public-SPKI SHA-256 pins.
- `SERVINEXA_HYBRID_TLS_KEY_FILE` / `SERVINEXA_HYBRID_TLS_CERTIFICATE_FILE`:
  independent TLS identity and certificate chain.
- Optional `SERVINEXA_HYBRID_RETAINED_ROOT_KEYS` /
  `SERVINEXA_HYBRID_RETAINED_RELEASE_KEYS`: JSON arrays of `{path,keyId}`,
  at most four per role, all unique across both roles.
- Optional `SERVINEXA_HYBRID_HOST` (default loopback `127.0.0.1`; explicit
  wildcard/IPv6 binds supported), `SERVINEXA_HYBRID_PORT` (default `8443`,
  range 1024–65535), and `SERVINEXA_HYBRID_CONCURRENCY` (default 16, range 1–64).

`apps/api/src/bootstrap/hybrid-delivery.ts` exports `createHybridDelivery`.
Construction loads bounded regular files, checks owner-private signing/TLS keys
and store permissions, verifies signing-key pins and role separation, and
constructs the repository/publication/service/HTTP adapters. It does not generate
keys, create a store, change business approval, bind a socket or start polling.
The returned `start()` explicitly opens a separate TLS-only listener; `close()`
closes it. Requests have 8 KiB bodies, bounded concurrent admission/connections
and finite connection/request/keepalive timeouts. Errors do not expose file
contents, authored workflows or keys.

The central production configuration needs only this optional property:

```ts
hybridDelivery?: HybridDeliveryConfiguration;
```

Parse it with `hybridDeliveryConfiguration(env)`. The optional production factory
integration, using the existing services rather than replacement authorization,
is:

```ts
const hybrid = createHybridDelivery(config.hybridDelivery, {
  production,
  commercial: billing,
  control: control.options.repository,
  identity,
  clock,
  newId,
});
if (hybrid) {
  app.addHook("onReady", async () => {
    await hybrid.start();
  });
  app.addHook("onClose", async () => {
    await hybrid.close();
  });
}
```

The factory uses the existing authoritative session verifier for Operators and
mandatory scoped commercial admission. Runtime requests still require their own
enrolled-machine proof and an actual TLS socket. Do not register this adapter on
the shared plaintext backend or trust caller `X-Forwarded-Proto`. An explicitly
approved TCP/TLS-pass-through route can reach the dedicated listener without
changing this boundary. No live listener, proxy or firewall change is authorized.

Root tooling should run `pnpm exec tsc -p tests/hybrid/tsconfig.json`, retain
`node --test tests/hybrid/*.test.ts`, add the separate
`pnpm exec vitest run --config tests/hybrid/vitest.config.ts` selector, and lint
the owned hybrid application/HTTP/infrastructure/scripts/tests. No root package
or shared configuration changes are required by the implementation itself.

### Governed managed business publication

The source now has a separately opt-in **managed business publication** approval
path. Its baseline supports capability-free Production Web Chat definitions
in a machine-operated packaged Runtime. The separately approved online HTTP
broker below is a different, phone-authorized subset. The baseline does **not** make a local
operator-machine operation into a customer/end-user business action, create a
Google actor, verify a phone owner, authorize a provider or enable billing.
Legacy unmarked deliveries and the sandbox operator-machine fixture retain
their previous behavior and make no new business-authority claim.

After the existing hybrid delivery configuration is independently approved,
enable this additional policy only with:

- `SERVINEXA_HYBRID_BUSINESS_CONFIG_FILE`: absolute operator-owned regular JSON
  file, final symlink refused, root/API effective-user ownership, mode `0600`
  or stricter, at most 64 KiB.
- `SERVINEXA_HYBRID_BUSINESS_APPROVED`: exactly the existing `DEPLOY_ID`.

The strict file is `{ "schemaVersion": 1, "deployment": "<exact DEPLOY_ID>",
"pins": [...] }`; duplicate JSON keys/approval references/release IDs,
unknown fields and more than 32 pins are refused. Each pin contains exactly:

| Field | Required exact protected authority |
| --- | --- |
| `scope` | `{tenantId, applicationId, environment: "production", runtimeId}` |
| `bindingId`, `versionId` | Existing tenant/application binding and its current immutable version |
| `fingerprint` | SHA-256 canonical digest of `{binding, version}` returned from the current publication reader, including its full binding policy |
| `definitionDigest`, `capabilitiesDigest` | Canonical parsed definition digest (also the immutable version fingerprint), and digest of the parsed capability array |
| `enrollmentId`, `runtimeDigest`, `machineKeyId` | Exact issued enrollment, Runtime-package digest and enrolled machine public-SPKI SHA-256 pin |
| `releaseId`, `approvalRef` | Explicit new release identity and distinct external business-publication approval reference |
| `approvedAt`, `expiresAt` | Integer epoch window, inclusive/exclusive, at most 30 days |
| `marketProfileId`, `eligibility` | Existing exact application/environment market assignment and `{country, sector, channel, provider, runtime_placement, processing_region}` |

Currently `eligibility.channel` must be `web_chat`, `provider` must be `none`
and `runtime_placement` must be `hybrid`. They are not inferred from a country,
workspace policy, another app or a managed-GCP eligibility entry. The existing
protected commercial-market catalog must independently approve that exact
application assignment, profile and current hybrid placement window.

The Operator first obtains the ordinary approved enrollment, prepares the exact
protected business pin against that enrollment/publication/package/machine and
reloads the explicitly configured delivery process. The existing release POST
then accepts an additional `businessApprovalRef` field:

```json
{
  "revision": 1,
  "reason": "External approved business publication reference",
  "mode": "advance",
  "rollbackFrom": null,
  "businessApprovalRef": "<exact protected approvalRef>"
}
```

The reference does not supply or grant authority: it selects exactly one
protected pin. The protected `releaseId`, rather than a caller-generated new
identity, is used for that artifact. Missing policy, changed scope, binding,
version, fingerprint, definition/capability digest, enrollment, Runtime digest,
machine or market assignment refuses issuance. An ordinary release cannot
silently downgrade an already business-marked enrollment. Existing monotonic
release/publication and explicit rollback rules still apply; approving an old
unmarked version does not retroactively convert a stored release.

Issuance and every authenticated machine delivery enter the **actual**
`ProductionService.executeApprovedPublication` guard. The existing bound
Developer, external workspace approval, Operator activation/current grant,
application lifecycle/current publication and scoped commercial-entitlement
checks remain mandatory. No fake actor or alternative approval registry replaces
them. The existing transactional validation context carries current approval
and activation revisions; protected business/market approval is checked again
inside the existing file-store transaction. The delegated release signature
covers `payload.business`, including exact scope/content/capability/enrollment/
release/Runtime/machine provenance, source approval/market references, the
exact approved market-scope digest and
workspace/activation revisions. Its expiry is bounded by all those approval
windows and the enrollment. Ordinary lease renewal cannot replace/extend this
provenance; a business authority extension requires a separately approved new
release/enrollment under the existing monotonic publication/rollback rules.

If publication/lifecycle/activation/workspace approval, policy or pin is
withdrawn, expired, changed or absent, the next authenticated delivery returns
durable signed stop authority with no release/payload. A reconstructed delivery
process preserves that stop. It does not silently restart on reapproval.
Offline clients cannot observe a new central revocation instantly: existing
signed authority/offline leases still bound that interval. Operational
revocation distribution/anti-rollback reconciliation remains mandatory.

The Runtime verifies exact definition **and capability-array** digests,
publication fingerprint, scope, enrollment/release/package identities,
approval window and `phonePolicy: "no-end-user-authority"` before admission and
every baseline start/transition. Business-marked capabilities/operations are refused
by those baseline commands;
existing local operator-machine grants cannot authorize a business action.
The packaged commands additionally require possession of the actual enrolled
private machine key in an external owner-private file:

```sh
node <package>/runner.ts start  <trust.json> <state.json> <enrolled-private-key.pem>
node <package>/runner.ts step   <trust.json> <state.json> <input.json> <enrolled-private-key.pem>
node <package>/runner.ts status <trust.json> <state.json> <enrolled-private-key.pem>
```

Installation alone is not execution permission. Missing/wrong machine keys,
expired/revoked authority or a mismatched definition/capability/package cannot
start business-marked content. A pure Runtime caller must supply a machine-key
identity established by its trusted I/O/authentication boundary; merely knowing
a public key is not proof of possession. One-shot `sync.ts` checks that the
delivered business machine pin matches its actual signed request key.
`businessProvenance` in status output records provenance/expiry, not a new
end-user/phone permission or a continuously online health claim. Key custody
and administrator/disk-copy resistance still require customer qualification.

Focused owned verification:

```sh
pnpm exec vitest run tests/http/hybrid-business.test.ts
node tests/postgres/run.ts --hybrid-business
node --test tests/hybrid/release.test.ts
```

The PostgreSQL proof uses actual canonical Operator/customer session verification,
workspace approval/activation, protected market policy, TLS machine delivery and
an extracted Runtime archive. It demonstrates denial before approvals,
definition/capability/machine/enrollment/version fences, revocation/reconstruction
and zero remote billing usage without the separate settlement opt-in. The same
proof additionally exercises the `/2` opt-in described below. It uses synthetic
owned sessions/data, not real Google/provider/customer-network acceptance.

**Still unsupported:** business capability/provider execution, human/channel
session authority, phone verification, hardware attestation and operational
customer-network qualification. `/1` remains explicitly nonbillable even for a
business-marked publication.

### Optional managed hybrid conversation settlement

The separate `servinexa.hybrid-usage/2` protocol can settle one conversation
quantity per **explicitly opted-in start of an approved capability-free Web Chat
publication** on the enrolled packaged machine. This is not a verified human
interaction, provider message, business HTTPS operation or proof of completeness.
Its `ManagedConversation.source.surface` is `hybrid`, not a fabricated managed
website/channel session. It records usage in the existing central billing ledger;
it neither collects money nor issues a legal invoice.

All existing delivery, business-publication and collector approvals remain
mandatory. Additionally require:

- Existing `SERVINEXA_BILLING_METERING=managed`.
- `SERVINEXA_HYBRID_SETTLEMENT=managed-web-chat`.
- `SERVINEXA_HYBRID_SETTLEMENT_APPROVED` exactly equal to `DEPLOY_ID`.
- `SERVINEXA_HYBRID_SETTLEMENT_CONFIG_FILE`, an absolute protected regular
  owner-private JSON file, at most 64 KiB, using the collector's bounded
  no-final-symlink file reader.
- The collector acknowledgement key must be the delivery/Runtime's already
  pinned root. Missing actual Production, governed business delivery, billing
  repository or application market catalog fails construction.

The closed configuration root is `{schemaVersion: 1, deployment: "<DEPLOY_ID>",
pins: [...]}`. At most 32 distinct reference/scope-enrollment pins are allowed.
Each pin is exactly:

```text
kind: "servinexa.hybrid-conversation-authority/1"
purpose: "billable-managed-conversation"
deployment, reference, approvedBy
scope: {tenantId, applicationId, runtimeId, environment: "production"}
bindingId, enrollmentId, releaseId, runtimeDigest, businessDigest, machineKeyId
businessApprovalRef, entitlementDigest, periodId, planId, planDigest
approvedAt, expiresAt
```

Digest fields are canonical SHA-256 digests of the **complete actual** signed
business payload provenance, current `WorkspaceEntitlement`, and immutable
normalized stored `CommercialPlan`, respectively. They are not HTTP-supplied
prices, market defaults, enrollment consent or estimates. The protected approval
must separately authorize that exact commercial entitlement/period/pricing.
`machineKeyId` is the actual enrolled public-SPKI pin. Collector scope, binding,
enrollment, machine and allowed release pins must also match exactly.

The integer inclusive/exclusive approval window lasts at most 30 days and must
be contained in both the current billing period and signed business approval.
Each authority request and export rechecks actual Production workspace approval,
bound Developer, Operator activation/current grants, lifecycle/current publication,
enrollment/release/package/machine, current business-provenance revisions and
application-scoped hybrid market eligibility. Plan currency and precision must
match that market. Expired, revoked, replaced or mismatched authority refuses
even a previously accepted export; having an old receipt is not fresh permission.

An authorized collector requests `POST /control/api/hybrid/usage/authority`
with exactly `{reference: "<protected settlement reference>"}`. This returns the
root-signed exact configured authority only after those guards pass. Transfer
the signed file, not a control-plane session, to the enrolled machine:

```sh
node <package>/runner.ts start-billable <trust.json> <state.json> \
  <signed-conversation-authority.json> <enrolled-private-key.pem>
node <package>/runner.ts usage-billable <trust.json> <state.json> \
  <signed-conversation-authority.json> <enrolled-private-key.pem>
```

`start-billable` validates root signature, exact installed business provenance,
scope/release/package/machine and expiry before starting the canonical engine.
The checkpoint and distinct pending billable queue are persisted together.
Ordinary `start` and the existing operator-machine action fixture stay
nonbillable. Old `conversationUsage` entries are never migrated or promoted.
The queue holds at most 256 events and fails closed at capacity.

`usage-billable` returns `.report`, a machine-signed `/2` envelope containing
that complete signed authority, `metric: "conversation"`, explicit billable
purpose, issued/expiry times (at most five minutes) and exact event/execution,
release and admission-time fields. Exporting does not remove anything.
An authorized collector POSTs that raw envelope to the existing canonical
`/control/api/hybrid/usage` endpoint (64 KiB, 256 events, strict duplicate-key
refusal). Events must be inside the exact approved period/window and not future.

Actual Production row locks and the enrolled-file guard remain held while a
**single PostgreSQL client/transaction** persists every immutable source event,
its unique central `BillingUsage` record, period counters and root-signed receipt.
The existing managed conversation meter enforces included allowance and approved
overage/cumulative-rounded spend caps under the shared tenant finance lock.
Any refused/conflicting event rolls back the complete export, including counters.
Changed scoped event/execution replay conflicts; successful concurrent/restarted
replay returns the original receipt without another charge. A stable billing
source identity also prevents rebilling a copied execution under another central
deployment. There is no retrospective period reassignment or automatic repricing.

Only a root-signed `servinexa.hybrid-usage-ack/2` binds acceptance to the exact
export/authority digests, scope/enrollment, receipt, time and complete accepted-ID
list. Save that response before consuming:

```sh
node <package>/runner.ts usage-billable-ack <trust.json> <state.json> \
  <raw-billable-export.json> <signed-central-ack.json>
```

The consumer removes only unchanged accepted events from the separate billable
queue. Forged/conflicting receipts remove nothing; later/unaccepted events remain
pending and repeated acknowledgement is safe. A previously obtained valid receipt
can be consumed after expiry; an expired/revoked approval cannot recover a lost
receipt through ingestion. Pending is not proof of acceptance or zero usage.
Local starts do not reserve central allowance: an offline batch can exceed the
remaining budget and be refused in full, remaining pending for reconciliation.

No startup DDL occurs. After separate explicit authorization and existing billing
schema provisioning, provision only the additive source/receipt tables:

```sh
SERVINEXA_HYBRID_SETTLEMENT_SCHEMA_APPROVED="$DEPLOY_ID" \
  node apps/api/dist/bootstrap/provision-hybrid-settlement.js
```

The provisioner verifies deployment/database identity and the existing billing
schema; provisioning alone enables nothing. Enabled startup verifies the migration
source digest. Configuration, bounded-expiry failures, duplicate/conflicting
replay, actual concurrent/reconstructed PostgreSQL/API billing, atomic
allowance/overage refusal and extracted-package signed queue consumption are
covered by `tests/http/hybrid-business.test.ts` and the owned
`node tests/postgres/run.ts --hybrid-business` selector.

Remaining gates: hardware/tamper attestation, completeness and late/lost-receipt
reconciliation, reservation of offline allowance, authenticated end-user/channel
transport, business/provider capabilities, legal invoicing/payment settlement,
unattended collector authority and customer-network operational qualification.
Neither machine enrollment nor `/1` telemetry authorizes this `/2` path.

### Private hybrid WebChat: confirmed HTTP with customer-owned Verify

A separate, disabled-default **online control broker** supports confirmed
HTTP-only customer-owned WebChat workflows. The extracted customer Runtime
executes the existing canonical `TrustedExecutionService` and
`HttpCapabilityExecutor`, with a durable owner-private local invocation journal.
Definitions, sessions, confirmation evidence, invocation claims/dispatch/results,
endpoint registrations and endpoint credentials execute or remain on that host.
Business HTTPS originates in that Runtime process, not the central API. Central
holds publication governance, atomic conversation admission/billing, actual
customer-owned Twilio Verify and exact signed permission consumption/ack control;
it has no business HTTP executor, endpoint registrations or endpoint secrets.
This is not offline execution: online current approval and fresh Verify are
mandatory before each action. An enrolled machine authenticates the SDK; it is
**not** an end user, consent, phone ownership or a provider assertion.

The immutable Production binding must explicitly carry
`runtime_placement: "hybrid"` and every HTTP action and referenced capability must
require confirmation. Ordinary managed WebChat entry points refuse this binding.
Create it through the existing authenticated
`POST /control/api/connect/apps/:appId/channel-bindings` with
`{channel:"web_chat",version_id:"<immutable version>",name:"<name>",runtime_placement:"hybrid"}`;
the normal actual workspace review/Operator activation workflow still applies.
The existing protected business pin additionally carries
`actionPolicyDigest: digest(policy)`. Its signed business provenance uses
`phonePolicy: "twilio-verify-per-action"` and the same policy digest. Definitions,
capability catalogs, enrollment/release/runtime digest and actual machine key
remain exactly pinned. Local `start`, `step`, `status` and operator-machine action
grants cannot execute this publication.

Independent broker configuration requires all of:

```text
SERVINEXA_HYBRID_WEB_CHAT=twilio-verify-broker
SERVINEXA_HYBRID_WEB_CHAT_APPROVED=<exact DEPLOY_ID>
SERVINEXA_HYBRID_WEB_CHAT_CONFIG_FILE=<absolute protected 0600 JSON file>
SERVINEXA_BILLING=invoice_first
SERVINEXA_BILLING_ADMISSION=enforced
SERVINEXA_BILLING_METERING=managed
```

The protected file is a strict, duplicate-key-refusing, at-most-64-KiB document:

```json
{
  "schemaVersion": 1,
  "deployment": "<DEPLOY_ID>",
  "pins": [{
    "scope": {
      "tenantId": "<tenant>", "applicationId": "<application>",
      "environment": "production", "runtimeId": "<runtime>"
    },
    "bindingId": "<binding>",
    "enrollmentId": "<enrollment>", "releaseId": "<release>",
    "runtimeDigest": "<sha256>", "machineKeyId": "<sha256>",
    "businessApprovalRef": "<protected business approval reference>",
    "approvedAt": 100, "expiresAt": 200,
    "policy": {
      "brokerOrigin": "https://approved-central-origin.example",
      "registrationDigest": "<sha256 of exact local registrations>",
      "grants": [],
      "phone": {
        "revision": 1, "account_sid": "AC<32 hex>", "service_sid": "VA<32 hex>"
      },
      "commercial": {
        "entitlementDigest": "<sha256>", "periodId": "<period>",
        "planId": "<plan>", "planDigest": "<sha256>"
      },
      "usage": {
        "kind": "servinexa.hybrid-online-conversation-usage/1",
        "approvalRef": "<explicit online conversation billing approval>",
        "approvedBy": "<commercial approver reference>",
        "approvedAt": 100, "expiresAt": 200
      }
    }
  }]
}
```

This shape illustration is deliberately not an activatable policy. Local
registrations must use existing exact `HttpIntegration` contracts, capability
digests, pinned public HTTPS egress, result mappings and approved success contracts;
central receives only their canonical digest. Grants are existing scoped
`CapabilityGrant` records, not end-user roles. Real app-scoped customer-owned
Twilio Verify credentials must already be
configured through the existing phone-verification settings; mock proof and
unmatched credentials/configuration revisions are refused. Entitlement/period
and normalized plan digests come from actual approved central billing records.
This HTTP path does **not** produce `/2` exports. Its independently approved
`servinexa.hybrid-online-conversation-usage/1` policy is required; its exact
approval window must lie within the machine/action pin. That policy is also
covered by signed `actionPolicyDigest`. Missing/expired online usage approval
or disabled actual managed-conversation billing refuses the broker; old
unmetered sessions are not silently converted or grandfathered.

On the first accepted `open`, the existing `managedConversationMeter` admits
exactly one `BillingUsage(quantity:"1", metric:"conversation")`. The source
contains exact application/binding/version/conversation plus enrolled runtime,
release/runtime digest, machine key, signed business/policy digests and usage
approval reference. The usage record, counters, sealed admission/session state
and signed initial reply commit on the same PostgreSQL client/transaction.
Quota/cap refusal or failed admission persistence rolls all of them back before
an action or phone challenge. Replayed/reconstructed admitted conversations
verify that exact durable usage receipt and cannot bill again. Full allowance
blocks new conversations, not continuation/recovery of already admitted ones;
current entitlement/lifecycle and per-action phone consent still apply.

The root-signed broker result and SDK output include
`usage:{kind:"servinexa.hybrid-online-conversation-receipt/1",usageId,periodId,metric:"conversation",quantity:"1",admittedAt,sourceDigest}`.
The stable usage ID is `runtime.hybrid.web_chat.<internal conversation ID>`.
This is conversation admission, not one charge per action, OTP, message, retry
or provider delivery. A cancelled/abandoned/unknown-outcome admitted conversation
still consumes its one unit. No offline tariff, HTTP-action pricing, payment
collection or legal settlement claim is made; `/1` telemetry and capability-free
`/2` settlement retain their distinct behavior.

Explicit additive schema provisioning, before enabling the broker:

```sh
SERVINEXA_HYBRID_WEB_CHAT_SCHEMA_APPROVED="$DEPLOY_ID" \
  node apps/api/dist/bootstrap/provision-hybrid-web-chat.js
```

The existing deployment/database guards and migration digest verification apply;
startup performs no DDL. Existing approved hybrid delivery, billing and durable
customer-owned phone configuration are required. No extra listener, public SDK
server, browser CORS policy or activation is created.

**Private SDK/UI integration hook.** With an actually enrolled/installed signed
package, a customer-owned backend invokes the exported `runHybridWebChat` adapter
or the equivalent CLI:

```sh
node <package>/runner.ts web-chat \
  <absolute trust.json> <absolute state.json> \
  <absolute action-policy.json> <absolute enrolled-private-key.pem> \
  <absolute operation.json> <absolute local-configuration.json> \
  [<absolute private CA.pem>]
```

Policy, machine key, operation, local configuration and optional CA files must be external,
owner-private regular files; mutable installation state stays outside the package.
The policy hash must match signed provenance, including the broker HTTPS origin.
Keep machine credentials, state/session secrets, operation phone/OTP values and
policy and local registrations on the customer backend, never in the browser or a shared log.
The local configuration is
`{registrations:{integrations:[<HttpIntegration>],credentialReferences:["CONNECTOR_<name>"]},credentials:{"CONNECTOR_<name>":"<absolute owner-private secret file>"},resultKey:"<64 hexadecimal characters>"}`.
Only `digest(registrations)` enters protected central policy. Secret files and
the local canonical-result HMAC key never enter the broker.
Pinned public production HTTPS remains the default. An exact signed
[`network` approval](customer-runtime-gateway.md) additionally permits bounded
customer-private RFC1918/ULA targets and a digest-pinned private CA; customer
placement alone never authorizes one. Loopback and metadata remain refused.
Owned loopback fixtures use a test-only certificate adapter, not a production
routing flag.
Use one owner-private SDK state per customer conversation, initialized from the
same signed enrollment/release files before `open`; never clone an already-open
session. A session is pinned to its complete original signed payload and
enrollment/release/machine identity. A changed publication/release requires a new
conversation, not rebinding a pending canonical invocation.
The SDK output exposes `conversationId`, `conversationExpiresAt`, interaction/revision, pending invocation/input digest,
phone step/error/expiry and permission expiry, not a phone number, OTP or secret.
The customer UI sends its own authenticated backend these operations:

- `{"operation":"open","input":{}}`: create a random private customer session.
- `{"operation":"input","input":{"event":<canonical event>,"revision":<last revision>,"turnId":"<unique turn>"}}`.
- After displaying the current action/input for explicit user consent,
  `{"operation":"confirm","input":{"invocationId":"<pending invocationId>","inputDigest":"<pending inputDigest>","confirmed":true}}`.
- `{"operation":"phone","input":{"value":"+<real E.164 number>"}}`, then another
  `phone` operation with the actual received verification code. `null` reads
  the current phone step; existing `"resend"`/`"0"` resend/cancel behavior applies.
- `{"operation":"execute","input":{}}`: SDK supplies its stored signed permission.
- `{"operation":"status","input":{}}` and
  `{"operation":"recover","input":{}}` never create another HTTP dispatch.

The customer backend must bind each session/CSRF token to one server-selected
private state file. The separately signed, disabled-default
[public gateway](customer-runtime-gateway.md) now supplies this listener and an
EN/FR phone/confirmation UI for anonymous verified-phone peers. It is not
account/resource authorization. Browser messages cannot choose file paths,
machine keys, central envelopes or another peer's state. The central random
`sessionSecret` stays in private backend state, not in a browser token.

Each action requires new explicit confirmation and a fresh real Twilio Verify
proof bound to that exact canonical invocation/input. Central permission lasts
at most 30 seconds and binds scope, business/policy, enrollment/release/runtime/
machine, private conversation, request/input and a keyed verified-phone digest.
Both Runtime and broker verify it. Actual current Production workspace approval,
Operator activation, app lifecycle, hybrid market eligibility, commercial
entitlement/period/pricing and credential revision are checked on requests and
again before granting/consuming permission. The local executor obtains a fresh
durable consumption acknowledgement immediately before dispatch. That final
online check is not a distributed transaction with a remote socket: revocation
after a valid acknowledgement cannot unsend an already authorized dispatch.
No Google Developer/Operator identity is substituted for the customer.

The optional canonical `POST /runtime/api/hybrid/web-chat` accepts only the
machine-signed `servinexa.hybrid-web-chat-request/1` envelope described in
`packages/runtime/src/hybrid-web-chat.ts`, with a separately generated private
session secret, monotonic sequence and at-most-30-second request window. It does
not accept Google sessions as execution permission. Its root-signed reply binds
the exact request digest/sequence/private conversation. Body limit is 64 KiB;
duplicate JSON keys, cross-peer secrets/keys and changed scoped replay are
refused. Latest exact completed replay returns its durable signed reply.
Sealed PostgreSQL session state uses an independent HKDF/AES-GCM key domain,
at most 256 KiB plaintext. Admission caps **live plus unresolved** sessions at
256 per pinned runtime, not retained audit rows. Explicit lifecycle/expiry
columns retain terminal and expired rows without counting them against new
admissions. A consumed effect with no conclusive canonical result stays
`unresolved` even after expiry; it requires controlled reconciliation, never
automatic deletion/recycling. Existing pre-locality rows migrate conservatively
to `unresolved`, without converting their old execution placement. A live
conversation expires at the earlier of 600 seconds after admission or its
protected pin expiry. Expiry is enforced per request; new admission marks
expired live rows without deleting their audit.

Control inputs are `open:{}`, `confirm:{request:<locally derived canonical
pending request>}`, `phone:{value:<number/code/null>}`,
`execute:{permission:<root-signed permission>}`,
`ack:{permissionDigest,result,currentNode,status,journalDigest}`, and
`status:{}`/`recover:{}` (control-state reads only). Canonical workflow `input`
turns never go to this endpoint. Replies are root-signed
`{kind:"servinexa.hybrid-web-chat-response/1",scope,conversationId,sequence,requestDigest,result}`.
The result carries `usage`, `expiresAt`, `lifecycle`, `phone`, `permission`,
`consumption` and `acknowledgement`; there is no central canonical `view`.

Central consumption and a local consumed marker persist before effect. Canonical
claim/dispatch/result transactions use the runner's owner-private lock and
fsync/rename checkpoint before network effects; they survive process reconstruction.
Ambiguous writes stay `unknown` and are
never automatically sent again. A crash between permission consumption and
canonical claim can conservatively leave a ready invocation requiring operator
reconciliation; do not clear the consumed marker. A signed `ack` contains the
exact consumed permission digest, canonical invocation result, current
definition node/status and local journal digest. Central validates the current
scope, result/input/capability binding and output schema; only a conclusive
canonical end-node result becomes terminal. This is an enrolled-machine software
assertion, not hardware attestation or permission for an unauthenticated UI to
assert success. Terminal/duplicate acknowledgements cannot dispatch or rebill.
Independent root-approved uncertain-effect reconciliation and market/hold-aware
retention are described in [the evidence maintenance guide](runtime-reconciliation-retention.md).
The public gateway and exact private-network approval are separately opt-in.
[Reserved offline usage](hybrid-offline-allowances.md) supports capability-free
conversations, not HTTP without fresh Verify. Account-level authorization,
offline HTTP, hybrid carriers/WhatsApp/proactive sends and customer-host
qualification remain outside this broker's supported scope. It is not
permission to activate them or invent HTTP-action tariffs.

The local canonical conversation is created only after the signed committed
central usage/admission receipt. An interrupted local creation can resume that
same admission without another bill; a consumed-before-claim interruption
remains conservative operator work rather than a free restart or automatic resend.

Actual owned verification is in
`node tests/postgres/run.ts --hybrid-business`: signed extracted-package CLI →
actual control API/PostgreSQL → actual Twilio Verify adapter against owned
fake HTTPS provider → local canonical engine/executor → owned HTTPS action
exactly once. The endpoint observes the extracted subprocess PID, distinct from
the API/test process; its registration/credential exist only in local files.
Missing/wrong/stale/
cross-peer/revoked authority, reconstruction and unknown-outcome retries are
covered. No external Twilio service, phone or production endpoint is contacted.
The same fixture verifies per-start one-unit usage, atomic persistence rollback,
concurrent competition for the final allowed overage unit, spend-cap refusal
before effect and admitted execution/recovery without rebilling after the cap.
Its independent synthetic commercial periods exercise metering, not customer
period-transition onboarding. It also checks retained terminal/expired audit
rows do not exhaust capacity and 256 live rows refuse admission before billing.

### External operational qualification

Public trust distribution, operational Runtime key custody, counter recovery,
rotation/renewal scheduling, operator revocation distribution and anti-rollback
reconciliation require actual operator/customer acceptance. The implemented
local operator-machine composition is deliberately single-host and single-checkpoint, not a multi-replica
service or immutable audit archive. Signatures are not independent
business verification or provider authorization. Outbound retrieval needs no
public inbound access to the customer's Runtime. VPN/Interconnect and mTLS are
not silently provisioned.

Before customer installation or production qualification, separately qualify OS
ownership/permissions, trusted clock, package authenticity distribution, key
custody/rotation, crash/power-loss and backup recovery, journal/concurrency
capacity, local secret storage, approved carrier bindings and authenticated
provider routing. This bounded single-checkpoint composition is **not**
the existing PostgreSQL execution journal or a production substitute for its
multi-replica operation. The online WebChat package above reuses the actual
canonical engine/executor and journal transaction interface with its own local
single-host durable adapter; central stores only control/admission audit.
Studio remains on GCP throughout.

No automatic provisioning, remote execution, real telco routing, production
activation or infrastructure changes are authorized by an environment choice.
