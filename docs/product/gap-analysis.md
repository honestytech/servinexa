# Product and architecture gap analysis

> Historical planning baseline, not a current completion/status report.
> See the [current documentation index](../README.md).

**Status: proposal based on inspected source; 2026-11-07.**

Severity below describes a **product/architecture gap**, not a security
vulnerability rating. Critical blocks safe omnichannel operation; high blocks a
pilot requirement; medium limits operations or expansion; low is future optional
scope. P0 is foundation/release-blocking work, P1 completes the MVP, and P2 is
post-MVP. Dependencies are architectural prerequisites, not estimates.

## Gap register

| ID | Gap and verified starting point | Severity / impact | Priority / phase | Dependencies |
|---|---|---|---|---|
| G01 | No common event/response contract. `SessionService` consumes seven USSD fields; `MenuConfig.render` emits USSD strings. | Critical: channels cannot share execution semantics safely. | P0 / 1 | Characterization; adapter ADR. |
| G02 | No explicit schema version or typed collection/transformation/subflow/wait primitives. `Node` is menu/end; `Choice.input` is numeric. | Critical: reusable domain-agnostic orchestration cannot be expressed. | P0 / 1 | G01; canonical schema ADR. |
| G03 | No generic durable asynchronous ingress or outbound message delivery. Existing outbox sends business completion actions only. | Critical: webhook retries/order, pending work and failed message delivery can diverge. | P0 / 1 | G01, G06, G07; fenced leases. |
| G04 | No capability registry, typed operation schemas or per-capability execution policy. Actions are menu-embedded HTTP requests. | High: no reusable governed business-operation contract. | P0 / 1 | G06, G07, G09; reuse REST executor. |
| G05 | No WhatsApp or live Web Chat adapter. Existing phone simulator is non-executing authoring UI. | High: two MVP channels are absent. | P1 / 1 | G01-G04, G06-G10; provider onboarding. |
| G06 | Sessions require phones/sequences, have implicit app scope through menu version and request-driven TTL cleanup. | Critical: anonymous chat, asynchronous continuity, correlation and scheduled expiry need new state. | P0 / 1 | G01, G02; persistence/runtime ADRs. |
| G07 | Tenancy exists, but applications require globally unique shortcodes; no channel-binding or environment entities. | Critical: route ownership and credential isolation cannot be modeled for new channels. | P0 / 1 | Explicit ownership and provider-scoped binding model; no old code projection. |
| G08 | Portal RBAC/OIDC exists, but no end-customer principal, assurance, business authorization or verified handoff. | Critical for sensitive operations: channel IDs cannot authorize account access. | P0 minimal / 1; full linking later | G07; business authentication contracts. |
| G09 | Host/secret approvals are deployment-configured; no persisted environment-specific integration release/policy lifecycle. | High: tenant onboarding and credential promotion remain platform-managed. | P0 minimal / 1 | G07; operator approval process. |
| G10 | Version pinning exists, but latest publication is deployment selection; no environment pointer or pinned independent dependencies. | High: channel activation/rollback can execute mismatched operation versions. | P0 / 1 | G02, G04, G07, G09. |
| G11 | Shared working menu exists; client/server validation is duplicated; no canonical JSON/YAML round-trip or full workflow sandbox. | High: visual/developer parity and trustworthy previews are incomplete. | P1 / 1 | G02, G04; generated contract tests. |
| G12 | No durable per-action outcomes or aggregate turn budget; individual calls bounded, retries rely on receiver deduplication. | High: partially completed turns and long operations need recoverable execution. | P0 / 1 | G03, G04, G06; explicit uncertainty state. |
| G13 | USSD counters/logs/traces exist; overview counters are explicitly worker-wide; no tenant/channel usage, messaging latency or quota pipeline. | Medium; high for pilot operations: support/cost attribution needs new telemetry. | P1 / 1 | G03, G06, G07; retention/SLO decisions. |
| G14 | PostgreSQL/concurrency tests exist; default CI lacks operator build and dedicated onboarding browser suite; no new adapter/recovery coverage. | High: migration regressions must be detected before routing changes. | P0 baseline, P1 adapter coverage / 1 | Add characterization first; grow with each gap. |
| G15 | VM/Compose configuration exists, not verified production infrastructure; Cloud Run/SQL/Tasks target wiring and qualification are absent. | High for launch: source recipes/adapters are not a production-ready service. | P1 / 1 | G03, G05, G13, G14; approved cloud work and measurements. |
| G16 | Portal localization exists, but runtime validates `LANGUAGE=ENG`; no authored-content locale or channel capability compatibility compiler. | High: cross-channel accessibility/encoding can silently alter experiences. | P1 / 1 | G02, G05; pilot languages/provider limits. |
| G17 | No intent resolver, business discovery, capability catalog publication or agent-facing authorization surface. | Low for Phase 1; strategic for later phases. | P2 / 3-4 | Governed registry, identity, explicit discovery approval. |
| G18 | Membership exists but email/identity is globally unique per customer member; no general multi-organization selection or member revocation lifecycle UI/API. | Medium: limits business organization administration. | P1 basic lifecycle / 1; multi-org P2 unless required | G07, G08; preserve invitations and credit ownership. |
| G19 | Audit records exist but some publication/application APIs record role rather than stable actor; no unified release/invocation audit. | High for governed capabilities: attribution and approval evidence incomplete. | P0 / 1 | G04, G07, G10; stable actor IDs. |

