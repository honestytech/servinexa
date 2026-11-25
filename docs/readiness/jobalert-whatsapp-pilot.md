# JobAlert: restricted native Meta WhatsApp pilot

## Native recipient opt-out

Signed text `STOP`, `ARRET` / `ARRÊT`, and `UNSUBSCRIBE` revoke the configured
recipient's consent for that connection. Matching is case-insensitive and trims
whitespace. Revocation commits under the same recipient lock as native dispatch
before the webhook is acknowledged. Pending native sends become blocked
(canonical delivery status: failed), existing pending messages cannot run,
and later messages cannot implicitly re-enroll the recipient. Already accepted
or uncertain sends cannot be recalled.

The existing pilot tables retain a minimal durable opt-out marker per recipient
and one consent receipt per app slot. This reserved metadata can still be
written when ordinary receipt quotas are exhausted; repeated STOP messages do
not grow it. Delivery-status events remain eligible for honest delivery
reconciliation. Mixed signed batches can retain their existing encrypted
receipt under normal pilot limits. A busy lock/database returns failure rather
than acknowledging an unpersisted opt-out. Re-enrollment needs an independently
reviewed new connection and renewed consent; `START` is not authorization.
Do not roll an activated opt-out-aware native service back to an older binary
that does not enforce these tombstones. This source behavior does not activate
the native service or grant real business execution.

**Decision: GO for local synthetic verification; NO-GO for real Meta activation.**
The native adapter is implemented locally. No real Meta request was sent. No
GCP configuration, database, publication, credential, service or signing key was
changed. This document proposes future approved operations; it does not
authorize them.

## 1. Existing publication and integration mapping

Read-only inspection of the deployed database established this mapping:

| Property                                | Verified value                                                     |
| --------------------------------------- | ------------------------------------------------------------------ |
| Business application                    | JobAlert                                                           |
| Published application name              | `JobAlert deployment verification`                                 |
| Tenant                                  | `default`                                                          |
| Application ID                          | `b1d1afa8534044e59b346d5c26681333`                                 |
| Immutable publication ID                | `c6138b302c134c2389707887e0bbb068`                                 |
| Publication version                     | 1                                                                  |
| Draft ID                                | `65bbca2d1a0648709c078114a7f42c42`                                 |
| Definition ID                           | `legacy-4308`                                                      |
| Definition fingerprint                  | `2e7f99e4ef1775b59c100ec864ccf22d2589509603983eabb9072a965552d254` |
| Default language                        | French; no verified English translation                            |
| Existing canonical USSD binding         | `01d3ea96c06e4b62a1a79878205ddec0`                                 |
| Service key                             | `4308`                                                             |
| Publication capabilities / integrations | `[]` / none                                                        |

`ops/jobalert-whatsapp.mapping.json` is the configuration source for this
mapping. `demos/job-alert-4308.studio.json` contains the restored menu definition;
the local acceptance test requires its fingerprint to match the live value.

Do **not** substitute the seeded application named `JobAlert (4308)`,
`6ed0e50e4a0c4eaea2431054adbbbef2`: that application is version 0 and unpublished.
The existing canonical USSD binding is local-active and provider-disabled.
Its presence is not evidence that the actual telco endpoint was cut over.
The independent Java JobAlert USSD service remains untouched.

The first screen is `Choisir la devise de paiement :`, with CDF and USD
choices. Selecting CDF advances to `Bienvenue sur JobAlert`; the publication
also defines subscription categories, validity menus, disabled options and
`0. Retour`. No new JobAlert menu was invented.

One terminal node contains payment/PIN instructions. The approved initial
configuration must remain **two turns**: greeting/start, then one selection.
Further messages are durably blocked with `META_PILOT_TURN_LIMIT`, without
inventing a replacement workflow screen. Instruct the test recipient to stop
after the welcome menu and never submit a PIN or sensitive data.

