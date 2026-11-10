# Servinexa documentation

**Current product:** Servinexa is deployed at https://servinexa.honestytech.cd with
Google authentication and restricted, capability-free production Web Chat.
See the [OS deployment guide and diagram](deployment.md) for the actual Linux
services, containers, ports, storage and release/rollback procedure. Historical
[product normalization](readiness/product-identity-normalization.md) remains available.
The following dated architecture/approval package remains historical context,
not the current deployment status or authorization for additional live changes.

**Reviewed 2026-11-08. The domain-agnostic Servinexa and GCP direction is the
accepted proposed baseline; formal ADR/contract approval and implementation
authorization remain separate. Nothing in this package is implementation permission.**

These documents assess the checked-out implementation and propose its evolution
into a Universal Conversational Business Platform. They do not authorize changes
to application code, databases, public APIs, infrastructure or live routing.

## Findings in the requested order

The accepted TypeScript-first migration has a separately authorized local
[Phase 1 implementation](architecture/typescript-phase-1.md): pnpm, canonical
contracts, a pure Runtime and Python equivalence tests. Separately authorized
[Phase 2](architecture/typescript-phase-2.md) adds durable PostgreSQL execution,
trusted development authorization, confirmation and recovery, with a frozen
Python coverage matrix and independent-process concurrency tests. Operational
service/database, connector and deployment cutovers remain unauthorized.

Separately authorized [Phase 3](architecture/typescript-phase-3.md) ports the
shared REST request helpers and secure non-production HTTP executor, with pinned
socket/TLS egress, tenant-scoped secrets and PostgreSQL-backed dispatch tests.
It does not activate providers or authorize production/cutover/deployment.

1. **Executive summary:** [current-state assessment](product/current-state-assessment.md).
2. **What can be reused:** the assessment's component classification.
3. **What must change:** the assessment's USSD coupling and migration risks.
4. **What is missing:** [gap analysis](product/gap-analysis.md).
5. **Recommended architecture:** [target architecture](architecture/target-architecture.md),
   [domain model](architecture/domain-model.md),
   [adapter contracts](architecture/channel-adapters.md) and
   [experience definition](architecture/experience-definition.md).
6. **Incremental migration:** [migration strategy](architecture/migration-strategy.md).
7. **Prioritized implementation:** [MVP backlog](product/mvp-backlog.md).
8. **Product-owner decisions:** [product vision and open questions](product/product-vision.md).

The [proposed ADRs](architecture/adr/README.md) record alternatives and tradeoffs.
All nine ADR records remain Proposed. Use the scoped approval gates in
[the final A-E review](readiness/final-architecture-first-pr-review.md);
do not require a new comprehensive architecture redesign or close every
production decision before the isolated contract-only PR.

## Revised implementation approval package

[Readiness package](readiness/README.md) reconciles PO-01-PO-15, the nine actual
ADR proposals and S01-S24 under the domain-agnostic clarification. It requires
two distinct configuration-only workflows on one engine; appointment booking
is an optional reference, not a core module or launch dependency.
The user approved the ADR 0001/0002/0005 internal contract foundation and its
four-file implementation, Milestone 2's pure four-node transition engine and
Milestone 3's typed action/mock invocation foundation, Milestone 4's durable
journal/trusted local execution and recovery, and Milestone 5's secure
non-production HTTP connectors.
Broader durable-runtime/provider/cloud decisions remain proposals.
The separately authorized Compose wrapper is offline-validated tooling,
not deployment permission.

The user has aligned domain-agnostic direction and chosen the proposed Servinexa
brand. Implementation is limited to the approved contract foundation and Compose
wrapper, pure engine, mock actions, durable trusted execution and secure
non-production HTTP connector foundations;
production remains
unauthorized. [Product organization](architecture/servinexa-product-organization.md)
maps Studio, Connect, Runtime and future Network without moving existing files.
[Delivery gates and estimates](readiness/delivery-gates-and-estimates.md) reconcile
contingency/capacity and distinguish proof, pilot and enterprise launch.
[Canonical first-PR review](readiness/canonical-first-pr-proposal.md) defines the exact
small contract-foundation scope for separate approval. Domain availability is
user-reported; no registration, repository rename or deployment is performed.

The user confirms the existing product is pre-production with no compatibility
obligation. [As-is assessment and six current diagrams](product/current-state-assessment.md)
already cover the source architecture. [Current-to-target mapping](architecture/current-to-target.md)
and [direct transition plan](architecture/migration-strategy.md) remove facade/
dual-runtime/old-schema requirements and retain useful functionality.

## Current review and GCP baseline

- [PR #1 final approval sheet](readiness/pr-1-final-approval-sheet.md):
  approved scoped ADR 0001/0002/0005 decisions and internal-v1 contract limits,
  four-file implementation scope/tests and simplified local development.
- [Final A-E architecture/first-PR review](readiness/final-architecture-first-pr-review.md):
  contracts, two workflow JSON examples, exact four-file scope, ADR dispositions,
  cost validation and the earlier approval snapshot; current foundation permission
  was extended by Milestones 2-5 to pure runtime, mock actions, durable local
  invocation/authorization/recovery and secure mock-tested HTTP connectors,
  not live providers or deployment.
- [GCP architecture](architecture/gcp-cost-optimized-architecture.md):
  Cloud Run/SQL/Tasks baseline; optional/deferred technologies and enterprise gates.
- [Itemized monthly costs](readiness/gcp-monthly-cost-model.md):
  $4.95 development, $126.35 pilot, $516.31 commercial; assumptions/exclusions, not quotes.
- [GCP-inclusive delivery](readiness/gcp-governance-and-delivery.md):
  **232-374 base person-days /290-467.5 with one 25% contingency**, approximately
  **17-28 weeks** with five engineers at 70% capacity and timely external/pilot gates.
  The 216-348 /270-435 /16-26-week figures elsewhere are explicitly the
  **generic-engine subtotal before CLOUD-01-04**, not a competing delivery total.

When reading Markdown, distinguish source/configuration references from proposed
target behavior, historical estimate comparisons and date-stamped pricing/license
evidence. Root names, APIs and VM recipes are not immutable target constraints.
Superseded first-PR paths are redirect notices, not alternate executable plans.

## Markdown and diagram verification

**2026-11-08 snapshot:** all 49 repository-owned Markdown files, including the
focused final approval sheet, were reviewed;
generated caches and third-party dependency documentation are excluded.
All 23 Mermaid diagrams render to nonempty SVGs in default and dark themes
under strict security mode. Browser checks also confirm labels are present
and within visible bounds. Two sequence-label semicolons that broke parsing
were corrected in the as-is assessment. Re-render after diagram changes;
this snapshot is not a guarantee about future edits or every Markdown host.

## Evidence and limits

File paths and symbols refer to actual source, not hypothetical modules.
**Verified** means inspected implementation or test definitions; it does not mean
tests were executed during this documentation-only assessment. **Proposed** means
a new design. **Unverified** identifies operational or product assumptions.

No credentials, subscriber records, private verification documents or live
database contents were needed. No external business requests or deployment
operations were performed. Provider access, messaging policies, carrier budgets,
production traffic capacity and legal requirements remain operational validation
items, not established facts.

The `docs/` tree was originally added separately from root source references.
The 2026-11-08 freshness review also reconciles root Markdown and project
instructions, without changing application/configuration files. Source takes
precedence for implemented behavior; target proposals are labeled explicitly.
