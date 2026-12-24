# Shared Meta WhatsApp callback

This opt-in setup serves the `servinexa-connect` app callback without starting
the restricted pilot server, publishing workflows or sending messages.
It is **source implementation, not evidence of deployment or Meta publication**.
Tech Provider approval, app publication, permissions, account subscriptions and
Servinexa production activation remain separate gates.

The same callback can serve Servinexa's own accounts and partner/customer
accounts connected through this Meta app. Each business keeps its own WhatsApp
assets and tenant. Partners using separate Meta apps do not inherit this app's
signature authority or routing.

## Shared account ingress

`SERVINEXA_META_WEBHOOK=durable_ingress` enables signature-verified,
tenant-routed **inbox acceptance only**. It does not execute workflows or start
outbound workers. The server-owned protected file has this shape; placeholders
must be replaced with actual approved records, never invented identifiers:

```json
{
  "purpose": "meta-webhook-ingress",
  "appSlot": "servinexa-connect",
  "verifyToken": "<64 lowercase hexadecimal characters generated privately>",
  "appId": "<servinexa-connect Meta app ID>",
  "appSecret": "<32 lowercase hexadecimal characters from that Meta app>",
  "accounts": [
    {
      "tenantId": "<own workspace ID>",
      "applicationId": "<own Servinexa app ID>",
      "connectionId": "<own saved Meta provider connection ID>",
      "revision": 1,
      "wabaId": "<own WhatsApp Business Account ID>",
      "phoneNumberId": "<own Meta Phone Number ID>"
    },
    {
      "tenantId": "<partner workspace ID>",
      "applicationId": "<partner Servinexa app ID>",
      "connectionId": "<partner saved Meta provider connection ID>",
      "revision": 1,
      "wabaId": "<partner WhatsApp Business Account ID>",
      "phoneNumberId": "<partner Meta Phone Number ID>"
    }
  ]
}
```

The app secret stays server-side, once per Meta app; partners do not supply the
signature authority for other accounts. This receive-only path needs no Graph
access token or provider egress. Account creation and saving provider settings
do not subscribe Meta assets, authorize a partner relationship or enable traffic.
Onboarding remains explicit; this is not Embedded Signup or automatic discovery.

Each protected mapping must match an active Production application and its saved
`meta_cloud` provider connection's exact tenant/app/connection, revision,
`app_id`, `waba_id` and `phone_number_id`. Provider approval must be true and
unexpired. Revalidation occurs inside each acceptance transaction, so archived,
offboarding, expired or changed connections cannot continue collecting events.
The deployment owner must verify authority/consent for each listed business;
customer-supplied tenant fields never determine routing.

At most 100 explicit mappings are accepted. A WABA belongs to one tenant; multiple
phone IDs in that WABA may serve approved applications in that tenant. Duplicate
phone routes and ambiguous mappings reject startup. Durable account/route fences
prevent a later configuration from silently moving a WABA or phone to another
tenant/application. Removing a mapping in a released configuration stops new
acceptance without deleting inbox or ownership history. Transfers require a
separately reviewed process.

POST checks the exact raw JSON body against `X-Hub-Signature-256` using the Meta
app secret, rejects encoded bodies, validates bounded lossless JSON and resolves
every WABA/phone pair against the server registry. Mixed-account batches commit
atomically. Unknown accounts, signature failures, replay conflicts and storage
failures never receive HTTP 200. A successful response means durable storage,
**not** workflow completion, message sending or delivery to an end user.

Message and status records are encrypted separately with tenant/app/connection
scope; mixed-tenant envelopes and unrelated contact metadata are not copied
into each tenant's inbox. Semantic event IDs deduplicate retries and restarts;
conflicting reuse fails closed. Provider error events are durably quarantined.
Independent atomic inbox counters cap each connection at 10,000 retained events
and 64 MiB of encrypted payload. Replays consume no extra quota; a full inbox
returns a retryable failure and does not consume another account's allowance.
These are safety bounds, not a capacity or delivery guarantee.

### Executing the published Studio flow

Source includes a separate, disabled-by-default Meta workflow adapter. Receiving
an event, publishing a flow and saving provider metadata do not activate it.
This section describes implementation and release requirements, not a claim that
the feature is installed or authorized on a particular deployment.

After qualifying the release, use authenticated Studio **Production WhatsApp ·
Meta** to save a candidate for an existing Production `meta_cloud` connection
and an immutable published version. The native worker uses the canonical engine;
it does not copy the flow, use mock capability results or run the review bot.
The first text message opens the flow; subsequent numeric replies select the
displayed choices, preserving authored IDs and history-based Return.
Optional protected [commerce mappings](meta-commerce.md) add native catalog and
product messages plus encrypted submitted-cart requests on this static path;
they do not accept orders, collect payment or change stock.
Collect steps retain typed validation. HTTP actions require their configured,
conversation/sequence-bound `CONFIRM` or `CONFIRMER` challenge; a bare number,
stale challenge or another conversation's token does not authorize an action.

