# OS deployment

## Restricted PostgreSQL inspection (installed separately)

The approved server has **pgweb v0.17.0**, not phpMyAdmin (which is for MySQL).
It is a separate inspection service, not an application release or email-auth
activation. No existing application/database container was restarted, no public
ingress was added, and PostgreSQL still has no published host port.

The `servinexa-db-inspector` container reuses the already-installed PostgreSQL
image by immutable image ID solely to run the mounted standalone pgweb binary;
it does not run another database or download another image. The binary SHA256 is
`53805efa3e14cd725c64cdf284109782b039873d92f957dd2fbaa9cc031b9fb9`.
The verified upstream release archive SHA256 is
`042b70755a0ad0443ff91fe1116b89472da3b841122064942d8024297d4af9ad`.

Access is **owner-only, through SSH**:

```sh
ssh -F <approved-ssh-config> -N -o ClearAllForwardings=no \
  -o ExitOnForwardFailure=yes \
  -L 127.0.0.1:8088:127.0.0.1:8088 servinexa-approved
```

Open `http://127.0.0.1:8088`. Read the independent HTTP login privately from
`/opt/servinexa/shared/db-inspector/access.txt` through the approved SSH connection.
That file and the service configuration are mode 0600 in an owner-only directory.
Never paste passwords, database rows or exports into issues, UAT evidence or chat.
Close the tunnel when finished. Do not publish this UI through Nginx or expose
the database port to make access easier.

Host port 8088 binds **127.0.0.1 only**. The service joins the existing database
network for stable `database` DNS and the ingress bridge for loopback port routing;
the database itself remains internal-only. HTTP Basic authentication is mandatory.
The locked connection cannot switch databases or accept another connection.
The independent `servinexa_inspector` role has CONNECT, public-schema USAGE and
SELECT on existing tables, plus SELECT defaults for future tables owned by
`servinexa_demo`; it has no application-table write or elevated role privileges.
Both pgweb and the role default to read-only transactions. Queries time out after
15 seconds, idle transactions after 30 seconds, and the role has a three-connection
limit.

The viewer runs as UID/GID 65534, with a read-only filesystem, dropped capabilities,
no-new-privileges, bounded logs, 128 MiB memory, half a CPU and 64 PIDs.
Query/bookmark files use volatile `/tmp`, not persistent host storage.
`unless-stopped` restarts it across daemon/host restarts; connection retries tolerate
database startup. Use `docker stop/start/restart servinexa-db-inspector` through
approved SSH to manage only this service. Do not prune shared images, caches or
backups; retain the deployment's mandatory 8 GiB available-disk floor.

Installation checks confirmed authenticated UI/schema access, anonymous HTTP 401,
the correct read-only database identity, rejection of a no-op write probe, the
loopback-only listener and preservation of the disk floor. These checks are not
permission to inspect or export real customer records for UAT.

## Controls and activation boundaries

The optional controls below remain disabled in the accepted installation.
The latest website and Studio release preserves the approved Sandbox usage,
HTTP-test schemas and Runtime indexes. It activates no additional schema,
protected configuration, listener or provider.

### Browser login restoration (deployed)

For configured HTTPS Google/customer-email sessions, auth/config advertises
`session_restore:true`. A successful same-origin browser login sets a portal-specific
`__Host-servinexa-customer-session` or `__Host-servinexa-operator-session` cookie:
Secure, HttpOnly, SameSite=Strict, Path=/, no Domain, and the original session expiry.
Customer email does not authorize Operator access.

On refresh, `POST /control/api/auth/session` with `{portal:"customer"|"operator"}`
requires the exact configured portal Origin and same-origin Fetch Metadata.
It rechecks the existing durable session, expiry, revocation and live membership,
then returns the bearer to browser memory. It does not extend expiry or issue a
replacement cookie. Protected APIs still require an Authorization bearer; cookies
alone never authorize them. No bearer is stored in localStorage/sessionStorage.

Expired/revoked/invalid sessions clear only that portal's cookie and require login.
Temporary infrastructure failures do not erase a potentially valid cookie.
Explicit portal logout revokes its saved session and clears its cookie; refreshing
after logout does not restore access. Existing fixture-only and legacy sign-in
paths remain unchanged. This behavior is included in accepted release
`20261113T174820Z-managed-gateway`. Exact-image desktop/mobile checks verified
secure-cookie restoration without JavaScript credential persistence; live
acceptance verified the advertised restore capability and rejection of anonymous
and cross-site restore requests. No real Google account was authenticated.

### Optional customer email-code sign-in (not activated)