## Dependency and delivery order

```mermaid
flowchart TD
    Baseline["Domain approval and functional test harness"] --> Model["G01 / G02 canonical contracts and versioned definition"]
    Baseline --> Scope["G07 / G09 scoped bindings and environments"]
    Model --> State["G06 / G03 durable runtime, inbox and delivery"]
    Scope --> State
    Scope --> Identity["G08 business identity and authorization"]
    Scope --> Registry["G04 capability contracts"]
    Identity --> Registry
    Registry --> Releases["G10 immutable release manifest"]
    Model --> Releases
    Releases --> State
    State --> Execution["G12 recoverable invocation"]
    Registry --> Execution
    Releases --> Channels["G05 USSD / WhatsApp / Web Chat"]
    Execution --> Channels
    Model --> Authoring["G11 / G16 authoring and compatibility previews"]
    Channels --> Pilot["G13-G15 measured, approved pilot"]
    Authoring --> Pilot
```

G14 is a continuous gate, not a final testing phase. G18/G19 apply to all new
control-plane objects. Authoring can prototype against the schema before live
channels, but must not claim published execution until runtime/policy gates pass.

## MVP versus future

MVP requires three real channel paths, typed input, deterministic execution,
tenant/environment isolation, approved capability invocation, immutable releases,
recovery, governed authoring and operational readiness. Anonymous browsing is
permitted only for capabilities explicitly safe for anonymous access.

Required now: bounded reusable subflows, transformations and durable asynchronous
wait/recovery. No vertical module is a prerequisite; prove two distinct workflows
through configuration-only changes.

Deferred by default: automatic cross-channel linking, attachments, advanced
domain forms, human-task orchestration, SMS/IVR/other adapters,
natural-language interpretation, verified public discovery, MCP exposure,
payment collection/subscription billing engines and universal
assistants integration. HA is conditional commercial-readiness scope, not
universally deferred: the commercial GCP estimate includes dedicated SQL HA.
Regional DR and additional infrastructure need separate evidence/approval.
Bundled allowance metering and provider-invoice
reconciliation remain MVP scope, separate from payment processing.
The target model leaves extension points without implementing these systems now.

## Primary migration risks

| Risk | Mitigation / exit evidence |
|---|---|
| Development data loses useful author intent | Explicit selected export/import or approved reset; no runtime legacy reader or invented business behavior. |
| Future in-flight conversations switch semantics | Pin generic release/build; live policy revocation remains independent; no production old-session drain exists now. |
| New channel retries repeat business effects | Scoped inbox deduplication plus action journal and stable receiver key; explicitly handle uncertain outcomes. |
| A schema projection loses developer fields | Canonical preservation tests and visual read-only fallback for unsupported nodes; no silent stripping. |
| Phone/channel identity grants account access | Adapter provenance differs from business assurance; authorize every capability invocation. |
| WhatsApp platform access is assumed | Sandbox/production account and policy gate; label blocked if unverified. |
| Environment separation exists only in UI | Include environment in keys, bindings, authorization, secret resolution, jobs and release lookup. |
| More replicas hide recovery races | Fenced ownership, crash/replay/concurrency tests; observe before scaling. |

See [current-state evidence](current-state-assessment.md),
[target architecture](../architecture/target-architecture.md) and
[backlog](mvp-backlog.md).
