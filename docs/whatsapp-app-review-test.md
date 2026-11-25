# Optional operator WhatsApp App Review test

**Deployed with explicit approval in `20261124T203252Z-meta-review`** at
**https://servinexa.com/admin**, together with the final public Privacy Policy.
The protected test configuration and additive review schema are installed.
Deployment and verification made no real Meta call; every recording send still
requires the operator's explicit confirmation. The owner has confirmed successful
production Admin Google sign-in using the existing approved corporate Workspace
account. The subsequent `20261124T213502Z-design-kit` release changes only the
frontends and retains the exact accepted API container and protected setup.
The separately approved `20261124T220849Z-whatsapp-diagnostics` API/Admin release
adds only the safe immediate diagnostics described below. Protected configuration,
authentication, quotas, persisted state and unknown fences remain unchanged.

The owner subsequently received **rejected, code `190`**: Meta rejected the access
token, without establishing whether it had expired, been revoked or was otherwise
invalid. After explicit approval, operation `20261124T225051Z-token-rotation`
installed the owner's replacement in the active protected snapshot
`/opt/servinexa/shared/whatsapp-review-20261124T225051Z.json` and recreated only
the API, using its identical image. All other effective configuration, Google
access rules, stored data, quotas and unknown fences were retained. The original
`/opt/servinexa/shared/whatsapp-review.json` is retained unchanged but is no longer
the active mount; select the new path for future approved deployments.
The new configuration passed validation without network access; no real Meta call
was made by this maintenance operation.

The owner then confirmed that sending worked and recorded the messaging flow.
During the dedicated-reviewer task, the owner saved another replacement token.
After a fresh backup restored with exact record/fence fingerprints, the
production-only deployer activated
`/opt/servinexa/shared/whatsapp-review-20261125T035244Z.json`.
Only the API was recreated, with its identical diagnostic-release image.
All other effective configuration, Google rules, containers, stored records,
quotas, fences and protected originals remained unchanged. No provider call
was made by token activation. A subsequent owner-confirmed replacement activated
`/opt/servinexa/shared/whatsapp-review-20261125T055055Z.json`, as described in the
dedicated reviewer section below. The owner's subsequent 60-day replacement is
active at `/opt/servinexa/shared/whatsapp-review-20261125T055809Z.json`.
Future deployments must select that latest active file, not a retained rollback
snapshot.

HTTP 200 on the Servinexa send route only means it returned a safe outcome.
Refresh Admin and explicitly confirm a new test to establish Meta acceptance;
acceptance itself is still not recipient delivery. Earlier generic rejected
attempts cannot acquire diagnostics retrospectively, and stored outcomes retain
no error code/body. Do not present those attempts or token installation alone
as a successful messaging demonstration.

Disabled by default in other deployments, independent of customer onboarding, native WhatsApp,
Runtime, billing, production channel approval and delivery workers.
“Admin-only” means the separate Servinexa **operator** portal, not the customer
Developer account's stored `admin` role. Customer credentials, service identities
and development operators cannot send.

## Protected setup (separate approval required)

No values are inferred from examples. Before any authorized activation, the
responsible operator must supply and independently verify all of:

- The **Meta test sender phone-number ID** from this app's Try it out/API Setup,
  not its displayed phone number, WABA ID or a customer/production sender.
- The recipient's international digits (no `+`), already verified in Meta's
  allowed test-recipient list, with consent for this real test.
- The **exact template name and language code from that app's Step 2 example**.
  If the example has text body parameters, supply their exact ordered values
  through the optional protected `templateBodyParameters` array. Use synthetic
  review values, never credentials, private documents or customer data.
- An unexpired access token authorized for this test sender
  (`whatsapp_business_messaging`); never provide it through Studio, the browser,
  source control, command arguments, screenshots or request logs.
  **Revoke and replace any access token exposed in chat** before configuring it;
  this implementation does not read or retain chat credentials.
- Explicit `graphVersion: "v25.0"` or `"v27.0"` and 1–8 currently approved **public IPv4**
  addresses for `graph.facebook.com`. Resolve/review pins out of band.
  Original-host TLS validation remains mandatory. No alternate origins,
  local/private addresses, proxies, redirects or fallback versions are supported.
  The selected version is used exactly; v25.0 is never silently upgraded.