The existing JobAlert JAR exposes controller names for USSD, offers, FlexPay
and SMS testing. Documentation probes at `/v3/api-docs`, `/v2/api-docs` and
`/swagger-ui.html` returned 404. No reviewed API or capability contract was
found and no business operation was invoked. There is therefore no approved
live business capability to reuse. This publication has no capability calls;
the pilot refuses publications containing any capability contracts. Existing
mock executors and generic simulated confirmation/result flows are preserved.

## 2. Implemented native boundary

The independent endpoint is:

```text
GET  /webhooks/meta/whatsapp/<app-slot>
POST /webhooks/meta/whatsapp/<app-slot>
```

It is **not** the simulation endpoint. Normal `bootstrap/server.js` startup
does not register it or start its worker. An explicitly approved
`bootstrap/meta-server.js` entrypoint is required.

The adapter implements:

- GET challenge verification using a separately referenced verification token.
- Constant-time POST HMAC-SHA256 verification over the exact raw bytes using
  the original Meta App Secret string; signature validation precedes JSON decode.
- Native messages, interactive replies and delivery statuses; bounded JSON
  bodies/batches and additive-field tolerance.
- Exact server-owned app-slot/WABA/Phone Number ID routing and explicit
  recipient allowlists, including approved BSUID-only recipients.
- Encrypted durable raw webhooks, normalized inbox events, connection
  configuration and recipient-bearing outbox payloads. Encryption is
  domain-separated from the existing execution key; keys are not rotated.
- Atomic batch persistence before HTTP 200, native-ID deduplication and
  changed-replay rejection.
- Canonical Runtime execution of the pinned immutable publication. Stable
  identities, existing receipts and prepared turns protect crash recovery.
- Native reply buttons where supported; otherwise published text and numeric
  keys, including sparse keys and `0`, are preserved. Interactive replies must
  reference the current internal prompt and Meta context ID.
- Pinned, bounded HTTPS Graph requests with server-resolved bearer credentials.
  Graph acceptance is stored as `accepted`, never as proof of delivery.
- A committed `unknown` fence before I/O. Timeouts, disconnects, malformed
  responses, 5xx and process interruption are never automatically resent.
- At most three sends, retrying only explicit non-acceptance: Graph HTTP 429
  with error code 130429, delayed 1–300 seconds. Other definitive rejections
  fail without retry; pending inbox items have at most five processing attempts.
- Signed, recipient/connection-scoped delivery updates and HMAC callback
  correlation for acceptance/status races. Delivery state does not regress.
- Expiry, connection kill switch, the two-turn configuration and a 24-hour
  customer-service window, checked again before dispatch. No templates,
  schedules, broadcasts or business notifications.

The transport worker and PostgreSQL queue live in infrastructure; workflow
semantics remain in the existing application/Runtime. There is no JobAlert
conditional or separate workflow engine in the platform.

Implementation locations:

| Files                                                                                                | Change                                                                                  |
| ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `apps/api/src/application/meta-whatsapp.ts`                                                          | Native configuration, envelope, input and rendering rules                               |
| `apps/api/src/http/meta-whatsapp.ts`                                                                 | Independent raw-body GET/POST boundary                                                  |
| `apps/api/src/infrastructure/meta-{graph,whatsapp-store,whatsapp-worker}.ts`                         | Protected secrets/data, Graph transport and durable processing                          |
| `apps/api/src/config/meta-pilot.ts`, `bootstrap/meta-{server,provision}.ts`                          | Explicit protected configuration, startup and operator-only provisioning                |
| `apps/api/migrations/meta-pilot/0001_native_whatsapp.sql`                                            | Isolated additive extension                                                             |
| `application/channels.ts`, `packages/contracts/src/channels.ts`                                      | Internal canonical mock-turn entry, stable session helper and distinct acceptance state |
| `ops/jobalert-whatsapp.mapping.json`, `scripts/prepare-jobalert-meta-pilot.ts`                       | Existing publication mapping and disabled template generator                            |
| `compose.gcp.meta-pilot.yml`, `scripts/deploy-gcp.sh`                                                | Explicit API-only pilot overlay; normal rollout unchanged                               |
| `tests/postgres/meta-whatsapp.test.ts`, `private-demo.test.ts`, `run.ts`; `tests/test_deploy_gcp.py` | Native acceptance, isolation and rollout guards                                         |

