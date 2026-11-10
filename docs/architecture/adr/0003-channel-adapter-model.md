# ADR 0003: Capability-profiled channel adapters

**Status: Proposed. Date: 2026-11-07.**

## Context and evidence

`api/gateway.py:ussd` is already a transport adapter, but `application/ussd.py:validate`
requires USSD fields and `MenuConfig.render` returns USSD protocol keys.
The simulator is not a live Web Chat adapter. No inspected WhatsApp adapter exists.

## Proposed decision

Adapters verify ingress, resolve trusted tenant/environment bindings, normalize
events and render committed semantic output. One runtime owns business
transitions. Versioned channel profiles explicitly describe controls, timing,
size/encoding and asynchronous delivery. Unsupported required interactions block
activation without an approved equivalent.

Adapters know generic affordances, not business-specific operations. USSD,
WhatsApp and Web Chat develop in parallel against shared fixtures. Both proof
workflows must use unchanged adapter source and independently scoped flags.

Reuse useful XML-RPC codec/authentication behavior under the selected carrier
contract, without freezing old errors/ENG/core sizes or a legacy executor.
Start Web Chat with bounded
HTTP polling; WhatsApp uses durable webhook ingress/outbound delivery under a
selected authorized provider's current policy.

## Alternatives

Per-channel engines duplicate business rules. Returning one text blob everywhere
ignores identity, async recovery and rich/limited surface constraints. Rich-first
authoring with automatic truncation risks inaccessible or incomplete operations.

## Consequences and acceptance

Rendering is more complex but business semantics remain shared. Provider policies
and account access are deployment gates, not architectural assumptions. Accept
with the [contracts](../channel-adapters.md), functional fixtures and channel
budget/profile strategy.

## GCP cost-optimized amendment (2026-11-08; Proposed)

Start with co-located adapters in the Cloud Run core to avoid a mandatory
gateway hop. Qualify cold/warm end-to-end USSD latency against the selected
carrier; warm minimums are measured capacity, not guaranteed latency/zone
placement. Never make synchronous USSD wait on Cloud Tasks dispatch. Bounded
HTTP polling and receipt callbacks belong in workload/cost budgets.

Separate a gateway only for measured isolation/provider/network requirements;
quote any fixed-IP/NAT deployment separately. Existing Next.js rewrites prevent
a drop-in Firebase static move; preserve origin, SSO and operator/customer trust
before approving frontend changes. See [GCP proposal](../gcp-cost-optimized-architecture.md).
