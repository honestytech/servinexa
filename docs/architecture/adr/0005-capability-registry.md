# ADR 0005: Versioned business capability registry

**Status: Proposed. Date: 2026-11-07.**

## Context and evidence

`domain/menu.py:Action, Connector` and `ConnectorClient` already configure/execute
approved REST operations. Embedded actions do not declare complete input/output
schemas, business authorization, environment lifecycle or independent publication.

## Proposed decision

Add tenant-governed capabilities with exact immutable versions, typed contracts,
integration revisions, assurance/authorization, confirmation, budget, retry and
uncertainty policies. Experiences reference capabilities; releases pin them.
Reuse REST encoding, secret approvals, mappings and explicit safe test UI.

Contracts are configurable data: schemas, policies and execution bindings.
Dispatch to approved external integrations or allowlisted generic platform
operations; no mandatory AppointmentProvider, scheduling module or vertical API.
Typed bounded collections/objects and transformations are validated, not exposed
as arbitrary raw responses. Reference workflows use registry configuration only.

Registry publication does not automatically permit public discovery or agent
access. Real payment capabilities remain disabled without explicit authorization
and an enforceable integration/receiver contract.

## Alternatives

Renaming `Action` to capability without new policies is insufficient. Replacing
REST tooling discards investment. Exposing every connector via MCP leaks scope
and mistakes authoring permissions for business operation permissions.

## Consequences and acceptance

New contract/version lifecycle is required; legacy wrappers are not. Refactor
embedded actions into typed contracts directly, retaining useful transport. Benefits are
reuse across channels and later intent/agent resolution without rule bypass.
Approve the initial static contract after defining bounded schemas, exact
version/reference and HTTP/generic binding/policy grammar with a policy owner.
Actual business assurance, receiver deduplication and uncertainty/reconciliation
agreements gate authorized execution, not pure contract validation.
See [scoped first-PR approval](../../readiness/final-architecture-first-pr-review.md).

## Scoped implementation

Milestone 1 implemented static bounded capability contracts. Milestone 3 uses a
caller-supplied exact catalog, pins capability content digests, validates input/
output assignment and payloads, preserves risk/confirmation declarations and
provides a typed executor protocol plus local deterministic mock receipts/replay.
Both demonstration workflows use configuration, not business-specific handlers.
HTTP/generic bindings do not execute their described operations. Permission
fixtures and HMAC receipts are not production authorization or confirmation
proof. Durable registry publication, secret/tenant/environment resolution, live
dispatch, provider deduplication and reconciliation remain proposed; the broader
ADR status is unchanged.

Milestone 4 subsequently adds a durable invocation journal and local trusted
principal/tenant/resource/permission/risk checks, expiring single-use confirmation,
executor claim proof and reconciliation. These are real local application checks,
not authorization inferred from mock signatures. Registry publication, production
identity/policy provisioning, secrets/egress and live providers remain future scope.

Milestone 5 separately adds a disabled-by-default non-production HTTP executor
using the existing REST request/auth/mapping helpers, exact tenant/capability/
integration snapshots, scoped secret references and fixed-IP verified-TLS egress.
Trusted claims and confirmation precede a durable one-use dispatch fence.
Provider success/failure/idempotency contracts are explicit; uncertain writes
never automatically retry. Loopback fixtures cover actual HTTP/TLS without live
providers. Production registry governance, identity/Secret Manager, independent
network egress controls and provider reconciliation remain gates. The broader ADR
status is unchanged. See [the original implemented HTTP boundary](https://github.com/honestytech/servinexa/blob/c390709/README.md#milestone-5-secure-non-production-http-capability-connectors).
