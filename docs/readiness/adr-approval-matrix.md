# ADR reconciliation and approval matrix

**Status: Proposed recommendations; all nine original ADRs remain Proposed.**

The exact filenames below were reviewed. Paths are relative to `docs/`.
No new ADR number is assigned here. A recommended split means draft additional
decisions later with approved identifiers, not pretend they already exist.

Servinexa product-direction alignment is recorded; it is not blanket acceptance
of these proposals. ADR 0001 now explicitly maps logical product areas to
deployment evidence gates. Studio/Connect/Runtime/Network do not replace ADR
identifiers, and Network has no MVP dependency or deployment. All nine statuses
remain Proposed. See [product organization](../architecture/servinexa-product-organization.md).

Pre-production clarification supersedes old preservation conditions: amend 0002
to one canonical schema without an old reader; 0004 to replace the old executor;
0006 to permit approved development schema/state replacement; 0007 to remove
default-tenant grandfathering; 0008 to one draft/release lineage. Useful transport,
immutability, authorization and recovery remain safety requirements, not legacy
compatibility. All nine identifiers/files/statuses are retained.

| Actual ADR ID and filename | PO decisions supported | Conflict / missing consideration | Recommendation | Unresolved approval questions |
|---|---|---|---|---|
| ADR 0001, `architecture/adr/0001-modular-monolith.md` | PO-01, PO-02, PO-04, PO-14, PO-15 | Logical areas are not four deployments/databases; current GCP baseline is core/frontends/private task role, with no vertical/Network dependency. | **Accept amended generic/deployment boundary**, pending explicit approval. | Scoped domain dependency approval now; topology/HA/recovery/capacity qualification before deployment. |
| ADR 0002, `architecture/adr/0002-canonical-experience-schema.md` | PO-01, PO-04, PO-05, PO-14 | Must express generic transformations/subflows/waits/compensations and bilingual typed payloads without vertical types. | **Amended proposal; approval pending**. | Primitive budgets, type/mapping subset, translation ownership and unsupported-node behavior. |
| ADR 0003, `architecture/adr/0003-channel-adapter-model.md` | PO-02, PO-05, PO-07, PO-08, PO-15 | Same adapter source must support distinct workflows; parallel development and hybrid account lifecycle need proof. | **Amended proposal; approval pending**. | Provider access/ownership, carrier profile, generic affordances and staging. |
| ADR 0004, `architecture/adr/0004-deterministic-workflow-runtime.md` | PO-01, PO-03, PO-04, PO-07, PO-10, PO-14 | Generic interpretation, transformations, durable stack/timers and configured compensation need bounded semantics; no vertical branching. | **Amended proposal; approval pending**; split compensation later only if needed, without assigning an ADR ID now. | Retry/wait caps, uncertainty, operation authorization and two-workflow proof. |
| ADR 0005, `architecture/adr/0005-capability-registry.md` | PO-01, PO-03, PO-04, PO-14 | Contracts must be configurable schema/policy/binding data, not mandatory AppointmentProvider or vertical handler classes. | **Amended proposal; approval pending**: external/generic-operation dispatch and typed bounded results. | Builtin allowlist, approved schema bindings, idempotency/reconciliation and provider capability limitations. |
| ADR 0006, `architecture/adr/0006-session-persistence.md` | PO-04, PO-06, PO-07, PO-10, PO-12, PO-14, PO-15 | Generic journals/timers/typed state and retention/restore; no required booking or other vertical tables. | **Amended proposal; approval pending**. | Replay/reconciliation horizons, backup/holds and configured schema limits. |
| ADR 0007, `architecture/adr/0007-multi-tenancy-and-identity.md` | PO-03, PO-06, PO-07, PO-08, PO-11, PO-12, PO-13 | Fine-grained generic resource/capability policy, step-up, scoped credentials and privileged support access. | **Amended proposal; approval pending**. | Delegation/proof methods, multi-membership, data access and verified linking. |
| ADR 0008, `architecture/adr/0008-publishing-versioning.md` | PO-02, PO-04, PO-05, PO-06, PO-10, PO-11, PO-15 | New business workflows publish definitions without core releases; pin generic operations/subflows/locales and isolate production. | **Amended proposal; approval pending**. | Maker/checker exceptions, Git protection, previews/staging and live policy revocation. |
| ADR 0009, `architecture/adr/0009-ai-integration-boundaries.md` | PO-03, PO-04, PO-05, PO-11, PO-13, PO-15 | Generic reviewed schema only; AI cannot add unreviewed vertical code or runtime rules. Future intent/agents remain deferred. | **Accept amended core boundary, approval pending; defer intent/agents**. | Approved context/privacy/provider processing and human review. |

## Reconciliation rules

**Current first-PR disposition:** [the final A-E review](final-architecture-first-pr-review.md)
recommends recorded boundary approval of 0001 and bounded contract/policy approval
of 0002/0005. Acknowledge 0004/0007/0008/0009 invariants without requiring all
runtime/cloud/identity/production questions below to close before static models.
0003/0006 implementation details can wait for their respective scope.

**GCP supplement, 2026-11-08:** proposed cloud/runtime/persistence/identity/
release/AI amendments are recorded in existing ADRs 0001, 0003, 0004 and
0006-0009. ADR 0002's canonical schema and 0005's typed capability contract remain
unchanged by hosting choices. [Technology decisions](../architecture/gcp-cost-optimized-architecture.md)
and [cost/delivery governance](gcp-governance-and-delivery.md) add no ADR numbers
or accepted statuses. Cloud Tasks transport is not a second runtime; private
same-image handlers are not mandatory microservices; shared/single-zone SQL is
not enterprise SLA coverage. All cloud/implementation choices need approval.

The existing nine proposal files have now been amended under the explicit
domain-agnostic directive; IDs/filenames and Proposed status are retained.
Reviewers must approve the revised decisions. No status is changed to Accepted.

An accepted architectural principle still does not approve code, migrations,
secrets, deployments or provider operations. PO-10 can require a separately
costed resilience plan without rejecting the modular monolith.