Google remains the production authentication mode and the **only Operator
sign-in method**. The optional email method is customer-only, disabled by
default, and does not replace Google identity or grant invitations by email.
Existing Google customers must explicitly link email while signed in; merely
matching a Google-bound member's email never links that account. Customers
governed by a managed Workspace domain policy cannot use this method to bypass
their Google SSO requirement.
Configured Google Operator domains are reserved from **all** customer email-code
signup, login, linking and session validation, including addresses with no member
record yet. Google configuration contains subjects/domains, not individual
Operator email addresses, so this is deliberately conservative: non-Operator
customers sharing a reserved domain must also continue using Google. Existing
bindings or pending proofs cannot bypass a newly reserved Operator domain.

Activation requires **both** `SERVINEXA_EMAIL_AUTH=email_code` and an absolute
`SERVINEXA_EMAIL_AUTH_CONFIG` container filepath. Its JSON has exactly:
`apiKey` (Resend API key), `from` (verified sender email address, not a display
name), `codePepper` (independently generated 32–64 random bytes encoded as
lowercase hex), and `sessionSeconds` (integer, 300–86400). Never reuse signing
keys for the pepper. The file must be a nonsymlink regular file, owned by the
API UID, mode 0600 or 0400, and at most 8 KiB. Invalid selection, permissions,
or configuration fails startup closed. No secret is returned by auth/config.
The production Compose overlay forwards only the optional selector/path; it
does not mount or create a protected file. An operator must separately review
a file-only read-only bind mount, with `bind.create_host_path: false`, from
their approved protected host file to that exact container path. Do not mount
a secret directory, add provider credentials to source, or activate production
using example values.

Email uses a separate additive schema in
`apps/api/migrations/email-auth/0001_email_codes.sql`; existing Google migration
bytes/digests are unchanged. After reviewing the exact release and target,
explicit provisioning uses `pnpm --filter @servinexa/api migrate:email-auth`
(or `node dist/bootstrap/provision-email-auth.js` inside the API image), with
`SERVINEXA_EMAIL_AUTH_SCHEMA_APPROVED` equal to the retained `DEPLOY_ID`. The
entrypoint verifies the dedicated database/role and existing deployment/Google
schema before provisioning. Enabled startup and `/ready` verify the independent
email-schema digest; neither performs DDL. Disabled startup does not require
this schema. Provisioning is not activation or permission to send real mail.

Public customer routes:

- `GET /control/api/auth/config` adds
  `email_code: {configured:true, code_length:8}` only when configured.
  The Operator config never advertises email sign-in.
- `POST /control/api/auth/email/start` accepts exactly
  `{email,intent:"login"|"signup",language:"en"|"fr"}` and returns 202
  `{challenge_id,expires_in:600,retry_after:60}` without disclosing eligibility.
- `POST /control/api/auth/email/verify` accepts exactly `{challenge_id,code}`;
  code is an eight-digit **string**, including leading zeros. Successful
  login/signup returns `{token}`.
- Authenticated `POST /control/api/auth/email/link/start` accepts exactly
  `{email,language}`; `POST /control/api/auth/email/link/verify` accepts
  `{challenge_id,code}` and returns `{linked:true}`, not another account.
  Both require a live customer session, the current stored email, and the same
  member. They preserve that member's existing identity and tenant role.

Email-only signup creates a separate, deliberate `servinexa.email|<member-id>`
identity and isolated workspace only when `SERVINEXA_STUDIO_SIGNUP=isolated`.
Login otherwise requires a previously verified email binding. New email
sessions use opaque `svx_email_session_` tokens; keep them only in browser
memory, authorize through the existing `/control/api/platform/me` customer
flow, and sign out using the same `/control/api/auth/logout`. Sessions
revalidate membership, current role/email/identity, domain policy, expiry and
revocation. They never authorize Operator access.

Codes are generated with Node CSPRNG, HMAC-protected with the dedicated pepper
at rest, compared in constant time, valid for ten minutes and atomically
single-use. Five guesses exhaust a challenge; resend is at least 60 seconds
and invalidates the previous challenge. Durable budgets are five starts and
20 verification attempts per email, and 20 starts and 100 attempts per socket
IP, per idle-hour bucket (successful budget use extends its expiry by one
hour). Unknown challenges still consume the socket-IP attempt budget. Only
the socket address is used, never forwarded headers. Behind the existing
proxy, IP budgets are shared; retain separate reviewed ingress limits.
Rate keys use HMACs rather than plaintext email/IP addresses. Every
start/redemption transaction cleans expired state; total challenges, rate
records and sessions are capped at 1,000, 10,000 and 10,000 respectively, so
public inputs cannot create an unbounded pending/rate/session table.

