# Documentation

Start with the current guides. Source/configuration determines implemented
behavior; dated proposals are not evidence of deployment or provider approval.
The [accepted installation](deployment.md#accepted-installation) distinguishes
deployed images, enabled features and independently current execution/external
approvals. A historical "source-only" label does not override that dated record.

## Current guides

| Guide                                                                                | Purpose                                                                                                  |
| ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| [Project README](../README.md)                                                       | Local startup, checks and source map                                                                     |
| [Architecture](../ARCHITECTURE.md)                                                   | Runtime/application boundaries and publication model                                                     |
| [UI design](../DESIGN.md)                                                            | Canvas and interaction invariants                                                                        |
| [OS deployment](deployment.md)                                                       | Actual Linux services, diagram, storage, acceptance and recovery                                         |
| [Legacy retirement](legacy-retirement.md)                                            | What is removed from production and what cannot yet be deleted                                           |
| [Google SSO](readiness/google-sso.md)                                                | Identity model and acceptance limits                                                                     |
| [Production activation](readiness/production-activation.md)                          | Separate publication, evidence and production authorization gates                                        |
| [Scoped activation](scoped-production-grants.md)                                     | Reusable market rules, workspace qualification, independent grants and managed routing; deployment gates |
| [Customer Meta signup](meta-embedded-signup.md)                                      | Explicit customer-authorized Embedded Signup; separate provider and execution approvals                  |
| [Commercial team requirements](readiness/commercial-team-requirements.md)            | Discovery, offers, approval responsibilities, billing and customer handover                              |
| [Developer account model](product/personas-and-use-cases.md)                         | One customer Developer account; separate internal Servinexa Operator access                              |
| [Enterprise scale and persistence](architecture/enterprise-scale-and-persistence.md) | Storage choices, bounded concurrency, durability and measured capacity gates                             |
| [Environments and Runtime placement](environments-and-runtime-placement.md)          | No-document sandbox, governed promotion, GCP Studio and optional on-premises Runtime                     |
| [Sandbox API integrations](sandbox-http-integrations.md)                             | Real bounded HTTPS tests, isolated credentials, preflight and unsupported channel scope                  |
| [Independent integration standard](integration-standard.md)                          | Generic capability bindings, verified admission, request-bound proofs and private-input lifecycle        |
| [Rent tenant integration](rent-tenant-integration.md)                                 | Optional normalized tenant API example, isolated rehearsal and separately approved production handoff    |
| [API naming](api-naming.md)                                                         | Shared versioned namespaces, authenticated compatibility aliases and unversioned health probes           |
| [Native USSD Production](native-ussd-production.md)                                  | Market-scoped carrier authentication, exact approvals, confirmed HTTPS actions and session metering      |
| [Native Twilio WhatsApp](native-whatsapp-production.md)                              | Signed BSP ingress, exact market/publication approval, bound confirmation and durable replay             |
| [Shared Meta callback](meta-webhook-setup.md)                                        | Own/partner account routing and encrypted durable inbox; separate verification-only and activation gates |
| [Meta commerce](meta-commerce.md)                                                  | Approved static catalog/product messages, explicit catalog reads and encrypted submitted-cart requests |
| [Direct Meta availability](meta-stock.md)                                          | Confirmed product availability updates and audited physical stock checks without an external merchant system |
| [Commerce checkout](commerce-checkout.md)                                          | Provider-neutral hosted checkout, verified payment, reservation/stock orchestration and uncertain-write recovery |
| [MAKUTA payments](payments-makuta.md)                                               | Disabled-by-default UAT, Servinexa-owned MAKUTA account or merchant-owned API routing, explicit verification and unknown-write fences |
| [Payment receipt callback standard](payment-receipt-callback.md)                    | Shared successful-payment recording/lookup contract for all recipient apps, compatible with rent-service |
| [Runtime journal retention](runtime-journal-retention.md)                            | Explicit market policies, holds, bounded terminal-preview deletion and permanent replay fences           |
| [Production privacy operations](privacy-operations.md)                               | Retention criteria, guarded backup expiry, deletion evidence and restore reconciliation limits           |

## Repository-only acceptance testing

Optional operator tooling and isolated acceptance scope:
[WhatsApp App Review test](whatsapp-app-review-test.md) (disabled by default;
separate activation/send approval required).
The separate [dedicated Meta reviewer sandbox](meta-reviewer-sandbox.md)
documents password grants and isolated reviewer access (also disabled by default).

- **Start here: [business UAT quick checklist](uat-quick-checklist.md)**: twelve checks, one app and reusable evidence.
- [Full-system human UAT plan](uat-test-plan.md): coverage reference for product QA and specialist owners, not one tester's workload.
- [UAT execution tracker](uat-execution-tracker.md): QA-owned coverage, blockers, defects and retests.

Keep actual run records in `docs/uat-runs/<run-id>.md` and commit result updates.
These documents are not published on the public website.

## Enterprise direction

[Enterprise ecosystem roadmap](enterprise-roadmap.md): required platform,
operational and partner layers, production gap register and acceptance gates.
[Production commercial and usage policy](readiness/usage-cost-policy.md):
billing ownership, source subscription/entitlement/metering foundations and
remaining invoicing/settlement gates. Source implementation is not deployed
enterprise readiness.

## Contracts and implementation evidence

- [Experience definition](architecture/experience-definition.md),
  [domain model](architecture/domain-model.md),
  [channel adapters](architecture/channel-adapters.md) and
  [capability contracts](readiness/capability-contracts.md)
- TypeScript phases: [1: pure Runtime](architecture/typescript-phase-1.md),
  [2: persistence](architecture/typescript-phase-2.md),
  [3: HTTP execution](architecture/typescript-phase-3.md),
  [4: control plane](architecture/typescript-phase-4.md),
  [5: platform](architecture/typescript-phase-5.md),
  [6: channel simulation](architecture/typescript-phase-6.md)
- [ADRs](architecture/adr/README.md), including each decision's own status

Phase documents preserve implementation scope and reference/parity coverage.
Their original deployment prohibitions describe that phase's authorization,
not a claim that today's accepted production installation does not exist.

## Proposals and historical records

Product assessments, target/cloud architectures, estimates, initial approval
packages and pilot/provider readiness records remain reference material.
They do not supersede the current OS guide or authorize external traffic.
See [historical records](history.md) for the original baseline and consolidation.

Provider readiness:
[WhatsApp](readiness/whatsapp-cloud-api-readiness.md),
[JobAlert pilot](readiness/jobalert-whatsapp-pilot.md),
[omnichannel rollout](readiness/omnichannel-rollout-plan.md).
These historical readiness records do not establish current provider enablement
or supersede the exact accepted Meta/menu scope in the installation record.