Create a UTF-8 JSON regular file, owned by the API process UID, mode `0600`
(or `0400`), in an owner-protected directory. The file itself cannot be a
symlink and is limited to 16 KiB, including any optional parameters. Its required fields are:
`purpose` = `"meta-app-review-test-sender"`, `testSenderConfirmed` = `true`,
`recipientVerified` = `true`, `phoneNumberId`, `recipient`, `template`,
`language`, `graphVersion`, `graphAddresses` (array), `accessToken`.
The only optional field is `templateBodyParameters`: 1–10 nonblank, well-formed
Unicode strings, each at most 1024 UTF-16 code units. Empty arrays, malformed
Unicode, non-string entries and oversized configuration are rejected without
echoing their values. Text is preserved exactly, without trimming, substitution
or reordering. When omitted, no `template.components` property is sent, preserving
parameter-free behavior. Only text parameters for one body component are
supported; header, button, media and other parameter kinds require separate work.

For the supplied Step 2 structure, select `graphVersion: "v25.0"`,
`template: "jaspers_market_order_confirmation_v1"` and `language: "en_US"` in
that protected file, with three synthetic body texts in customer-name,
order-reference, date order. These names/values are not production defaults.
For example, the optional field alone could be:

```json
{
  "templateBodyParameters": [
    "Synthetic Customer",
    "ORDER-SYNTHETIC-001",
    "December 1, 2026"
  ]
}
```

This snippet is not a complete configuration or a send authorization.
The booleans are operator attestations, **not verification by Meta**.
All protected values are read only at API startup. Changes require a restart
and invalidate outstanding confirmations, including any change to a parameter's
contents/order/presence or the explicit Graph version. Do not log/serialize this file or
the production configuration.

Existing Google authentication must restrict `operatorDomains` to exactly
`["honestytech.cd"]` and contain explicitly allowlisted subjects. Existing
verified-email, hosted-domain, separate operator session and revocation checks
apply; an email address/domain alone is insufficient.

Follow [the OS deployment guide](deployment.md), including its backup/identity
guards and explicit live approval. After approval only, select the optional
`compose.gcp.whatsapp-review.yml` overlay with
`SERVINEXA_WHATSAPP_REVIEW_CONFIG_HOST` pointing to the protected file. It mounts
the file read-only and sets `SERVINEXA_WHATSAPP_REVIEW=meta_test_sender` and
`SERVINEXA_WHATSAPP_REVIEW_CONFIG_FILE`. It is not in the default deployment.
If configuring without Compose, set those two API-only variables explicitly.
Never use a `NEXT_PUBLIC_` variable for protected facts.

Schema provisioning is a **separate, explicit operation**, never startup DDL:
in the approved API environment set
`SERVINEXA_WHATSAPP_REVIEW_SCHEMA_APPROVED` to the exact existing `DEPLOY_ID`
and run `node apps/api/dist/bootstrap/provision-whatsapp-review.js` from the
repository root (container API workdir: `node dist/bootstrap/provision-whatsapp-review.js`).
The command verifies the existing deployment/signing-key identity, database and
role, and records the migration digest. Startup only verifies this schema.
No operational worker is added. Do not run these operations without approval.

The production-only deployer selects the optional overlay only when explicitly
given `--whatsapp-review-config /absolute/protected/whatsapp-review.json`.
Use that flag for the approved deployment and its dry-run; the path names the
host file, not its contents. The deployer checks its protection and verifies
the review schema before replacing application containers. It does not provision
the schema, change the existing production environment file or send a message.
Omitting the flag leaves the tool disabled, including when rolling back to
older images. Retain the review state and any unknown fence during rollback.

## Safe review flow and outcomes

Sign in at **https://servinexa.com/admin** with the existing allowlisted Google
Operator account and choose **WhatsApp App Review test**.
Only template, language and the recipient's last two digits are displayed.
API routes are `GET /control/api/operator/whatsapp-review`,
`POST /control/api/operator/whatsapp-review/confirmations` (exact `{}`), and
`POST /control/api/operator/whatsapp-review/send` (exact confirmation body).
The browser uses the existing `/admin/servinexa-api` canonical API proxy; there
is no additional public standalone page or provider webhook.
Opening/loading/refreshing, editing configuration and opening/cancelling the
dialog do **not** call Meta. Click **Send test message**, inspect the dialog,
then **Confirm and send once** for each real send.