The only delivery adapter calls fixed `https://api.resend.com/emails` with
plain EN/FR text, a five-second timeout, no redirects and no automatic retries.
It sends only for eligible account/intent combinations. Rejection/timeouts
invalidate the challenge and return generic 503, never a false "sent" success.
Delivery is synchronous: eligible starts can take longer than ineligible
starts, and provider failures are observable. Generic response bodies **do
not guarantee uniform timing or perfect account-enumeration resistance**;
that would require separately designed bounded asynchronous delivery.
No raw code, API key, pepper or provider response is logged/exposed by public
configuration or fixture endpoints. Tests use an injected fake delivery and
owned disposable PostgreSQL; no provider credentials or real emails are used.

Production remains blocked on operator-supplied protected Resend configuration,
sender/domain verification, a reviewed read-only mount, explicit additive schema
approval and normal deployment authorization. None is created or activated by
these source changes.

### Optional bounded HTTP admission and private-state maintenance

`SERVINEXA_HTTP_ADMISSION=bounded` enables per-instance handler concurrency and
fixed-minute request budgets before request-body parsing. Defaults are 64 active
handlers, 6,000 requests/minute, 600 requests/minute per socket IP, and at most
4,096 tracked IPs. The corresponding `SERVINEXA_HTTP_CONCURRENT`,
`SERVINEXA_HTTP_REQUESTS_PER_MINUTE`, `SERVINEXA_HTTP_IP_REQUESTS_PER_MINUTE`, and
`SERVINEXA_HTTP_TRACKED_IPS` variables accept bounded positive integers.
Concurrency exhaustion returns 503; rate/capacity exhaustion returns 429;
both include `Retry-After`. The cheap static `GET /health` remains available.
This gate is disabled by default and has not been enabled on the live service.

Forwarded headers never select admission identity. Behind a reverse proxy,
socket-IP budgets are shared by that proxy's clients; size that budget for the
proxy, and separately configure authenticated edge/client limits. These are
process-local controls, not distributed tenant quotas, enterprise capacity
certification, MFA enforcement, or a replacement for ingress protection.
Existing durable Sandbox quotas remain separate.

When customer phone verification is enabled, private connection-test records
are eligible for deletion one day after their verification expiry, and expired
rate buckets after two days. Startup and nonoverlapping minute maintenance
passes delete at most 1,000 rows per table, using expiry indexes and
`SKIP LOCKED`; a backlog can therefore require multiple passes. Credentials
and active verifications are not deleted by this maintenance. The optional
phone-verification schema includes the expiry indexes and still needs its own
explicit provisioning approval. Shutdown drains an active maintenance pass;
failure logs contain only the generic retention event, never private state.

### Protected commercial policy and optional hybrid delivery

`SERVINEXA_COMMERCIAL_POLICY_FILE` selects an optional canonical, owner-only
regular JSON file. Use an explicitly reviewed Compose overlay to bind only that
file read-only at the configured absolute container path. Do not mount the shared
secret directory or populate approval references from examples. Invoice and
commercial qualification policies feed the actual billing/onboarding constructors;
absent approval cannot authorize legal invoices or new active commercial grants.

`SERVINEXA_HYBRID=delivery` additionally requires
`SERVINEXA_HYBRID_APPROVED` to equal the retained `DEPLOY_ID`, approved commercial
configuration, pinned signing keys, TLS files and a persistent state directory.
The base Compose file forwards optional settings but mounts no hybrid files and
publishes no hybrid port. Default host is container loopback and default port
8443; a reviewed overlay must deliberately select the listener and exposure.
Use individual read-only key/certificate mounts and a dedicated writable state
mount. Private files must be owned by the API UID with mode 0600; the state
directory requires 0700. Never reuse that single-host store among replica writers.
Retained signing-key arrays contain at most four `{path,keyId}` entries per role;
IDs pin SHA-256 SPKI DER. Preserve state, locks and recovery markers across releases.

The base Compose file also forwards disabled-default hybrid telemetry, settlement
and online WebChat settings. Enabling `SERVINEXA_HYBRID_USAGE=nonbillable-telemetry`,
`SERVINEXA_HYBRID_SETTLEMENT=managed-web-chat` or
`SERVINEXA_HYBRID_WEB_CHAT=twilio-verify-broker` requires its matching
`_APPROVED` value to equal `DEPLOY_ID`, its protected `_CONFIG_FILE` mount and
separately approved optional schema provisioning. Business publication additionally
requires explicit overlay entries for `SERVINEXA_HYBRID_BUSINESS_CONFIG_FILE`
and `SERVINEXA_HYBRID_BUSINESS_APPROVED`; omit the configuration variable when
unused rather than forwarding an empty path. Online customer-Runtime HTTP also
requires actual managed conversation billing and customer-owned Verify. These
switches neither perform startup DDL nor activate publications or provider assets.
Use the placement guide for exact provisioning and lifecycle migration steps.

