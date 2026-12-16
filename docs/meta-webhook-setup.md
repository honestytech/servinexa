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

### Provisioning and release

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
