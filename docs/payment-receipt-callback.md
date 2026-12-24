# Standard payment receipt callback

All applications that receive successful-payment callbacks from Servinexa use
this contract. It adopts rent-service's existing payment-recording and lookup
API; rent-service does not need a new event wrapper, endpoint or acknowledgment.
Other callback families, such as channel messages, are not payment receipts.

The shared TypeScript contracts are `PaymentReceipt` and
`PaymentReceiptAcknowledgment` in `@servinexa/contracts`. This standard does not
activate an integration or authorize production payment processing.

## Receiver endpoints

Applications expose:

- `POST /api/v1/payments` to record a successful payment.
- `GET /api/v1/payments/lookup?provider=...&account_reference=...&provider_payment_id=...`
  to retrieve the same immutable payment after an uncertain acknowledgment.

The protected connection's `receipt.endpoint` selects the exact HTTPS POST URL;
lookup uses that URL plus `/lookup` and the three URL-encoded query parameters.
A reverse proxy may supply a different prefix without changing the contract.
Both methods require the same separately scoped server-side bearer credential.
The receiver must authorize payment recording/reading and bind the credential
to the correct application/business owner and allowed provider accounts.
For rent-service these permissions are `payments:record` and `payments:read`.
An ordinary operator/read-only token is not sufficient.

## Request

POST has exactly these six JSON fields, with no event envelope:

```json
{
  "charge_id": "00000000-0000-4000-8000-000000000001",
  "provider": "makuta",
  "account_reference": "example-merchant",
  "provider_payment_id": "example-provider-transaction",
  "currency": "CDF",
  "amount_minor": "100005"
}
```

These are synthetic values. `charge_id` is the receiver-issued UUID of the
payable item, not a Servinexa application/payment ID. The approved caller supplies
it as `business_reference` when initiating the payment. Receipt-enabled routes
reject an invalid reference before calling a payment provider; other routes keep
their existing reference behavior.

Connection discovery exposes `receipt_reference_required: true` for these
routes. Studio's normal and MAKUTA DEV forms require the existing receiver-issued
charge UUID, including when a scenario is selected. Studio never invents charge
identifiers, and changing a scenario preserves the supplied reference.
Equivalent upper/lowercase charge UUID spellings share one business fence;
receipts use the canonical lowercase UUID while payment history retains the
authored spelling.
The optional identity index applies across every connection in the same
tenant/application, including receipt-disabled routes and later configuration
changes. Original authored-reference hashes and request fingerprints remain
unchanged.

`provider` matches `[a-z0-9_-]{1,64}` and `account_reference` matches
`[A-Za-z0-9_-]{1,128}`. Both come from protected connection configuration, not
from the MAKUTA callback or an arbitrary request-supplied merchant account.
`provider_payment_id` is the established provider transaction ID, a nonblank
string of at most 128 characters. `currency` is a three-letter uppercase code.
`amount_minor` is a canonical positive integer string of at most 18 digits in
that currency's minor units. No floating-point money conversion is performed.

The payment's recipient/merchant binding is frozen when the request is first
accepted, including a protected fingerprint of the actual bearer credential.
Receipt credentials cannot reuse any configured native/merchant provider
credential file. Rotating a recipient secret in place pauses old deliveries
rather than silently changing their authority. New payments fingerprint the
current credential at acceptance, not a stale startup copy. Planned rotations
must bump `credential_revision` and restart the API; retain the old binding's
reconciliation plan rather than redirecting its outstanding receipts.
Recipient object key order is canonicalized for the binding, so formatting-only
configuration changes do not pause delivery or lookup recovery.
Enabling delivery later never backfills earlier pending/terminal
payments. Changing a destination, credential revision or merchant binding cannot
redirect an existing delivery; it waits for its original configuration.

Servinexa includes `Idempotency-Key` as optional correlation metadata,
`X-Servinexa-Environment: uat`, and `X-Servinexa-Result-Source` with
`unsigned_callback` or `provider_verification`. Receivers need not implement a
new signature/digest protocol. The existing bearer credential authenticates
Servinexa, not MAKUTA's original callback. The currently supported unsigned UAT
callback is not independent proof of provider authenticity, and must not be
mistaken for production payment authorization. Use separately approved UAT
credentials/accounts; receiving this payload never authorizes a live charge.