The backend issues a two-minute, actor/configuration-bound random one-use
challenge. Exact `{challenge, confirmed: true}` is required. A globally locked
singleton durable fence is committed as `unknown` before one bounded HTTPS POST
to `https://graph.facebook.com/{configured-version}/{configured-phone-number-id}/messages`.
Payload: `messaging_product: "whatsapp"`, configured `to`, `type: "template"`,
`template.name`, `template.language.code`, plus, only when configured,
`template.components: [{type: "body", parameters: [{type: "text", text: value}, ...]}]`.
No browser-supplied target, template, language or parameter is accepted.
The screen still exposes only template name, language, masked recipient and outcome,
never the configured parameter texts.
One outstanding challenge, at most one preparation per five seconds, one send
per minute and ten attempts per UTC day apply across all operators/processes.
Quotas/fences survive process restart and config rotation; storage stays one row.
Older replaced challenges always fail closed. Same current consumed challenge
returns its safe outcome without another provider call.

Safe response states:

- **Disabled**: no provider calls; protected configuration/approval needed.
- **No recorded request**: none recorded for the current configuration.
- **Accepted**: bounded valid Meta success with one message ID; **not delivery**.
  Provider IDs, full sender/recipient and response payloads are never returned.
- **Rejected**: bounded valid Meta client-error response; check protected setup
  or token expiry independently. An immediate response may also contain
  `diagnostic: { code }`, limited to `10`, `190`, `200`, `131030`, `132000` or
  `132001`. Fixed English/French explanations direct review of permissions,
  token validity, the allowed test recipient, body parameter count or the exact
  template/language, as applicable. Code `190` does not prove a specific expiry
  time. There are no automatic retries.
- **Unknown**: timeout, broken/oversized/malformed response, redirect, 5xx,
  transport exception or uncertain persistence. May have been accepted;
  **do not resend**. Refresh is read-only. Further confirmations are blocked
  even after restarts, changing configuration or waiting for the quota window.
- **Unavailable/permission/confirmation/limit error**: safe fixed errors; no
  exception detail or provider body is exposed. A lost send response is treated
  as unknown in the UI until a read-only refresh establishes the durable state.

Diagnostics never expose provider messages, subcodes, trace IDs, error details
or arbitrary numbers. An unrecognized integer code remains generic rejected;
malformed/ambiguous replies retain the existing unknown behavior. Accepted and
unknown outcomes never carry diagnostics. Diagnostics are not persisted: refresh,
status reads and consumed-confirmation replay return only the durable generic
outcome, and the UI clears stale diagnostics. A failed result write returns
unknown without a diagnostic, preserving the existing uncertainty fence.

Unknown-state reconciliation is deliberately **not an automatic/UI reset**.
Disable the feature, stop its API process during an independently authorized
maintenance window, and preserve the singleton fence plus the operator's review
evidence. Independently establish whether the attempt was accepted using the
recipient and Meta account; the API does not retain provider response payloads.
An authorized, audited database reconciliation may change only `outcome` from
`unknown` to the independently established `accepted` or `rejected`, retaining
the challenge, actor, fingerprint, consumed flag, timestamps and quota counters.
Do not delete/recreate the row/schema, reset quotas or clear an ambiguous result.
If the outcome cannot be established, leave it blocked. No reconciliation
command is provided that could silently redispatch.

## Data sent and retained

Meta receives the configured sender ID and API version in the URL, bearer access
token in the HTTPS Authorization header, and exactly the message JSON described
above: product, full test-recipient number, template name, language code and
any configured ordered body text parameters. Parameter texts are sent exactly
as configured and therefore must contain synthetic review values.
The tool does not fetch or attach customer workflows, business documents,
Studio data or operator identity; browser-provided content is not accepted.
Meta also observes the API server's
network connection; its own processing/retention is outside this tool.

The protected configuration file retains all configured facts, **including the
token**, sender ID, full recipient, template, language and any body parameter texts.
It is not a browser
asset or an API configuration response.

PostgreSQL retains exactly one bounded latest-state row:
`singleton`, `challenge` (UUID), `actor` (internal operator actor ID),
`fingerprint` (SHA-256 of the entire protected configuration, including its
token and any body parameters; **not the original values**), `expires_at`, `prepared_at`, `outcome`,
`consumed`, `last_attempt_at`, `attempt_day` and `attempts`. The separate
immutable metadata row contains `singleton` and the migration `digest`.
No cleartext token, sender, recipient, template, language, body parameter texts, Meta message ID,
request JSON or provider response/error body is written to these tables.
New confirmations replace the latest actor/challenge/fingerprint, but not the
quota counters or unresolved unknown fence. This is not a message-history store.
No new localStorage/sessionStorage/cookie data is added by the screen.
Template, language, masked recipient, challenge and any immediate safe diagnostic
exist only in component memory/DOM until refresh/navigation/sign-out.
Existing authentication/language persistence remains unchanged.

