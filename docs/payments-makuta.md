# MAKUTA and merchant API payments

The Applications / API actions surface has an optional, explicitly confirmed
**UAT-only** payment panel. It is disabled by default. Configuration, saving,
history reads, browser returns and callbacks never initiate a payment.
This module does not automatically connect existing WhatsApp carts, rental
systems or workflow publications to payment initiation. The generic Runtime
remains deterministic and has no provider I/O.

## Two account routes

- `servinexa_makuta`: Servinexa uses its own operator-provisioned MAKUTA merchant
  account. One protected account configuration can serve explicitly approved
  tenant/application routes. Customer input never selects an extension or
  settlement account. This is **not** a claim that MAKUTA has approved a
  payment-facilitator arrangement or direct settlement to each customer.
- `merchant_api`: the merchant owns its MAKUTA integration. Servinexa sends a
  payment request to that merchant's approved API using a tenant-scoped API
  credential, not the merchant's MAKUTA credentials. That API owns provider
  integration and settlement.

No subscription, AI credit, inventory reservation, receipt or invoice balance
is changed by these UAT payment records. No stock reservation is fabricated.

## Credentials and activation

The local `~/.config/servinexa/makuta-uat/account.json` is a private **handoff**,
not executable configuration. Its fields are `environment` (`uat`),
`servinexa_merchant_reference`, `extension`, `client_id`, and `client_secret`.
Keep its directory owner-only (0700), the file owner-only (0600), and RSA
PKCS#8 private keys separate. Do not commit credentials, log their values,
paste them into commands/chat, or send the private key to MAKUTA.

An operator prepares a separate protected configuration matching
`apps/api/src/config/makuta.ts`. It has:

- `schema_version: 1`, `environment: "uat"`;
- `makuta_account`: the single Servinexa account, or `null` for merchant API only;
- `connections`: explicit tenant/application routes, each with a stable resource
  ID, friendly name, mode, allowed operators, currency exponents, checkout
  origins and dated approval reference;
- `callback_addresses`: confirmed MAKUTA public IPv4 sources, empty until known;
- `callback_proxy_addresses`: explicitly trusted local proxy peers, otherwise empty.

Native account fields include the merchant reference, extension, OAuth client ID,
absolute secret-file and PKCS#8 key-file paths, credential revision, separate
public IPv4 pins for authentication and gateway, and dated provider approval
of the **Servinexa merchant model**. Client-secret files contain only the secret.
Merchant API routes instead declare an exact HTTPS `endpoint`, public IPv4
`addresses` and an absolute `bearer_secret_file`.
All secret/configuration files must be regular, owner-owned, single-link,
non-symlink files in private directories.

Each route requires `uat_no_real_debit_confirmed: true`; native accounts require
`servinexa_merchant_model_confirmed: true`. These are operator attestations
backed by actual provider confirmation, not flags to set speculatively.
Approvals expire within 30 days. Expired or future approval windows block
provider calls, not API startup or access to existing payment history.
Allowed operators must individually support the requested **DEDUCT** fee
arrangement. Do not approve OTP, QR or terminal
methods that require a customer interaction this integration does not implement.

The native account can select one fixed `endpoint_profile`:

| Profile | OAuth origin | Gateway origin | Scopes |
| --- | --- | --- | --- |
| `dedicated_uat` (default) | `https://auth-dev-pg.makuta.cash` | `https://dev-pg.makuta.cash` | `dev/ctob`, `dev/txn` |
| `shared_gateway_dev_scope` (explicit) | `https://auth-pg.makuta.cash` | `https://pg.makuta.cash` | `dev/ctob`, `dev/txn` |

The second profile accommodates provider-supplied shared gateway URLs. Neither
the hostname nor a `dev/` scope proves that transactions cannot debit real funds.
Obtain explicit no-real-debit UAT confirmation before enabling either profile.
Arbitrary provider origins and production scopes are not accepted.

Activation additionally requires `SERVINEXA_MAKUTA=uat`,
`SERVINEXA_MAKUTA_APPROVED=$DEPLOY_ID`, and an absolute
`SERVINEXA_MAKUTA_CONFIG_FILE`. Default is `disabled`. Under the accepted Linux
installation, an approved operator separately runs `migrate:payments` with
`SERVINEXA_MAKUTA_SCHEMA_APPROVED=$DEPLOY_ID`. The additive migration checks the
existing deployment/key identity; startup and readiness reject absent, altered
or differently keyed schema metadata. Startup never applies migrations.
This guide does not authorize deployment or change the accepted enabled features.

## Payment lifecycle and recovery

Provider input is validated before allocating a payment record or business
reference. Creation commits an encrypted, audited `unknown` record **before**
dispatch.
An identical request ID/body only returns that record. A business reference is
fenced across routes within the tenant/application, preventing a routing change
from creating a second attempt for the same payment.
Provider calls run outside database transactions. Authority is revalidated after
OAuth and immediately before financial dispatch; results are journaled even if
the initiating user's session is revoked while the provider responds.

Native POST signs exactly the compact JSON bytes transmitted using RSA-SHA256,
PKCS#1 v1.5 and Base64 in `X-Signature`. GET signs the endpoint path.
`X-Extension` comes only from the platform account. Amounts retain exact minor
units without conversion through a JavaScript floating-point number.

