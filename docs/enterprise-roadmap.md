# Enterprise ecosystem roadmap

**Status: source foundations plus remaining delivery gates, not deployment approval.**
Use [architecture](../ARCHITECTURE.md) and [OS deployment](deployment.md) for
what actually exists. Enterprise readiness requires operational evidence,
customer adoption and agreements, not just more features.

The completed engineering increment passed canonical verification (415 Vitest and
27 packaged Runtime archive/action/recovery/maintenance tests), all 346 owned PostgreSQL cases,
202 frozen reference tests, 343 Studio unit tests, both shipping
frontend builds, the complete 82-case owned desktop/mobile browser matrix and
14 additional actual Production API/PostgreSQL-backed approval browser journeys.
Four further desktop/mobile EN/FR journeys exercise the extracted public gateway,
actual API/PostgreSQL/Verify adapter and approved private HTTPS effects.
These browser fixtures use synthetic server-issued sessions and isolated data,
not real Google/provider/customer acceptance. Earlier layout/legacy browser
failures were corrected rather than waived. Canonical and changed-file lint
checks do not waive unrelated findings from an ad hoc whole-tree frontend scan.

Current source adds explicitly scoped native USSD and
[Twilio WhatsApp](native-whatsapp-production.md) Production HTTPS actions,
market-profile selection, conservative terminal-preview journal retention and
packaged machine-authorized hybrid actions. Native channels reuse the canonical
engine, independent publication approval and encrypted provider credentials;
their first durable session uses the existing atomic conversation meter.
Hybrid `/1` conversation exports remain nonbillable telemetry. Separately
approved `/2` capability-free business-publication starts have atomic central
usage settlement, not provider tariffs or payment settlement. Online customer
WebChat HTTP workflows now execute the canonical engine, invocation journal and
HTTPS executor inside the extracted customer Runtime package; business
registrations and credentials stay there. Central services provide actual
customer-owned Twilio Verify, short-lived invocation/input/phone-bound execution
permission and atomic one-conversation admission/billing, not business HTTP.
Completed and expired sessions retain audit without permanently exhausting the
live-session limit; unresolved effects remain fenced for reconciliation.
The owned integration exercises the extracted subprocess, actual HTTPS effects,
quota competition, replay/restart and fresh phone verification.

The completed engineering increment adds an independently approved
[public multi-user gateway with EN/FR phone UI and exact private-network TLS](customer-runtime-gateway.md),
[reserved offline capability-free conversations and late reconciliation](hybrid-offline-allowances.md),
and [independent uncertain-effect reconciliation plus market/hold-aware evidence maintenance](runtime-reconciliation-retention.md).
Gateway peers have isolated canonical state, bounded admission and immutable
replay fences; approved offline directory maintenance reclaims terminal state
only after permanent local tombstones are durable.
Offline HTTP remains deliberately unsupported: neither an allowance nor a
cached online permission replaces fresh real Verify before each action.
Unresolved offline holds block invoice finalization; closed-invoice conflicts
produce immutable correction evidence, not automatic monetary adjustments.
The implemented Twilio protocol does not imply support for arbitrary BSPs.
Channel and unattributed journal histories remain protected,
not silently purged by the preview-retention policy. Optional
activation/schema approval, real commercial/tax/privacy policies, Workspace MFA,
customer-network acceptance and staffed operational ownership remain distinct
external gates. Production is unchanged; completing these engineering paths is
not a release approval or enterprise certification.

## Product boundaries

Keep one governed workflow engine with four logical product areas:
**Studio** for authoring, **Connect** for integrations, **Runtime** for execution,
and future **Network** for certified partners and distribution.
These are not four mandatory microservices, databases or repositories.

The [environment and Runtime placement policy](environments-and-runtime-placement.md)
separates document-free Sandbox from KYC-gated Production. Studio stays on GCP;
Runtime may remain on Servinexa GCP or, after hybrid qualification, run on the
customer's premises. The guide distinguishes implemented scope from that target.

## Required layers

| Layer                            | Prove or add                                                                                                                                                                                         |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Enterprise trust                 | Tested tenant isolation; tenant enterprise SSO; scoped permissions within the minimal role model; approval/environment separation; auditable changes; controlled retention and data access           |
| Reliable operations              | Separate development/staging/production; demonstrated recovery objectives; monitoring and incident response; capacity evidence; appropriate availability architecture and measurable service targets |
| Governed integrations            | Stable versioned APIs; managed secret lifecycle; connector contracts/certification; safe retries and reconciliation of uncertain effects; provider onboarding                                        |
| Unified channels                 | Production-qualified USSD, WhatsApp and Web Chat adapters sharing governed workflows; provider-specific consent, verification and operational requirements                                           |
| Developer and partner experience | SDKs; isolated sandbox; developer documentation; compatibility policy; certified connector/partner programme; eventually a curated marketplace                                                       |
| Commercial operations            | Tenant onboarding; usage metering and quotas; subscriptions/invoices; support tiers; customer/provider/partner agreements; applicable privacy obligations                                            |

Existing authentication, permissions, audit and accounting foundations must be
qualified and extended where needed, not assumed absent or enterprise-complete.
AI-credit accounting is not subscription billing, telco charging or payments.

## Production launch gap register

This is a planning checklist against current source foundations, **not an
enterprise certification or a claim these controls are deployed**. Assign a
named owner and attach acceptance evidence before closing a gap.

