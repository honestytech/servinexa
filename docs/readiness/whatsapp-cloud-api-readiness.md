# WhatsApp Cloud API: HonestyTech connection readiness

This is the preparation snapshot for the immutable branding release. The later
local native adapter, JobAlert mapping, verification and activation blockers are
documented in [JobAlert pilot readiness](jobalert-whatsapp-pilot.md). The released
archives and this assessment's historical evidence have not been relabeled.

Assessment: 2026-11-09. **Preparation only; activation is not approved.**
The branding release contains no Meta adapter, Meta credentials, new provider
egress, webhook exposure, database migration or authentication-policy change.

## Readiness decision

The existing TypeScript Runtime, immutable publications, channel journal,
confirmation handling and mocked business capabilities are reusable. The current
WhatsApp transport is deliberately **not a real Meta connection**. It cannot be
activated by supplying a token or changing an environment flag.

No Meta dashboard, business assets, app permissions, real recipient list or
credential custody was inspected. Their configuration is **NOT TESTED**. No real
API request, message, app subscription or credential installation was performed.

| Area | Existing evidence | Minimum remaining implementation |
|---|---|---|
| Meta app/assets | No approved app/WABA/phone mapping in configuration | Verify HonestyTech portfolio, app/use case, account, phone ID, ownership and app subscription; distinguish a Meta test number from a registered business number |
| Ownership | `WhatsAppAccountMode` already supports `business_owned` and `platform_managed` | Persist server-owned tenant connections; use `business_owned` for the first HonestyTech connection; retain delegated onboarding as a later phase |
| Webhook verification | Exact-byte HMAC and constant-time comparison exist, but with synthetic account keys | Separate Meta GET challenge and POST endpoint; app-secret HMAC, bounded raw body, trusted app/account/phone lookup, no Basic-auth dependency |
| Native payloads | Local route accepts `{issued_at,event}` only | Decode `object/entry/changes/value`; support batches, messages, replies, delivery statuses, duplicates and additive provider fields |
| Durable inbound | Canonical receipts reserve digest-bound work before execution | Add a durable authenticated provider inbox and worker; acknowledge only after commit; preserve every supported batch item and quarantine unsupported items |
| Recipient identity | Session owner is a non-reversible derived identifier | Durable tenant/connection-scoped recipient references for phone numbers **and BSUIDs**, with protected payload/contact storage and retention |
| Outbound | Provider is fake, requires `localOnly: true`, and has no explicit recipient argument | Real Graph client, server-resolved recipient/phone/account, approved API version, bounded TLS egress, access-token resolver, response validation and persistent `wamid` correlation |
| Send/recovery | Durable queued/unknown fencing and monotonic status processing exist | Worker claims/recovery, durable attempts, provider acceptance versus delivery, unknown-outcome reconciliation; no automatic ambiguous resend |
| Published experiences | Channel execution reuses pinned immutable versions and the Runtime | Resolve approved real connection to an authorized published binding; keep existing sessions pinned, with no separate WhatsApp workflow engine |
| Business execution | Mock capabilities and confirmation/result delivery already work | Keep all business connectors mocked/disabled for the first messaging trial |
| Templates | Local EN/FR resume-template names only | Approved Meta template names/language/parameters, opt-in and customer-service-window policy; do not send a free-form fallback outside the window |
| Native end-to-end | Simulated custom-envelope E2E exists | Implement the real adapter first, then test signed native fixtures through HTTP, PostgreSQL, the same Runtime and a local Graph stub |

## Concrete source constraints

- `apps/api/src/http/channels.ts`: only POST
  `/channels/whatsapp/:accountId/webhook` exists. The schema requires a custom
  `issued_at` and canonical event; the local freshness window is 300 seconds.
  Meta does not supply that envelope, and its legitimate webhook retries can
  arrive much later. Preserve this simulation route unchanged; do not reinterpret
  its synthetic key or freshness checks as Meta authentication.
- `apps/api/src/application/channels.ts`: construction requires development
  identity and `provider.localOnly`; `#local()` guards channel operations.
  `ChannelAccount` has no app/account/phone metadata. `WhatsAppProvider.send`
  has no recipient argument. Current identifier validation also excludes `=`,
  which appears in native `wamid` examples.
- `apps/api/src/infrastructure/channel-store.ts`: sessions, outbound records and
  receipts survive restart; advisory locks serialize a session. Publication
  lookup deliberately requires `local_active` and `enabled === false`. Native
  status callbacks cannot provide the internal outbound ID currently required.
- `apps/api/migrations/0003_omnichannel.sql`: the account-binding unique index
  prevents one configured account from being bound twice. Preserve that existing
  guarantee; do not misdescribe it as an unprotected account lookup. There is no
  onboarded Meta connection table, raw inbox or provider-message lookup index.
- `ops/nginx.servinexa-demo.conf.example`: the public allowlist exposes control
  APIs, not the simulated WhatsApp webhook. The private UI perimeter is not a
  callback configuration for Meta.

## Smallest implementation slice, after review

