# Documentation

Start with the current guides. Source/configuration determines implemented
behavior; dated proposals are not evidence of deployment or provider approval.

## Current guides

| Guide                                                                       | Purpose                                                                              |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| [Project README](../README.md)                                              | Local startup, checks and source map                                                 |
| [Architecture](../ARCHITECTURE.md)                                          | Runtime/application boundaries and publication model                                 |
| [UI design](../DESIGN.md)                                                   | Canvas and interaction invariants                                                    |
| [OS deployment](deployment.md)                                              | Actual Linux services, diagram, storage, acceptance and recovery                     |
| [Legacy retirement](legacy-retirement.md)                                   | What is removed from production and what cannot yet be deleted                       |
| [Google SSO](readiness/google-sso.md)                                       | Identity model and acceptance limits                                                 |
| [Production activation](readiness/production-activation.md)                 | Separate publication, evidence and production authorization gates                    |
| [Environments and Runtime placement](environments-and-runtime-placement.md) | No-document sandbox, governed promotion, GCP Studio and optional on-premises Runtime |

## Enterprise direction

[Enterprise ecosystem roadmap](enterprise-roadmap.md): required platform,
operational and partner layers, production gap register and acceptance gates.
[Production commercial and usage policy](readiness/usage-cost-policy.md):
billing ownership, proposed subscriptions/entitlements, metering and invoicing.
This is proposed work, not a statement of deployed enterprise readiness.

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
These are not enabled providers in the accepted production deployment.
