# Direct pre-production transition strategy

> Historical pre-TypeScript, predeployment migration proposal. The initial
> contracts and subsequent Runtime/control-plane work have implementation records
> in the [documentation index](../README.md); the [accepted installation](../deployment.md)
> now has persistent data and immutable identities. The reset/no-compatibility
> assumptions and Alembic recommendations below are not current operational
> instructions or permission to replace stored definitions.

**Status: proposal; implementation and production rollout await approval.**

Revised acceptance is domain-agnostic: after generic contracts/runtime exist,
prove two distinct configured workflows without core source changes. No native
scheduler, appointment API or domain-specific provider is a migration prerequisite.
The user confirms no production compatibility obligation. A canonical-contract
PR replaces the earlier unused legacy facade proposal; generic proof follows M3.

## Safest first architectural change

After approval, establish **canonical experience and typed capability contracts**
with focused unit tests and no production wiring. Reuse the stack, safe REST
encoding, UI and functional regression evidence. Refactor application/binding,
state and publication assumptions directly as their milestones are approved.
No compatibility facade, two engines or permanent old-menu reader is required.
Keep source/module relocation separate from contract design; propose moves only
when bounded-context ownership materially benefits, not to match brand names.

## Incremental stages and exit gates

| Stage                    | Work proposed after approval                                                                                        | Exit gate                                                                                                       | Rollback                                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| M0: approval             | Approve domain/contracts, trust and development-data policy.                                                        | Recorded architecture and exact PR scope; no implicit implementation permission.                                | Revise planning only.                                                                            |
| M1: functional baseline  | Select reusable safety tests and a development harness; retire exact legacy wire/ID parity.                         | Idempotency, tenant isolation, bounded effects, return behavior and reviewed publication requirements captured. | Reviewed code/test revert after approval.                                                        |
| M2: canonical foundation | One experience schema, capability contracts, tenant/application/bindings, environments and single release lineage.  | Schema/type/scope and draft/release tests; selected import/reset approved separately.                           | Development restore/reseed or reviewed code rollback under approved data policy.                 |
| M3: generic runtime      | Replace phone/sequence state; scoped inbox, invocation journal, typed results/timers/subflows and delivery intents. | Two configured workflows, crash/replay/unknown/auth tests; no legacy executor dependency.                       | Stop test execution; inspect/reconcile actual authorized external effects, never infer reversal. |
| M4: parallel channels    | USSD, WhatsApp and Web Chat use one runtime with provider-specific profiles.                                        | Three independent contracts plus authorized live provider qualification; no byte-for-byte legacy parity gate.   | Disable affected binding; production rollback only once first deployment is separately approved. |
| M5: Studio and readiness | Visual/structured authoring, synthetic simulation, security/tenancy/usage/retention/recovery evidence.              | Separate pilot and enterprise gates; baseline security/CI begins earlier, not at the end.                       | Reviewed release/policy rollback; preserve future pinned work and actual effect evidence.        |

Work can overlap for schema/UI prototypes and provider account preparation,
but live channel execution waits for tenancy, policy, runtime and release gates.
Stages are not effort estimates or deployment authorization.

## One-engine cutover and scoped rollout

Replace current internal model/API/storage boundaries once their implementation
is approved and consumers/tests are changed together. No strangler routing,
old-schema activation flag or default-app compatibility API is needed.
Rollout controls govern tenant/application/environment/channel enablement, not
which of two workflow engines executes. A future conversation pins its approved
release and compatible runtime build; this is product correctness, not preservation
of a pre-production session. Provider address uniqueness follows trusted
provider/account/binding context; client tenant selectors are never authority.

## Data and schema safety

Choose explicitly between development schema replacement/reset and export/import
of valuable configurations, verification fixtures or credit evidence. Do not
assume local data is disposable or production data exists. Back up/export selected
data before any authorized destructive development operation.
Offline conversion is optional and can cover a useful subset; no runtime reader
or promised lossless conversion is needed. Do not invent undiscovered business
branches. Old IDs/publication integers/default-tenant exceptions need not survive.

Use a controlled Alembic/schema lifecycle and isolated fresh-install/upgrade tests;
`metadata.create_all` is not schema evolution. Consolidate repositories and draft/
release records rather than dual-write old/new catalogs. After the first real
deployment, backward-compatible operational upgrades may become necessary for
rolling releases and actual in-flight work; that future release-safety requirement
does not justify a pre-production legacy engine.

## Runtime and side-effect safety

Deliberately define effect ordering and stable replay keys in the new contract.
Generic invocations use a deterministic execution-position identity and persist
outcomes. Distinguish failures known to occur before sending from uncertain
remote outcomes. A crash after a remote success may leave `unknown`; reconcile
or retry with the same receiver-approved key, never with a new transaction.

Pure shadow comparisons may inspect transitions and rendered outputs using
recorded/mocked capability results. They must not issue live HTTP calls,
publish, alter subscriber sessions or enqueue real business delivery.
Simulation remains non-executing by default; explicit integration tests retain
permission, approval and confirmation boundaries.

Outbox/delivery work remains pinned to its original environment and dependency
revision. Disabling a binding stops new ingress/sends according to policy;
credential revocation, verification suspension and safety shutdown may stop
in-flight sensitive work independently of ordinary pointer rollback.
Do not resend irreversible actions to "repair" a UI rollback.

## Functional evidence before channel activation

Test selected carrier XML-RPC/envelope/encoding/deadline behavior as adapter
contracts, not frozen historical wire parity. Core choices/locale/state remain
channel-independent. Reuse tests for duplicate/conflicting input, deterministic
navigation, return without repeated effects, explicit blocked choices, scoped
authorization, atomic enqueue and release pinning; retire obsolete phone/sequence/
namespace/schema assertions with an explained replacement requirement.

Run existing SQLite/PostgreSQL/frontend/browser suites as appropriate during
implementation. Add adapter fixtures, event/order/receipt recovery, environment/
tenant isolation, action journal crash points and canonical round-trip tests.
Operator build/onboarding tests need explicit CI inclusion. No live load test or
business/payment flow is authorized by this plan.

## Canary and rollback operations

Before production: obtain explicit approval, backup/restore evidence, provider
permissions, bounded ingress/rate policy, SLO budgets and support runbooks.
Use the approved cost-optimized [GCP direction](gcp-cost-optimized-architecture.md)
for deployment planning; no existing production VM is assumed. Provisioning,
sizing or modifying shared infrastructure requires explicit authorization,
never a side effect of documentation or contract-only work.

Monitor selected-channel faults, turn budget violations, duplicate/conflict rates,
inbox age, stuck leases, unknown invocation outcomes, delivery backlog/dead letters
and tenant-level usage. Define numeric abort thresholds from baseline/pilot
measurements before canary, not from assumptions in this document.

For future deployed work, rollback disables affected bindings or selects an
approved release for new conversations. In-flight generic conversations keep
their compatible pinned build/release unless cancelled under safety policy.
Keep workers compatible with actual future in-flight jobs. No old-menu reader or
pre-production session drain is required. Schema deletion is never a guessed
reversal of external effects.

## Explicit stop condition

The proposed architecture/GCP direction is accepted; the user separately approved
and authorized the [four-file contract foundation](../readiness/pr-1-final-approval-sheet.md).
GitHub/PR/external-review gates are not development prerequisites. Data migration/reset, live provider/identity and
pilot/deployment decisions gate their corresponding later operations.
