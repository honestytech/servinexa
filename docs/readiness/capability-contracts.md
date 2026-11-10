# Configurable domain-agnostic capability contracts

> Historical Python milestone evidence and broader contract proposal.
> The production backend is TypeScript, not the `ussd_app/` implementation below.
> Current executable contracts are in `packages/contracts/`; see the
> [TypeScript implementation records](../README.md#contracts-and-implementation-evidence).
> The [accepted deployment](../deployment.md) enables no external capabilities.
> Earlier approval limits below describe their milestone, not current global
> deployment status.

**Status: bounded contracts and local mock invocation foundation implemented in
Milestones 1/3; Milestone 4 adds durable invocation/confirmation/turn storage and
trusted local execution/recovery; Milestone 5 adds secure non-production HTTP
connectors with owned loopback fixtures. Public APIs, durable registry publication,
production integrations and production database changes remain unauthorized.**

## Frozen Python internal subset

`ussd_app/domain/capabilities.py` implements exact version references, flat object
payloads with at most 32 bounded scalar fields, HTTP/generic binding metadata and
read/write/risk/confirmation declarations. `experience.py` schema 1.1 adds typed
action mappings; the existing pure runtime emits invocation intent and accepts
validated local HMAC receipts without executing I/O. `invocations.py` defines
the executor protocol and serializable request/result/pending types.
`ussd_app/infrastructure/mock_capabilities.py` supplies the deterministic mock executor.
See [original usage, executable fixtures and limitations](https://github.com/honestytech/servinexa/blob/c390709/README.md#milestone-3-typed-actions-and-mock-capability-execution).

Milestone 4 wraps this boundary with tenant/actor-owned durable state, transactional
dispatch intent and receipts, independently verified development principals/grants,
expiring single-use confirmation, one-attempt claims and trusted recovery/
reconciliation. These enforce local authorization rather than treating HMAC or
policy declarations as permission. See [original durable usage and limitations](https://github.com/honestytech/servinexa/blob/c390709/README.md#milestone-4-durable-invocation-and-trusted-local-execution).

Milestone 5's `HttpCapabilityExecutor` reuses existing REST authentication,
request encoding and scalar projections. Trusted claims/confirmation and a durable
one-use dispatch fence gate socket I/O; fixed approved IPv4 pins, original-host TLS,
secret-reference scope, bounded requests/responses and explicit provider contracts
protect the canonical HTTP path. Local environment aliases implement the neutral
secret interface; legacy REST/API-testing transport is not globally hardened.
See [original HTTP usage, egress policy and limitations](https://github.com/honestytech/servinexa/blob/c390709/README.md#milestone-5-secure-non-production-http-capability-connectors).

Production identity/resource authority, production secret/egress governance, real
provider reconciliation, nested values, transformations, timers and compensation
remain future scope. The following sections describe the broader proposal unless
explicitly identified as implemented.

## Core interface

A capability is versioned configuration: identifier/description, bounded JSON
input/output schemas, risk/auth/resource policy, confirmation requirement,
execution binding, deadlines/retries/idempotency, result/error/reconciliation
mapping and optional compensation reference. Business names/types are data.
No required AppointmentProvider, booking CRUD or vertical API exists in core.

Execution kinds: approved external HTTP integration (reuse `ConnectorClient`)
and allowlisted platform generic operation (for example bounded typed projection/
formatting). Generic operations implement one registered typed contract and
cannot inspect workflow names or tenant business types. Do not execute uploaded
scripts or permit arbitrary database access. Optional business providers are
extensions, not interpreter or adapter prerequisites.

Public control-plane concepts remain generic: capability definitions, experience
revisions, releases, bindings, invocations and conversations. Endpoint signatures
are a later approved design; no production compatibility obligation exists.
Reuse useful XML-RPC/REST transport without requiring historical API parity.

## Illustrative configurable read operation

This is a proposed configuration shape, not a current API payload:

```json
{
  "id": "service_status_lookup",
  "contract_version": "1.0",
  "inputs": {
    "type": "object",
    "properties": { "service_code": { "type": "string", "maxLength": 32 } },
    "required": ["service_code"],
    "additionalProperties": false
  },
  "outputs": {
    "type": "object",
    "properties": {
      "state": {
        "type": "string",
        "maxLength": 32,
        "enum": ["available", "degraded"]
      }
    },
    "required": ["state"],
    "additionalProperties": false
  },
  "execution": {
    "kind": "http",
    "integration_revision": "approved_demo_revision",
    "method": "GET",
    "path": "/services/{service_code}/status"
  },
  "policy": { "effect": "read", "risk": "R0", "confirmation_required": false }
}
```

Tenant/environment/secret resolution comes from trusted context, never this
definition's business payload. The incident-intake proof configures another
schema/method/path/policy using the same generic HTTP dispatcher; it does not add
a hardcoded incident handler. All fixture integrations are synthetic.
Encode path substitutions as single segments and validate query/body mappings;
business input cannot select a host, credential reference or execution scope.

## Typed results, transformations and failures

Validate schemas before sending and after receiving. Support bounded scalar,
object and collection outputs through explicit projections, not unrestricted
raw provider body disclosure. Existing scalar JSON-pointer mappings are reusable
but need generic typed-result extension for objects/arrays.

Allowed transformations are declared typed operations with complexity/size caps:
field projection/rename, literals, bounded collection mapping and approved
conversions/formatting. Type mismatch uses an explicit error route.
No reflection, secret introspection, dynamic evaluation or arbitrary code.

Common outcome states: succeeded, pending, failed, unknown. Stable domain-neutral
errors: VALIDATION_FAILED, AUTH_REQUIRED, FORBIDDEN, NOT_SUPPORTED,
STALE_VERSION, IDEMPOTENCY_CONFLICT, RATE_LIMITED, PROVIDER_UNAVAILABLE,
DEADLINE_EXCEEDED, OUTCOME_UNKNOWN and COMPENSATION_FAILED. Business error
classification/messages are configurable mappings validated at publication.
HTTP 200/202 or missing response is not inherently successful business execution.

## Concurrency, identity and reconciliation

Invocation key scopes tenant/environment/binding, capability version,
conversation/accepted turn and executable position/ordinal. Persist input digest;
same key/same input replays, changed input rejects. Provider revision and
reconciliation/compensation contracts are pinned. Reauthorize at execution and
recovery; channel identifiers do not confer business-account rights.

Persist intent before I/O and result after it. Proven pre-send failure may retry;
ambiguous write requires lookup/callback or operator case using the same key.
Provider consistency lag or absent response does not prove failure/success.
External atomicity/deduplication depends on the provider's actual contract.
Unknown state outlives a session timeout when needed for safety.

Compensation is an explicit configured capability/policy with proof and
expected-result/version checks. It may be unsupported or fail; record/escalate
without inventing rollback semantics. New business workflows cannot demand a
core transaction across external systems.

## Proof and future extension gate

The [two-workflow proof](mvp-scope.md) freezes core source and switches only
definitions/configurations. Verify typed results, mapping limits, risk/confirmation,
unknown/replay/reconciliation, subflow reuse and tenant/environment scoping.
Optional appointment operations are ordinary configured contracts and business-
side behavior; no native scheduler is estimated or required.

When a later workflow needs a truly new generic primitive, propose a versioned
extension separately. That does not excuse special-casing the first two proof
workflows or claim every imaginable business protocol is already supported.