Optional [offline conversation reservations](hybrid-offline-allowances.md)
require their own protected configuration, deployment/schema approvals and
explicit overlay mounts/environment entries; they do not enable offline HTTP.
The [public customer Runtime gateway and private-network policy](customer-runtime-gateway.md)
run on the customer host, not as an implicitly exposed managed API route.
[Evidence reconciliation/retention](runtime-reconciliation-retention.md) requires
independent root approvals, approved market/hold policies and explicit maintenance.
No new optional schema is provisioned at startup.

Production constructs the optional delivery service after configuration validation,
starts it only after schema and retention startup checks, and closes it before
shutdown. Disabled remains the default. Signed renewal/rotation, offline leases,
recovery and sync are source-qualified controls, not customer-network acceptance
or an authorization to distribute real keys. See the
[Runtime placement guide](environments-and-runtime-placement.md).

### Explicit permanent application offboarding

An authenticated current Developer can use Application Settings to permanently
offboard an owned app by retyping its exact name, providing a non-secret reason
and explicitly consenting to stored-credential deletion. The API first archives
and unpublishes the app with a permanent marker, then deletes only its scoped
provider, Twilio/private-test and Sandbox HTTP credential copies. A failed
credential transaction leaves the app archived and returns
`APPLICATION_OFFBOARDING_PENDING`; retry the same explicit action after resolving
the storage failure. Completed retries do not duplicate audit events.

Permanent offboarding blocks edits, publication and managed serving, including
existing conversations. Read-only publication/history access remains available.
Bounded terminal metadata can exceed a full Sandbox metadata allowance so exit
is possible; it is still accounted, and archived apps do not refund app quotas.
Versions, audit, billing, quotas and invocation/reconciliation evidence are retained.
This is not a legal erasure procedure or a blanket journal-retention policy.
External provider accounts/tokens must be revoked with their owners; stored-copy
deletion cannot recall dispatched or uncertain requests. An offline Runtime also
requires separately issued signed revocation and cannot observe it while offline.
No new table is required for the marker; optional credential tables are touched
only when actually present. A deployment still needs normal release approval.

## Accepted installation

The actual installation is **Debian 12 / Linux AMD64** on GCP VM `airtel-4308`,
project `airtel-vas`, zone `africa-south1-b`. It is not the proposed Cloud Run
architecture and is not a Git checkout.

**Accepted release:** `20261113T174820Z-managed-gateway` (2026-11-13 UTC),
from qualified application source `76927c3842af8fc85f59eac436516367b24bf3ae`.
All three CI gates passed in run `43471376794` against that exact commit.
API, Studio and Operator were all rebuilt for Linux AMD64 from a pristine
committed-source archive. Exact-image secure-session reload, existing authoring
workflows and desktop/mobile public pages passed before acceptance. A fresh
protected backup was restored in an isolated container; its inspector ACLs used
an isolated non-login role placeholder, without copying inspector credentials
or changing the production role. Existing schemas, keys and records were verified.
The prior `20261112T231500Z-public-studio-website` release and images are retained
for rollback. Unused Docker build cache was cleared by the operator; retained
images, database volumes, releases and backups were not pruned. After acceptance,
available disk was 13,463,056 KiB, above the required 8 GiB reserve.

Browser-session restoration is now deployed. The managed HTTPS/XML-RPC gateway
routing foundation is included in the API image, but native USSD and provider
activation remain disabled; no operator, shortcode or live route was activated.

The public website now has dedicated use-cases, platform, channels, pricing,
FAQ and credits pages. `/docs/menu-studio` provides a 13-chapter English/French
guide with four genuine synthetic-data screenshots, copyable code, a downloadable
OpenAPI example, shared site navigation and scroll-linked chapter highlighting.
The Channels page distinguishes six current rollout entries from 15 future
integrations: Telegram is planned; the other new entries are candidates, not
activated services or guaranteed delivery dates. Brand-icon attribution lives
on the discreet credits page.

Existing Studio nodes can change type through an explicit confirmation.
Identity, canvas position and incoming connections are preserved; incompatible
settings are replaced for review before Apply. Canvas Undo/Redo restores the
conversion, and saved converted drafts were verified against the exact image.
Shared Goodbye and API-capability guards remain enforced.

