# Optional reference: appointment workflow capability examples

**Status: optional business-specific example, NOT a core requirement or launch gate.**

The domain-agnostic clarification supersedes the earlier mandatory scheduling
proposal. Everything below is conditional on a separately approved optional
business integration, expressed through generic configured capabilities. It does
not define core entities, mandatory APIs or required provider classes. No native
scheduler is part of the platform plan. The authoritative core contract is
[generic capabilities](capability-contracts.md).

Repository reuse: `ussd_app/domain/menu.py:Connector, Action`,
`ussd_app/application/connectors.py:ConnectorClient` and explicit
`ussd_app/api/admin.py:test_integration`. Their scalar mappings are insufficient
for slot/service collections by themselves: add bounded typed result adapters,
not arbitrary raw response exposure to channels.

## Provider port and capability manifest

An optional business-side appointment integration could supply six operations below
through the capability registry. Contract versions are immutable; a release pins
provider configuration/feature revision, not credentials. No public endpoint or
existing action signature is changed by this document.

Manifest fields: provider kind (`native` or `external`), service/resource/timezone
model, supported operations, paged-result limits, slot/hold expiry behavior,
reschedule atomicity, conditional-version support, deduplication horizon,
operation-status lookup/callback support, retry/timeout/compensation policy,
authorization requirements and approved environments.

Resolve tenant/environment/provider from trusted invocation context, not supplied
business data. Booking/customer IDs are provider-scoped opaque values.

| Operation | Typed request | Typed authoritative result | Policy/concurrency |
|---|---|---|---|
| Get services | Locale, optional location/filter, bounded cursor/page size. | Service ID, localized label, duration, location/timezone, booking eligibility and supported operations. | Public R0 only if tenant allows; no private calendar/customer data. |
| Get available appointment slots | Service/location, ISO date range/time preferences, IANA timezone, bounded cursor. | Slot ID, UTC start/end, timezone, version/expiry and capacity/hold metadata permitted for display. | R0/R1; availability is not a reservation or guarantee. |
| Create booking | Service/slot/version, approved customer reference/contact minimum, confirmation proof, stable operation key. | Booking ID/version, confirmed or pending status, authoritative schedule and correlation reference. | R1/R2 by service/risk; revalidate resource/slot; no inferred timeout success. |
| Retrieve booking | Opaque booking reference or stable operation-key lookup; authorized principal. | Confirmed/pending/cancelled status, version, safe schedule/operation status. | R2 default; separate "not found", "not authorized" and internally uncertain outcomes without resource enumeration. |
| Cancel booking | Booking ID, expected version, bounded reason code, confirmation, operation key. | Cancelled/already-cancelled or pending; latest version and correlation. | R2; ownership/resource authorization; unsupported rejected before execution. |
| Reschedule booking | Booking ID/expected version, target slot/version, confirmation, operation key. | Updated booking/version or pending; original remains unless authoritative update succeeded. | R2; native atomic move or certified external semantics; composite saga separately approved. |

R0-R3 are defined in [security model](security-identity-model.md). Every mutation
requires explicit confirmation even if the selected service permits low-risk
identity proof. Risk may increase with tenant/service data sensitivity.

## Result and error envelope

Proposed operation result:

```json
{
  "contract_version": "1.0",
  "operation_id": "operation_demo",
  "state": "unknown",
  "data": null,
  "error": {
    "code": "OUTCOME_UNKNOWN",
    "retry_class": "reconcile_only",
    "correlation_reference": "reference_demo"
  }
}
```

States: `succeeded`, `pending`, `failed`, `unknown`. Success for create requires
an authoritative confirmed booking, not merely HTTP 200/202, connection timeout,
empty mapping or local queue submission. HTTP 202 typically means pending under
the provider's certified response contract. Invalid/missing success data becomes
unknown if a write may have reached the provider.

