# Consolidated product decision register

> Historical proposal record. Later [environment and Runtime decisions](../environments-and-runtime-placement.md)
> supersede the earlier environment terminology. Use the
> [enterprise roadmap](../enterprise-roadmap.md) for current launch gaps;
> historical deployment statements below are not today's live inventory.

**PO decisions: Proposed / awaiting recorded approval; product direction aligned.**

The user confirmed domain-agnostic product alignment and selected Servinexa as
the proposed brand with Studio, Connect, Runtime and future Network boundaries.
One monorepo/modular monolith is the preferred direction; no restructuring or
Network MVP dependency is implied. Domain availability is user-reported only.
This records direction, not formal acceptance of all PO decisions/ADRs, repository
renaming, branding implementation or authorization for an implementation PR.
See [product organization](../architecture/servinexa-product-organization.md).

The user also confirms no production customers, sessions or deployments:
preservation/compatibility assumptions are withdrawn. Approval must now address
direct domain/schema/API redesign, selected development data import/reset and
carrier-specific transport contracts. Future operational release safety remains
necessary after a real deployment, without requiring an old pre-production engine.

The user accepted the revised domain-agnostic/GCP direction as the proposed
baseline and authorized planning only; formal ADR acceptance and implementation instructions are
separate. Approval records should contain approver, date, version/hash, exceptions
and linked milestone/PR authorization. Those fields are currently unrecorded.

The later domain-agnostic clarification supersedes PO-01/PO-14's appointment-
first/module assumptions. IDs are retained for traceability, not silently
renumbered. No new PO identifier is invented. All unreconciled commercial/
operational choices and implementation milestones still require formal approval.

| ID    | Revised baseline / prior-decision trace                                                                                                                 | Reconciliation / approval question                                                                                                                                                        |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PO-01 | First proof: two distinct configured workflows; appointment booking is optional reference only (supersedes mandatory appointment pilot).                | Approve proposed status lookup and incident intake proof fixtures; selecting a real pilot must not add core-code dependencies.                                                            |
| PO-02 | Initial channels: USSD, WhatsApp and Web Chat, developed in parallel                                                                                    | Parallel adapters start against approved contract fixtures; live rollout awaits shared runtime. Independent flags and account approvals required.                                         |
| PO-03 | Authentication: Risk-based, per business capability                                                                                                     | Approve risk classes and business-issued identity/step-up methods per channel; anonymous does not imply unauthorized resource access.                                                     |
| PO-04 | Generic advanced orchestration included in MVP                                                                                                          | Typed collection/validation, transformations, branching, external/generic operations, confirmations, errors, subflows and async recovery; approve bounded budgets, not vertical handlers. |
| PO-05 | Languages: French and English at launch                                                                                                                 | Both authored experience and UI; pin translations to release. ENG-only validation is current source, not a target compatibility constraint; approve the carrier locale mapping.           |
| PO-06 | Environments: Development and production initially                                                                                                      | Replace earlier proposed sandbox terminology with development. Previews isolated and disposable; dedicated staging only by explicit provider-need exception.                              |
| PO-07 | Cross-channel identity: Separate by default, verified linking only                                                                                      | Link business identity only with verified proof/consent; conversations stay separate unless an explicit authorized handoff also occurs.                                                   |
| PO-08 | WhatsApp ownership: Hybrid model                                                                                                                        | Customer-owned assets with delegated management plus contract-governed platform-assisted accounts; decide actual ownership, number rights, billing and offboarding for each tenant.       |
| PO-09 | Telecom and messaging costs: Bundled usage allowance                                                                                                    | Allowance is a per-channel vector, not fictional equal-cost messages. Approve tariff data, reset/grace/overage/refund policy and invoice accountability.                                  |
| PO-10 | Service levels: Contractual enterprise SLOs at launch                                                                                                   | Proposed numeric targets require measured evidence, staffed support, resilience design and legal/commercial acceptance before contractual commitment.                                     |
| PO-11 | Administration: Fine-grained role-based access                                                                                                          | Replace coarse-role-only assumptions for new objects; preserve current users and operator boundary; approve maker/checker and emergency access rules.                                     |
| PO-12 | Retention: Configurable per tenant                                                                                                                      | Approve bounds and dependencies on replay/reconciliation/legal holds; tenant settings cannot delete unresolved invocation evidence.                                                       |
| PO-13 | Compliance: DRC-first assessment                                                                                                                        | Qualified local review; no asserted legal compliance/residency entitlement. Assess data sensitivity per configured service, not a mandatory appointment sector.                           |
| PO-14 | Configurable typed capabilities invoke external integrations or platform-provided generic operations (supersedes mandatory native/external scheduling). | Approve generic bindings/result schemas/policies. Optional vertical providers must not become core/API/adapter dependencies.                                                              |
| PO-15 | Production controls: Protected production with preview/ephemeral test environments                                                                      | Required PR review/security/tests, isolated provider tests, controlled deployment, additive migrations and rollback. Confirm Git remote/branch protections and staging exceptions.        |

## Approval gates

M0 records the baseline and scoped contract approvals. The first four-file PR
requires its [schema/policy, ADR and Git/review decisions](final-architecture-first-pr-review.md)
plus explicit source-change authorization, not a concrete live pilot/provider
profile. Full pilot/authentication/provider choices must close before their
corresponding execution/activation gates. M2-M5 authorizations separately name
schema/API/provider/deployment operations; no blanket credential authority exists.

Generic proof, channel, identity and commercial questions are launch blockers.
Appointment-provider or scheduler certification is not a core release gate.
Unanswered questions may permit internal mocked development after a specific
milestone approval, but cannot permit production/provider configuration.