Per app slot, raw receipts are capped at 256; per connection, inbox records
are capped at 512. Saturation returns 503 rather than acknowledging lost work.
These are short-lived pilot bounds, not a production retention/throughput
policy. Unsupported input is retained encrypted and blocked, not executed.
Unknown outcomes require reconciliation; never reset them to queued manually.

`ownership` supports `business_owned` and `platform_managed`. This preserves
the hybrid ownership model, but is not OAuth account-ownership proof and does
not implement customer onboarding or Embedded Signup.

## 3. Configuration and exact records

Generate a disabled template locally, without credentials:

```sh
umask 077
install -d -m 0700 "$HOME/servinexa-meta-pilot"
node scripts/prepare-jobalert-meta-pilot.ts \
  "$HOME/servinexa-meta-pilot/connection.json"
```

The helper generates independent cryptographically random connection, binding
and recipient IDs. It pins the existing JobAlert mapping, French and two turns.
Its Meta IDs, Graph version/address and recipient placeholders are intentionally
invalid; `enabled`, sender approval and consent are false. It cannot activate
anything as generated.

Only after reviewing authorized test assets, fill the owner-only file with:

- Actual Meta App ID, WABA/Messaging Account ID and test Phone Number ID.
- An explicitly supported Graph version and reviewed global IPv4 pins for
  `graph.facebook.com`. Keep hostname TLS verification; do not bypass pinning
  or add metadata/private addresses to repair connectivity.
- Explicitly authorized recipient phone digits, or the approved BSUID; consent
  must be attested, not inferred from possession of a phone number.
- A future expiry no more than seven days from provisioning, preferably one hour.
- `approved_test_sender:true`, `consent:true`, and `enabled:true` only after
  their respective approvals. Keep `capabilities:"mock"` and `max_turns:2`.

Secrets remain references named `app-secret`, `verify-token`, `access-token`.
By default they resolve only under:

```text
<secret-root>/default/<connection-id>/<reference>
```

Directories must be real, process-owned mode 0700. Files must be regular,
process-owned 0400/0600, 16–4096 printable ASCII bytes with **no newline**;
symlink files are rejected. The container runs as UID 1000 (`node`), so mounted
files and all three resolver directory levels must be owned by UID 1000.
Do not modify existing credential files or add Meta secrets to the existing
deployment environment file. Do not supply tokens through command arguments.

An alternative, opt-in native bridge resolves credentials from the customer's
encrypted provider connection. Set `SERVINEXA_META_PROVIDER_REVISION` to its exact
current revision only after the provider schema is provisioned and verified.
The installed pilot connection ID must equal the provider connection ID, and
tenant, application, Production environment, Meta asset IDs and Graph version must
match exactly. All three credential slots and a current provider attestation are
required. Rotation, revocation, expiry, archival or asset changes fail closed until
the qualified configuration/revision is explicitly updated. This does not activate
the connection, change the recipient/turn restrictions or authorize API actions.
No plaintext credentials are exported to pilot files or returned through HTTP.

Use an approved password manager/private operator console to create those
files only after secret-custody review. The verification token is independent
of both the App Secret and access token. Do not print any of them, including
in GET request traces, proxy errors, shell tracing or screenshots.

After separately approved additive schema provisioning, installation adds:

