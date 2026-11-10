# ADR 0002: Explicit canonical experience schema

**Status: Proposed. Date: 2026-11-07.**

## Context and evidence

`domain/menu.py:MenuConfig` forbids unknown fields, has no schema discriminator
and embeds USSD menu/connector/action semantics. `web/lib/menu.ts` independently
defines types/validation. Existing publications and drafts store menu JSON.

## Proposed decision

Replace the pre-production menu model with one versioned `ExperienceDefinition` with typed
interactions, stable IDs, typed variables and capability references. Use canonical
JSON as the common visual/API representation; YAML safely converts into that
same representation. Generate/share validation artifacts and golden fixtures.

Include typed collection/validation, bounded transformations, conditions,
confirmations, configured external/generic operations, versioned subflows and
durable waits. No required booking/slot/order types. Configuration-only
two-workflow proof and bilingual round-trip are acceptance gates.

Publication revision is not schema version. Start the new canonical contract at
1.0; S06's historical "V2 schema" story title is retained, not a version mandate.
Optional offline import preserves useful definitions, not an old runtime reader
or mandatory round-trip into `MenuConfig`.

## Alternatives

Adding fields indefinitely to a USSD-shaped model hides coupling. A
per-channel schema creates divergent authoring and engines. A generic external
workflow DSL may be considered later but is not a demonstrated need for the MVP.

## Consequences and acceptance

A controlled development cutover is required, not a compatibility period. Visual
authoring must preserve unsupported fields or become read-only. Accept after
approving the scoped node/type/keyword/bounds/version grammar and canonical
validation/round-trip fixtures in [experience definition](../experience-definition.md).
The initial four-node internal contract is not full executable schema 1.0.
Import/reset policy is required before data cutover, not the isolated first PR.
See [scoped first-PR approval](../../readiness/final-architecture-first-pr-review.md).

## Scoped implementation

Milestones 1/2 implemented the bounded internal schema 1.0 four-node contracts
and pure runtime, not the complete executable/publication proposal. Separately
authorized Milestone 3 adds explicit schema 1.1 `action` nodes with exact capability
aliases, typed variable mappings, success/failure routes, permission/confirmation
metadata and bounded `end.display`. Schema 1.0 definitions and canonical bytes
remain compatible. Nested values, subflows, waits, transformations, publication/
UI/data cutover and live execution remain future scope; this ADR's broader status
is unchanged. See [the original milestone usage](https://github.com/honestytech/servinexa/blob/c390709/README.md#milestone-3-typed-actions-and-mock-capability-execution).
