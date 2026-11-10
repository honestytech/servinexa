# Enterprise ecosystem roadmap

**Status: proposed direction, not implemented capabilities or deployment approval.**
Use [architecture](../ARCHITECTURE.md) and [OS deployment](deployment.md) for
what actually exists. Enterprise readiness requires operational evidence,
customer adoption and agreements, not just more features.

## Product boundaries

Keep one governed workflow engine with four logical product areas:
**Studio** for authoring, **Connect** for integrations, **Runtime** for execution,
and future **Network** for certified partners and distribution.
These are not four mandatory microservices, databases or repositories.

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

The older [target architecture](architecture/target-architecture.md) and
[MVP backlog](product/mvp-backlog.md) retain detailed proposal/history context;
this is the concise ecosystem delivery sequence, not a second operating runbook.
