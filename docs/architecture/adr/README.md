# Proposed architecture decision records

> These records preserve the original pre-TypeScript decision and approval
> history. Their Proposed status is not a current implementation-completion
> report; later authorized TypeScript work and the accepted deployment are
> described by the [current architecture](../../../ARCHITECTURE.md) and
> [OS guide](../../deployment.md). Do not use pre-production reset assumptions
> in an ADR as permission to alter today's persistent data.

**All records have status Proposed. None authorizes implementation.**

| ADR                                            | Decision proposed                                                                                                  |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| [0001](0001-modular-monolith.md)               | Evolve a modular monolith; preserve grants/frontend boundaries and explicitly choose backend deployment isolation. |
| [0002](0002-canonical-experience-schema.md)    | Replace pre-production menus with one canonical experience schema; no legacy reader.                               |
| [0003](0003-channel-adapter-model.md)          | Normalize/render through capability-profiled channel adapters.                                                     |
| [0004](0004-deterministic-workflow-runtime.md) | One deterministic runtime with persisted action outcomes/time events.                                              |
| [0005](0005-capability-registry.md)            | Versioned capability contracts wrapping existing REST execution.                                                   |
| [0006](0006-session-persistence.md)            | Relational durable conversations, inbox, invocation journal and delivery.                                          |
| [0007](0007-multi-tenancy-and-identity.md)     | Explicit tenant/environment scope; business identity distinct from channel/portal identity.                        |
| [0008](0008-publishing-versioning.md)          | Immutable dependency-pinned releases and environment activation pointers.                                          |
| [0009](0009-ai-integration-boundaries.md)      | AI assists authoring/intent; deterministic policy/execution remains authoritative.                                 |

The user accepts the proposed domain-agnostic/GCP baseline, not formal acceptance
of every ADR or implementation permission. [Final first-PR gates](../../readiness/final-architecture-first-pr-review.md)
recommend scoped 0001/0002/0005 approval; later runtime/provider/cloud/data
decisions gate their corresponding implementation. Numerical ordering is for navigation, not a claim that implementation
must proceed one ADR at a time.
