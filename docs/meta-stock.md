# Direct Meta availability and seller stock checks

This pilot path uses the merchant's **Meta catalog directly**. It does not need
a merchant adapter, external inventory application or ERP. Servinexa Connect
can explicitly read the linked catalog and submit product availability changes
to Meta. Payment-provider integration is separate and remains unconfigured for
this pilot.

## What is implemented

- After a confirmed catalog read, the Developer can mark an individual product
  **available** (`in stock`) or **unavailable** (`out of stock`) in Meta.
- Every attempt freshly proves the approved WABA/catalog association, exact
  Meta product ID, owning `product_catalog`, retailer/variant ID and the
  availability the seller last saw. A mismatched or changed value stops the
  update before POST. This preflight is not Meta compare-and-swap: independent
  edits between GET and POST can still race.
- For a submitted cart, the Developer can record that they physically checked
  its requested quantities. This is a dated, audited manual attestation, not an
  accepted order, inventory reservation, guaranteed future stock or payment.
- Read-only users retain local request/check history. They cannot change Meta,
  record checks or make real catalog/availability reads.

This is **availability management**, not numeric warehouse inventory.
Phone-level cart enablement and catalog visibility are separate, explicitly
confirmed [commerce settings](meta-commerce.md#phone-cart-and-catalog-visibility-settings)
with their own default-off `manage_settings` write opt-in and durable uncertainty
fence. Changing either phone setting does not change product availability,
physical-stock checks, reservations or payment.

`quantity_to_sell_on_facebook` is not treated as a universal WhatsApp stock
counter, and the deprecated `inventory` field is not used. There is no automatic
quantity decrement, reservation, replenishment, allocation or overselling
guarantee. Meta's Facebook/Instagram order behavior must not be assumed to apply
to a WhatsApp cart with an unrelated hosted payment gateway.

## Pilot procedure

1. Keep products, variants and display prices in Meta Commerce Manager; link
   the catalog to the approved WhatsApp account. Do not invent variants or
   infer inventory counts from an in-stock flag.
2. In Studio's **Applications & Actions > Production WhatsApp · Meta**, choose
   the saved connection and explicitly read the catalog. All controls use the
   same scoped saved Meta credentials, not browser-supplied tokens.
3. Load submitted order requests and physically verify the requested variant
   and quantity. Record the check only after doing that work. Recheck if time
   passes or the physical stock changes.
4. Explicitly mark an item unavailable when it should no longer be offered, or
   available after confirming it can be sold again. Each update has its own
   confirmation. Receiving a cart, recording a check, reading history, editing
   or saving a workflow never changes Meta.
5. Payment collection is not enabled by these steps. Choosing and integrating
   a hosted payment provider is the next separate implementation. Before that
   integration starts checkout, it must require a current seller availability
   decision and explain that manual approval is not an atomic reservation.

Meta may process an accepted change before WhatsApp displays it. The UI says
**Meta accepted the availability update**, not that all clients have refreshed.
Use **Refresh Meta availability** for another confirmed, read-only observation.
An external feed or another administrator can change the catalog independently;
coordinate ownership and avoid feeds that overwrite these manual changes.

## Explicit configuration and approval

Add `"manage_availability": true` inside the existing protected static connection's
`commerce` object:

```json
{
  "catalog_id": "<approved Meta catalog ID>",
  "accept_order_requests": true,
  "manage_availability": true,
  "presentations": {}
}
```

Existing mappings remain valid without this optional flag. Do not add a
`commerce.checkout` merchant-gateway configuration for the direct-Meta pilot.
Catalog messaging mappings remain independent of these controls.

The saved system-user/business integration token must have `catalog_management`
and its documented `business_management` dependency, plus the required WhatsApp
permissions and merchant-granted catalog/account asset access. Meta's catalog
setup guide explicitly requires `business_management` for updates.
Existing WhatsApp messaging approval alone is not proof
of catalog write permission. Obtain the merchant's authorization, assign the
catalog asset, complete applicable app review/access requirements and validate
the exact token/account combination before live approval.

The existing Graph `waba_id` is the account ID expected by the legacy
`/{WHATSAPP_BUSINESS_ACCOUNT_ID}/product_catalogs` endpoint (called the
Messaging account in the newer hierarchy), not a phone-number ID or a new
WhatsApp-account ID. Current Meta guidance requires asset access to both linked
account types; assignments in Business Suite do not cascade automatically.
This feature does not change account associations or Embedded Signup versions.

The existing exact publication, commercial market, workspace/provider and
independent production-execution gates also apply to real Meta operations.
The approved Graph version, public IPv4 pins and original-host TLS are reused.
Managed Embedded Signup remains capability-free; it does not silently enable
this static-only write feature.

## Durable safety and recovery

The separate additive migration `meta-workflow/0005_meta_stock.sql` creates
scope-bound encrypted product heads, immutable operation intent/audit records
and append-only seller checks, with its own immutable schema digest. Existing
migration bytes and stored references are unchanged. The explicitly approved
schema provisioner installs it; readiness verifies it when availability
management is enabled. Installation and deployment still need normal approval.

Before any real update, Servinexa commits an `unknown` intent. One scoped request
ID has one meaning and is never dispatched a second time. Scope includes
tenant, application, provider connection, catalog and exact product. Local
revision/advisory locks serialize competing commands; a rolling 128-command
per-connection minute budget limits provider traffic from new write attempts.
This is not a lock over physical stock or other applications using Meta.
Intent commits before the production guard is entered; actor and provider scope
are revalidated using that guard's own connection immediately before the Meta
call. Settlement starts only after the guard releases, preserving durable intent
and allowing concurrent operations with the supported two-connection pool.

Preflight failure, identity mismatch, changed availability or an already-matching
value returns `not_sent`: no product POST occurred. An explicit HTTP 401/403
authorization rejection after POST also returns `not_sent`: Meta rejected that
write. After correcting permissions, refresh and separately confirm a new request;
replaying the rejected request never sends it again. A valid Meta
`{"success": true}` response returns `accepted`. Each attempt shares an
8-second deadline, pinned transport, bounded bodies and no automatic redirect
or retry; only the narrow availability field is written.

After dispatch, timeout, malformed/other error response, lost response or failed local
settlement leaves `unknown`. Further writes to that scoped product are blocked,
even if a later GET shows the requested availability. Such a read cannot prove
that an earlier in-flight write will never execute later. Observation is not
reconciliation proof and never automatically clears the fence.

There is deliberately no customer "clear and retry" button. Operator recovery
requires separately reviewed evidence establishing the original outcome and
that no late write can conflict; this release does not provide an automated
operator recovery procedure. Never remove audit rows or reset the fence merely
to unblock a sale. The seller can handle the exception manually with Meta while
the integration remains blocked.

## Control endpoints

Under the existing authenticated connection-scoped commerce route:

- `POST /products/:productId/availability`: `request_id`, `expected_revision`,
  `retailer_id`, `expected_availability`, `availability` and
  `confirmProviderCalls: true`.
- `POST /products/:productId/availability/observe`:
  `confirmProviderCalls: true`; requires an existing local operation and
  observes only that operation's bound product/retailer.
- `POST /requests/:reference/stock-check`: `request_id` and
  `confirmPhysicalAvailability: true`; local audit only, with no Meta or
  payment-provider calls.

Product IDs and request IDs are different: Graph product IDs remain exact
numeric strings; operation/check IDs are cryptographically generated 32-hex
references. Caller-supplied tenant/catalog/credential overrides are rejected.
History is returned with catalog pages and scoped submitted-cart pages.

## Acceptance boundary and references

The implementation follows these separate Meta contracts:

| Contract | Implementation |
| --- | --- |
| WABA Product Catalogs read | `GET /{waba_id}/product_catalogs`, with one exact approved catalog association |
| Product Item ownership/state read | `GET /{product_id}` requesting `id,retailer_id,availability,product_catalog{id}` |
| Product Item update | `POST /{product_id}` with only `availability=in stock` or `availability=out of stock` |
| Update response | Require the documented `success` boolean to be `true`; no payment or reservation conclusion |
| Catalog authorization | `catalog_management`, its `business_management` dependency and actual merchant asset assignments |

Graph versions stay explicitly configured; documentation examples do not
silently upgrade a connection or grant permission.

Owned synthetic fixtures exercise real authenticated routes, actual PostgreSQL
fences/audit, the real Graph request builder, scoped production denial and Studio
desktop/mobile English/French/accessibility behavior. They do not prove live
Meta permissions, propagation speed or merchant stock accuracy.

- [WhatsApp catalog behavior](https://developers.facebook.com/documentation/business-messaging/whatsapp/catalogs/catalogs-overview/)
- [Product Item fields and updates](https://developers.facebook.com/docs/marketing-api/reference/product-item/)
- [WABA Product Catalogs](https://developers.facebook.com/docs/graph-api/reference/whats-app-business-account/product_catalogs/)
- [Permissions reference](https://developers.facebook.com/documentation/development/permissions)
- [Catalog setup and update permissions](https://developers.facebook.com/documentation/ads-commerce/commerce-platform/catalog/get-started/)
- [Current system-user asset assignments](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/manage-system-users/)
- [Meta inventory limitations](https://developers.facebook.com/documentation/ads-commerce/catalog/guides/inventory/)