| Record                          | Purpose                                                                                                                                               |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| One `connect_bindings` row      | New WhatsApp binding referencing the existing app/version; `enabled:false`, no `local_active`, `account_id=<new connection ID>`, empty mock responses |
| One `meta_connections` row      | Tenant/app/version/binding, exact asset routing, encrypted configuration; **disabled on install**                                                     |
| `meta_pilot_schema` singleton   | Independently verified immutable extension digest                                                                                                     |
| `meta_webhooks`, `meta_inbox`   | Encrypted verified receipts and deduplication state                                                                                                   |
| Existing Runtime/channel tables | Conversation, prepared turns, receipts and snapshots using existing machinery                                                                         |
| `meta_outbox`                   | Encrypted durable Graph work, unknown fence and delivery state                                                                                        |

Installation checks the application tenant/status, immutable publication ID,
definition fingerprint and absence of capabilities. Repeated installation is
idempotent; changing routing, recipients or publication under the same ID is
rejected. Enable/disable is a separate explicit operator action, with no
demo-authenticated HTTP administration route.

No update is made to the original USSD binding, publication or JobAlert service.
The extension does not alter baseline SQL or `servinexa_demo_metadata`.

## 4. Local verification evidence

All databases and Graph endpoints used here were exclusively owned disposable
loopback fixtures. No production Meta credential or real recipient was used.

| Check                                                          | Result and evidence                                                                              |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Strict workspace TypeScript                                    | PASS — `pnpm typecheck`                                                                          |
| ESLint                                                         | PASS — `pnpm lint`                                                                               |
| Unit, Runtime equivalence and connector regression             | PASS — `pnpm test`, 247 tests                                                                    |
| Native Meta, canonical channels and USSD                       | PASS — owned PostgreSQL runner `--channels`; 17 native tests plus 33 existing channel/USSD tests |
| Frozen Python API/publication reference                        | PASS — 33 tests from the channel runner                                                          |
| Deployment wrapper safety                                      | PASS — `pytest -q tests/test_deploy_gcp.py`, 60 tests                                            |
| Existing deployment metadata/default entrypoint                | PASS — owned runner `--private-demo`, 4 tests                                                    |
| Actual Docker Compose overlay syntax                           | PASS — Compose `config --quiet` using synthetic variables; no daemon mutation                    |
| Real Meta sender/token/recipient, public callback and delivery | NOT TESTED — assets and approvals absent                                                         |
| New adapter image packaging / image-level rollback             | NOT TESTED — qualification gate before a future rollout                                          |
| Live database extension, deployment or business APIs           | NOT PERFORMED                                                                                    |

`tests/postgres/meta-whatsapp.test.ts` exercises GET verification, missing/wrong/
tampered signatures, native asset rejection, authorized/unauthorized batches,
transaction rollback on replay conflict, concurrent workers, first menu and
selection, process-object restart, interrupted canonical commit, unknown sends,
signed callback reconciliation, bounded 429 retries, 5xx no-resend, monotonic
delivery, BSUID-only routing, protected storage, expiry, kill switch, body/
receipt bounds, 24-hour window and turn budget. It compares the restored
definition fingerprint and exercises the same publication through USSD.
Existing channel/USSD regressions also exercise actual SIGKILL recovery.

The normal deployment test proves the additive extension preserves baseline
metadata and does not make the native endpoint appear in ordinary startup.
This is not a claim that the new adapter image has been rolled back on GCP.

## 5. Meta dashboard setup after approval

1. Use the authorized HonestyTech Meta app and its WhatsApp test assets.
   Record who owns the app, WABA/Messaging Account and Phone Number ID.
   Verify all IDs in the dashboard and confirm that the token is scoped to
   those assets. A display phone number is not the Phone Number ID.
2. Select a supported Graph version for that actual app/account. Test fixtures
   use a synthetic version/asset combination, not a live-version recommendation.
   Review WABA/Messaging Account/WAAC and BSUID behavior for the selected version.
3. Review only the needed permissions: `whatsapp_business_messaging` for sends;
   `whatsapp_business_management` for subscription/asset administration when
   actually needed. Prefer a scoped, expiring test token; do not grant broad
   business access or use an unreviewed production system-user credential.