Live operation additionally requires:

- The customer-saved `access_token` credential, current provider approval and
  exact provider revision/assets. The shared app secret and verification token
  remain owned by the protected ingress configuration, not customer credentials.
- A current independently approved market profile for `whatsapp`, `meta_cloud`
  and `managed_gcp`, with the actual configurable country/sector/region.
- Workspace verification and an independent Operator activation grant for the
  exact binding/version fingerprint. Do not impersonate either account to
  manufacture these records.
- An owner-private canonical `SERVINEXA_META_WORKFLOW_CONFIG_FILE`, parsed by
  `apps/api/src/config/meta-workflow.ts`, with `schema_version: 1` and
  `connections`. Every connection pins the market, publication, provider,
  Graph API version/public IPv4 addresses, locale, explicit grants and HTTPS
  integration/secret references. It must match an existing shared-ingress mapping.

An empty `connections` list permits candidate authoring without a processing
worker. Following fresh backup/restore proof and explicit additive schema
approval, set `SERVINEXA_META_WORKFLOW_SCHEMA_APPROVED` to the retained
`DEPLOY_ID` and run `pnpm --filter @servinexa/api migrate:meta-workflow`.
Startup never provisions tables or repairs missing approvals.

Select `SERVINEXA_META_WORKFLOW=approved` and
`SERVINEXA_META_WORKFLOW_APPROVED=DEPLOY_ID` only for the reviewed protected
configuration. The production-only deployer accepts `--meta-workflow-config`
together with `--meta-webhook-ingress-config`; its overlay mounts the new file
read-only, and deployment/readiness verify the original key and immutable schema.
This qualification supports Meta or the existing native Twilio adapter per
process, not both simultaneously; ambiguous combined configuration is rejected.
Both frontends and API must advertise/support the same reviewed feature.

The bounded worker processes only text messages received at or after its
explicit approval, within the 24-hour service window. Earlier queued messages
are retained but never automatically replayed into the newly activated flow.
After activation, send a fresh controlled message. Unsupported/media events
are quarantined in the processing queue; no media, proactive messages or templates are sent. Phone-less
BSUID conversations do not invent a phone number or receive a phone-verification
exemption.

Encrypted prepared turns, fencing claims and the canonical invocation journal
preserve recovery. An encrypted reply is committed atomically with turn
completion, then a durable `unknown` send fence is committed before the Graph
request. Ambiguous writes are never automatically redispatched and block later
turns for that peer pending authorized recovery. A Graph acceptance is not a
delivery/read receipt. Status events remain in the receive-only inbox; this
adapter does not implement delivery reconciliation or a Studio inbox viewer.
Keep testing monitored and bounded; do not enable unattended customer traffic.

The transactional processing projection preserves arrival order and selects at
most one ready event per peer in each bounded scan. Blocked peers do not starve
other senders. Expired or changed-scope queued replies become terminal without
being sent. Explicit rate-limit rejections use bounded delayed retries (three
attempts maximum); unknown responses never retry. After a definitive terminal
send failure, a fresh `START`, `RESTART` or `RECOMMENCER` message may open a new
conversation only when no prepared/pending Runtime work needs recovery. It does
not reset unknown sends or bypass uncertain actions.
Quarantining an interrupted turn atomically fences its event and releases the
peer only when no active lease or prepared/pending Runtime work remains.
An active lease is deferred until expiry, not permanently blocked. A committed
turn without its atomic reply also requires recovery rather than advancing
from a screen the customer never received.
Otherwise the peer stays blocked for authorized recovery; newer messages never
automatically restart that uncertain work.

Boot/readiness verify schema and original key, while connection-specific
approval/credential checks gate every turn and send without taking down unrelated
APIs after one approval expires. The original 10,000-event/64-MiB inbox quota
still includes retained messages and status events. This worker does not reset
that budget or authorize a purge. Approved retention/budget release and
unknown-delivery reconciliation remain prerequisites for unattended rollout.

### Controlled number transfer

A separately approved deployment operation can move an existing static number
to an already-saved candidate in another app of the **same workspace**, without
rewriting its immutable original routing or message history. This does not grant
Production activation or provider approval. Version 1 permits one transfer per
physical number; chained transfers and reversal are not supported.

