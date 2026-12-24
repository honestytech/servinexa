# Direct Meta catalog messages and cart requests

This opt-in source implementation extends the approved **static Meta workflow**
path. It does not activate a deployment, subscribe a Meta account or grant
production access. Direct Meta Cloud API is used; Twilio is not required.
Managed connections can separately save a local commerce proposal for review as
described below. Connecting an account, saving a proposal or publishing a workflow never
automatically enables commerce.

## What is supported

- Native catalog, single-product and multi-product messages at explicitly mapped
  published menu, collect or end nodes. Existing authored text, numeric choices,
  validation and history-based Return remain intact. Confirmation and phone
  verification prompts remain ordinary text.
- Explicit, confirmed read-only inspection of the authorized catalog in Studio
  **Connections > Channels > Production WhatsApp · Meta**, after selecting a saved
  Production Meta connection. Opening, editing or saving the panel never calls
  Meta. Each catalog page requires the Developer account and confirmation.
- Encrypted, tenant/app/connection-scoped submitted-cart receipts with bounded
  keyset pagination. Existing read-only customer roles can inspect requests and
  copy stable references. Requests remain readable after commerce mappings are
  removed while the shared Meta feature and connection remain available.
- An honest English/French acknowledgement identifying the request. A submitted
  cart does **not** advance a workflow, authorize a capability, reserve stock,
  accept an order or establish payment.
- Optional seller-initiated hosted checkout, authoritative payment verification,
  reservation commitment/release and Meta stock synchronization through an
  approved merchant commerce adapter. Each real operation requires the Developer
  account and explicit confirmation. See [checkout integration](commerce-checkout.md).
- Direct Meta availability updates and audited manual stock checks without a
  merchant gateway or external inventory system. This is the current pilot
  path; [its guide](meta-stock.md) separates availability from reservations and
  the later payment-provider integration.

The seller or approved merchant adapter must independently verify submitted
product IDs, prices, currency, stock and payment before fulfillment. Submitted prices are
preserved losslessly as untrusted strings; no totals or payment amounts are
derived from them. Meta acceptance is not message delivery.

## Merchant-owned Meta setup

The merchant creates and maintains products, variants and stable retailer IDs
in its own Commerce Manager catalog, and connects that catalog to the correct
WhatsApp Business Account. Confirm the products and business comply with Meta's
current commerce and messaging policies and that the number supports the required
features. Servinexa does not create, connect or replace the catalog. Optional
availability management updates only the explicitly selected product's
availability; it does not edit general catalog content.

Complete the existing [customer signup](meta-embedded-signup.md) and
[shared callback/static workflow approval](meta-webhook-setup.md) requirements.
Separately authorize access to the exact catalog for the current Meta app/token.
Catalog reads require Meta catalog access (normally `catalog_management` for the
assigned business asset); the existing WABA-management and messaging permissions
remain necessary; catalog updates additionally require `business_management`
per Meta's catalog setup guide. Actual permissions, business asset assignment and any Meta
review are external requirements, not implied by saving a Servinexa connection.

Every native commerce send verifies current catalog access and the exact WABA
association before crossing the durable send fence. A confirmed catalog read
performs the same checks. Catalog inspection requests are read-only, bounded and pinned to approved
public Graph addresses using the original host for TLS; provider pagination URLs
and tokens are never returned or followed.
Transient catalog-proof failures before the send fence use bounded backoff with
at most three attempts. Terminal authorization failures do not retry; uncertain
message sends remain fenced and never automatically redispatch.

## Protected configuration

### Managed tenant commerce proposals

The managed-connection slice supports an existing catalog association and
submitted-cart request collection. In a Production app, open **Connections >
Channels > Production WhatsApp · Meta**, select the existing provider connection
and save a candidate for an immutable published workflow. When the optional
managed-commerce schema and protected managed routing are configured, **Managed
WhatsApp commerce setup** lets the workspace Developer save the catalog
association and whether submitted-cart requests may be collected.

### Guided setup and the WhatsApp shop starter