The earlier usage-availability fix remains: the application usage route stays
registered when USSD is disabled. Authorized
readers receive HTTP 200 with `{ "configured": false }`, not invented zero counters;
the Overview retains the published version and labels USSD as not configured.
Configured USSD counters remain unchanged. Exact-image desktop/mobile checks
covered the unavailable state; authorization checks retain HTTP 401 without a
session and HTTP 404 for another tenant's or a missing application.
The live usage URL now enforces authentication rather than returning route-not-found.
Node-type icons now precede canvas step names, replacing the grip and duplicate
type badge. The workspace header groups application identity, environment and
draft status separately from session, role and language controls.
Fit View and Focus selected routes expose their actual active state; route focus
follows selection, while manual framing survives step editing.
Exact-image desktop/mobile qualification covered these changes alongside
readable starter names, numeric menu ordering, session-expiry working-copy
recovery, saved drafts, publication and all 12 English/French customer templates.
Subscriptions now use one editable item list, not Offer/Bundle/Service categories.
The revised starters add straightforward review/edit paths and keep unconnected
outcomes honest without repeating technical setup instructions throughout.
Sandbox workspace labels no longer imply that real API testing is unavailable.
The separate use-cases page presents six starter journeys. Real Studio captures
use only synthetic demonstration data, not customer workspaces or live results.

Self-service Sandbox API testing is enabled through `bounded_public_https`.
The earlier `20261112T185000Z-customer-templates` release forwarded its three
explicit environment settings and provisioned an independent protected key
and `sandbox/0002_http_tests.sql`. This release preserves that composition
and all protected configuration and keys byte-for-byte, with no provisioning.
Existing schemas and key identities were verified against an isolated restoration
of a fresh protected production backup. Actual pinned public HTTPS execution and
a two-action output-dependent workflow were qualified against Servinexa's public
metadata endpoint, not a customer's provider. Each real action still requires
explicit consent; the ordinary phone simulator remains simulation-only.

Existing business records, database container/volume, deployment identity,
existing keys and configuration values, ingress and unrelated services were
preserved. The prior `20261112T231500Z-public-studio-website` release and its loaded
images remain available for application rollback using the unchanged protected
environment. Release checks allow only the normal Sandbox minute-window timestamp
to advance; all usage totals, request counts and other business records remain
unchanged. Do not restore a pre-Sandbox-HTTP environment or an older database
over current customer configuration or records. Existing customer apps and drafts
are not rewritten; the revised catalogue applies to newly created template copies.

All three applications and the retained database are healthy. Actual public
desktop/mobile English/French checks passed for all eight public pages, guide
images, copyable examples, contract download, chapter highlighting and accessibility;
the Google sign-in boundary remains available and
the accepted signup and Google/PKCE configuration is unchanged.
Unauthenticated private APIs remain rejected. No real
Google account was authenticated during acceptance. Optional commercial,
phone-verification, provider and hybrid features remain disabled; deploying
their source does not activate them or provision their optional schemas.
Production serving remains `web_chat_capability_free`.

### Retained homepage release history

The preceding `20261111T005638Z-public-homepage` release established the current
public homepage and branding.
The public homepage opens directly at `/`, with separate `/login`, `/signup`
and `/studio` routes and no HTTP Basic dialog. This scoped release preserves
the accepted private Studio behavior; only its decorative brand glyphs changed.
API and Operator binaries are unchanged
from `20261110T233448Z-public-homepage`; the existing `signup_enabled` metadata
continues to expose the isolated-registration policy. No database migration
or broader enterprise feature rollout was performed.

That homepage release added the original routed-S logo, favicon/app icon, reusable
light/dark SVG wordmarks, Servinexa Indigo palette, system-native typography
hierarchy and consistent icons. Its responsive English/French light/dark layouts
preserve the existing homepage features and availability disclosures.
The historical `20261110T233448Z-public-homepage` and
`20261111T005638Z-public-homepage` image archives are retained locally.
Their unused Studio image tags and duplicate remote transport archives were
retired to preserve the deployment disk floor; neither the active nor immediate
rollback images were removed.

That homepage release used illustrative service journeys, an actual local mock
workflow capture, an illustrative conversation and a separate Production-planning
path. The preceding starter-catalogue release replaced the conversation with a
genuine template-picker capture and refreshed the Job alerts canvas. Both contain synthetic
demonstration data, are explicitly labeled in both languages and show no real
payment or provider execution.

The Channels & Providers page distinguishes approved managed Web Chat
from USSD and WhatsApp routes that are not yet qualified for managed Production.
Mobile operators, USSD gateways and Meta/WhatsApp Business providers describe
connection routes, not activated integrations or partnership endorsements.
Provider accounts, approvals, numbers/shortcodes and separate fees remain explicit.