Provider responses are bounded in server memory and immediately reduced to
`accepted`, `rejected` or `unknown`, with only an optional allowlisted numeric
code for the immediate known-rejected send response. That code is neither stored
in the review table nor added to operational logs. Tokens, request payloads and
provider response bodies are not logged. Existing HTTP operational logs record route
template, method, status, elapsed time and database connection/waiting counts,
not the test recipient or Meta payload. Do not enable external request
instrumentation that captures credentials.

## Local verification and official references

Tests use synthetic configurations, injected transports and an owned isolated
PostgreSQL fixture; no real Meta/provider call is required or authorized.

Focused commands: `pnpm exec vitest run tests/http/whatsapp-review.test.ts`,
`node tests/postgres/run.ts --whatsapp-review`, and
`pnpm --dir web exec vitest run tests/whatsapp-review.test.tsx tests/operator-canonical.test.tsx`.
The owned isolated Admin production build is qualified with
`web/playwright.whatsapp-review.config.ts`, setting
`SERVINEXA_WHATSAPP_REVIEW_ADMIN_URL` to that owned loopback server origin;
all API responses are intercepted synthetic fixtures and external requests
are blocked. It checks EN/FR desktop/mobile, dialog focus/trapping/restore,
confirmation-only sends, unknown-state blocking, axe, 200% text and forced
colors. Axe excludes only Fluent/Tabster's hidden focus sentinels after closing
the dialog; the dialog itself has an unfiltered audit and keyboard checks.