4. Add and verify only the consenting authorized test recipient(s) in Meta's
   test-number setup. Configure exactly the same allowlist server-side.
5. After approved deployment and callback exposure, configure:
   `https://<approved-public-origin>/webhooks/meta/whatsapp/<approved-connection-id>`.
   Enter the independent verification token privately. GET must return Meta's
   challenge verbatim with valid public TLS and no Basic-auth challenge.
6. Subscribe the app to `messages` for the authorized WABA/Messaging Account;
   verify the app/account subscription in the dashboard. Do not assume that
   URL verification alone subscribes a WABA or grants messaging permission.
7. With separate real-test approval, send `Bonjour` from the allowlisted
   recipient, then `1`. Expect currency then welcome from the pinned
   publication. Capture only redacted event IDs, statuses and menu assertions;
   no tokens, recipient identifiers, raw webhooks or browser/network traces.
8. Stop after the second reply, disable the connection and record the result.
   Do not send a PIN, enable a business number, schedule alerts or test payments.

Official references, reviewed during preparation:

- [Webhook endpoint verification](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint)
- [Webhook delivery/retries](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview/)
- [Sending messages, recipient forms and callback data](https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages)
- [BSUIDs](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids/)
- [Account model evolution](https://developers.facebook.com/documentation/business-messaging/whatsapp/account-model-evolution/)
- [Future customer-owned onboarding](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/overview/)

## 6. GCP rollout runbook — not executed

### Independent prerequisites

The checkout includes the separately prepared, **still undeployed**
normalization changes. Do not deploy the previously qualified branding image
for this pilot: it predates the native adapter. Do not silently include the
normalization release in a WhatsApp deployment.

First obtain separate branding authorization, execute
`branding-application-release.md`, and accept that release independently.
Only then qualify a new uniquely tagged pilot API image against that baseline.
If branding is not independently approved, this rollout remains blocked;
producing a reviewed isolated pre-normalization patch would be separate work.

Before cloud actions, require approvals for:

- Reviewed additive extension DDL and verified fresh backup/restoration.
- The new API image and restricted entrypoint; no UI/database replacement.
- Exact test assets, consent, expiry, secret custody and egress pins.
- Narrow Nginx callback exposure and redacted logging.
- Explicit activation and scoped live synthetic acceptance.

Reuse the VM, project `servinexa-demo-honestytech`, wrapper, ports, network and
existing PostgreSQL role/database/volume. Preserve shared services and
`signalstudio-app`, existing signing keys, metadata, credential files, TLS and
renewal configuration. Do not run the generic `migrate` action, baseline
provisioner, schema downgrade, `down`, volume removal or Docker pruning.

### Build and stage the separately qualified API release

On the local build machine, after choosing a unique tag:

```sh
: "${PILOT_TAG:?Set a unique qualified pilot API tag}"
docker buildx build --platform linux/amd64 --target api \
  -f Dockerfile.typescript -t "servinexa-demo-api:$PILOT_TAG" --load .
docker image inspect --format '{{.Id}} {{.Os}}/{{.Architecture}}' \
  "servinexa-demo-api:$PILOT_TAG"
docker save "servinexa-demo-api:$PILOT_TAG" | gzip > "api-$PILOT_TAG.tar.gz"
shasum -a 256 "api-$PILOT_TAG.tar.gz"
```

Qualify that exact image with the owned database/native fixture tests and an
image-level old/new startup/rollback exercise before approving transfer.
Stage a checksummed release bundle containing the new wrapper,
`compose.gcp.demo.yml`, `compose.gcp.meta-pilot.yml` and the read-only fingerprint
SQL. Do not include secrets, raw messages, recipient configuration or dumps.
Use approved strict pinned SSH; the earlier temporary key may have expired.
Do not extend access or bypass host-key checking automatically.

On the approved VM, after verified transfer, checksums, image IDs/platform,
capacity, protected-file fingerprints and a successfully restored fresh backup
following the established branding runbook:

```sh
set -euo pipefail
umask 077
: "${PILOT_TAG:?Set the reviewed, transferred pilot API tag}"
: "${CONNECTION:?Set the approved generated connection ID}"
BASELINE_TAG=20261109T064825Z-normalization
BASELINE=/opt/servinexa/releases/$BASELINE_TAG
RELEASE=/opt/servinexa/releases/$PILOT_TAG
ENV_FILE=/opt/servinexa/shared/.env.servinexa-demo
PROJECT=servinexa-demo-honestytech
META_CONFIG=/opt/servinexa/shared/meta-pilot/connection.json
META_SECRETS=/opt/servinexa/shared/meta-pilot/secrets

test "$(hostname)" = airtel-4308
test "$(readlink -f /opt/servinexa/current)" = "$BASELINE"
sudo -n docker image inspect "servinexa-demo-api:$BASELINE_TAG" >/dev/null
sudo -n docker image inspect "servinexa-demo-api:$PILOT_TAG" >/dev/null
test -r "$RELEASE/compose.gcp.meta-pilot.yml"
```

Before these steps, stage only reviewed configuration/authorized test secret
files at the new protected paths above, owned by UID 1000 with the modes
specified earlier. Preserve the existing environment/access files byte-for-byte.
Do not render `docker compose config` or unfiltered `docker inspect` to stdout.

### Explicit additive provisioning and activation

Define an operator-local helper that uses existing credential references, fixed
neutral port/platform variables and the exact existing project:

```sh
pilot_compose() {
  sudo -n env APP_VERSION="$PILOT_TAG" TARGET_PLATFORM=linux/amd64 \
    API_PORT=8120 STUDIO_PORT=3120 OPERATOR_PORT=3122 \
    SERVINEXA_META_CONFIG_HOST="$META_CONFIG" \
    SERVINEXA_META_SECRETS_HOST="$META_SECRETS" \
    SERVINEXA_META_CONNECTION_ID="$CONNECTION" \
    docker compose --project-name "$PROJECT" --env-file "$ENV_FILE" \
    -f "$RELEASE/compose.gcp.demo.yml" \
    -f "$RELEASE/compose.gcp.meta-pilot.yml" "$@"
}
pilot_compose config --quiet
```

Only after **DDL approval**, apply the isolated extension. The CLI verifies
the existing deployment and signing-key metadata first:

```sh
pilot_compose run --rm -T --no-deps --pull never \
  -e SERVINEXA_META_SCHEMA_APPROVED=meta-pilot-additive-v1 \
  api node dist/bootstrap/meta-provision.js schema
pilot_compose run --rm -T --no-deps --pull never \
  -e "SERVINEXA_META_PILOT_APPROVED=$CONNECTION" \
  api node dist/bootstrap/meta-provision.js install
```

Installation leaves the DB connection disabled. Only after **activation
approval**, enable the reviewed test connection:

```sh
pilot_compose run --rm -T --no-deps --pull never \
  -e "SERVINEXA_META_PILOT_APPROVED=activate:$CONNECTION" \
  api node dist/bootstrap/meta-provision.js activate
```

Start the retained API image through the existing guarded wrapper, first as
a dry run. The new options opt into the pilot overlay only for API-only,
retained-image private rollouts and do not activate any database record:

```sh
sudo -n bash "$RELEASE/scripts/deploy-gcp.sh" deploy \
  --environment development --env-file "$ENV_FILE" --version "$PILOT_TAG" \
  --stack servinexa-demo --nginx --services api --no-build \
  --confirm-demo "$PROJECT" --meta-config "$META_CONFIG" \
  --meta-secrets "$META_SECRETS" --confirm-meta "$CONNECTION" --dry-run
```

After review, repeat exactly without `--dry-run`. It runs
`up -d --no-deps --no-build --pull never api`; database, Studio, operator,
shared services and migrations are not selected.

### Narrow HTTPS callback exposure

After separate Nginx approval, back up the existing server configuration and
add **only** this exact location inside its existing TLS server:

```nginx
location = /webhooks/meta/whatsapp/honestytech-test {
    auth_basic off;
    access_log off;
    error_log /dev/null crit;
    client_max_body_size 256k;
    limit_req zone=servinexa_demo_api burst=20 nodelay;
    proxy_pass http://127.0.0.1:8120;
    proxy_read_timeout 15s;
    add_header Cache-Control no-store always;
}
```

Retain all existing UI/API authentication, certificates, renewal and other
locations. Do not use a broad `/webhooks/` Basic-auth exemption, log query
strings or enable HTTP-client/debug instrumentation. Run `sudo -n nginx -t`
before the explicitly approved reload. Review inherited error logging and
external tracing as well: GET verification includes a secret in the query.

Verify readiness, exact image/project/volume/network identities, shared
service health, resource/connection usage, existing HTTPS/UI access and
USSD operation. Configure Meta only after those checks. Fresh channel tests
write state and require scoped acceptance approval. Compare baseline records
and protected files; expected additive Meta/Runtime records must not be
misreported as an unchanged whole-database fingerprint.

Do not promote the current-release symlink until acceptance. Preserve both
images/releases, the verified backup and signing keys. Record the selected
pilot overlay/config references because the wrapper does not retain those
operator-local arguments automatically.

## 7. Stop and rollback

First disable new sends using the retained pilot CLI:

```sh
pilot_compose run --rm -T --no-deps --pull never \
  -e "SERVINEXA_META_PILOT_APPROVED=disable:$CONNECTION" \
  api node dist/bootstrap/meta-provision.js disable
```

This prevents new dispatch checks from succeeding; an already in-flight request
cannot be recalled. Keep its outcome unknown until signed evidence resolves it.
Do not clear inbox/outbox, replay messages or copy unknown work into another
connection. Disable the Meta subscription/test sending through the approved
operator process and restore only the added Nginx location from its backup;
test syntax before the approved reload.

Roll back **only the API**, without the pilot flags/overlay:

```sh
sudo -n bash "$BASELINE/scripts/deploy-gcp.sh" rollback \
  --environment development --env-file "$ENV_FILE" \
  --version "$BASELINE_TAG" --stack servinexa-demo --nginx \
  --services api --no-build --confirm-demo "$PROJECT"
```

The original API command has no native worker/endpoint. Leave the additive
tables, existing canonical records and new binding intact and disabled.
No down migration or live restore is required for application rollback.
Meta may retry callback delivery for up to seven days; coordinate subscription
changes rather than acknowledging and discarding unpersisted events.
If a symlink was promoted, return it atomically to the accepted baseline,
using the established release procedure. Never restore an old dump over
accepted conversation writes as part of routine rollback.

## 8. Remaining security and activation blockers

No authorized Meta asset IDs, token/App Secret, verified recipient consent or
reviewed supported Graph configuration were supplied. Public webhook routing,
actual Meta delivery and a new adapter image have not been qualified. Live
extension provisioning, resource capacity, fresh backup recovery, deployment,
Nginx and activation each still need approval.

The existing private-demo bearer authentication still lacks production customer
authorization, server-side session expiry/revocation and authoritative logout.
It is not used to authorize native Meta ingress or administer its connections,
but the private UI/control plane is still a restricted demonstration perimeter,
not a production customer account system. Restrict its operator access and do
not introduce real business capabilities or a live business number.

Before expansion, review opt-in/opt-out, recipient identity, account ownership,
templates, service windows, message costs, data retention/export/deletion,
credential lifecycle, telemetry redaction, production authentication and
operational reconciliation. Do not mistake product naming or a successful
synthetic conversation for production readiness.