The setup panel shows an ordered checklist derived only from confirmed server
state: connected Meta account and number (customer
[Embedded Signup](meta-embedded-signup.md), where the customer picks their
existing business and number in Meta's own window); Servinexa connection review
(the view's `connection_ready`: provider approval, expiry and active managed
route, independent of the viewer's role and of publication; absent means
unknown); a publication of this Production app saved as the WhatsApp candidate
(a starter is created in Sandbox and must be promoted to a separate Production
app and published there); a catalog returned by discovery for the current
connection context (manual or previously saved IDs stay unverified); the
cart-collection choice (done only once a matching choice, on or off, is saved); the saved draft proposal for the selected candidate;
and a request for separate Operator activation. The checklist never marks
activation done, because a retained routing projection is not current
execution authority; the Production activation status on the same page remains
authoritative. It never performs or tests a step, and it states that seller
order decisions, shopper status messages and payments are not available.

Catalog visibility and cart enablement on the number are independent Meta
phone settings that managed connections cannot read or change here. The guide
tells the customer to confirm them in Meta. Catalog-only setup does not record
sent carts; the guide asks the Developer to enable submitted-cart collection
explicitly when using the cart starter, and never enables it automatically.

**Find my connected catalog** replaces typing a catalog ID. After the Developer
confirms, `POST …/providers/:id/commerce/binding/catalog/discover` with exactly
`{"confirmProviderCalls":true}` makes one bounded, read-only
`GET /<WABA>/product_catalogs?fields=id,name&limit=2` request with this
connection's own saved credential. No operator credential, publication grant
or Sandbox quota is used. The connection must be eligible to save a proposal
(Developer, active Production app, approved unexpired provider revision, active
managed route); otherwise `MANAGED_META_COMMERCE_NOT_READY`. No database lock is
held across the request, and the scope/context is rechecked afterwards
(`MANAGED_META_COMMERCE_CONTEXT_CHANGED` discards the observation). The result
`{context,catalog:{id,name},observed_at}` is **not persisted**: it only fills the
unsaved form, and saving remains the separate local proposal described below.
Servinexa never chooses between catalogs or follows provider pagination:

| Meta answer | Code | Customer action |
| --- | --- | --- |
| No connected catalog | `META_CATALOG_NOT_LINKED` (409) | Connect the existing catalog to the WhatsApp account in Commerce Manager |
| More than one, or paginated | `META_CATALOG_MULTIPLE_LINKED` (409) | Keep only the catalog to sell from connected |
| Permission denial | `META_CATALOG_PERMISSION_DENIED` (403) | Grant catalog access to the Servinexa app in Meta Business settings |
| Malformed or other failure | `META_CATALOG_PROVIDER_REJECTED` (502) | Retry later; nothing was saved |
| Saved credential unusable | `PROVIDER_RUNTIME_SCOPE_DENIED` / `PROVIDER_CREDENTIAL_UNAVAILABLE` | Reconnect with Meta or ask an Operator to review the connection |

The permission-denial message also covers expired or revoked authorization.
Studio discards a discovery result whose context differs from the loaded
connection and asks for a reload instead. The server also re-checks the connection
after a failed provider read, so a remap during the request never returns the
previous account's "not linked" or "multiple catalogs" diagnosis. When
`connection_ready` is false, the guide shows a neutral "Not ready" state
covering expired or revoked authorization as well as route review.

The catalog name is provider-authored and shown untranslated; the ID stays in
collapsed Technical details. A manual catalog-ID field remains available as an
advanced, collapsed fallback. Discovery is an observation at one point in time,
not activation authority: later activation and every native send still re-prove
catalog access and the WABA association. Meta permissions such as
`catalog_management` and the business asset assignment remain external
prerequisites that this request cannot grant.

**Create app > Experience template > WhatsApp shop (EN) / Boutique WhatsApp
(FR)** is a Servinexa-authored, capability-free menu starter. Before creation,
the customer enters the business name and contact details shown to shoppers;
only the template's listed public string variables can change. Creating the app
saves an ordinary Sandbox draft: nothing is published, promoted, bound or
activated, and no provider call is made. If the first draft is rejected (for
example, text that resembles a credential), it was not saved: Studio keeps the
created Sandbox app for the rest of the catalogue session, including after the
dialog is closed, and the corrected draft is saved in that same app, never a
second one. Name and description are locked once the app exists. The corrected
save is refused if a draft has appeared in the meantime.

Every first-draft insert carries `first_draft: true`; the control plane
refuses it with `409 FIRST_DRAFT_CONFLICT` if the app already holds any draft,
checked under the same application row lock as the insert, so two tabs cannot
both create a first draft.

If the outcome is unknown (network failure, unreadable or server-error
response), Studio never sends that draft again: a draft not yet visible may
still commit. The form is locked, and the only action is to check whether the
app holds a draft identical to this attempt (same document and title), which
resolves recovery. A different draft is never reported as this starter: Studio
ends recovery and asks the customer to open the app and review it. In either case the
customer can stop recovery, which keeps the app in the catalogue to open and
edit normally, and recovery ends by itself only for the pending app's own
terminal state (deleted, published or holding another draft), after the app is
shown in the catalogue. Other failures, such as a missing clone source, keep
recovery. An app with a published version is never reused. All text stays editable later; advanced
canvas editing is optional. The starter points shoppers to the merchant's
existing Meta catalogue and states that a sent cart is a purchase request that
does not confirm the order, reserve stock or take payment. It maps no native
catalogue presentations and contains no seller-decision, notification or
payment steps. The guide metadata is presentation-only and is never read by the
Runtime. Existing template indexes are unchanged; the starters are appended.

A saved catalog ID remains a proposed association, not proof that Meta permits
its use.

Each explicit save captures the current provider revision, Meta assets, candidate
binding and publication. It requires the current proposal revision and explicit
acknowledgement that existing routing for this connection will pause. Saving
performs no Meta call, sends no message and never publishes or activates a
workflow. Removing configuration records a new tombstone; it does not delete
history or revive a static fallback. Unknown work remains fenced.

The existing managed binding remains the only approved runtime snapshot.
Proposal and history records are scoped to the app slot, tenant, app and
connection; they are not a second runtime registry. Approval must use the exact
eligibility digest the Operator reviewed, including the saved proposal and
immutable workflow. A later proposal requires a new review. Commerce is excluded
from channel-owner and standing-rule activation shortcuts.

The optional additive managed-commerce schema uses the existing deployment and
original execution key. With the approved production environment loaded, its
explicit provision command is:

```sh
SERVINEXA_MANAGED_META_COMMERCE_SCHEMA_APPROVED="$DEPLOY_ID" \
pnpm --filter @servinexa/api migrate:managed-meta-commerce
```

Build first. The managed registry must already be provisioned; managed routing,
scoped activation, matching Workflow/ingress configuration and market policy
must be approved separately. This command is not deployment authorization and
does not enable Meta calls. Absence of the optional schema leaves this feature
disabled without breaking existing routes.

Collecting submitted carts additionally requires the separately approved receipt
schema, including on managed-only installations:

```sh
SERVINEXA_META_WORKFLOW_SCHEMA_APPROVED="$DEPLOY_ID" \
pnpm --filter @servinexa/api migrate:meta-workflow
```

Restart serving processes after provisioning. Cart-enabled activation fails
closed before changing the approved runtime snapshot if receipt metadata or
storage is missing. Catalog-only proposals do not enable cart collection and do
not require that receipt schema.

The Developer can inspect retained proposal history without calling Meta.
Operators inspect the same full values through the tenant-scoped review surface.
Read-only inspection does not grant save, activation or provider authority.
Unsaved edits survive language changes; leaving or changing the selected
workflow requires confirmation. A lost save response requires an explicit local
reload before another change.

This first managed slice uses empty message presentations. It does not enable
native product presentations, managed checkout, stock updates or shopping-settings
reads/writes; those need their own capability and release qualification.
The static settings controls below still require their separately configured
commerce connection and optional settings schemas. Deploying source alone does
not make either managed setup or shopping-settings controls available.

### Phone cart and catalog visibility settings

The static commerce connection also supports explicitly confirmed reads of the
phone's WhatsApp commerce settings. This is separate from product availability:
`is_cart_enabled` controls the cart and `is_catalog_visible` controls catalog
visibility on that phone. Loading the panel, reopening it, saving a workflow and
reading local history never contact Meta. An absent observation is **unknown**,
not `false`.

The Developer account must confirm each provider read or update. The API resolves
the exact tenant/app/connection/phone and saved credential server-side, reusing
current production, provider-revision and retired-number fences. It uses bounded,
approved public Graph pins and original-host TLS. Appropriate current Meta
WhatsApp business-management permission and phone/account asset access remain
external requirements; enabling this feature grants neither.

- `GET …/providers/:id/commerce` remains local-only. Its optional
  `settings_configured` and `settings_write_configured` flags describe configured
  capability, not provider health or production approval. Optional `settings`
  contains the latest durable per-phone revision, observation `context`
  (`phone_number_id`, `provider_revision`), observed booleans/time, `read_required`
  and latest update's operation ID, selected boolean patch and
  `accepted` / `not_sent` / `unknown` state. Read-only roles can inspect this view,
  including after protected mappings are removed. Separate `settings_context`
  identifies the current saved provider phone/revision; it stays stable across
  settings reads/writes and changes on phone/configuration changes. An old
  observation is never relabeled with new authority: stale observations are
  hidden and require a fresh current-context read before writing.
- `POST …/commerce/settings/read` accepts exactly
  `{"confirmProviderCalls":true}` and returns that durable view. It reads
  `/<PHONE_ID>/whatsapp_commerce_settings` and requires exactly one `data` item,
  both booleans and a settings-object ID. That ID need not equal the phone ID.
- `POST …/commerce/settings` accepts exactly `request_id` (32 lowercase hex),
  `expected_revision`, `context:{"phone_number_id":"…","provider_revision":1}`,
  `confirmProviderCalls:true`, and a nonempty partial patch consisting of
  `is_cart_enabled` and/or `is_catalog_visible` booleans. It returns the durable
  view. Only selected boolean parameters are posted to Meta; toggling the cart
  never submits a cached catalog-visibility value, or conversely. Both context
  fields must match the current server-resolved phone/configuration and the
  confirmed observation. Equal per-phone revision numbers cannot transfer an
  old confirmation to a different phone or refreshed provider configuration.
  Only Meta's `{"success":true}` without
  an error is acceptance; acceptance does not prove propagation to all clients.
  This is not provider compare-and-swap: independent administrator changes
  between the read and update can still race.
- Local-only `GET …/commerce/settings/history` lists immutable operation commands
  across all retained phones in this tenant/app/connection. It accepts
  `limit=10|25|50|100` (default 25), `offset` (0 through 1,000,000; default 0),
  `sort=created_at`, and `order=asc|desc` (default descending). It returns
  `{items,total}` with stable operation-ID tie ordering and a consistent-snapshot
  total, including offsets beyond the last row. Root status embeds its first
  page separately as `settings_history`. Each entry has `operation_id`,
  `phone_number_id`, `provider_revision`, `command`, `actor_id`, `created_at`
  and `state`. `command` is the full original settings input, including only
  selected booleans and its original context/revision. Legacy operations without
  recorded commands honestly return `command:null,provider_revision:null`.
  Historical phones and commands grant no provider authority; this endpoint is
  readable by existing read-only roles and never contacts Meta.
- Local-only `GET …/commerce/settings/observations` separately lists retained
  latest per-phone observation heads, including phones that were only read and
  never updated. Root status embeds its first page as `settings_observations`.
  This also returns `{items,total}` and supports the same bounded limits/offsets,
  with `sort=phone_number_id` and `order=asc|desc` (default ascending). Phone-ID
  ordering uses the scoped primary-key index; it does not decrypt every retained
  head merely to sort timestamps. Each entry contains `phone_number_id`,
  nullable originally observed `provider_revision`, latest head `revision`,
  nullable `observed_revision`, `observed`, `observed_at`, plus `read_required`
  and latest `update` (or null). New reads record their exact observation
  revision separately from later write/settlement head revisions. Legacy
  unrecorded provider/read revisions are null, never inferred from current
  configuration. This is retained latest-head inspection, not an immutable log
  of every past read. Old-phone values remain visible without relabeling,
  without provider calls and without authorizing old-phone operations.

Writes require an additional protected `"manage_settings": true` inside the
connection's `commerce` object. Omission or `false` leaves writes disabled while
allowing confirmed reads. Existing commerce mappings need no change. Neither
this opt-in nor a confirmed operation enables production or managed onboarding.

The additive `0006_commerce_settings.sql` and
`0007_commerce_settings_commands.sql` migrations are installed by the existing
explicitly approved Meta workflow provisioner. The committed `0006` SQL bytes,
all original migrations and metadata digests remain unchanged. The new migration
adds an immutable encrypted per-operation command table, bounded to 32 KiB per
record, with separate immutable migration metadata. Commands are committed
atomically with their one-use operation; older commands are not invented or
backfilled from a latest-status head. Without the new schema, settings controls stay
unconfigured; provisioning/deployment still requires its own current approval.

Every write first commits an encrypted latest-status head and audited one-use
operation in `unknown` state. Replaying a request never dispatches again;
changed inputs conflict, and a superseded request conflicts rather than reporting
a newer operation as its own outcome. A concurrent read cannot overwrite a
newer revision. A fresh confirmed read is required after each write attempt
before another write. Known pre-dispatch/HTTP authorization rejection and a
strictly parsed, bounded HTTP 400 Graph permission/parameter-validation rejection
are `not_sent`. HTTP 400 requires an unambiguous error-only envelope, recognized
rejection code and valid standard error fields; transient, unknown-code,
malformed or contradictory responses remain `unknown`. A `not_sent` result
permits a fresh confirmed read followed by a new confirmed intent, never an
automatic redispatch. Malformed success, transport ambiguity, crashes and failed local
settlement remain `unknown`.

**A matching observation never resolves an unknown write.** Its durable fence
blocks new writes across reloads and restarts, even after a later read matches
the desired values. There is no automatic retry or user-facing force-unlock.
After a failed response, reload local commerce status before enabling further
actions; do not infer failure to dispatch from an HTTP error. An uncertain
provider write needs separately authorized investigation, not resubmission.

Number-transfer admission serializes both source and destination settings
reservation locks before inspecting optional settings state. It verifies both
settings schema digests, rejects unknown operations as unresolved work and
refuses other retained settings heads/operations/commands as unsupported by
the current transfer implementation. It never silently migrates, discards or
unlocks a retained settings fence. Historical rows remain scoped to their
original connection and readable without granting old-phone provider authority.

Meta reference:
[Set commerce settings](https://developers.facebook.com/documentation/business-messaging/whatsapp/catalogs/set-commerce-settings/).

### Catalog messaging mappings

Add the optional `commerce` object to the existing protected static connection
record. The example uses synthetic IDs and node names; substitute the customer's
authorized catalog, stable retailer IDs and exact immutable publication node IDs:

```json
{
  "commerce": {
    "catalog_id": "123456789",
    "accept_order_requests": true,
    "presentations": {
      "browse": {
        "type": "catalog",
        "thumbnail_retailer_id": "dress-red-M"
      },
      "featured": {
        "type": "product",
        "retailer_id": "dress-red-M"
      },
      "collection": {
        "type": "product_list",
        "title": "Our collection",
        "sections": [
          {
            "title": "Dresses",
            "retailer_ids": ["dress-red-M", "dress-blue-L"]
          }
        ]
      }
    }
  }
}
```

These are channel presentation mappings, not new Runtime node types or a rewrite
of authored definitions. Publish and approve a suitable flow through the existing
process; changing mappings does not publish or activate anything automatically.
Keep canonical approval/fingerprint, revision, ingress proof and production grant
requirements. Protected configuration changes invalidate the old execution scope;
do not expect old queued inputs or ambiguous sends to run under a replacement.
Never put tokens or credentials in this object.

Mappings are limited to 128 nodes. Retailer IDs are at most 100 Unicode code
points. Multi-product messages allow at most 10 sections and 30 distinct products;
headers are at most 60 code points and section titles 24. Rendered interactive
bodies must fit Meta's 1,024-code-point limit; authored content is never silently
truncated. Unmapped nodes retain existing text behavior.
Mapped publications are checked before a turn starts against the 1,024-code-point
interactive limit, including both locales, choices, bounded text templates and
end-display values. Ordinary unmapped text keeps its existing limit.

## Storage, recovery and release

The existing explicitly approved `provisionMetaWorkflowSchema` operation applies
the additive `meta-workflow/0003_commerce_requests.sql` migration and its separate
immutable digest. Existing migration bytes and metadata are unchanged. Qualify
backup/recovery and schema provisioning through the normal approved deployment
process; this guide is not permission to run it on a live database.
Startup and `/ready` recheck the commerce, checkout and stock schemas only when
their corresponding protected connection features are enabled.

Cart requests accept only the configured catalog, 1-100 unique products,
integer quantities 1-99, one three-letter currency and bounded non-negative
submitted prices. Invalid or disabled carts are quarantined, not turned into
workflow input. Phone-less Meta business-scoped customer IDs are supported.
Receipts and acknowledgements commit atomically under existing publication and
production authorization. Signed webhook deduplication prevents duplicate
receipts; ambiguous acknowledgements never automatically redispatch and block
later peer inputs pending the existing recovery process.
When managed conversation metering is enabled, a standalone cart is one new
Servinexa managed-conversation admission. Its usage, receipt and acknowledgement
commit atomically; failed persistence rolls all three back. A cart on an already
admitted workflow conversation adds no second usage unit, and webhook replays
do not charge again. This is platform usage, not a payment or Meta provider fee.
Numeric cart-price tokens are retained as optional protected decimal metadata;
original canonical webhook records and digests are unchanged. Replay comparison
checks this metadata when present, without rewriting older records. Unrelated
webhook fields retain their existing canonical number semantics.

The existing 10,000-event/64-MiB inbox limits still apply. Each extra encrypted
commerce receipt is separately bounded to 128 KiB and linked to its retained
inbox event; these extra bytes are not included in the inbox's 64-MiB counter.
There is no new automatic deletion or retention worker.

There is no general catalog/inventory editor, built-in payment processor,
customer-editable commerce mapping, refund processing, outbound marketing or
managed commerce activation. The direct-Meta pilot supports only the availability
updates and physical checks described above, not transactional inventory.
The optional merchant-gateway path is separate: its adapter owns real reservations,
payment verification, inventory transactions and any claimed synchronization.
It is not a prerequisite for direct Meta availability management. No payment
provider has been selected, onboarded or enabled by this source change.