Error codes: `VALIDATION_FAILED`, `AUTH_REQUIRED`, `FORBIDDEN`,
`NOT_SUPPORTED`, `SLOT_UNAVAILABLE`, `STALE_VERSION`,
`BOOKING_NOT_FOUND`, `IDEMPOTENCY_CONFLICT`, `RATE_LIMITED`,
`PROVIDER_UNAVAILABLE`, `DEADLINE_EXCEEDED`, `OUTCOME_UNKNOWN`,
`COMPENSATION_FAILED`. Distinguish business rejection from transport failure.
Safe locale messages are authored; raw provider bodies/errors are not displayed.
Rate limiting/read retries honor bounded provider retry guidance.

## Optional business-side scheduling backend

Only if separately selected, a business-owned scheduling system can define
services, resources, predefined non-overlapping slots, capacity units, bookings
and its mutation journal. These are not Signal Studio core entities/tables.
This limited reference excludes recurrence and multi-resource optimization.
Availability administration requires the provider's scoped permission; no
mandatory platform `schedule.manage` role is introduced.

In PostgreSQL, lock the slot/capacity row and atomically check/increment occupancy,
insert booking and record authoritative mutation result/idempotency identity.
Unique operation identity/digest rejects changed arguments for the same key.
Cancellation releases capacity once with booking version/state checks.
Rescheduling locks old/new inventory in stable order, validates target capacity
and moves within one local transaction. Slot generation must prevent overlapping
inventory for the same resource; uniqueness of start time alone is insufficient.

SQLite exercises behavior locally, not production concurrency capacity.
The business-side backend may atomically commit its inventory and idempotency
record. Signal Studio's generic invocation journal records the authoritative
result separately; no joint scheduling/runtime transaction is assumed.
No database schema or migration is created now.

## External scheduling

Reuse approved HTTP auth/encoding/bounds. Map provider service/slot/booking/result
schemas through configured generic bindings and a verified feature manifest. Provider
inventory is authoritative; local availability caches are advisory with bounded
expiry. Use expected version/hold token when supported.

An external provider without deduplicated create or operation-key lookup cannot
support unattended automatic write retry after uncertainty. Require manual
reconciliation or reject the provider for this optional workflow's reliability profile.
Missing cancel/reschedule support is advertised explicitly. A cancel/create
sequence is not equivalent to an atomic reschedule.

## Idempotency and customer authorization

Stable identity: tenant + environment + provider + capability version +
conversation/invocation position + logical booking operation. Store canonical
input digest. Same key/same input replays authoritative outcome; changed input
rejects. Retry, reconnect, callback and worker recovery retain that operation key.
Do not derive it only from a phone number, slot or wall-clock timestamp.

Customer principal/assurance, service/resource authorization and confirmation
are evaluated before sending. A public booking reference is not identity;
reference retrieval must not reveal customer data. Proof on one channel grants
no automatic conversation access on another. Credential rotation preserves the
operation identity while rechecking active policy.

## Reconciliation and compensation

Persist planned operation before I/O, including provider correlation and
expected customer/slot/reference digest. A proven pre-send failure may retry
within budget. After ambiguous send/timeout, mark unknown and query operation/
booking status or await a signature-verified callback. Record authoritative
result and resume via a deduplicated internal event.

Negative lookup immediately after timeout is not definitive unless the provider
contract guarantees consistency/finality. Reconciliation uses a bounded window,
then an audited operator case. Unknown remains unknown; workflow/session expiry
does not erase it. Corrective action requires freshly checked authorization.

If a permitted saga reserves/creates replacement then releases old booking,
document the exact ordering, failure states and compensatable operations.
Compensation may fail, incur fees or leave both bookings; show that state and
escalate. Do not compensate a confirmed customer modification using stale state
or promise distributed transaction atomicity.

## Provider certification tests

Native: simultaneous last-slot create, capacity >1, overlapping inventory,
same/changed keys, stale cancellation, atomic reschedule contention, crash/rollback
and result replay. External: success/202/rejection/malformed data, timeout after
remote commit, late/reordered callbacks, duplicate request/results, stale slots,
unsupported methods, consistency lag, auth expiry/rotation and compensation
failure. Test French/English result mapping, paging and timezone edge cases.

These tests apply only if this optional reference integration is selected.
Neither a native scheduling provider nor external appointment certification is
a platform launch prerequisite. The core acceptance is two unrelated workflows
on unchanged engine/registry/API/adapter code. No provider credentials/access
are assumed.
