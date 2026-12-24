# Hosted checkout, verified payments and stock orchestration

This is the optional merchant-gateway protocol, not a requirement for the
[direct-Meta pilot](meta-stock.md). That pilot uses Meta availability and manual
stock checks; its payment-provider integration is deliberately deferred.

This source-only extension of [Meta commerce](meta-commerce.md) is a
**provider-neutral merchant-adapter integration**, not a built-in Visa/Mastercard
acquirer, payment gateway or inventory system. A real merchant adapter and
supported payment-provider account must be selected, implemented/configured and
approved before live use. No real money, stock, Meta account or deployment is
changed by installing source or saving Studio metadata.

The merchant adapter connects the merchant's authoritative commerce system and
its payment gateway to the contract below. It must actually implement the
operations; returning fixture-like success is not a valid integration.
Servinexa does not claim support for a named payment provider without that
provider's adapter and acceptance evidence.

## Seller workflow

In Studio's **Applications & Actions > Production WhatsApp · Meta**, select the
saved connection and load its submitted cart requests:

1. **Create checkout** asks the merchant adapter to reprice the retailer IDs and
   quantities, atomically reserve available stock and create hosted checkout.
   Submitted WhatsApp prices, phone numbers and shopper notes are not sent as
   pricing authority. The adapter returns the authoritative total and payment URL.
2. Share the returned hosted checkout link with the shopper using the merchant's
   approved channel. This release does not automatically message the link, capture
   card details, submit a charge or redirect the shopper back into a paid state.
3. **Verify payment** asks the authenticated adapter to verify payment with its
   processor. Exact checkout/order/reservation IDs, amount, currency and exponent
   must match the original checkout. A browser return, screenshot, shopper claim,
   session creation or generic provider HTTP 200 never establishes payment.
4. Only after a verified paid result, **Commit reserved stock** converts the
   reservation to sold stock in the merchant's atomic, idempotent transaction.
   **Sync Meta stock** is available if the merchant reports that the associated
   Meta catalog projection is still pending. These are separate recorded outcomes;
   payment alone does not mean stock or Meta synchronization succeeded.
5. Before verified payment, **Cancel checkout and release stock** requests atomic
   cancellation/reservation release. The adapter must independently refuse to
   cancel a checkout that has actually been paid, even if Studio has not refreshed
   payment yet. Refunds and reopening cancelled orders are outside this contract.

Every action and reconciliation requires explicit confirmation and current
Developer permissions, tenant/app/provider scope, original publication policy,
provider credentials and production authorization. Read-only customer roles may
inspect results and stable references, but cannot execute operations. Opening,
loading, switching language or editing never calls a commerce provider.
Verification is an explicit server-to-server query, not an unattended webhook or
polling worker in this release.

## Payment fees and card handling

Use the chosen processor's hosted checkout for Visa/Mastercard or other supported
methods. Merchant onboarding, supported jurisdictions/currencies and payout
accounts remain that provider's requirements. Configure merchant-paid processing
fees if shoppers should pay only the listed total; Servinexa does not calculate
or append a checkout surcharge. Processing is not thereby free to the merchant,
and issuer/cross-border/FX charges cannot be ruled out. No card data should pass
through this adapter contract or Servinexa logs, storage or UI. Hosted checkout
does not itself establish regulatory or PCI certification.

## Protected connection configuration

On the existing static connection, add optional `commerce.checkout`:

```json
{
  "merchant_id": "merchant-account-reference",
  "origin": "https://merchant.example",
  "addresses": ["<approved public IPv4 pin>"],
  "path": "/servinexa/commerce",
  "secret_revision": "merchant-api-v1",
  "secret_reference": "merchant-api",
  "checkout_origins": ["https://checkout.payment-provider.example"]
}
```

Its secret revision/reference must resolve through the same protected
connection's existing `secrets` registrations. The access token stays in the
registered server-side environment secret, never inline or in Studio. Approve
the exact origin, path, public IPv4 pins, merchant identity and checkout origins;
there is no arbitrary URL execution, loopback authority, redirect following or
automatic gateway discovery. Original-host TLS and private-transport checks are
shared with existing Connect infrastructure.

The stable gateway authority is the exact origin, merchant ID and catalog ID.
Approved IP-pin, path or secret rotation does not change an existing payment's
identity. Original checkout URL approvals are retained with uncertain operations
so removing an origin from the new-checkout allowlist cannot strand their
reconciliation. Existing sessions retain their original URL; rotation never
rewrites it. Changing gateway origin, merchant or catalog is a different
authority and fails closed for old operations; settle/migrate those with a
separately reviewed recovery process rather than redispatching them.

## Merchant adapter protocol, version 1

Servinexa makes one bounded HTTPS POST to the configured path with a Bearer token,
JSON body and, for commands, an `Idempotency-Key` equal to `operation_id`:

```json
{
  "schema_version": 1,
  "merchant_id": "merchant-account-reference",
  "operation_id": "<stable 32-character operation ID>",
  "command": "checkout.create",
  "original_command": "checkout.create",
  "request_reference": "<scoped Servinexa cart request reference>",
  "catalog_id": "<authorized catalog ID>",
  "items": [{ "retailer_id": "<stable variant ID>", "quantity": 2 }],
  "expected": null
}
```

Other commands are `payment.verify`, `stock.commit`, `checkout.cancel` and
`stock.sync`. They omit `items` and include the exact previous checkout snapshot
as `expected`. The adapter must bind the authenticated token to `merchant_id`,
catalog, operation and immutable order facts; never accept an arbitrary
client-supplied merchant scope. It must verify the merchant's trusted prices,
availability and payment amounts independently. Multiple simultaneous checkouts
must use real atomic inventory reservations in that system, not read-then-write
stock counts in Servinexa.

A definitive HTTP 200 response echoes schema version, merchant ID, operation ID
and original command, and has `outcome: "succeeded"` plus a complete `snapshot`:

```json
{
  "schema_version": 1,
  "merchant_id": "merchant-account-reference",
  "operation_id": "<same operation ID>",
  "command": "checkout.create",
  "outcome": "succeeded",
  "snapshot": {
    "checkout_id": "<processor checkout reference>",
    "order_id": "<merchant order reference>",
    "reservation_id": "<merchant reservation reference>",
    "amount_minor": "3998",
    "currency": "USD",
    "minor_unit_exponent": 2,
    "checkout_url": "https://checkout.payment-provider.example/checkout/reference",
    "expires_at": 2000000000.25,
    "payment": "pending",
    "stock": "reserved",
    "stock_revision": null,
    "catalog": null
  }
}
```

The example's currency and price are synthetic, not a platform pricing policy.
Totals are positive decimal integer strings (up to 18 digits), never floating
point. Currency is a three-letter code, exponent is 0-6, identifiers are bounded
opaque strings and expiration is a finite positive, JavaScript-Date-renderable
epoch double. Checkout URLs
must be approved HTTPS origins without credentials/fragments.

The IDs, amount, currency, exponent, checkout URL and expiration cannot change
after creation. Payment may become `paid` or `failed`, but verified paid state
cannot regress. Stock starts `reserved`; commit requires paid state and returns
`committed`, a stable `stock_revision` and `catalog: "pending" | "updated"`.
Synchronization retains that committed stock revision. Cancellation returns
`released` without claiming payment. The adapter must confirm real Meta success
before reporting `catalog: "updated"` and must not overwrite newer stock with an
old absolute count; use its authoritative inventory revision/conflict policy.

`outcome: "rejected"` with a safe code (`unavailable`, `conflict`,
`not_authorized`, `expired`, `invalid_request`) means definitively **no effect was
applied**. Return `outcome: "pending"` for anything uncertain instead. HTTP
errors, redirects, malformed/mismatched responses and transport failures are
always uncertain, never assumed rejected or unpaid.

## Durable fencing and reconciliation

A scope-bound encrypted intent commits **before** the external call. The same
request ID with different content conflicts; the same content never sends a
second write. Revision checks and row/advisory locks serialize concurrent seller
actions. Uncertain outcomes block further writes for that cart until explicit
reconciliation. A provider success followed by a local persistence failure
retains this fence as well.
If production/actor authorization rejects before the gateway callback is ever
entered, Servinexa can prove that this dispatch did not start and durably records
`not_executed` locally instead. This does not retry the operation. Any failure
after callback entry remains uncertain, and a denied reconciliation call never
clears uncertainty about an earlier operation.

Reconciliation sends `command: "operation.lookup"` with the original operation
ID, original command and original input. It has **no write idempotency header**,
does not create another checkout, and must never trigger/retry the original
effect. The adapter returns the original definitive result or `pending`.
Only lookup may return the provider rejection code `not_executed`: this is a durable,
authoritative promise that the original ID can never execute later, not merely
an eventually consistent “not found.” After that proof, another write requires
a new explicit action and request ID. Provider-side idempotency records and
operation lookup must survive restarts and outlive possible reconciliation.

Responses have a shared 8-second deadline, 32-KiB maximum and no automatic
retry. Operations are rate-bounded to 128 per cart per minute, not a lifetime
limit that could permanently block release or fulfillment. Local reads and
lookup recovery do not consume new write slots. Immutable operation records
retain actor, time, scope and outcome digests; sensitive request/snapshot data is
encrypted. Storage retention remains a separate approved privacy operation.

## Schema and external acceptance

The explicitly approved Meta schema provisioner adds
`meta-workflow/0004_checkout.sql` with a separate immutable digest; it does not
alter earlier migrations. Runtime readiness verifies it when checkout is
configured. Normal production backup, provisioning and rollout approvals remain
required.

Owned synthetic fixtures cover lifecycle, money/identity mismatches, concurrency,
ambiguous outcomes, local-result rollback, rotation, scope and access controls.
They are not evidence of live gateway acquiring, paid transactions, correct
merchant stock or Meta synchronization. Those require the chosen adapter's real
onboarding and separately authorized end-to-end acceptance.