Only a `paid` Servinexa payment produces this callback. Pending, unknown and
failed payments are not posted as successful receipts. Their states remain in
Servinexa; this existing API has no failure-notification operation.

## Acknowledgment and idempotency

After atomically retaining the payment, POST and GET return HTTP **200** with
`Content-Type: application/json`, echoing all six request fields exactly and
including this common receipt information:

```json
{
  "id": "00000000-0000-4000-8000-000000000002",
  "charge_id": "00000000-0000-4000-8000-000000000001",
  "provider": "makuta",
  "account_reference": "example-merchant",
  "provider_payment_id": "example-provider-transaction",
  "currency": "CDF",
  "amount_minor": "100005",
  "applied_amount_minor": "100005",
  "status": "applied",
  "review_reason": null,
  "recorded_at": "2026-12-23T00:00:00.000Z",
  "recorded_by": "example-servinexa-client"
}
```

`id` is the receiver's UUID. `status` is `applied` or `needs_review`;
`applied_amount_minor` is a canonical nonnegative integer string, at most
18 digits. `review_reason` is null or a bounded reason code up to 128 characters.
`recorded_at` is an extended ISO date-time with seconds, an explicit `Z` or
`+/-HH:mm` offset, and an optional 1-9 digit fractional second. Locale/date-only
strings and invalid calendar dates are rejected. `recorded_by` is a nonblank
identifier up to 128 characters. Extra service-owned response fields are permitted, including
rent-service's `landlord_id`, `receipt_id`, and payment/reversal details.
Servinexa does not retain or expose the raw response.

The natural idempotency key is
`(provider, account_reference, provider_payment_id)`, scoped by the authorized
owner. An identical duplicate returns the original record. Reusing the key with
different charge, currency, amount or owner must return a conflict, never apply a
second payment. Lookup returns the original record or HTTP 404 if absent.
The receiver owns charge authorization, balances, review decisions and the final
business receipt. `needs_review` acknowledges durable receipt, not successful
application to a bill.

## Durable delivery and recovery

Payment completion and the encrypted callback intent commit together.
Delivery runs outside that transaction with pinned public HTTPS, original-host
TLS, bounded request/response sizes and timeouts, and active app/route authority.
Immediately before releasing the connected socket for HTTP dispatch, the sender
rechecks its durable unexpired lease, active application, approval window and
captured credential. A stale claimant cannot send after a receipt is reclaimed.
Callbacks cannot choose a URL, tenant or credential. No user account, email,
wallet, reason or raw MAKUTA message is forwarded.

Only a fresh pending intent may POST. A timeout, malformed/mismatched response or
interrupted sender lease switches permanently to authenticated GET lookup.
Transport failures proven to precede HTTP dispatch keep an intent pending,
so fixing local configuration/instrumentation can permit its first POST.
Even HTTP 404 during recovery does not trigger automatic POST redispatch.
Missing or conflicting records stay uncertain for operator reconciliation.
An acknowledgment must match every original request field; a valid
`needs_review` record is delivered but must not be described as applied.
Destinations receive round-robin capacity so one recipient's retry backlog cannot
starve another application.

State changes and coarse `payment.receipt.uncertain` / `payment.receipt.delivered`
audit records commit together. Each event/state pair is recorded once, with the
payment ID and `payment_receipt.event_id` for reconciliation. Credentials,
receipt payloads and recipient response bodies are never included in the audit.

The optional additive receipt schema and protected destination require separate
provisioning/configuration and deployment approval. See
[MAKUTA payments](payments-makuta.md#completion-delivery-to-the-menu-owner).
Provisioning includes `0004_business_identities.sql`: it indexes existing current
UUID business slots in bounded pages without rewriting payments or creating old
receipt intents. Historical case-conflicting UUID slots abort provisioning for
manual reconciliation. Quiesce payment writers during the approved migration and
do not resume an older API version afterward; all writers must honor the index.
Startup verifies installed receipt/identity metadata even with every destination
disabled. Never-enabled installations require none of these optional tables.
An installation containing only the pre-release `0003` receipt tables must
explicitly re-provision `0004` before starting this build, even with delivery
paused. Disabling destinations does not bypass this schema approval requirement.