## Linux services and routing

```mermaid
flowchart TB
    browser["Customer / operator browser"]
    google["Google sign-in"]
    subgraph vm["airtel-4308: Debian 12 / AMD64"]
        nginx["nginx.service<br/>TLS :443 / HTTP :80<br/>Public UI / Google-protected actions"]
        certbot["certbot.timer<br/>Retained certificate and webroot"]
        subgraph docker["docker.service + containerd.service"]
            subgraph project["Compose: servinexa-honestytech"]
                studio["studio<br/>Next.js :3000 / node"]
                operator["operator<br/>Next.js :3002 / node"]
                api["api<br/>Fastify :8080 / node<br/>Google sessions + tenant permissions"]
                database[("database<br/>PostgreSQL 16 :5432 / 70:70")]
            end
        end
        volume[("Existing external volume<br/>servinexa-demo-honestytech_demo-postgres")]
        shared["Unrelated services: preserve<br/>Host PostgreSQL 15 / Java :8081, :8083<br/>signalstudio-app network"]
    end
    browser -->|"HTTPS"| nginx
    browser -.->|"Sign-in redirect"| google
    api -->|"HTTPS verification"| google
    nginx -->|"Public website + guide<br/>/login, /signup<br/>/studio, /portal<br/>127.0.0.1:3120"| studio
    nginx -->|"/admin<br/>127.0.0.1:3122"| operator
    nginx -->|"Scoped control API<br/>127.0.0.1:8120"| api
    api -->|"Internal database network"| database
    database -->|"/var/lib/postgresql/data"| volume
    certbot -.->|"Scoped reload"| nginx
```

Four containers are named `servinexa-honestytech-{api,studio,operator,database}-1`.
Images are `servinexa-{api,studio,operator}:TAG` and `postgres:16-alpine`.
There are no separate Servinexa systemd application units; Docker uses
`unless-stopped`. Application filesystems are read-only with temporary `/tmp`.

All three published ports bind to **127.0.0.1**. PostgreSQL has no host port.
The API and database share the internal `servinexa-honestytech_database`
network; the three applications share `servinexa-honestytech_ingress`.
The dedicated database is not the unrelated host PostgreSQL 15 cluster.

HTTP redirects to HTTPS; HTTPS `/` serves the homepage without redirecting
to `/studio`. Nginx forwards
`/servinexa-api/control/api/` and `/admin/servinexa-api/control/api/` to
`/control/api/` on the API. These scoped API routes enforce application
authentication; public UI access does not grant access to private APIs.

### Public homepage and access

The installed Servinexa site matches the reviewed
[public ingress template](../ops/nginx.servinexa.conf): Basic authentication
is disabled only on this origin and `/` proxies to the public homepage.
`/login` and `/signup` are public entry points. Google authentication,
workspace isolation and the separate operator domain/subject allowlist
continue to protect application actions.

The rollout preserved the certificate, ACME webroot, protected credentials,
ports, database, unrelated virtual hosts and shared services. A fresh protected
database dump was restored in an isolated, network-disabled temporary container
before deployment. The actual Nginx configuration was backed up and validated
before reload; recovery credentials were retained and IAM was not changed.

Public browser acceptance covered the homepage, phone demo and Google
login/signup handoff on desktop and mobile. No real Google account was
authenticated. Future public rollouts must include `--public-homepage`, which runs
[`check-public-origin.sh`](../scripts/check-public-origin.sh) before declaring
acceptance. This requires HTTP 200 on the homepage/login/signup/Studio/Admin UI,
no Basic challenge, the actual homepage at `/`, and unauthenticated private
APIs rejected with 401/403. It does not sign in as a real Google user.

The application deployer intentionally does not rewrite Nginx automatically.
Removing the Basic perimeter was an explicitly requested, separately reviewed
ingress change, not a bypass of application authentication.

## Files and compatibility exceptions

```text
/opt/servinexa/
  current -> releases/<accepted-tag>
  releases/<tag>/
    compose.gcp.servinexa.yml
    scripts/deploy-production.sh
    release-manifest.json
    qualification.json
    deployment-acceptance.json
    public-acceptance.json
  shared/
    .env.servinexa             # owner-only production configuration
    google-auth.json          # protected; read-only API bind mount
    access.json               # protected perimeter/recovery credentials
    servinexa-pre-<tag>.dump
    servinexa-pre-<tag>.dump.sha256

/etc/nginx/sites-available/servinexa
/etc/nginx/sites-enabled/servinexa
/etc/nginx/servinexa.htpasswd
/etc/letsencrypt/live/servinexa.honestytech.cd/
/etc/letsencrypt/renewal-hooks/deploy/servinexa-nginx
```

