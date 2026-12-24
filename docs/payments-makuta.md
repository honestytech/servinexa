# MAKUTA and merchant API payments

The Applications / API actions surface has an optional, explicitly confirmed
**UAT-only** payment panel. It is disabled by default. Configuration, saving,
history reads, browser returns and callbacks never initiate a payment.
After an explicitly confirmed initiation, payment status processing is automatic:
MAKUTA handles customer acceptance or refusal and sends its existing result
callback. Native UAT routes consume that callback without a customer verification
step. Callback processing never requests a provider lookup, including for
association or fallback recovery. Separately confirmed reconciliation remains
an independent operation.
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

Native MAKUTA payment reasons accept only ASCII letters and digits
(`A-Z`, `a-z`, `0-9`), with a length of 1–160 characters. Spaces, punctuation,
accents and other characters are rejected before OAuth or payment dispatch;
authored reasons are never silently rewritten. Generated DEV scenario reasons
use an alphanumeric scenario identifier. Merchant API reason rules are unchanged.

No subscription, AI credit, inventory reservation or invoice balance is changed
by these UAT payment records. An optional, separately configured owner endpoint
can receive a durable successful-payment callback. The independent service owns its business
receipt and balance changes; no stock reservation or business receipt is fabricated.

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
  origins and dated approval reference, plus optional `fee_mode`;
- optional `callback_ip_filtering` (default `false`), `callback_addresses`
  and `callback_proxy_addresses`. Address lists alone never enable filtering.
  Upgrading a configuration with either list populated requires an explicit
  `callback_ip_filtering: true` or `false`; restrictions are never silently removed.

Callbacks accept any source by default. To enable source filtering, set
`callback_ip_filtering: true` and provide a nonempty `callback_addresses`
allowlist of exact public IPv4 addresses (maximum 16). Missing or empty lists
with filtering enabled fail configuration validation rather than opening access.
For example, the following fragment illustrates the shape, not MAKUTA's actual
addresses:

```json
{
  "callback_ip_filtering": true,
  "callback_addresses": ["8.8.8.8"],
  "callback_proxy_addresses": ["172.17.0.1"]
}
```

Proxy addresses are optional, exact loopback/private peers (maximum four), not
CIDR ranges. For those peers only, the reverse proxy must overwrite
`X-Servinexa-Payment-Source-IP` with the actual originating address; missing or
invalid values are rejected. Unlisted peers cannot use that header or
`X-Forwarded-For` to bypass filtering. With filtering disabled, both address
lists have no effect on IP admission. Trusted proxy headers still identify the
source for discovery quotas. Configure exact proxy peers and overwrite the source
header even with filtering off; otherwise all callers behind a proxy share its quota.

