# Enterprise ecosystem roadmap

**Status: source foundations plus remaining delivery gates, not deployment approval.**
Use [architecture](../ARCHITECTURE.md) and [OS deployment](deployment.md) for
what actually exists. Enterprise readiness requires operational evidence,
customer adoption and agreements, not just more features.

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
| Enterprise trust                 | Tested tenant isolation; tenant enterprise SSO; granular roles; approval/environment separation; auditable changes; controlled retention and data access                                             |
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

| Area                      | Foundation / remaining gate                                                                                                                                                                                       | Accountable function            |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| Customer trust            | Workspace verification exists; use one customer case, approved renewal policy and documented provider responsibility, not per-channel KYC                                                                         | Product / compliance            |
| Commercial model          | Versioned plans/periods, entitlements and draft invoices/adjustments exist in source; approved prices/terms, complete subscription lifecycle, legal invoices and settlement remain gates                          | Product / finance / legal       |
| Metering and spending     | Operator-ingested usage, source claims, included-allowance/capped-overage calculations and exact cumulative rounding exist; trusted Runtime reservations/metering, reconciliation and disputes remain gates       | Engineering / finance           |
| Sandbox protection        | Source atomically limits workspace apps, daily previews, minute requests, drafts and metadata with visible usage; IP/global throttling, concurrency leases, journal retention and reviewed increases remain gates | Engineering / operations        |
| Enterprise access         | Tenant-scoped Google identity and coarse roles exist; qualify enterprise SSO/MFA needs, granular roles, service identities, privileged access and joiner/leaver controls                                          | Engineering / security          |
| Releases and integrations | Immutable versions and scoped approval exist; qualify provider compatibility, deprecation and safe rollback, including rotation of credentials                                                                    | Engineering / integration owner |
| Hybrid Runtime            | Managed composition exists; customer Runtime packaging, signed delivery, enrollment, offline/revocation policy and upgrades remain gates                                                                          | Engineering / customer IT       |
| Reliability               | Recovery foundations exist; prove agreed capacity, backup/PITR restoration, recovery objectives, failover and monitoring before offering service guarantees                                                       | Operations / engineering        |
| Incident and support      | Define on-call ownership, severity/escalation, customer status/notifications, support hours and achievable contractual targets                                                                                    | Operations / customer support   |
| Privacy and contracts     | Private-document controls exist; approve data maps/residency, subprocessors, retention/deletion, consent and customer/provider agreements                                                                         | Legal / compliance / security   |
| Security assurance        | Existing isolation and audit tests are foundations; require risk review, abuse testing, vulnerability/dependency process, secret rotation and independent testing for the agreed scope                            | Security / engineering          |
| Customer lifecycle        | Prove onboarding, suspension, billing grace, export, offboarding and deletion without losing pending operations or legally retained evidence                                                                      | Product / operations / legal    |

Use the existing [commercial and usage policy](readiness/usage-cost-policy.md),
[identity model](readiness/security-identity-model.md),
[compliance review](readiness/compliance-review-checklist.md) and
[operational targets](readiness/operational-slo-proposal.md) for detailed proposed
controls. Customer needs and applicable jurisdictions may add gates; these
documents do not establish legal compliance or guarantee completeness.

Priority: agree the commercial plan and provider billing owner, implement
trusted automatic metering and remaining abuse controls, then qualify a bounded paid pilot.
Enterprise contracts and on-premises commitments require their own operational,
security and support evidence; do not sell them merely because authoring works.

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
