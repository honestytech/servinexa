# OS deployment

The actual installation is **Debian 12 / Linux AMD64** on GCP VM `airtel-4308`,
project `airtel-vas`, zone `africa-south1-b`. It is not the proposed Cloud Run
architecture and is not a Git checkout.

**Accepted release:** `20261111T005638Z-public-homepage` (2026-11-11 UTC).
The public homepage opens directly at `/`, with separate `/login`, `/signup`
and `/studio` routes and no HTTP Basic dialog. This scoped release preserves
the accepted private Studio behavior; only its decorative brand glyphs changed.
API and Operator binaries are unchanged
from `20261110T233448Z-public-homepage`; the existing `signup_enabled` metadata
continues to expose the isolated-registration policy. No database migration
or broader enterprise feature rollout was performed.

The latest release adds the original routed-S logo, favicon/app icon, reusable
light/dark SVG wordmarks, Servinexa Indigo palette, system-native typography
hierarchy and consistent icons. Its responsive English/French light/dark layouts
preserve the existing homepage features and availability disclosures.
The prior accepted release `20261110T233448Z-public-homepage` remains available
for rollback.

The homepage retains outcome-led English/French messaging, illustrative
service journeys, an actual Studio capture of a local mock workflow and a
separate Production-planning path. The pictured workflow contains no customer
data and performs no provider calls. Its English screenshot is explicitly
labeled in both languages; the adjacent conversation is illustrative.
The image update was transferred as a verified delta against retained layers.
The previous accepted release remains available for rollback.

The visible Channels & Providers section distinguishes approved managed Web Chat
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
    nginx -->|"/, /login, /signup<br/>/studio, /portal<br/>127.0.0.1:3120"| studio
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
`/opt/servinexa/current/compose.gcp.servinexa.yml`, retained unchanged for this
release. The repository
[composition](../compose.gcp.servinexa.yml) also contains source-stage options;
their presence does not mean they are enabled live. The protected configuration
shape is [`.env.servinexa.example`](../.env.servinexa.example).
Do not copy example placeholders over the installed configuration.

The release manifest, `source-plan.json` and `source-snapshot.tar.gz` retain the
exact homepage build context: accepted source `c390709` plus the explicitly
qualified public-page/authentication changes. The newer billing, approval,
Sandbox and provider changes in the working tree are not part of this release.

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

Private documents, anonymous website chat and external providers remain disabled.
No tenant activation, customer publication or database migration was performed
by the homepage rollout. Its phone is a local demonstration, not provider traffic.
Public browser acceptance verifies the Google/PKCE
handoff before real authentication, not a successful real Google account login.

## Release and rollback

Pushing `main` **does not deploy the VM**.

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

New source releases enforce persistent Sandbox quotas and therefore require the
additive Sandbox extension before application rollout. Qualify it against the
isolated restored database first. After separate migration approval, run the
qualified API image's `dist/bootstrap/provision-sandbox.js` with
`SERVINEXA_SANDBOX_SCHEMA_APPROVED` equal to the existing deployment ID.
The provisioner verifies database/deployment/key identity and existing schema;
startup and the deployer only verify, never migrate. This extension has not been
applied to the accepted live release.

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