After a fresh backup has been demonstrably restored, first roll out the qualified
image using the original configuration while there is no retained transfer
history. Verify that legacy workers have been retired: their already-resolved
stock requests lack the new transaction-time authority check. Keep transfer
enforcement off during this code-only rollout. Then explicitly provision the
additive schema using `migrate:meta-number-transfer`, with
`SERVINEXA_META_NUMBER_TRANSFER_SCHEMA_APPROVED` equal to `DEPLOY_ID`. The
`transfer:meta-number` command separately requires
`SERVINEXA_META_NUMBER_TRANSFER_APPROVED=DEPLOY_ID` and an absolute,
owner-owned, owner-only canonical JSON file selected by
`SERVINEXA_META_NUMBER_TRANSFER_MANIFEST_FILE`. The manifest pins both complete
account scopes, their current provider-document digests, the exact destination
binding/version fingerprint, a recorded consent reference with a maximum
24-hour operational approval window, and minimum remaining inbox headroom.
It contains no access token.

Every transfer, including an idempotent retry, also requires its original
approved, protected ingress file through
`SERVINEXA_META_NUMBER_TRANSFER_SOURCE_INGRESS_FILE`, with
`SERVINEXA_META_NUMBER_TRANSFER_SOURCE_INGRESS_APPROVED=DEPLOY_ID`. The shared
Meta app secret must remain unchanged; rotating it during cutover is unsupported.
For a number without a persisted original route, its exact source account and
Meta app/slot must also match; destination configuration is not proof of original
ownership.
Both protected files must be owned by the command's user and reached through
trusted, non-group/world-writable ancestors without symlink components. Shared
writable temporary directories are not accepted.

The transaction rechecks credentials, assets, publication and unresolved work,
including shared Production publication rules and unpublished app/version
availability. Retained transfers must fit the same Meta app/slot and the
100-account ingress limit, and unrelated original account mappings must remain
unchanged. It then
revokes and expires the source connection, preserves history, and conservatively
carries its retained inbox counters. Unknown sends, active leases, prepared or
blocked work and an already-used destination refuse the transfer. Previously
accepted source messages, including quarantined messages, remain replays after
cutover and never execute in the destination. Send a fresh message only after
the destination's independent activation is current.

The new protected ingress configuration must select the destination account.
Select `--meta-number-transfers` with `--meta-webhook-ingress-config` in the
production-only deployer; this enables
`SERVINEXA_META_NUMBER_TRANSFERS=approved` and deployment-bound
`SERVINEXA_META_NUMBER_TRANSFERS_APPROVED`. Startup and deployment reject
missing/mismatched transferred-number mappings or disabling enforcement while
transfer history exists. Normal destination approval renewal and credential
rotation still use the current provider revision; the journal retains the
original cutover revision. There may be a short fail-closed interval between
the transfer commit and the qualified destination deployment. Do not repair
that interval by changing original routing rows or removing their triggers.
If a transfer-aware API restarts during this interval, its startup guard rejects
the old ingress configuration and the entire API can remain unavailable, not
just the transferred number. Prepare and validate the destination ingress,
workflow, policy selection and secret delivery before committing the transfer,
and deploy the qualified enforcing image with that configuration immediately
afterward. If interrupted, resume that prepared deployment; disabling transfer
enforcement or starting an old image is not a recovery procedure.
The transfer CLI and production deployer serialize through a database advisory
lock held until deployment readiness. Bounded heartbeats verify the original
PostgreSQL session and lock throughout blocking commands; loss stops supervised
client processes but does not undo committed transfers or partial Docker changes.
Use the current accepted deployer even
when selecting a retained image; an old script cannot enforce these safeguards.
This first transfer version refuses scoped commerce or stock history, including
reserved checkouts. It does not migrate those subsystems or discard their
journals to make a cutover pass.

Static Meta HTTP actions may receive their referenced secret environments through
the deployer's optional `--native-http-secrets /absolute/protected/actions.env`.
This requires explicit `--meta-workflow-config` and Compose **2.30 or later**:
the separate overlay uses raw environment-file format, preserving dollar signs,
quotes and backslashes rather than interpolating credentials. Keep the directory
private and the file owner-only, owned by root or the trusted invoking/deployment
owner. Symlinks, hard links and unsafe parent directories are rejected. The
deployer securely opens and validates an owner-private snapshot; Compose reads
only that snapshot, which is removed on exit, never the mutable source path.
Use at most 32 distinct printable-ASCII `SERVINEXA_OPERATION_SECRET_*` entries,
one literal `NAME=value` per line with a value of at most 4,096 bytes;
other environment keys, duplicates, control characters and conflicts with the
main production environment are rejected. This option delivers single-line
tokens only, not PEM/request-proof signing keys or other multiline secrets.
Literal `\n` sequences are not converted into newlines. Never print resolved
Compose output for real credentials or commit this file.

### Shared inbox provisioning