The existing [MAKUTA callback contract](https://www.postman.com/wolftech-online/makuta-payment-gateway-en/http-request/qv1phvu/callback)
supplies `scope`, `status`, `txnId`, `message` and an optional
`callbackReference`. Servinexa consumes `ctob` results: `TS` means paid, `TF`
failed and `TP` pending. All five supplied fields are retained encrypted;
`message` and `callbackReference` are never displayed or forwarded to recipients.
Messages are bounded to 1,024 UTF-8 bytes and operator references to 256 bytes,
within the 2,048-byte HTTP body limit. Missing optional message/reference values
remain absent rather than being fabricated.
`callbackReference` is the upstream M-PESA, Airtel, Visa or other operator's
reference. It is not a merchant business reference or `thirdPartyReference`.
MAKUTA does not currently send `thirdPartyReference` in this callback; it is
neither required nor used to match complete results.
No new header, signature, payload field or provider-side change is required.

**Unsigned UAT trust exception:** callbacks currently require no authentication
and, unless explicitly configured otherwise, accept any source IP. A caller who
knows a transaction ID can therefore forge its outcome. This is not authenticated
settlement evidence or production authorization. Final results apply only to an
existing native UAT payment with the matching, validated provider transaction ID,
unchanged route authority and an active Sandbox application. Duplicate results
do not enqueue duplicate owner events; conflicting terminal callbacks do not
change the first terminal result. Browser returns and unknown IDs cannot create
payments or establish arbitrary tenant associations.

Future source-IP filtering is entirely Servinexa-side and must use independently
confirmed MAKUTA addresses. Do not require MAKUTA to add HMAC, Authorization or
signature behavior it does not already provide. An authenticated existing transaction GET remains a separately confirmed
reconciliation option when independent result verification is needed; receiving
a callback never initiates that operation.

Native account fields include the merchant reference, extension, OAuth client ID,
absolute secret-file and PKCS#8 key-file paths, credential revision, separate
public IPv4 pins for authentication and gateway, and dated provider approval
of the **Servinexa merchant model**. Client-secret files contain only the secret.
Operators may set `makuta_account.create_timeout_seconds` to an integer from
15 through 120; omission defaults to 60 seconds. This is one total deadline for
OAuth plus payment creation, not a timeout per stage. Verification and reference
lookups retain their existing 15-second limits.

This setting lives in the protected JSON selected by
`SERVINEXA_MAKUTA_CONFIG_FILE`, not in a customer's menu or payment request.
An authorized operator can change it over SSH by editing the corresponding
host-mounted file with `sudoedit`, preserving its private owner/mode and changing
only that field. Validate the full configuration privately and apply it through
the approved application restart/deployment procedure; startup reads the setting,
so editing the file alone does not hot-reload it. No rebuild or migration is
required for later timeout adjustments. Do not print the full credential-bearing
JSON or regenerate references for uncertain payments.
Before rolling back to a build predating this option, remove only this optional
field: older strict configuration validators reject it. Preserve all credentials
and approvals.

For example, add `"create_timeout_seconds": 90` inside the existing
`makuta_account` object. The connection status advertises the effective deadline
to Studio, which waits an additional 15 seconds for the API response. The
selected connection status is refreshed before each confirmed creation so open
tabs pick up operator changes; a failed refresh preserves the draft
and blocks dispatch until settings can be loaded again. The
canonical Nginx control-API locations and Next.js API proxies allow 150 seconds,
covering the maximum supported deadline; upgrading existing Nginx configuration
requires a separately qualified config test and reload. Timeout changes preserve
existing account/route authority and do not resend payments.

Merchant API routes instead declare an exact HTTPS `endpoint`, public IPv4
`addresses` and an absolute `bearer_secret_file`.
All secret/configuration files must be regular, owner-owned, single-link,
non-symlink files in private directories.

Each route requires `uat_no_real_debit_confirmed: true`; native accounts require
`servinexa_merchant_model_confirmed: true`. These are operator attestations
backed by actual provider confirmation, not flags to set speculatively.
Approvals expire within 30 days. Expired or future approval windows block
provider calls, not API startup or access to existing payment history.
Status exposes the effective approval start as well as expiry. A future route
returns `PAYMENT_ROUTE_NOT_ACTIVE`, distinct from an expired approval.
Methods and currencies are selected per connection; they are not universal
platform defaults. `fee_mode` is also per connection and defaults to **DEDUCT**
when omitted: for an entered amount of 100, the customer pays 100 and the
merchant receives 100 minus the provider's actual fees. An explicitly configured
**ADD** connection instead charges 100 plus fees and credits the merchant 100.
No fee rate or fixed charge is invented by Servinexa. For example:

```json
{
  "operators": ["DRC_MPESA"],
  "currencies": [{ "code": "CDF", "minor_unit_exponent": 2 }],
  "fee_mode": "DEDUCT"
}
```

These are illustrative settings, not provider approval or a live configuration.
The selected policy is shown before initiation. Requests bind the displayed
policy (`fee_mode: "ADD"` is required for customer-paid fees); a policy change
after display is rejected before creating a fence or calling a provider.
The native MAKUTA collection JSON omits `feeMode` and does not request a provider
fee-mode override. Servinexa's internal `fee_mode`, customer confirmation,
and independent validation of returned fee mode and amounts remain unchanged.
Native MAKUTA collection JSON always includes `email`: the entered value when
supplied, or `""` when omitted. Existing Visa CNP email validation is unchanged;
no email address is inferred or invented. The signed wire amount is a lossless
JSON number, not a quoted decimal string. Whole amounts are encoded without
a zero-only fractional part (`1000`, not `1000.00`); nonzero fractional
amounts remain exact. The encoder signs these same transmitted bytes.
The distinct `PAYMENT_FEE_POLICY_CHANGED` response refreshes Studio settings
without clearing edits or resending. Updated fees require a new confirmation;
if refreshing fails, initiation stays blocked until a successful settings retry.
Existing request fences are consulted before this rejection: an already sent
request is replayed or returns an authority/uncertain conflict, never a false
not-sent claim. Preserved drafts retain Cancel even if the refreshed deployment
disables payments or removes the selected connection.
Fee-policy refresh takes precedence over changed operator/currency availability
for new requests. Removed draft choices remain visibly unavailable until explicitly
reselected; cancellation selects an available connection and restores keyboard focus
to Add or the payment heading.
Legacy requests and routes without the field retain merchant-paid behavior.
Changing to ADD changes route authority, not existing payment records or their
references; finish outstanding payments under their original policy.
The provider's returned fee mode and exact debit/fee/net balance must match the
configured policy. Qualification still verifies that MAKUTA honors the setting.
Do not approve OTP, QR or terminal methods that require a customer interaction
this integration does not implement.

The native account can select one fixed `endpoint_profile`:

| Profile                               | OAuth origin                      | Gateway origin               | Scopes                |
| ------------------------------------- | --------------------------------- | ---------------------------- | --------------------- |
| `dedicated_uat` (default)             | `https://auth-dev-pg.makuta.cash` | `https://dev-pg.makuta.cash` | `dev/ctob`, `dev/txn` |
| `shared_gateway_dev_scope` (explicit) | `https://auth-pg.makuta.cash`     | `https://pg.makuta.cash`     | `dev/ctob`, `dev/txn` |

The second profile accommodates provider-supplied shared gateway URLs. Neither
the hostname nor a `dev/` scope proves that transactions cannot debit real funds.
Obtain explicit no-real-debit UAT confirmation before enabling either profile.
Arbitrary provider origins and production scopes are not accepted.

Activation additionally requires `SERVINEXA_MAKUTA=uat`,
`SERVINEXA_MAKUTA_APPROVED=$DEPLOY_ID`, and an absolute
`SERVINEXA_MAKUTA_CONFIG_FILE`. Default is `disabled`. Under the accepted Linux
installation, an approved operator separately runs `migrate:payments` with
`SERVINEXA_MAKUTA_SCHEMA_APPROVED=$DEPLOY_ID` and
`SERVINEXA_MAKUTA_CALLBACK_SCHEMA_APPROVED=$DEPLOY_ID`. The additive migration checks the
existing deployment/key identity; startup and readiness reject absent, altered
or differently keyed schema metadata. Startup never applies migrations.
Schema v2 adds the durable verification schedule, separate read budgets and
encrypted callback-discovery inbox. The original v1 SQL, digest, encryption key,
payment payloads and references are preserved; an existing v1 installation
requires the explicitly approved additive upgrade before running the new worker.
The v1-to-v2 provisioner also reads legacy unknown records in batches of at most
100 and schedules merchant-reference recovery without changing encrypted payment
bytes or either published SQL digest. This backfill runs only when adding v2;
re-running provisioning never resets an existing v2 pause or schedule.
The separately approved v3 callback extension (`0005_callback_retention.sql`)
widens the inbox's encrypted payload ceiling from 1,024 to 32,796 bytes and
adds its own immutable migration digest. Original SQL bytes, metadata, keys,
payment records and callback payloads are not rewritten. Existing v2 installations
fail startup verification until this extension is explicitly provisioned.
Provisioning does not replay retained callbacks or perform provider calls.
This guide does not authorize deployment or change the accepted enabled features.

## Payment lifecycle and recovery

Provider input is validated before allocating a payment record or business
reference. Creation commits an encrypted, audited `unknown` record **before**
dispatch. For merchant routes supporting reference lookup, the same committed
fence schedules a GET-only recovery after 30 seconds, even if the process exits
before recording the create result. A normal merchant create result brings verification forward to five seconds;
native MAKUTA routes instead wait five minutes for their result callback before
starting fallback status recovery. Neither recovery path repeats the financial POST.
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

The creation response alone establishes only `pending`, never `paid`. A complete
native callback can subsequently establish the final result without a GET.
Authenticated recovery reads must match provider reference, transaction ID, currency, gross
amount, configured fee policy and customer debit. `TS` establishes paid; `TP`
remains pending; `TF` records failure. A paid result never regresses. The recorded
gross is the entered business amount, not necessarily merchant net or customer
debit.
Only exact approved HTTPS checkout origins are exposed. Callback messages are
retained only in protected encrypted storage, not exposed in history or ordinary
logs. QR payloads, OTPs, PAN, CVV and PIN are not collected.

OAuth/authorization failure before a financial POST can establish `not_sent`.
A timeout, lost response or malformed financial response remains `unknown`.
**There is no automatic creation retry, including with the same reference.**
Native MAKUTA creation and scoped verification retain bounded, server-only
response diagnostics in the existing encrypted payment record. Creation keeps
its own diagnostic history; verification replaces only the latest read history.
Each history contains at most eight entries with an OAuth/create/verify stage,
timestamp, allowlisted outcome code, HTTP status when available, and an optional
UUID-shaped request correlation header. Correlations are omitted for OAuth and
when bearer-token redaction cannot be verified. In addition, the encrypted payment
record retains the bounded creation response's transaction ID, original reference,
currency, exact monetary strings, fee mode and status, including when financial
validation rejects that response. This supports diagnosis without silently accepting
different fees or amounts. These fields are server-only; customer history and owner
events never expose the provider response. Raw request/response bodies, wallet
details, tokens, cookies, signatures, arbitrary headers and exception messages
are not retained. These diagnostics are not exposed in customer payment views
or used as payment authority. `REQUEST_ATTEMPTED` is not proof of receipt;
`HTTP_RESPONSE_RECEIVED` records an actual returned HTTP response, not payment
success. A rejected or malformed response remains uncertain after dispatch.
Diagnostics are saved atomically with the outcome using the existing journal
key and schema; they cannot reconstruct responses from earlier attempts and
never cause a provider call, financial retry or payment-state transition.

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
MAKUTA has not supplied creation idempotency or a lookup by business reference.
Legacy callbacks without a complete result remain retained hints; on native
callback-driven routes they do not initiate or accelerate provider reads.
Complete callbacks for an established transaction update
the native UAT payment directly. A callback arriving before the creation reply is
retained in the bounded encrypted inbox and consumed when that reply establishes
the matching transaction ID, without a discovery GET.
Unsigned callback outcomes expose their provenance separately from authenticated
provider verification; Studio labels their timestamp as callback-result recording
rather than independent verification. `TP` remains pending awaiting another
callback. Once a callback is matched, its payment leaves automatic polling,
including paused/fallback recovery; duplicates never restart polling.
Already-claimed automatic reads are fenced before dispatch. A previously
dispatched automatic read cannot overwrite callback-driven handling or schedule
another read. The connected-socket gate rechecks automatic authorization after
TCP/TLS setup. Inbox admission and verification outcome commits serialize on the
same account lock, preventing an accepted callback from slipping between the
eligibility check and an older result's commit.
Independently confirmed manual verification remains separate.
Known complete callbacks are also retained, encrypted and acknowledged while the
application is inactive or its approval window is closed. Completion and owner
receipt creation wait until the same scoped authority is active again; MAKUTA
need not retry the callback or change its system.
Replaying a terminal callback for an established transaction does not consume or
wait on provider-read budgets, failure limits or polling limits. Unassociated
transaction callbacks remain unassociated, without a provider lookup.
New distinct callbacks for a known transaction have a separate atomic quota
of eight per minute and eighty per day. Exact duplicates are acknowledged
without consuming that quota. Each encrypted inbox entry retains at most
twelve distinct complete payloads, including at most ten pending variants to
reserve terminal capacity. A first terminal result wins; conflicting terminal
and late pending payloads remain retained without reversing it. New conflicting
terminal evidence produces a coarse audit event without message/reference contents.
Expired unmatched evidence cannot supersede independent reconciliation.
Legacy transaction-ID-only hints cannot reactivate it after a transaction is
explicitly associated; the old encrypted history remains non-applicable.
A newly admitted distinct callback starts a fresh seven-day matching window when
the previous window has expired; exact duplicates do not extend it. Earlier
evidence remains encrypted within the same bounded history, but does not choose
the active window's result, even if replayed after a fresh pending result, or
reverse an already-final payment.
Reopening an unmatched completed entry consumes a pending inbox slot and must
pass the same capacity check as a new entry. Existing pending-slot updates and
exact duplicates do not consume additional slots.
Cached completion failures roll back only the outcome/receipt savepoint, preserving
validated creation/association facts. Worker failures retain a bounded retry delay
so one failing inbox entry cannot starve unrelated payment work.
Resumed terminal payment replays use the same isolation and commit a 60-second
retry deadline if atomic receipt enqueueing fails.
A confirmed explicit verification may independently verify an unsigned paid
outcome without resending creation or queuing another receipt. A matching paid
read upgrades provenance; a conflicting pending/failed read preserves the paid
outcome, original callback timestamp and unsigned provenance, and records
`payment.verify.conflict` for reconciliation.
`txnId` matches the validated creation response's `id`, stored separately from
Servinexa's internal payment ID. The creation request sends the server-generated
`thirdPartyReference`; its response must echo that reference and validate the
original amount, currency and fee facts before its transaction ID is established.
The callback supplies none of those monetary facts and never replaces them.
If the create response is lost, the callback stays in the account-bound encrypted
inbox for reconciliation. Neither operator references nor merchant/internal IDs
guess its owner. Local matching runs when a creation response or a separately
confirmed reconciliation establishes the transaction ID. An indexed local-only
worker recovers races without any provider request.
If both the create response and every callback are absent, there is no safe
provider lookup key: the record remains `unknown`, with no fabricated result
and no automatic financial re-submission.
Changed account authority, credentials or endpoint profile cannot silently
reconcile old records; preserve the approved configuration until outstanding
payments have been reconciled.

### Completion delivery to the menu owner

The same app-scoped payment service and completion journal apply to payments
initiated by an approved menu integration or the UAT panel. Runtime remains free
of payment/provider I/O. Merely loading, assigning or publishing a menu does not
initiate a payment or register/authorize an owner endpoint.

An operator can add an optional `receipt` object to an approved connection:

```json
{
  "receipt": {
    "endpoint": "https://owner.example/api/v1/payments",
    "addresses": ["8.8.8.8"],
    "bearer_secret_file": "/protected/owner/payment-receipt.secret",
    "credential_revision": "owner-v1",
    "provider": "makuta",
    "account_reference": "example-merchant"
  }
}
```

These are synthetic values, not an enabled destination. Endpoints require pinned
public HTTPS and a protected, separately scoped bearer secret; callbacks cannot
choose an owner, URL, tenant or credential. Configuring a destination never sends
a test or backfills old terminal payments. Changed recipient/route authority pauses
old deliveries rather than redirecting them to the new recipient.

Before enabling delivery, explicitly provision the additive receipt schema using
the existing `migrate:payments` command with both
`SERVINEXA_MAKUTA_SCHEMA_APPROVED=$DEPLOY_ID` and
`SERVINEXA_MAKUTA_CALLBACK_SCHEMA_APPROVED=$DEPLOY_ID`, plus
`SERVINEXA_MAKUTA_RECEIPTS_SCHEMA_APPROVED=$DEPLOY_ID`. Startup verifies but never
creates this optional schema. Original payment migrations, keys and records remain
unchanged. No migration or live endpoint is enabled by this guide.
The optional provisioning also adds `0004_business_identities.sql`, a separate
canonical UUID index shared by all routes, even when receipt configuration is
removed. It preserves original business hashes, request fingerprints and
authored history. Existing current UUID slots are indexed in bounded pages;
case-conflicting historical slots abort the transaction for reconciliation.
This does not backfill receipt delivery. Quiesce payment writers during this
approved operation and resume only API versions that maintain the index.

Paid completion and its encrypted owner callback intent commit atomically.
Every recipient follows the [standard payment receipt callback](payment-receipt-callback.md),
adopted from rent-service's existing API. POST sends exactly `charge_id`, `provider`,
`account_reference`, `provider_payment_id`, `currency` and `amount_minor`.
The caller supplies the receiver's charge UUID as `business_reference`; provider
and merchant account come from protected configuration, frozen at initiation.
Only paid payments generate receipts; pending, unknown and failed outcomes stay
in Servinexa rather than being sent as successful payments.

The receiver returns HTTP 200 with its recorded payment, echoing the six fields
and including its receipt ID, `applied`/`needs_review` status and recording metadata.
GET `<endpoint>/lookup` uses `provider`, `account_reference` and
`provider_payment_id` query parameters and returns the same record.
No new event envelope or digest acknowledgment is required. Existing rent-service
payment endpoints are compatible; deployment still requires an explicitly
configured scoped recipient credential and trusted charge/merchant association.

The bounded worker sends outside the payment transaction. A lost/malformed
acknowledgment or interrupted write switches to GET-only reconciliation, including
after restart. Even a missing lookup never automatically repeats an uncertain
POST or provider payment. Delivery remains independently pending/uncertain until
the owner confirms it. The receiver validates its own charge/merchant
mapping, records the payment and owns the final business receipt and balance.
No rent-service deployment or automatic menu publication is performed.

Explicit calls are bounded to 10/minute and 100/day per application, 1,000
retained payments/application and 100 explicit verification attempts/payment.
Automatic status reads use separate 10/minute, 100/day application budgets, so
they cannot exhaust initiation capacity. Fallback polling uses at most
8/minute and 80/day; each payment has at most 24 fallback polls.
Ten consecutive unavailable reads pause automatic recovery without claiming
a result. Native callback processing does not use or reactivate those reads.
Merchant API routes have no MAKUTA callback wake-up. After either bound they
instead perform at most one recovery GET per payment per day. Maintenance probes
have a separate 2/minute, 20/day application allowance within the overall
automatic-read budget; fresh reads take priority. Counters reuse the published
durable read-budget table with domain-separated application keys, without
rewriting migration bytes. Successful terminal verification ends recovery.
Public HTTP admissions of new/distinct unmatched callbacks
have separate durable 8/minute, 80/day account and 2/minute, 10/day source limits,
and at most 100 pending jobs. Duplicate retained hints coalesce without consuming
new admission slots. Source counters are keyed hashes, not stored IP addresses;
expired counters are pruned. Known transactions use their own admission quota.
Source keys use exact IPv4 addresses or
canonical IPv6 /64 prefixes, including equivalent IPv4-mapped representations.
Unmatched callbacks are retained for seven days, with local-only matching retried
at most once per minute per entry. Expired entries leave automatic matching;
completed/expired entries remain encrypted for a further bounded seven-day
deduplication/reconciliation window and are pruned in bounded admission batches.
Admission quota or per-entry history exhaustion
returns 429, and a full inbox returns 503, without falsely acknowledging new work.
Expiry is also checked before local matching. Expiry and
counter pruning recheck eligibility under row locks to preserve leases and renewed
budgets during concurrent work.
Unfiltered anonymous ingress cannot guarantee availability against a distributed
attack; edge controls and provider-supported callback authentication remain
necessary defenses for that threat. No unauthenticated payload establishes truth.
An unmatched or authority-changed callback may be durably retained under the
configured native account without assigning a tenant or altering any payment.
Without an available native account-bound inbox, admission returns retryable 503
rather than acknowledging data it could not retain.
No automatic read creates an unbounded per-request history table.
Automatic audits record state transitions and the first repeated-failure pause,
not every unchanged poll. Explicit customer operations retain their audits.

The VM worker uses SQL leases, fencing, durable backoff and callback-generation
watermarks. Indexed, nonlocking due-work probes avoid idle locking transactions;
claims still recheck authority, quotas and leases inside their transactions.
Restarts and duplicate callbacks do not lose work or resend
creation. A callback arriving during an automatic read ends further polling.
Tenant/app, current binding, Sandbox availability and approval are rechecked
before separately authorized provider reads. Completion processing continues
after the initiating user signs out. Shutdown stops the timer and drains the
bounded active read. This worker belongs to the accepted long-running VM model,
not a scale-to-zero deployment promise.

The history endpoint returns 25 records/page, scoped accurate totals and
authenticated keyset cursors. While visible, Studio refreshes unresolved history
every ten seconds for at most twelve automatic cycles per app session or
explicitly confirmed new test, then displays a paused notice. Failed reads count
toward that limit. Manual refresh and returning to the panel do not reset it;
manual history/original-request reads remain available. Manual history refresh
looks up one outstanding request by ID on its owning connection in the same fair
rotation before loading the selected connection's latest page, so off-page and
other-connection receipts remain recoverable after automatic refresh pauses.
Lookup failures retain the tracked receipt and show a separate localized warning
without preventing the selected history page from loading. Lookup and page reads
have independent eight-second deadlines; hiding or changing scope cancels the
active read and prevents the next stage.
This UI limit does not cancel payments, alter their status or change the
independent server-side confirmation/recovery policy. History reads do not issue
provider verification requests.
An optional validated `request_id` filter performs an indexed, read-only lookup
within that same tenant/app/connection, without a cursor. This lets a lost-create
response hand off automatically to its exact durable record even after newer
payments move it beyond the first history page. It never resubmits creation.
Studio bounds creation waits to the advertised deadline plus 15 seconds, falling
back to 30 seconds for older APIs, and history reads to eight seconds.
An uncertain request stays frozen during read-only recovery. A separately
confirmed Stop tracking action can dismiss that local draft, including offline,
without cancelling payment, claiming failure, resending it or changing server
fences. The payment may still process; this is not permission to start a
replacement payment. Unrelated workspace edits remain protected.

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
transaction independently. The merchant also implements read-only
`GET {endpoint}/by-reference/{encoded-server-reference}` using the same bearer
credential and response contract. This recovers a lost creation response
without another financial POST; amount, currency, reference and fees are still
independently validated. A missing/unavailable lookup remains unknown and uses
the same bounded backoff/daily recovery, never a creation retry. Responses use:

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
  "fee_minor": "50",
  "amount_credited_minor": "1200",
  "state": "pending",
  "checkout_url": "https://approved-merchant-checkout.example/session"
}
```

Fee, debited and credited amounts are canonical nonnegative integer minor-unit
strings. Under DEDUCT, debit equals the entered amount and fee plus credit
equals that amount. Under ADD, credit equals the entered amount and debit
equals that amount plus the fee. The response mode must match the connection;
the mode label alone is insufficient.
ADD debits alone may use the bounded nineteenth carry digit; entered amounts,
fees and merchant credits retain their eighteen-digit limits.
State is `pending`, `paid` or `failed`; checkout URL may be `null`. Only independent
GET verification can establish paid. No unapproved URLs, redirects, cookies or
provider response bodies are followed/forwarded.

## Creation response evidence

Open a recorded payment's **Payment technical details > Creation response
evidence** to inspect the retained HTTP diagnostics and exact decimal financial
comparisons. **Copy creation evidence** exports the same redacted, app-scoped
evidence without calling MAKUTA, changing a payment or retrying creation.
Read-only workspace members with payment-history access can inspect and copy it.
If clipboard access fails, a labeled, read-only JSON field is focused and
selected for manual copying. Success/failure feedback refers to evidence, not IDs.

The view shows the requested amount/currency/fee policy, the retained returned
amount, currency, fee policy, fee, debit and credit, and explicit validation issue
codes. A returned transaction ID is labeled as not proving a validated
association; displaying it never associates or completes a transaction. Numeric
strings remain exact, including precision and exponent notation. No fee rate,
missing value or final payment outcome is invented.

New validation failures retain bounded issue codes with the original encrypted
creation diagnostics. Older records can reconstruct comparisons from their
existing encrypted, allowlisted financial fields without a schema migration.
The UI and export distinguish **recorded validation reasons** from
**reconstructed comparisons**; the latter are not original server-log events.
Records without a retained financial response show that limitation instead.

Only a bounded financial comparison and coarse network events are exposed.
Provider bodies, callback messages, checkout tokens, credentials, account
numbers, PIN/card data and private provider error text remain excluded. Monetary
values stay out of ordinary diagnostic logs. HTTP 200, a validation rejection,
or an absence of evidence never establishes the final payment result.
Known account-number echoes in returned IDs and monetary fields are withheld
on every history read, including historical records and exact decimal/exponent
representations. `redacted_fields` identifies those fields; null redacted values
are labeled as withheld rather than not retained. Validation still uses the
original encrypted retained values, which are neither rewritten nor substituted.

## HTTP and callbacks

Customer routes are below `/control/api/payments/apps/:appId`:
`GET /status`, `GET /connections/:id/payments`,
`POST /connections/:id/payments`, and
`POST /connections/:id/payments/:paymentId/verify`.
Financial requests require the existing customer Developer/admin permission,
an active Sandbox app, `confirmProviderCalls: true`, and a fresh request ID.
Initiation confirmation covers the automatic lifecycle status checks. Neither
the customer nor an operator needs to click Verify or submit a recovery ID
for callback processing. The existing authenticated verification endpoint
remains compatible for diagnostics but is not part of the normal UI flow.
Read-only members can inspect history but cannot make provider calls.

When enabled, the informational browser return is
`/payments/makuta/uat/return`. Its query parameters never establish payment.
The callback URL shared with MAKUTA remains exactly
`https://servinexa.com/api/v1/webhooks/payments/makuta/uat`.
The route is registered when the native MAKUTA account is configured. Source-IP
restrictions are off by default and can be explicitly enabled as described above.
It acknowledges
only after recording a durable bounded hint/inbox item, never marks a payment
paid from callback fields, and performs no provider call in the HTTP handler.
Malformed transaction IDs/bodies return 422 and a
failed durable handoff is not acknowledged as delivered.
The worker performs independent verification automatically afterward.
The agreed URL is not evidence that the route has been deployed or activated;
live changes still require explicit deployment approval and readiness checks.
Admission through an IP allowlist never establishes payment truth. With
filtering disabled, any caller can submit a bounded hint, but only independently
authenticated, signed provider reads can
establish a payment outcome after checking its original reference, scope,
amount, currency and fees. Public hints can consume the bounded discovery queue
and its separate read allowance; body limits, durable deduplication, queue limits
and verification budgets remain enforced. No callback initiates a payment.
Outbound authentication/gateway IPv4 pins and original-host TLS remain required;
they constrain Servinexa's provider requests, not MAKUTA's callback source.

External qualification still includes endpoint/environment agreement, a joint
signature example, account/settlement acceptance, configured fee-policy behavior,
UAT simulations, callback payload/retry behavior, and unknown-write support procedures.
The local checks are synthetic and do not establish provider or production
acceptance.

The [17-case M-Pesa/Visa DEV qualification mapping](payments-makuta-dev-qualification.md)
separates local Servinexa coverage from the operator/issuer evidence required by
MAKUTA's supplied workbook, including its unchanged N/A annotations.

Protocol reference: the provider-owned
[MAKUTA Payment Gateway workspace](https://www.postman.com/wolftech-online/makuta-payment-gateway-en/overview)
and its [transaction collection](https://www.postman.com/collections/44730378-eeb78f03-3f8c-4548-8fd4-e7f0e21b1973).
`pnpm test:payments` runs the synthetic adapter/HTTP tests and owned disposable
PostgreSQL journal checks without any provider account or network calls to MAKUTA.