| Area                      | Foundation / remaining gate                                                                                                                                                                                                                                 | Accountable function            |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| Customer trust            | Use a workspace operator approval backed by external verification, not a built-in mandatory KYC/document journey or per-channel case. The agreed simplification is being implemented; provider approval remains independent.                                | Product / compliance            |
| Commercial model          | Versioned workspace offers, exact Developer acceptance, activation, plans/periods, entitlements and draft invoices/adjustments exist locally; approved live terms, complete subscription lifecycle, legal invoices and settlement remain gates              | Product / finance / legal       |
| Metering and spending     | Managed/online hybrid admission, reserved capability-free offline allowance/spend fences, deterministic-slot reconciliation and immutable late-period evidence exist locally; provider tariffs, lost-slot release, linked financial corrections and disputes remain outside this increment | Engineering / finance |
| Sandbox protection        | Durable workspace quotas and real pinned HTTPS workflow/Web Chat tests exist, with customer-owned real Twilio required before real actions. Optional bounded socket-IP/global HTTP budgets and handler concurrency are implemented; edge limits, general journal retention and reviewed quota increases remain gates | Engineering / operations |
| Enterprise access         | One Developer retains admin authority and separate Operator access; bounded read-only service identities, optional exact signed Workspace-domain policy and existing session revalidation are implemented. Actual MFA enforcement, privileged-access reviews and independent assurance remain external gates | Engineering / security |
| Releases and integrations | Immutable versions and scoped approval exist; qualify provider compatibility, deprecation and safe rollback, including rotation of credentials                                                                                                              | Engineering / integration owner |
| Hybrid Runtime            | Signed Runtime delivery, public peer EN/FR gateway, exact private-network HTTPS, fresh Verify, central usage, reserved capability-free offline execution and independently approved reconciliation/retention exist; offline HTTP is unsupported, and deployment/customer-host acceptance remain gates | Engineering / customer IT |
| Reliability               | Shared authorization guards, indexed hot paths, bounded database admission and isolated two-instance HTTP evidence exist; qualify target capacity, backup/PITR restoration, recovery objectives, failover and monitoring before offering service guarantees | Operations / engineering        |
| Incident and support      | Define on-call ownership, severity/escalation, customer status/notifications, support hours and achievable contractual targets                                                                                                                              | Operations / customer support   |
| Privacy and contracts     | Private-document controls exist; approve data maps/residency, subprocessors, retention/deletion, consent and customer/provider agreements                                                                                                                   | Legal / compliance / security   |
| Security assurance        | Existing isolation and audit tests are foundations; require risk review, abuse testing, vulnerability/dependency process, secret rotation and independent testing for the agreed scope                                                                      | Security / engineering          |
| Customer lifecycle        | Explicit archive-first permanent offboarding, retryable app-scoped stored-secret deletion and retained read-only publication/history are source-qualified, including full-quota exit. External account revocation, offline Runtime revocation delivery, legal deletion/holds and staffed support remain operational gates | Product / operations / legal |

Use the existing [commercial and usage policy](readiness/usage-cost-policy.md),
[identity model](readiness/security-identity-model.md),
[compliance review](readiness/compliance-review-checklist.md) and
[operational targets](readiness/operational-slo-proposal.md) for detailed proposed
controls. Customer needs and applicable jurisdictions may add gates; these
documents do not establish legal compliance or guarantee completeness.

Priority: approve live commercial terms and provider billing ownership, qualify
the managed meters and remaining abuse controls, then qualify a bounded paid pilot.
Enterprise contracts and on-premises commitments require their own operational,
security and support evidence; do not sell them merely because authoring works.
See [enterprise scale and persistence](architecture/enterprise-scale-and-persistence.md)
for current storage choices, local measurement limits and the remaining capacity gates.

## Delivery order and acceptance

| Stage                          | Exit evidence                                                                                                                                                             |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Retire safely               | [Retirement gates](legacy-retirement.md) satisfied incrementally; canonical CI maintained; no loss of behavior, customer data or reference coverage                       |
| 2. Harden production           | Isolated staging; tested access boundaries; restored backups; documented recovery objectives/runbooks; monitoring and incident ownership; reviewed security/privacy risks |
| 3. Prove two customer pilots   | Real end-to-end outcomes, approved channel/provider access, measured reliability and usage costs, onboarding/support feedback and explicit production authorization       |
| 4. Open the developer platform | Versioned contracts and SDKs proven by an independent integration; sandbox; lifecycle/deprecation policy; connector conformance tests                                     |
| 5. Grow certified partners     | Partner onboarding/support and commercial terms proven; certification and upgrade governance; marketplace only when actual supply/demand justifies it                     |

Two pilots are a recommended validation milestone, not an already authorized
customer/provider activation. Each stage needs its own scoped implementation and
rollout approval; this roadmap creates no cloud resources or external traffic.

## Guardrails

- Do not begin with Kubernetes, a microservice split or a marketplace.
  Add infrastructure only for measured reliability, isolation or capacity needs.
- Define and measure service/recovery targets before offering contractual SLAs.
- Legal compliance, certifications and data-processing agreements need appropriate
  review and evidence; UI features or automated checks do not establish them.
- Preserve immutable publication history and Runtime effect/recovery guarantees
  while designing lawful retention, deletion and auditing policies.
- Keep policy, orchestration, presentation/state and styles under explicit owners.
  Source modularization and regression evidence do not replace enforceable
  dependency/compatibility checks, measured performance budgets or recovery drills.

The older [target architecture](architecture/target-architecture.md) and
[MVP backlog](product/mvp-backlog.md) retain detailed proposal/history context;
this is the concise ecosystem delivery sequence, not a second operating runbook.