The shared-ingress file may be at most 64 KiB; the same owner-only file and
deployment approval rules below apply. Unlike verification-only mode, ingress
requires the existing provider schema and the new additive inbox schema.
After backup/restore proof and **separate migration approval**, the production
image's `node dist/bootstrap/provision-meta-webhook.js` command requires
`SERVINEXA_META_WEBHOOK_SCHEMA_APPROVED` equal to the existing `DEPLOY_ID`.
It verifies the retained database identity, provider schema and protection key.
It never changes existing migration bytes, keys or provider records.

The production deployer accepts
`--meta-webhook-ingress-config /absolute/protected/file.json`, selecting
`compose.gcp.meta-webhook-ingress.yml`. It cannot be combined with
`--meta-webhook-config`. Deployment and readiness verify the approved inbox
schema and original key; normal startup/deployment never provisions it.
The existing exact Nginx URL below is shared by both modes.

Before any real account subscription, separately approve the release, ingress,
partner authority, data retention/deletion operations and monitored downstream
processing/recovery. **There is no Runtime consumer, automated retention purge,
outbound sender or Embedded Signup activation in this inbox-only mode.** Do not
enable customer traffic with an unattended inbox: quotas and Meta retries are
finite. The existing pilot tables/worker remain restricted and unchanged.

## Verification-only configuration

On the approved VM, create a new owner-only JSON file for the existing API
container UID. Use an existing approved protected directory. Generate a fresh
verification token with `randomBytes(32).toString("hex")` from `node:crypto`;
never reuse an access token, app secret or durable signing key.

The file has exactly these fields (the example token must be replaced):

```json
{
  "purpose": "meta-webhook-verification",
  "appSlot": "servinexa-connect",
  "verifyToken": "<64 lowercase hexadecimal characters generated privately>"
}
```

The file must be a nonsymlink regular file, mode 0600 or 0400, owned by the API
UID and at most 4 KiB. Do not commit it, put its token in an environment variable
or paste it into chat, screenshots, command arguments or deployment evidence.
Read the token privately and enter it only in Meta's **Verify token** field.

## Release and ingress

After local qualification and explicit deployment approval, use the existing
production-only deployer with `--meta-webhook-config /absolute/protected/file.json`.
Preserve any existing `--whatsapp-review-config` and `--meta-review-config`
arguments for the installed tools. The new flag selects
`compose.gcp.meta-webhook.yml`, mounts only that file read-only and sets:

- `SERVINEXA_META_WEBHOOK=verification_only`
- `SERVINEXA_META_WEBHOOK_CONFIG_FILE=/run/servinexa/meta-webhook.json`
- `SERVINEXA_META_WEBHOOK_APPROVED` equal to the existing `DEPLOY_ID`

Disabled is the default. Missing approval, an invalid file or an unexpected mode
rejects startup. This mode needs no migration, Meta app secret, Graph access token,
new database, process or messaging worker.

The narrow location in `ops/nginx.servinexa-com.conf` must be separately reviewed
and installed through the [OS deployment procedure](deployment.md). It exposes
only GET/POST at the exact apex-host callback, without Basic authentication,
redirects, caching or access/error logging of verification-token query strings.
All other webhook paths remain outside this exception. Retain the prior image,
composition and Nginx configuration for rollback; validate Nginx before reloading.

After deployed readiness and public challenge acceptance, enter:

| Meta field                  | Value                                                                   |
| --------------------------- | ----------------------------------------------------------------------- |
| Callback URL                | `https://servinexa.com/api/v1/webhooks/meta/whatsapp/servinexa-connect` |
| Verify token                | The exact token from the protected file                                 |
| Attach a client certificate | Unchecked; mutual TLS is not configured                                 |

Verify the public URL directly, not through an authenticated browser or redirect.
Correct `hub.mode=subscribe`, token and challenge must return HTTP 200 with only
the plain-text challenge and `Cache-Control: no-store`; a wrong token must fail.
Do not use a command that prints the token or saves it in shell history.

## Verification-only delivery boundary

**In verification-only mode, POST is not a messaging webhook.** POST
returns HTTP 503 with `META_INGRESS_NOT_ACTIVATED` and `Retry-After: 60`, before
parsing or persisting any payload. A delivery is never falsely acknowledged.
Do not subscribe accounts, enable production message traffic or expect Meta's
POST test button to pass in this mode. Provider retries are finite; this is not
a durable holding queue and must not be used to buffer real customer events.

Before subscribing the `messages` field or an account, separately qualify and
activate native signature verification, trusted app/WABA/phone mapping, bounded
durable inbox acceptance, tenant routing, replay protection, retention and
approved worker recovery. Reuse the native adapter and journal rather than
turning the reviewer sender or simulation endpoint into a production receiver.
Meta app publication is independently required for real production webhooks
according to the dashboard's notice. Keep outbound messaging disabled until its
own asset, recipient, consent and production approvals are satisfied.