Reviewed 2026-11-24:
[Meta Get Started](https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started)
describes the dashboard test sender, generated token and recipient setup;
[Graph API changelog](https://developers.facebook.com/documentation/development/graph-api/changelog)
lists v27.0 (2026-11-04) as latest and v25.0 (2026-02-18) as available until
**2028-07-29**. Both explicit v25.0 and v27.0 are supported; v20.0 examples are
already expired. The version is deliberately required and allowlisted, not
silently defaulted or upgraded.
Re-review supported versions, pins, the exact dashboard example and permissions
before a separately authorized live test or future version change.

## Meta submission scope

Meta's [Tech Provider onboarding instructions](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/get-started-for-tech-providers.md/)
and [WhatsApp App Review instructions](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/app-review.md/)
require Advanced access to `whatsapp_business_messaging` and
`whatsapp_business_management`. Submit a separate written explanation and
screen recording for each permission. Request no unrelated permissions.
Meta business verification must be completed before starting this review.

The permitted recording paths do **not** require a new asynchronous engine,
customer template editor or completed Embedded Signup implementation:

| Permission                     | Recording                                                                                                                                                                                                                                                         |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `whatsapp_business_messaging`  | Show this app sending one confirmed message, then the WhatsApp client receiving and displaying it. Meta also expressly permits its API Setup cURL example instead of an application screen.                                                                       |
| `whatsapp_business_management` | Show creation of a message template in WhatsApp Manager, using a WABA where the account owner actually has Create template permission. Meta permits this instead of an application's template editor; the default test WABA's creation capability is not assumed. |

Receipt of a test message does not establish template-management permission.
If WhatsApp Manager has no Create action, treat that as a Meta account/setup/role
gate, not a reason to implement an in-app editor or fabricate a recording.

Use the real authorized test account and synthetic template parameters. Record
the send and received message in the same messaging clip; an API acceptance
status alone is not delivery evidence. Keep template creation in the separate
management clip. Screenshots, browser mocks and intercepted fixture responses
are not substitutes for these real recordings.

Never record the access-token field, protected JSON, Authorization headers,
terminal tracing, browser network panels, private business documents or
unrelated chats. For the cURL alternative, prepare protected credentials off
camera and do not print their expanded values. Each real send or template
creation still requires the account owner's explicit authorization.

The written messaging explanation should accurately describe the actual
server-side template request and verified-recipient flow shown in the clip.
The management explanation should describe the intended authorized
client-business asset/template use and explicitly identify WhatsApp Manager as
the recording path. Do not claim that Servinexa already has an in-app template
editor, Embedded Signup, inbound processing, media support or a deployed
customer Meta integration.

The final policy is now published and verified signed out. Use these exact URLs:

- Privacy Policy: `https://www.servinexa.com/privacy`
- User Data Deletion instructions: `https://www.servinexa.com/privacy#data-deletion`
- Website: `https://www.servinexa.com`

The approved final policy uses the confirmed `admin@servinexa.com` contact,
purpose/lifecycle retention criteria and the actual limits of manual deletion;
it does not promise a fixed period, blanket erasure or automatic account-wide
deletion. Live checks verified its full content, footer, refresh and deletion
anchor on desktop/mobile, including no-JavaScript rendering. The owner remains
responsible for monitoring the mailbox and keeping the downstream mail-provider
inventory, actual retention/deletion practices and processing locations accurate.
Publication does not establish Meta approval or production messaging authority.

If Meta asks for interactive reviewer access, document the actual supported
route in the dashboard. Do not bypass Google verification or weaken the
`honestytech.cd` plus subject allowlist to admit a reviewer, and do not represent
the customer Developer account as an Operator. Use Meta's documented recording
alternatives where appropriate; further reviewer requests must be handled
explicitly rather than promising unrestricted operator access.

### Dedicated reviewer flow

The separately gated reviewer implementation is deployed in
`20261125T035244Z-meta-reviewer` and uses
`https://servinexa.com/admin/meta-review`, not a Google Operator account.
Its isolated **Meta review sandbox** is not a normal customer Studio workspace:
it has only a synthetic sample record and the fixed, configured template test.
It grants no customer, general Operator, publication or provider-management
access. See [the reviewer boundary and provisioning guide](meta-reviewer-sandbox.md).
Local qualification, guarded deployment, credential issuance and fresh-browser
reviewer login/isolation/logout checks are complete. English/French desktop/mobile
pages, accessibility, language persistence, public footer and the deletion anchor
passed. Credentials were transferred over SSH to an owner-only local file outside
the repository; no credential values appear in these instructions or recordings.
The grant expires at `2027-11-25T05:23:02.833Z`.

**Fresh-browser real-send verification passed.** After the owner restated the
full review task, one explicitly confirmed send with the new token returned
`outcome: accepted`, and the reviewer page visibly showed Meta acceptance.
Direct load/refresh, reviewer sign-in, synthetic scope, denied Operator access,
secure cookie, logout and desktop/mobile checks passed in that same browser run.
This establishes API acceptance, not delivery, read receipts, inbound processing,
template-management capability or Meta App Review approval.

**Earlier token failure:** the first authorized real
Cloud API test returned HTTP 200 with `outcome: rejected`. That is not Meta
acceptance or recipient delivery. The verifier did not retain its immediate
diagnostic, but the owner subsequently supplied `diagnostic: { code: 190 }`.
This confirms Meta rejected the access token; it does not distinguish expiration,
revocation or another invalid-token condition. No automatic retry was made.
The owner subsequently supplied Meta's error subcode `463` and explicit expiration
at 2026-11-25 05:00 UTC, establishing that the earlier token had expired.
After the owner confirmed replacement in the existing protected local JSON,
operation `20261125T055055Z-meta-reviewer` activated the token-only snapshot
`/opt/servinexa/shared/whatsapp-review-20261125T055055Z.json`.
A fresh backup restored with exact current records, including reviewer grants.
The identical API image was reloaded with both review overlays; the same reviewer
credentials, direct page, refresh and logout still work. Other configuration,
Google permissions, containers, storage, keys, counters and fences were retained.
No provider call was made during this renewal. At that point Meta acceptance still
required a separately confirmed real send; replacement/configuration validation
does not establish token lifetime or permission validity. Do not paste tokens
into chat.
The owner then saved a token described as valid for 60 days and approved another
API-only reload. Operation `20261125T055809Z-meta-reviewer` repeated the fresh
backup/restore, strict token-only comparison, exact-image validation and guarded
activation at `/opt/servinexa/shared/whatsapp-review-20261125T055809Z.json`.
The same reviewer credentials/synthetic scope, direct load, refresh/logout and
all services passed after reload. No provider call was made; the owned plaintext
staging duplicate was removed. The token's exact expiry was not independently
queried. The subsequent confirmed send established current Meta acceptance, as
recorded above. Renew before Meta's stated expiry: a 60-day token
does not itself maintain the requested one-year reviewer access.
The supplied recording itself and a separate WhatsApp Manager template-creation
recording have not been provided for inspection.

The reviewer message uses explicitly configured synthetic body parameters,
never the possibly personal parameters in the original Operator configuration.
The template, language, approved recipient, provider token, pins and transport
remain server-controlled. Operator and reviewer preparations share one challenge
and can replace each other's pending confirmation or non-unknown last outcome.
They share ten attempts per UTC day and a 60-second send cooldown. An unknown
outcome blocks both paths and must not be retried automatically.

**`instructions-web-2` — copy-ready, verified against the deployed reviewer flow**

```text
Servinexa Connect is operated by Servinexa LLC.

1. Open https://servinexa.com/admin/meta-review in a new browser window.
2. Enter the dedicated reviewer username and password supplied in the access-credentials field, then click "Sign in to review sandbox". No Google account, Facebook account or owner-only one-time code is required.
3. You will enter the isolated Meta review sandbox. It contains synthetic sample data and no customer workspace access. Review the configured WhatsApp template, language and masked test recipient. The recipient is a fixed, verified test number controlled by Servinexa; it cannot be changed from this screen.
4. Click "Send test message". Review the confirmation dialog, then click "Confirm and send once". This makes one real WhatsApp Cloud API template-send request. API credentials remain on the server.
5. Expected successful result: an accepted outcome, meaning Meta accepted the request. It does not establish delivery, read receipts or inbound-reply processing. Receipt must be demonstrated separately in the corresponding WhatsApp messaging recording.
6. Confirmations expire after two minutes. Wait at least 60 seconds between sends; the limit is ten attempts per UTC day, shared with the Operator test tool. If an outcome is unknown, do not send again: use Refresh status and await independent reconciliation. Opening the page, signing in or refreshing never sends a message.
7. Click "Sign out of review sandbox" when finished.

This build does not use Facebook Login for Business or WhatsApp Embedded Signup and reads no Facebook profile fields. The reviewer login is a separate Servinexa username/password login. Existing Operator Google sign-in is not Facebook Login.

Template creation is not available in this Servinexa test screen. The whatsapp_business_management demonstration must be supplied separately using WhatsApp Manager, the Meta-documented alternative to an in-app template editor.

Privacy Policy: https://www.servinexa.com/privacy
Data Deletion Instructions: https://www.servinexa.com/privacy#data-deletion
```

**`accesscode-web-1`** takes the dedicated Servinexa reviewer **username and
password**, copied from the issued owner-only credential file. Do not put a Meta
API token, personal Google/Meta credentials, database credentials or a guessed
access code there. No separate invitation code or owner OTP is required.
The form field identifiers/character limits are not publicly documented;
confirm these mappings against the labels shown in the owner's dashboard.

The issued account expires at `2027-11-25T05:23:02.833Z`. Its fixed validity is
database time plus 365 days, with revocation
available independently. One-hour browser sessions can be renewed using the same
credentials throughout that window. That grant does not itself guarantee a
provider token, provider permissions, DNS/certificates or host availability for
one year. Verify and maintain those operational dependencies separately.

For Meta's question about app users signing in with a Meta authentication
solution, the recommended answer for this build is **No**. If a future deployed
build introduces Facebook Login for Business or Embedded Signup, re-evaluate
that answer and its actual requested profile fields rather than reusing it.

### Draft permission explanations

Confirm these descriptions against the selected App Dashboard use case before
pasting. They describe the narrow recording path and intended customer use, not
completed customer onboarding or production activation.

**`whatsapp_business_messaging`**

> Servinexa LLC is preparing servinexa-connect to send authorized WhatsApp
> messages for business customers. Our review flow lets an authorized Servinexa
> operator confirm one template message to a verified Meta test recipient. The
> backend makes the WhatsApp Cloud API request using server-side credentials;
> the browser displays only the template, language, masked recipient and request
> outcome. The recording shows the request being sent and the corresponding
> message received in WhatsApp. Customer onboarding and production activation
> remain separate from this review flow.

**`whatsapp_business_management`**

> We request this permission for the intended management of WhatsApp business
> assets and message templates that client businesses authorize Servinexa to
> access. For this review, the separate recording demonstrates creation of a
> message template in WhatsApp Manager, using Meta's documented alternative to
> an in-app template editor. We do not represent this recording as an existing
> Servinexa customer template editor or completed Embedded Signup integration.

In the messaging clip, show the selected template/language, the explicit
single-send confirmation or protected API Setup request, the resulting safe
request outcome, and the matching newly received message in WhatsApp. Do not
edit together a fixture outcome and a previously received unrelated message.
In the management clip, show the selected business account, creation of a
synthetic-content template, and Meta's actual resulting state; submission for
review is not template approval.
