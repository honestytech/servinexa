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
package, signed-file admission and approval-gated HTTP/HTTPS delivery adapters**.
The adapters are not registered in the production composition; this is not an
installed customer Runtime or production-qualified on-premises service.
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
SHA-256 of Ed25519 public-key SPKI DER. Private signing keys never enter Runtime.

Every scope contains exact `tenantId`, `environment`, `runtimeId` **and**
`applicationId`. The bounded installation owns one application/checkpoint.
Unknown envelope/policy fields, wrong signers, scope changes and incompatible
ABI/code/payload hashes fail closed. Three independently signed records are used:

| Record                   | Signer and purpose                                                                                                                                                        |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `servinexa.enrollment/1` | Operator-pinned root delegates one release public key, exact package digest, scope and enrollment ID; enrollment lasts at most 30 days.                                   |
| `servinexa.authority/1`  | Root issues a monotonically sequenced freshness/revocation snapshot for that enrollment; lease is at most the enrollment's offline limit (1–86,400 seconds).              |
| `servinexa.release/1`    | Enrolled release key authorizes exact publication ID/sequence, provenance digest, payload digest, package digest, ABI and delivery sequence; lease is at most seven days. |

`HybridPayload` permits only a canonical experience and an **empty capability
catalog**. Action nodes and capability references are rejected, even when
correctly signed. This first runnable composition performs deterministic
menu/collect/decision/end transitions, not HTTP/provider effects or production
carrier execution. Exact installed dependency bytes are covered by the signed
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

The existing Studio `ExperienceDocument`/`StudioVersion` export stores canonical
`definition` and `capabilities` strings plus editor canvas metadata.
`hybridPayloadFromDocument` projects those existing strings into the minimal
Runtime payload, preserving lossless numbers and excluding canvas. It does not
export integrations, credentials, mock responses, sessions or approval records,
and does not perform approval or signing.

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

The HTTP adapter exposes these unregistered routes:

| Route | Authorization |
| --- | --- |
| `POST /control/api/hybrid/enrollments` | Verified Operator; current production/commercial admission; public SPKI Runtime key only |
| `GET /control/api/hybrid/tenants/:tenant/applications/:application/runtimes/:runtime` | Verified Operator; bounded recovery/status metadata, not workflow or credentials |
| `POST .../releases` | Verified Operator; expected revision, explicit mode/reason and fresh production/commercial checks |
| `POST .../revocations` | Verified Operator; expected revision/reason; remains available after commercial/business withdrawal |
| `POST /runtime/api/hybrid/delivery` | Actual TLS socket plus signed enrolled-machine request; no Developer/Operator session impersonation |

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
Renewal/re-enrollment requires an explicit new installation scope and trusted
operator reconciliation; no existing record or checkpoint is silently reset.
Transient infrastructure errors do not mint fresh authority.

`FileHybridDeliveryRepository` provides a bounded single-host control-plane
adapter: per-scope atomic/fsynced commits, exclusive locks, retained replay
high-water and the last 128 operator audit entries. It refuses interrupted
writes and scope mismatches. It is not a multi-replica database, immutable audit
archive or protection against administrator/disk rollback. Reconcile retained
high-water/revocations before restoring its backup, just as for Runtime state.

The package now also includes `retrieveHybrid` in `retrieve.ts`: an explicit
outbound HTTPS POST to one operator-provisioned origin, normal certificate
verification or an explicitly supplied CA, five-second total deadline, bounded
request/response sizes, no redirects and no credential/session export. The
returned records remain untrusted until the existing Runtime checkpoint
admission verifies them. Runtime request-key custody and a durable client-side
sequence reservation/retry ledger remain the caller's responsibility; the helper
does not read private keys or automatically poll/retry.

The focused API tests use real production/commercial policy services with
isolated synthetic repositories, not supplied approval booleans. A real
loopback TLS test enrolls/issues through the HTTP adapter, retrieves with an
Ed25519 Runtime request and a verified synthetic certificate, admits the release
into the packaged durable checkpoint, then proves a commercial stop prevents
the next transition. It also checks exact rollback, auth, scoping, request and
revision replay. Node contract/package tests remain a separate runner.

To retain a fresh synthetic HTTPS handoff archive and `proof.json`:

```sh
pnpm exec vitest run --config tests/hybrid/proof.config.ts
```

The printed directory under `scripts/hybrid-artifacts/platform-handoff-*` is
owned by that proof. Synthetic TLS private keys are removed after the listener
closes; signing/request private keys exist in memory only. This proves local
TLS and guarded handoff, **not customer connectivity, internet exposure, GCP
registration or a customer installation**.

### Required integration and external qualification

Parent composition must explicitly construct `HybridDeliveryService` with the
existing `production` and mandatory `billing` service, `ControlHybridPublications`
over the existing control repository, an operator-owned durable store,
`Ed25519HybridSigning` with injected separate signing keys, clock and ID source.
Register `registerHybridDelivery` outside the customer-authenticated control
plugin: supply the existing authoritative identity verifier for its Operator
callbacks; the Runtime route uses its own enrolled-machine proof.

The Runtime route deliberately refuses plain backend sockets even with
`X-Forwarded-Proto: https`. The current shared HTTP-behind-Nginx composition
therefore needs an explicitly reviewed trusted TLS-termination integration or
dedicated TLS listener before registration can offer remote retrieval. No
proxy-trust, listener, bootstrap, production config or shared billing change is
included in this increment. Do not weaken the route by trusting caller headers.

Root tooling should run `pnpm exec tsc -p tests/hybrid/tsconfig.json`, retain
`node --test tests/hybrid/*.test.ts`, add the separate
`pnpm exec vitest run --config tests/hybrid/vitest.config.ts` selector, and lint
the owned hybrid application/HTTP/infrastructure/scripts/tests. No root package
or shared configuration changes are required by the implementation itself.

Public trust distribution, runtime key custody/client sequence persistence,
key rotation/renewal, refresh scheduling, operator revocation distribution,
durable multi-replica persistence, platform audit and anti-rollback reconciliation
remain separate integration/qualification gates. Signatures are not independent
business verification or provider authorization. Outbound retrieval needs no
public inbound access to the customer's Runtime. VPN/Interconnect and mTLS are
not silently provisioned.

Before customer installation or production qualification, separately qualify OS
ownership/permissions, trusted clock, package authenticity distribution, key
custody/rotation, crash/power-loss and backup recovery, journal/concurrency
capacity, local secret storage, approved carrier bindings and authenticated
provider routing. This single-checkpoint, capability-free fixture is **not**
the existing PostgreSQL execution journal or a production substitute for its
fencing/outbox/recovery semantics. Studio remains on GCP throughout.

No automatic provisioning, remote execution, real telco routing, production
activation or infrastructure changes are authorized by an environment choice.