### 1. One server-owned connection

Use the existing PostgreSQL and TypeScript application, not a new GCP service.
Propose an additive, separately reviewed migration for:

- Connection: internal ID, tenant ID, ownership mode, app ID, business portfolio
  ID, existing `waba_id`/Messaging account ID, phone-number ID, optional WAAC ID,
  pinned supported Graph version, authorized publication/binding, secret
  references, lifecycle state and audit timestamps.
- Inbox: connection, provider message/status identity, raw-body digest, bounded
  protected payload, received/provider timestamps, processing state, lease,
  attempts and quarantine reason. Duplicate event items must not repeat a turn.
- Recipient and provider correlation: scoped recipient type/value reference,
  internal session/outbound IDs, returned `wamid`, attempt state and receipt
  identities. Provider IDs are opaque bounded strings, not internal identifiers.

Enforce connection ownership in every binding, worker, status and inspection
query. Derive the tenant from the verified server-side connection, never from a
body tenant field or a URL account ID alone. Uniqueness must identify the approved
app/account/phone tuple and prevent ambiguous routing; do not assume one phone
always means one global tenant across all Meta partners.

Retain `business_owned` and `platform_managed` as operational management modes.
Future Embedded Signup does **not** make customer assets Servinexa property:
Meta documents that customers retain their assets. Delegation, consent,
offboarding, billing and token custody need separate onboarding review.

### 2. Native ingress and durable acknowledgement

Proposed new route: `/webhooks/meta/whatsapp/:appSlot`, with GET and POST only.
`appSlot` selects an approved server-side app configuration, not a secret.

GET validates bounded `hub.mode=subscribe`, verification token and challenge;
return only the plain challenge on success and a non-200 response on failure.
POST validates the exact raw bytes with the **Meta app secret**, not the
verification token, access token or synthetic per-account key. Resolve every
item's account/phone tuple to an approved connection under that verified app.

Only a committed durable inbox write permits HTTP 200. If storage fails, return
a retriable failure. Authenticated unsupported events may be durably classified
and acknowledged; they must never execute workflow input. Handle batch retry
without partially losing items. Keep replay records at least through the
documented WhatsApp retry horizon (currently seven days), with a reviewed
retention margin and bounded storage.

Do not demand invented `issued_at`, locale, contiguous sequence or Servinexa
conversation IDs from Meta. Assign local sequencing under the session lock.
Resolve reply `context.id` from `wamid` to the current internal prompt; a stale
or unrelated prompt cannot confirm an operation. Resolve initial locale from
connection/contact policy and then keep the established EN/FR conversation.
Start a first-contact conversation explicitly; do not accidentally consume its
greeting as an answer to a prompt that has not been sent.

Support `from_user_id`/`user_id` and `recipient_user_id` as appropriate. Current
Meta guidance requires BSUID support; phone numbers can be absent. Preserve the
business-portfolio scope and never merge contacts across tenants by display name,
username or phone alone.

### 3. Same Runtime, separate reviewed transport composition

Do not delete `#local()`, change a fixture verifier's `development` flag or cast
away `localOnly` to enable Meta. Refactor the shared channel/application
orchestration only in an explicitly approved follow-on, preserving Runtime and
journal semantics and keeping local fixtures independently fail-closed.

The real transport composition needs trusted staff/tenant authorization and
explicit connection activation. Static demo tokens must not become production
onboarding or connection-administration credentials. General production use
remains blocked on expiring/revocable identity and session policy.

Serialize each conversation and execute the same pinned publication using
`executeChannelTurn`/the durable Runtime journal. Keep confirmation and mocked
capability execution unchanged. No alternate Meta workflow engine or Graph
call from within a business capability executor.

### 4. Outbound and delivery

Use HTTPS to a fixed approved Graph origin and a reviewed API version; construct
the messages endpoint from validated server-owned assets, never a customer URL.
Resolve the access token from a protected reference at send time. No token in
drafts, published JSON, browser state, URL query strings, logs or sample files.
Do not send existing `DEMO_*` values to Meta.

Map canonical text, menu, collection and explicit confirmation to supported
native messages. Persist the recipient reference and send attempt before I/O;
persist the returned `wamid` before releasing the ordered outbox. A successful
Graph response means acceptance, not delivery. Correlate signed sent/delivered/
read/failed callbacks by trusted connection and `wamid`, retain unmatched
callbacks for races, and prevent delayed callbacks from regressing state.

The existing local idempotency argument is **not evidence that Meta deduplicates
message sends**. Preserve unknown-before-send fencing on timeout, disconnect or
crash; do not blindly retry an ambiguous attempt or promise exactly-once external
delivery. Bounded retry is only safe where non-acceptance is established.

Enforce opt-in, approved test recipients, customer-service windows and approved
EN/FR templates. A resume template does not by itself resume a transactional
workflow; require a fresh authorized user response and preserve confirmation.

## Meta setup checklist, not yet executed

