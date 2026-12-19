# Proposed canonical experience definition

> Historical schema proposal, not the current TypeScript payload specification.
> Current contracts live in `packages/contracts/`; the
> [TypeScript phase records](../README.md#contracts-and-implementation-evidence)
> describe implemented scope. Preserve authored IDs and existing import/round-trip
> behavior under the [current architecture](../../ARCHITECTURE.md); the original
> pre-production reset assumptions below do not authorize a live-data reset.

**Status: schema design proposal; examples are not accepted by the current API.**

## Decision

Replace the pre-production USSD `MenuConfig` with one canonical
`ExperienceDefinition`, initially `schema_version: "1.0"` for the new contract.
Current menus lack a discriminator and forbid unknown fields; that is evidence
for redesign, not a need for a permanent legacy reader or dual schema.
An offline development import may be separately useful; runtime legacy support
and lossless byte/ID parity are not acceptance requirements.

Document schema version, authoring revision, release ID and runtime interpreter
version are different identifiers. Old global publication integers and node/
action IDs are not compatibility constraints; retain useful definition content
only under the approved development-data import/reset policy.

## Canonical contract

| Section                      | Proposed purpose                                                                                    |
| ---------------------------- | --------------------------------------------------------------------------------------------------- |
| `schema_version`             | Explicit parser/validator/interpreter compatibility.                                                |
| `id`, `name`, `entry`        | Stable experience metadata and entry node.                                                          |
| `default_locale`, `messages` | Authored message references; future locale variants do not mutate stored protocol/content values.   |
| `variables`                  | Typed bounded values, defaults, sensitivity and persistence class.                                  |
| `capability_refs`            | Alias -> exact approved capability version; integration details owned by registry/release manifest. |
| `nodes`                      | Typed deterministic interactions/transitions.                                                       |
| `navigation`                 | Explicit history-return/reset/exit policy; reusable behavior, not an old wire contract.             |
| `presentation`               | Non-business per-channel choice/projection hints, versioned and validated.                          |

Revised MVP node kinds: `menu`, `collect`, `transform`, `decision`, `confirm`,
`action`, `subflow`, `wait`, `end`.
An action references a business capability; it cannot contain arbitrary Python,
JavaScript, SQL or an unconstrained expression language. Use a bounded typed
predicate set (starting with equality) and explicit output assignment.

Version-pinned `subflow` and durable `wait` nodes are required bounded MVP
primitives. Transformations use an allowlisted typed mapping subset, not
executable tenant scripts. No node is named for a business vertical.
Business authentication is a separate
runtime policy/challenge contract; do not ask authors to implement authorization
as a bypassable decision node. MVP must deny sensitive actions when the required
business assurance is unavailable.

Node-specific semantics must be fixed before implementing this proposal:

| Node        | Contract and deterministic behavior                                                                                                                                                                               |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `menu`      | Message reference and stable choice IDs/targets; enabled/disabled state is explicit. Invalid selection preserves state and does not execute effects.                                                              |
| `collect`   | Message, target variable, bounded typed validation and next node; invalid input re-prompts without overwriting the last accepted value.                                                                           |
| `transform` | Explicit typed mapping and bounded allowlisted operations; deterministic, no external I/O, secrets or arbitrary evaluation.                                                                                       |
| `decision`  | Ordered bounded predicates plus explicit default; evaluate against validated state without external I/O.                                                                                                          |
| `confirm`   | Message, exact capability/argument snapshot, confirm/cancel targets and expiry; server binds proof to principal/conversation/revision. Direct invocation must still enforce the capability's confirmation policy. |
| `action`    | Exact capability alias, input bindings, typed output assignments and explicit success/error paths. Pending/unknown execution is persisted, never interpreted as success.                                          |
| `subflow`   | Exact version, typed inputs/outputs, bounded acyclic references and durable return stack; no implicit shared-variable leakage.                                                                                    |
| `wait`      | Persisted deadline/correlation, authorized result event and explicit timeout path; no hidden wall-clock transition.                                                                                               |
| `end`       | Completion message and optional approved completion capability references; ending the conversation is distinct from successful completion delivery.                                                               |

## Illustrative canonical JSON

Synthetic, read-only public service-status example. The experience is authored
once; channel bindings and environment credentials are not in its JSON.

```json
{
  "schema_version": "1.0",
  "id": "experience_service_status",
  "name": "Service availability",
  "entry": "entry",
  "default_locale": "en",
  "messages": {
    "welcome": "Choose a service.",
    "code": "Enter the service code.",
    "available": "The service is available.",
    "degraded": "The service is degraded. Some functions may be unavailable.",
    "failed": "We cannot check right now. Please try again later.",
    "goodbye": "Goodbye."
  },
  "variables": {
    "service_code": {
      "type": "string",
      "max_length": 16,
      "sensitivity": "public",
      "persistence": "conversation"
    },
    "availability": {
      "type": "string",
      "enum": ["available", "degraded"],
      "sensitivity": "public",
      "persistence": "conversation"
    }
  },
  "capability_refs": {
    "lookup": { "id": "service_status_lookup", "version": "1.0" }
  },
  "nodes": {
    "entry": {
      "type": "menu",
      "message": "welcome",
      "choices": [
        {
          "id": "check_service",
          "label": "Check availability",
          "target": "code"
        },
        { "id": "leave", "label": "Exit", "target": "done" }
      ]
    },
    "code": {
      "type": "collect",
      "message": "code",
      "variable": "service_code",
      "validation": {
        "min_length": 1,
        "max_length": 16,
        "pattern": "^[A-Za-z0-9_-]+$"
      },
      "next": "lookup"
    },
    "lookup": {
      "type": "action",
      "capability": "lookup",
      "inputs": { "service_code": { "variable": "service_code" } },
      "outputs": { "state": "availability" },
      "on_success": "result",
      "on_error": "failed"
    },
    "result": {
      "type": "decision",
      "cases": [
        {
          "variable": "availability",
          "operator": "equals",
          "value": "available",
          "target": "available"
        }
      ],
      "default": "degraded"
    },
    "available": { "type": "end", "message": "available" },
    "degraded": { "type": "end", "message": "degraded" },
    "failed": { "type": "end", "message": "failed" },
    "done": { "type": "end", "message": "goodbye" }
  },
  "navigation": { "history_return": false },
  "presentation": {
    "ussd": { "choice_inputs": { "check_service": "1", "leave": "9" } }
  }
}
```

This operation is hypothetical, not an enabled integration or a discovered menu.
A separately reviewed capability must exist before validation/publication can
resolve `service_status_lookup@1.0`. This example now matches the identifier,
output field and enum in [the capability example](../readiness/capability-contracts.md).
Reference `version` selects the capability's `contract_version`. The experience
restricts input to 16 characters while that capability permits 32; the narrower
experience input is compatible, not a requirement to equalize the limits.

## Capability contract and execution policies

Each `CapabilityVersion` declares:

- Exact ID/version and description, bounded input/output JSON Schemas.
- Business authentication/assurance requirement and authorized scopes/resource checks.
- Read/write side-effect class, required confirmation and execution environment.
- Maximum execution/turn budget, retry class, receiver deduplication contract
  and unknown-outcome reconciliation behavior.
- Integration revision, request bindings, output mappings and sanitized domain errors.
- Configurable execution binding to an approved external integration or
  allowlisted generic platform operation; never a mandatory vertical interface.
- Channel-independent business eligibility and operational availability policy.

For the example: public anonymous read-only lookup; required bounded
`service_code`; output `state` in `available|degraded`; approved REST revision; bounded
budget; retryable only according to read policy. The real capability must still
validate result schemas rather than trusting mapped scalar values.

For a payment/write capability, a checked `idempotent` flag is insufficient.
Require receiving-system agreement, principal authorization, confirmation bound
to argument digest and an approved uncertainty/reconciliation policy. Real
payment capability activation stays disabled unless explicitly authorized.

## Validation and compilation

Server validation is authoritative. Generate JSON Schema and TypeScript contract
artifacts from a declared versioned source where practical; keep browser
validation helpful but not a separate authority. Golden fixtures prevent drift.

Validation covers shape/size, stable IDs, reachability, termination/cycle limits,
defined-before-use variables, assignments/types, capability references/policies,
confirmation paths and deterministic predicates. Bound regex complexity or use
an allowlisted validation subset; do not permit unbounded author-supplied code.
Some intentional loops are valid but require bounded execution per turn.

Compile the validated experience against enabled channel profiles and integration
budgets. Reject unsupported required nodes, oversized confirmations or
incompatible long-running paths unless an explicitly authored equivalent exists.
Compilation records the profile/compiler version in the release manifest.

## Synchronized visual and developer authoring

One canonical working document is the source of truth. Visual operations modify
that document through typed commands; JSON/YAML import uses the same validator
and expected-base revision as visual save. A schema-aware full-definition editor
is new work, not a claim about existing `JsonEditor`.

YAML converts safely to canonical JSON: reject custom executable tags, duplicate
keys, alias expansion bombs and excessive depth/size. Do not execute constructors
or create a second YAML runtime. Semantic normalization must preserve string
types, IDs, references, explicit ordering and authored content.

Round-trip invariant: developer import -> visual open/edit/save -> export
preserves all supported semantics. Unsupported future node kinds render
read-only with an explanation, never silently discard fields or publish a
partially understood document. Invalid visible edits block save/publication.
Canvas positions remain presentation metadata rather than routing rules.

Studio preserves schema 1.3 when editing existing choice assignments, navigation
or API routing. Dynamic-list menus expose separate item-selected and empty-list
routes on the canvas and in the step editor; both are required connections.
Required HTTP input analysis follows both routes, initializing the selected
variable only on the item-selected route.
For schema 1.3, a successful API action's optional output mapping no longer
guarantees that its variable remains initialized, even after an earlier default
or collection. This applies to success and API-selected routes, not failure
routes; pre-1.3 retention semantics remain unchanged.
Entry analysis intersects initial defaults with incoming loop paths: returning
to the entry does not reinitialize a variable cleared by an earlier action.
Creating an API output variable stages its definition and mapping together until
**Apply step**, without publishing or executing the action. Array output variables
upgrade an existing schema 1.2 draft to 1.3; legacy 1.0/1.1 drafts must explicitly
activate shared variables in Settings first. Decision equality conditions offer
only scalar variables.

Registered-operation tests preserve input and the current workflow for correction
after a definitive `INVALID_VALUE` input rejection. Uncertain input or execution
outcomes remain fenced against resubmission.

## Development import and publishing

An optional offline importer can reuse selected menu messages and intended
navigation. It is not a required runtime reader or lossless legacy export path.
Unsupported definitions require explicit author review; do not invent branches
or run real effects to compare old/new behavior. No legacy interpreter is retained
merely because a development fixture cannot be imported.

Publish an immutable release containing canonical artifact hash, schema and
interpreter versions, exact capability/integration revisions and compatible
channel profiles. Environment-specific secret values remain external. Human
approval and expected-base checks remain required; AI produces validated
proposals only.

See [schema ADR](adr/0002-canonical-experience-schema.md),
[publication ADR](adr/0008-publishing-versioning.md) and
[migration strategy](migration-strategy.md).

The first generic proof changes only canonical definitions/capability
configuration and synthetic data, not runtime/registry/API/adapter source.
See [two-workflow scope](../readiness/mvp-scope.md).