Application code/dependencies are inside the retained images under `/app`.
The installed composition is
`/opt/servinexa/current/compose.gcp.servinexa.yml`, retained except for forwarding
the three explicit Sandbox HTTP settings. The repository
[composition](../compose.gcp.servinexa.yml) also contains source-stage options;
their presence does not mean they are enabled live. The protected configuration
shape is [`.env.servinexa.example`](../.env.servinexa.example).
Do not copy example placeholders over the installed configuration.

The current release manifest, `source-snapshot.tar.gz`, `qualification.json` and
`deployment-acceptance.json` retain the pristine `76927c3` build context, actual
image qualification and rollout evidence. `public-acceptance.json` records the
live browser checks. Historical homepage manifests retain their original
narrow build contexts. New billing, phone, provider and hybrid source is shipped
but its optional activation gates remain disabled.

The **database and role `servinexa_demo`, existing volume, immutable deployment
ID and signing-key bytes remain unchanged**. Their names are persistent
compatibility identities, not runtime mode. The old protected configuration,
image tags and release directories are retained for recovery, not active use.
The ACME webroot `/var/lib/servinexa-demo-acme` also stays unchanged for renewal.
See [retirement gates](legacy-retirement.md) before changing any of these.

Never print environment files, container environments, credentials, signing
keys or dumps into logs/GitHub. Never edit PostgreSQL volume files directly.

## Production scope

Readiness reports `mode: production`, `production_enabled: true` and
`production_scope: web_chat_capability_free`. Google authentication and isolated
signup are enabled; operator access requires the approved subject and domain.
Static development tokens and direct JWTs are rejected.

Private documents, anonymous website chat and external channel providers remain disabled.
The latest rollout preserves the approved Sandbox HTTP and usage schemas and
Runtime indexes without provisioning. No billing, phone, provider or hybrid schema
was activated. It performed no tenant activation or customer publication.
The homepage phone remains a local demonstration,
not provider traffic.
Public browser acceptance verifies the Google/PKCE
handoff before real authentication, not a successful real Google account login.

## Release and rollback

Pushing `main` **does not deploy the VM**.

Transfer and qualification work folders are
`/home/contact/servinexa/stage-<release-id>/`. They retain the application bundle,
deployment scripts, release manifest/checksums and qualification/acceptance logs.
The parent directory is owner-only and also holds the Servinexa SSH setup helper.
Older evidence/scripts may record their original absolute staging paths; preserve
that historical evidence and review paths before reusing an archived script.
Prepared release trees live in `/opt/servinexa/releases/<release-id>/`.
After acceptance, `/opt/servinexa/current` points to the accepted release tree.
Persistent protected configuration and shared files stay in
`/opt/servinexa/shared/`, outside these release folders. Retained older releases
are rollback assets, not disposable staging directories.

1. Verify the approved host/project, current release, architecture and capacity.
2. Qualify actual Linux AMD64 images against an isolated restored database,
   including existing/new menus on desktop/mobile. Package retained image tags,
   manifests and checksums without credentials.
3. Before mutation, create a fresh protected dump and prove it restores in an
   isolated owned container. Record existing-row, metadata/key and shared-service
   preservation evidence.
4. Verify the staged package/images and run the production deployer's dry-run.
   The existing database must already be healthy on its approved external volume.
5. Deploy only the three applications, require internal/public acceptance, then
   atomically promote `current` and retain the acceptance record.

```bash
bash /opt/servinexa/current/scripts/deploy-production.sh deploy \
  --env-file /opt/servinexa/shared/.env.servinexa \
  --version <qualified-tag> --dry-run
```

Actual deploy/rollback also requires `--confirm-project servinexa-honestytech`
and `--backup-confirmed`; the latter is an attestation, not a backup operation.
Use approved Docker privileges on the VM. The deployer does not migrate,
provision storage, build images, change Nginx or automatically roll back.

The accepted release enforces persistent Sandbox quotas and has the approved
additive Sandbox extension and Runtime indexes installed. New installations
require these extensions before application rollout. Qualify them against an
isolated restored database first. After separate migration approval, run the
qualified API image's `dist/bootstrap/provision-sandbox.js` with
`SERVINEXA_SANDBOX_SCHEMA_APPROVED` equal to the existing deployment ID.
The provisioner verifies database/deployment/key identity and existing schema;
startup and the deployer only verify, never migrate. Runtime indexes use
`dist/bootstrap/provision-runtime-indexes.js` with
`SERVINEXA_RUNTIME_INDEX_SCHEMA_APPROVED` equal to the retained deployment ID.