1. Establish HonestyTech ownership of the business portfolio, app and selected
   test assets. Record app/account/phone identifiers without recording tokens.
   Choose either Meta's supplied test sender or an explicitly approved registered
   business number; do not migrate an existing number casually.
2. Verify API-version support and the app's actual account-model state. Meta
   documents the WABA-to-Messaging-account/WAAC transition while preserving
   existing IDs and calls initially. Retain the current `waba_id` compatibility
   field; do not invent asset migrations. Check endpoint/account requirements
   against the selected supported version before implementation.
3. Review least-privilege token issuance and asset grants.
   `whatsapp_business_messaging` covers messaging; request management/business
   permissions only for operations actually required. Review long-lived/system
   user token custody and expiry/revocation, plus incident handling. No production
   token is stored during this preparation.
4. Approve recipients, purpose, consent, template/language, cost limit, retention
   and a connection-level kill switch. Register the public callback, subscribe
   the app to the account and `messages` field only after the adapter and
   perimeter are reviewed and separately approved.
5. Reuse the current VM, hostname and certificate. Any narrow webhook Nginx
   exception is a **separate** reviewed change, not part of the branding release.
   Redact GET verification-token query strings as well as POST secrets.
6. Future delegated onboarding must use the then-supported Embedded Signup flow,
   server-side token exchange, verified grants and customer consent. Current
   documentation deprecates v2/v3 and describes v4; do not start a new v2/v3 flow.

## Local test evidence and acceptance still required

`tests/fixtures/meta-whatsapp-message.json` is wholly synthetic and follows
Meta's native envelope shape. The new PostgreSQL integration case verifies that
the simulation endpoint returns:

- GET challenge: **404**, no native verification implementation.
- Bad signature on native POST: **401**.
- Correct synthetic-account HMAC on native POST: **422**, because a local
  signature does not turn a native envelope into the simulation protocol.
- Session/receipt/outbound table counts: unchanged after these requests.

These are intentional boundary/gap tests, **not a Meta-compatible E2E PASS**.
Existing local custom-envelope tests exercise signatures, replay, tenant scope,
immutable version pinning, confirmation, mock results, restart recovery,
unknown-send fencing and monotonic statuses.

Recorded focused verification: strict root TypeScript and ESLint passed;
`pnpm test:channels` passed 33 PostgreSQL TypeScript tests (including the new
native-envelope boundary case) and 33 Python reference tests. Existing Python
deprecation warnings remain. These tests provisioned and removed their own
loopback PostgreSQL cluster; no live database or Meta endpoint was used.

Before any real-message approval, require a local full-stack test using the real
new adapter, an owned PostgreSQL instance and a loopback Graph stub with
synthetic app secrets/access tokens. Block external network access. Cover:

1. GET verification, missing/wrong signatures, exact-byte tampering, malformed
   UTF-8/JSON, size limits and unknown app/account/phone combinations.
2. Text, interactive replies, opaque `wamid` values, phone and BSUID-only
   recipients, batches, unsupported event types, duplicates, reordered messages
   and stale confirmations.
3. EN/FR turns through the **same immutable publication and Runtime**, explicit
   confirmation, mocked capability result and native outbound rendering.
4. Crash after inbox commit/before processing; replay after a Runtime effect;
   process restart; concurrent workers; Graph acceptance/late status races;
   timeout/crash with an unknown send; no duplicate business execution.
5. Tenant A cannot bind, inspect, send through or correlate receipts for tenant
   B; Graph 401/403/429/5xx, revoked references, expired customer-service window,
   rejected templates and disabled connection fail closed.

Real Meta dashboard setup, real HTTPS callback acceptance, native end-to-end
messaging and delivered/read evidence are **NOT TESTED**.

## Separate approvals

The app-only branding rollout does not authorize any item here. Follow-on
implementation requires approval of the connection/identity model, secret
custody, additive schema/inbox/outbox design and native fixture acceptance.
Deployment of that implementation requires its own migration/backup/rollback
and Nginx review. Real activation requires a further explicit approval of the
app, account, number, recipient allowlist, consent, spend and kill switch.

Known existing private-deployment limitations remain: static fixture bearer
tokens do not expire or revoke server-side, logout clears client state only,
and previous acceptance noted HSTS/API header gaps. None was silently fixed or
presented as production readiness by this branding work.

## Authoritative references checked

- [Cloud API getting started](https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started.md/)
- [Create a WhatsApp webhook endpoint](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint)
- [WhatsApp webhooks and permissions](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview/)
- [Messages API reference](https://developers.facebook.com/documentation/business-messaging/whatsapp/reference/whatsapp-business-phone-number/message-api/)
- [Business-scoped user IDs](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids/)
- [Account-model evolution](https://developers.facebook.com/documentation/business-messaging/whatsapp/account-model-evolution/)
- [Embedded Signup and asset ownership](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/overview/)

WhatsApp-specific retry guidance states seven days; generic Graph webhook
guidance describes a different horizon. Use WhatsApp-specific requirements here.
Recheck versioned documentation and the actual app at implementation/activation;
public documentation does not verify HonestyTech's asset configuration.
