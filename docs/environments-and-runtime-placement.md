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
Native USSD Production bridging and vendor-specific BSP protocols are not
implemented by configuration storage; keep them unactivated until their exact
transport/runtime contracts are implemented and qualified.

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
remains capability-free. The local proof issues sandbox-only synthetic signed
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
spend cap. No billable HTTP-action metric is invented. A future admitted usage
collector must authenticate the enrolled signer, atomically deduplicate stable
event IDs within tenant/app/environment/runtime/enrollment, acknowledge durable
ingestion and apply the accepted contract's metric/period/rates before any
invoice mutation. Restoring an old disk image still requires high-water
reconciliation; local files cannot prove remote usage completeness.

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

### External operational qualification

Public trust distribution, operational Runtime key custody, counter recovery,
rotation/renewal scheduling, operator revocation distribution and anti-rollback
reconciliation require actual operator/customer acceptance. The implemented
composition is deliberately single-host and single-checkpoint, not a multi-replica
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
fencing/outbox/recovery semantics. Studio remains on GCP throughout.

No automatic provisioning, remote execution, real telco routing, production
activation or infrastructure changes are authorized by an environment choice.