Invoice-first billing is disabled by default. Enabling
`SERVINEXA_BILLING=invoice_first` additionally requires separately approved
`dist/bootstrap/provision-billing.js` provisioning with
`SERVINEXA_BILLING_SCHEMA_APPROVED` equal to the same deployment ID.
`SERVINEXA_BILLING_ADMISSION=enforced` is a distinct commercial gate, not payment
collection or automatic metering. Retained older images without these configured
extensions keep their original preflight checks for application rollback.

Customer-owned Twilio Verify is opt-in with
`SERVINEXA_PHONE_VERIFICATION=twilio_verify`. Before enabling it, separately
approve and qualify `dist/bootstrap/provision-phone-verification.js`, setting
`SERVINEXA_PHONE_VERIFICATION_SCHEMA_APPROVED` to the retained deployment ID.
This provisions encrypted per-application credentials, durable rate counters and
short-lived encrypted connection-test state;
startup only verifies the schema/key fingerprint. No credentials belong in
deployment files. Customers configure their Account SID, Verify Service SID and
write-only Auth Token in **Applications & Actions → Phone verification · Twilio**.
Twilio fees are charged to the customer's account.

After saving an enabled configuration, an administrator can use **Test a real
SMS** in the same panel. Explicit recipient authorization and acceptance of Twilio
charges are required. The masked code is checked against Twilio; successful tests
never submit a customer-service request or authenticate a channel conversation.
Test IDs deduplicate sends, are private to the initiating administrator, and share
the app/phone limits with channel verification. Encrypted test records are bounded
to 100 per app and purged on subsequent tests after expiry plus one day.

Phone verification is an implicit channel step after submission confirmation
and immediately before an API action executes; it does not replace Google
Studio/operator authentication or require authors to add a canvas node.
Only trusted telecom-authenticated USSD and verified phone-based WhatsApp
identities are exempt. Other live channel API actions fail closed when
verification is unavailable or unconfigured. Proofs are bound to the tenant,
app, binding, conversation, exact invocation and credential revision; they expire
after five minutes and do not authorize a subsequent request. SMS sends/checks
have persistent per-app/per-phone limits, five guesses per challenge and a
60-second resend cooldown. OTP values are never written to execution state.
Mock channel previews, when this feature is composed, use the displayed
synthetic code `123456` and never contact Twilio. A mock proof cannot authorize
a live request. Existing managed Production capability-free restrictions remain
unchanged; this integration does not activate external customer-service APIs,
USSD, WhatsApp or anonymous website chat. This extension has not been applied live.

For an owned, loopback-only interactive preview, run
`SERVINEXA_LOCAL_PHONE_VERIFICATION=true pnpm studio:local`. The disposable runner
provisions its own OTP tables and adds **Phone verification · local preview** with
a mock Web Chat publication. Confirm its synthetic request, enter an international
phone number and use `123456`; chat sends no SMS and calls no customer API. The
separate **Test a real SMS** panel is real only when you explicitly save your own
Twilio credentials and consent to sending. Do not enter credentials into chat or
commit them. The local flag is development-only and does not enable Production.

For application rollback, use the same production composition/deployer with
`rollback --version <qualified-neutral-tag>`. Neutral rollback aliases for
`20261110T074500Z-modern-studio` were verified against the original image IDs.
Re-run acceptance before updating `current`; keep the neutral deployment
composition even when recording a rollback to older application binaries.

A namespace rollback is a separate controlled operation: stop all current
applications and their database before starting any old database on the same
volume. **Never run two PostgreSQL containers against that volume.** Database
restoration requires its own approved recovery decision. Never use
`docker compose down -v`, blanket pruning or shared-service changes.

## Read-only and visual verification

On the VM through the approved SSH connection:

```bash
readlink -f /opt/servinexa/current
systemctl is-active nginx docker containerd postgresql@15-main certbot.timer
sudo -n docker ps \
  --filter label=com.docker.compose.project=servinexa-honestytech \
  --format '{{.Names}} | {{.Image}} | {{.Status}} | {{.Ports}}'
curl --fail --silent --show-error http://127.0.0.1:8120/ready
```

The three image tags, healthy services and acceptance record must agree.
Open https://servinexa.honestytech.cd/studio, sign in, open **Menu Studio** and
hard-refresh (`Cmd+Shift+R` / `Ctrl+Shift+R`). Existing/new menus open directly
on the modern canvas, with **Flow settings** on the right and a separate
**Simulator**. No permanent left inspector, opt-in design button or React Flow
attribution should appear. Opening a menu must not save or publish it.