Creation can establish only `pending`, never `paid`. Explicit authenticated
verification must match provider reference, transaction ID, currency, gross
amount, DEDUCT fees and customer debit. `TS` establishes paid; `TP` remains
pending; `TF` records failure. A paid result never regresses. The merchant net
amount is not the gross amount due against an invoice.
Only exact approved HTTPS checkout origins are exposed; raw provider messages,
QR payloads, OTPs, PAN, CVV and PIN are not displayed or retained.

OAuth/authorization failure before a financial POST can establish `not_sent`.
A timeout, lost response or malformed financial response remains `unknown`.
**There is no automatic creation retry, including with the same reference.**
Only a proven `not_sent` record offers a new, explicitly confirmed attempt:
submit a fresh `request_id` and `retry_of` containing that record's ID, with
the same business reference and route. The journal atomically transfers the
business slot to the new attempt while preserving the original row, request
replay and audit history. Stale, concurrent, cross-authority and uncertain
attempts cannot release the business fence. Corrected inputs are revalidated
and each new attempt counts against the existing resource limits.
History and replay responses compute `retry_eligible` from the current
business-reference slot, not the retained record's `not_sent` state alone;
superseded attempts no longer offer Retry.
Do not generate a new business reference to bypass an unknown attempt.
MAKUTA has not supplied a reference-lookup/idempotency contract. Obtain a
candidate transaction ID through provider reconciliation, then explicitly
verify it. Callbacks cannot reliably recover an unknown creation.
Changed account authority, credentials or endpoint profile cannot silently
reconcile old records; preserve the approved configuration until outstanding
payments have been reconciled.

Calls are bounded to 10/minute and 100/day per application, 1,000 retained
payments/application and 100 verification attempts/payment. The history endpoint
returns 25 records/page, scoped accurate totals and authenticated keyset cursors.
There is no automatic polling or retry worker.
Replaying a running verification reports that it is still in progress.
An expired, superseded or failed verification reports unavailable; an operator
can then explicitly confirm a fresh verification request rather than receiving
a stale payment state as a successful verification result.

## Merchant-owned API protocol

This is an explicit integration contract, not an assertion that an arbitrary
existing merchant API already supports these fields.
The configured exact HTTPS endpoint accepts `POST` with a Bearer credential:

```json
{
  "schema_version": 1,
  "reference": "servinexa-generated-payment-reference",
  "business_reference": "merchant-business-reference",
  "amount_minor": "1250",
  "currency": "CDF",
  "minor_unit_exponent": 2,
  "operator": "merchant-configured-method",
  "account_number": "+243810000000",
  "reason": "Synthetic UAT request",
  "fee_mode": "DEDUCT"
}
```

`email` is optional. `account_number` is a phone number, never a card number.
Before storage or forwarding, both the server and form reject 13-15 digit
Luhn-valid inputs, even with a leading `+`, as ambiguous/card-like. This is a
conservative rejection policy, not proof that other input is a verified phone
number; use another approved phone number rather than modifying digits to
bypass it. Card details belong exclusively in approved provider-hosted checkout.
The merchant API must preserve `reference` and prevent duplicate financial
creation for it; Servinexa still never automatically repeats an unknown write.
Authenticated `GET {endpoint}/{encoded-transaction-id}` verifies a known
transaction independently. Both responses use:

```json
{
  "schema_version": 1,
  "id": "merchant-payment-id",
  "reference": "servinexa-generated-payment-reference",
  "amount_minor": "1250",
  "currency": "CDF",
  "minor_unit_exponent": 2,
  "fee_mode": "DEDUCT",
  "amount_debited_minor": "1250",
  "state": "pending",
  "checkout_url": "https://approved-merchant-checkout.example/session"
}
```

State is `pending`, `paid` or `failed`; checkout URL may be `null`.
Only independent GET verification can establish paid. No unapproved URLs,
redirects, cookies or provider response bodies are followed/forwarded.

## HTTP and callbacks

Customer routes are below `/control/api/payments/apps/:appId`:
`GET /status`, `GET /connections/:id/payments`,
`POST /connections/:id/payments`, and
`POST /connections/:id/payments/:paymentId/verify`.
Financial requests require the existing customer Developer/admin permission,
an active Sandbox app, `confirmProviderCalls: true`, and a fresh request ID.
Read-only members can inspect history but cannot make provider calls.

When enabled, the informational browser return is
`/payments/makuta/uat/return`. Its query parameters never establish payment.
The callback `/api/v1/webhooks/payments/makuta/uat` is registered only with
approved source addresses. It marks a known transaction as having received a
hint, never as paid, and triggers no provider calls.
Default `X-Forwarded-For` is ignored. Behind an explicitly trusted local proxy,
the proxy must **overwrite**, not append/preserve, the dedicated
`X-Servinexa-Payment-Source-IP` header with the original socket source.
Without that separately approved proxy configuration callbacks are not processed.

External qualification still includes endpoint/environment agreement, a joint
signature example, account/settlement acceptance, method-specific DEDUCT terms,
UAT simulations, callback IPs/retries, and unknown-write support procedures.
The local checks are synthetic and do not establish provider or production
acceptance.

Protocol reference: the provider-owned
[MAKUTA Payment Gateway workspace](https://www.postman.com/wolftech-online/makuta-payment-gateway-en/overview)
and its [transaction collection](https://www.postman.com/collections/44730378-eeb78f03-3f8c-4548-8fd4-e7f0e21b1973).
`pnpm test:payments` runs the synthetic adapter/HTTP tests and owned disposable
PostgreSQL journal checks without any provider account or network calls to MAKUTA.
