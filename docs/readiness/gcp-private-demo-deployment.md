# HonestyTech pre-production replacement with Servinexa

**Approved private-demo cutover completed 2026-11-09. Servinexa is deployed at
https://servinexa.honestytech.cd with verified public HTTPS and private access.
The legacy SignalStudio application containers and exclusively owned database
were retired. Shared PostgreSQL and Java applications were preserved.
No new billable cloud resources were created. This remains a private demo,
not production-ready for real customers or transactions.**

## Executed cutover

The existing `airtel-vas / airtel-4308 / africa-south1-b` VM now runs release
`20261109T042339Z` under `/opt/servinexa/releases/20261109T042339Z`, with
`/opt/servinexa/current` pointing to it. The dedicated project
`servinexa-demo-honestytech` has four healthy containers: API, customer frontend,
operator frontend and PostgreSQL 16. The API/frontends publish only their selected
loopback ports; PostgreSQL is not published.

The existing wrapper performed explicit initialization of the verified new
dedicated database, then deployed retained AMD64 images without building.
Transferred archive integrity, exact image layer digests and effective runtime
configuration matched local qualification. Docker 29 omits legacy empty/default
configuration fields and assigns different image IDs; the actual layer and
configuration comparisons, not cross-version image-ID equality, established
content equivalence. Docker Engine is 29.9.3 and Compose is 5.7.0 on the VM.
An isolated release-private Node 26 binary and its `libatomic` dependency were
extracted from the qualified image for operations; no shared host Node version
or packages were replaced.

The exact-host Let's Encrypt certificate expires **2027-02-07**. Webroot renewal
simulation succeeded; `certbot.timer` is enabled and active, with a hostname-scoped
Nginx reload hook. Nginx syntax checks and normal public TLS verification passed.
DNS was already correct and was not changed.

Public browser acceptance covered portal creation and navigation into Studio,
4308-template editing/validation/publication, simulated USSD including duplicate
protection, operator access/sign-out, mobile layout and no bearer persistence in
browser storage. Both API prefixes enforce bearer roles independently of UI Basic
authentication, and all 27 static assets resolve. Loopback acceptance exercised
one immutable publication through USSD, English/French Web Chat and signed
simulated WhatsApp, producing `mock-reference-001` without a real provider.
Restarting only the new database and all three new application services preserved
the application list, immutable version and English/French conversations.

Fresh credentials and signing keys exist only in the VM's protected configuration.
The owner can obtain UI Basic and application demo credentials from
`/opt/servinexa/shared/demo-access.json`; this and `.env.servinexa-demo` are mode
0600, owned by `contact`. The new-demo snapshot
`/opt/servinexa/shared/servinexa-demo-initial-20261109.dump` is also mode 0600.
Its archive table of contents was verified; a disaster restore was not tested.
Acceptance reports are retained in the release directory.

Retirement verified all five old containers' exact IDs, project labels, absence
of mounts, database targets and connection addresses. Only those containers,
their four unused image IDs, database `signalstudio` and its otherwise unreferenced
role were removed. The three old web hosts now return **410**, not proxy to Python;
their existing certificate custody and ACME challenge path were preserved.
The old bridge remains because shared host PostgreSQL listens on its address.
No blanket pruning or deletion of shared networking occurred.
The JobAlert Nginx file checksum is unchanged; Java listeners retained PIDs
476220/30486 on 8081/8083. The shared PostgreSQL cluster and all three case-sensitive
JobAlert databases remain. Final capacity was approximately 6272 MiB available
RAM and 12,014,340 KiB free root disk; this is not a sustained-load qualification.

The owner has selected replacement of the old pre-production applications, not
permanent co-hosting or compatibility with their domain structure. The owner has
also explicitly declared legacy SignalStudio data and containers disposable:
no migration, permanent retention or mandatory legacy-data backup is required.
This does not qualify unknown capacity, authorize additional spending, or waive
protection of shared/unrelated resources and the new Servinexa environment.

The confirmed retirement target is the existing **`signalstudio` Compose
project**, including its legacy frontends and Python APIs. It is not part of the
intended Servinexa deployment; no running copy or old-domain/API compatibility
is required after cutover. Its containers and exclusively owned data may be
removed in the approved replacement; legacy backups are optional, not a gate.
The host database named `signalstudio` is a removal candidate only after verifying
exclusive use. Do not drop the PostgreSQL cluster, other databases, shared
networks, reusable access credentials, disks or other cloud resources.
The separately discovered host Java applications require their own explicit
replacement scope; they are not members of this Compose project.

## Pre-cutover inventory (historical)

The observations below were collected before the executed cutover above.
References to running legacy containers, rejected SSH or self-signed HTTPS
describe that earlier state, not the current deployment.

| Item | Evidence / status |
|---|---|
| Legacy GCP project and target | Owner-provided Cloud Shell output verifies project **`airtel-vas`**, VM **`airtel-4308`**, zone **`africa-south1-b`**, status **RUNNING**, machine type **`e2-standard-2`**, and attached disk **`airtel-4308`** in the same project/zone: provisioned size **30 GB**, type **`pd-balanced`**, status **READY**. Guest RAM/disk snapshots are recorded below; sustained headroom remains unqualified. No new project or VM is proposed. |
| Legacy OS/IP and applications | Owner-provided Cloud Shell output verifies current internal IP `10.218.0.2`, external IP `34.35.183.214`, Debian 12 (bookworm) and architecture `x86_64` (image target `linux/amd64`). Docker labels identify deployment configuration under `/opt/signalstudio`; current symlink targets and file contents remain unverified. Legacy portal/admin/studio resolve to that public IP. Verify shared dependencies before cleanup; exclusive SignalStudio data is disposable. |
| Legacy public HTTPS | Portal/admin return HTTP 200 with normal TLS verification; legacy Studio root returns HTTP 404 with valid TLS. This does not qualify the new private demo. |
| Architecture, spare capacity and current services | PARTIAL. Owner-provided Cloud Shell SSH output verifies hostname `airtel-4308`, Debian 12 / `x86_64`, RAM 7.8 GiB total / 6.0 GiB available, swap 2.0 GiB total / 211 MiB used, and root filesystem 30G total / 16G used / 13G available / 55% used. This is a point-in-time snapshot, not a load benchmark or completed deployment preflight. Peak CPU/memory usage and ownership of additional host applications remain unverified. |
| Existing Docker deployment | Owner-provided read-only output lists four running containers: `signalstudio-dashboard-1` (`signalstudio-customer-web:20261107T020629Z`, loopback `3100` to `3000`), `signalstudio-backend-1` (`signalstudio-api:20261107T020629Z`, healthy, container port `8080` with no published host port shown), `signalstudio-operator-dashboard-1` (`signalstudio-operator-web:20261107T020629Z`, loopback `3102` to `3002`), and `signalstudio-operator-api-1` (image ID prefix `6946c9047b1b`, healthy, container port `8080` with no published host port shown). `signalstudio-migrate-1` uses that image ID and exited successfully (0). Running-container RAM totals approximately 321 MiB; each reports CPU below 1% at this snapshot and a 7.764 GiB memory limit (explicit quotas not yet inspected). No PostgreSQL or reverse-proxy container is listed; subsequent host inspection confirms host PostgreSQL and Nginx, but container-to-database mapping and proxy upstreams remain unverified. Running/healthy containers do not establish active JobAlert traffic or live provider use. No containers were changed. |
| Compose ownership and persistence | Docker labels confirm project **`signalstudio`** for all five containers. Customer UI, backend and operator UI labels reference `/opt/signalstudio/current/compose.gcp.yml` plus `compose.gcp.nginx.yml`; operator API labels reference the same filenames under `/opt/signalstudio/releases/20261107T020629Z`; the exited migrator references `/opt/signalstudio/pending-release`. These are recorded label paths, not proof of current symlink targets or file contents. Both inspected API containers have empty mount lists; Docker reports zero local volumes. Their exclusively owned writable-layer data is disposable under the owner's clarification; do not make further legacy persistence/restore research a prerequisite except to protect shared dependencies. Docker reports 13 images totaling 1.825 GB and 74 build-cache entries totaling 5.741 GB. Reclaimable figures do not identify exclusive ownership or authorize blanket pruning; no cleanup has been executed. |
| Existing PostgreSQL, backups and effective permissions | PARTIAL. Host service `postgresql@15-main.service` is running; PostgreSQL listens on `127.0.0.1`, `[::1]` and Docker bridge address `172.18.0.1`, port 5432. Owner-provided read-only SQL verifies PostgreSQL **15.19** and five non-template databases: `jobalertPRODdb` (owner `postgres`, 13 MB), `jobalertproddb` (`postgres`, 7527 kB), `jobalerttestdb` (`postgres`, 7527 kB), `postgres` (`postgres`, 7455 kB), and `signalstudio` (`signalstudio`, 8343 kB). The two case-distinct JobAlert names are separate databases; preserve exact names. Shared-service mapping remains unverified. The owner permits disposal of SignalStudio-only data, so its legacy backup/restore is optional; verify exclusivity before dropping its database or role. The shared cluster and other databases remain outside deletion scope. No application rows were read or database changes made. The prepared TypeScript demo uses its separate Compose database/volume. Cloud SQL inventory separately returned **`SERVICE_DISABLED`**; its API was not enabled. That error does not prove absence of managed instances or establish SQL IAM permissions. No IAM policy was accessed. |
| Host proxy and additional listeners | Host Nginx is running and bound to wildcard IPv4/IPv6 ports 80/443. Owner-provided filtered on-disk configuration shows `/etc/nginx/sites-enabled/jobalert`: IP-hosted HTTP/HTTPS virtual hosts, `/etc/ssl/certs/nginx-selfsigned.crt`, and proxy routes to port 8081. `/etc/nginx/sites-enabled/signalstudio` defines the three legacy hostnames, shared `/etc/letsencrypt/live/signalstudio/fullchain.pem`, admin upstream `127.0.0.1:3102`, and portal/selected USSD upstreams `127.0.0.1:3100`. It also contains Studio/USSD/pending-deployment locations whose full bodies were not collected. No `servinexa.honestytech.cd` server name appeared in the inspected configuration. Proxy URL paths were deliberately redacted; the filtered read does not qualify every include, effective authentication or the exact loaded configuration. Additional Java processes listen on wildcard ports 8081 (PID 476220, a JobAlert upstream, user-1000 session-300 scope) and 8083 (PID 30486, user-1000 session-107 scope). Read-only file-descriptor inspection identifies their open artifacts as `jobalert-1.3.6.5.jar` and `MessagingService-1.5.jar`, respectively, in their shared user-home working directory. These are separate host processes, not the listed Docker applications. Database/provider connections, restart procedures and inclusion in the replacement scope remain unverified; preserve them until explicitly scoped and backed up. No messaging/business endpoint was invoked. Monitoring processes also listen on wildcard ports 20201/20202. Actual external reachability is not established by socket bindings alone; firewall rules remain unverified. |
| Authorized access | Owner-provided Cloud Shell output verifies Compute Engine instance-description access and successful guest SSH using its existing key. Strict host verification succeeded against the matching existing `compute.3131266633438427831` trusted ED25519 record. A separate session-local copy also verified the host from the agent terminal, but its existing local identities failed login; direct agent SSH and deployment permissions remain unverified. The local SDK credential previously failed refresh with OAuth `invalid_grant`. No cloud keys, VM metadata or global SSH trust files were changed; the unrelated local trusted alias was not used. Continue read-only guest inventory through Cloud Shell's working SSH connection. |
| Public DNS and certificates | Fresh local lookup now resolves `servinexa.honestytech.cd` to the verified VM IP **`34.35.183.214`**, with no AAAA answer observed; the owner confirms the hostname is configured. Normal certificate verification fails with a **self-signed certificate** (curl error 60, verify result 18). The earlier other-host/wildcard-certificate observation is superseded. The legacy three-name certificate does not cover Servinexa. Do not change working DNS or disable TLS verification. |
| DNS control and certificate authority permissions | Hostname routing is now verified to the intended VM. Registrar credentials are not available to the agent, but no DNS edit is currently needed. Issuing/installing a valid certificate for the exact hostname remains required under the approved cutover; no certificate has been issued by the agent. |
| Repository deployment | Wrapper defaults to `servinexa-demo`: TypeScript/Fastify, two existing Next.js applications, one PostgreSQL database. Historical Python recipes remain recovery/reference material behind explicit `--stack legacy`, not the intended deployment. |
| Local tooling | Node 26 / pnpm 11 and Docker Desktop Engine 25.0.1 are available. Three `linux/amd64` images were built and exercised against an owned disposable PostgreSQL 16 container. Actual Nginx configuration syntax, private authentication, routing and assets were qualified in a local container with an explicitly trusted test certificate. This does not qualify public HTTPS or the VM. |

Reuse the legacy target above. Obtain fresh sanitized, read-only inventory through
an existing trusted Cloud Shell/VM session: architecture, machine types, disks and current load; SQL
instance names/regions/tiers; current application image names and listening ports;
relevant DNS records; and whether the existing authorized identity can inspect
resources and manage only the proposed deployment. Do not provide credentials,
private keys, startup scripts, full instance metadata or full IAM policies.

Useful read-only Cloud Shell commands for the recovered legacy target:

```sh
PROJECT_ID=airtel-vas
gcloud projects describe "$PROJECT_ID" --format='table(projectId,name,projectNumber)'
gcloud compute instances describe airtel-4308 --project="$PROJECT_ID" --zone=africa-south1-b \
  --format='table(name,zone.basename(),machineType.basename(),status,cpuPlatform)'
gcloud compute instances list --project="$PROJECT_ID" \
  --format='table(name,zone.basename(),machineType.basename(),status)'
gcloud compute disks list --project="$PROJECT_ID" \
  --format='table(name,zone.basename(),type.basename(),sizeGb)'
gcloud sql instances list --project="$PROJECT_ID" \
  --format='table(name,region,databaseVersion,settings.tier)'
```

If an API or permission is missing, stop: do not enable APIs or grant permissions.
Inspect guest capacity and service names only through an **existing authorized
connection**. `gcloud compute ssh` is not a read-only inventory shortcut because
it can create keys or modify metadata. Do not dump container environments.

## Deployed architecture and exact local resource names

- Compose project: `servinexa-demo-honestytech`.
- Services: `database`, explicit one-shot `migrate`, Fastify `api`, existing
  Next.js `studio`, existing Next.js `operator`. Python is not deployed here.
- Dedicated volume: `servinexa-demo-honestytech_demo-postgres`; dedicated internal
  database network: `servinexa-demo-honestytech_demo`. A separate bridge network,
  `servinexa-demo-honestytech_ingress`, connects the API and frontends so Docker
  can publish their loopback ports. Frontends do not join the database network;
  PostgreSQL has no published port. No shared legacy network or database.
- Proposed loopback ports: API `8120`, Studio `3120`, operator `3122`.
  None appears in the supplied TCP listener snapshot. They are not reserved;
  the deployment preflight must recheck availability before any approved start.
- One hostname: `servinexa.honestytech.cd`; `/` redirects to `/studio`.
- `/portal`: tenant-scoped application list/creation with typed Fastify APIs.
  `/studio`: existing canonical editor, graph, publication and simulation.
  `/chat`: the existing synthetic Web Chat.
- `/admin`: existing canonical operator administration. The operator Next.js
  application is **built with `basePath: "/admin"`**; its assets live under
  `/admin/_next/`. The customer application owns root `/_next/` and its actual
  `/portal` and `/studio` routes. No proxy-only prefix stripping or `assetPrefix`
  workaround is used.
- Nginx preserves `/admin` when forwarding to the operator. Exact `/admin` is
  proxied, not redirected to `/admin/`, avoiding Next.js trailing-slash loops.
  API locations `/servinexa-api/control/api/` and
  `/admin/servinexa-api/control/api/` forward to Fastify; remaining legacy/backend
  proxy routes are disabled in single-host builds.
- UI requires HTTPS Basic authentication; sensitive APIs independently require
  tenant/role-scoped synthetic bearer credentials. API locations disable Basic
  auth to avoid conflicting `Authorization` headers. No raw carrier or provider
  webhook is publicly exposed; simulated USSD/WhatsApp use loopback verification.

Private-demo builds select single-host routing automatically. Owned local Studio
fixtures use `SERVINEXA_SINGLE_HOST=true` with the verified loopback API; missing
or ambiguous API composition fails closed. Production frontend builds do not
turn demonstration bearer identities into production authentication.

Tokens are kept in React memory only: navigation between portal, Studio and
administration, refresh, or sign-out requires reconnecting. No token is stored in
URLs, cookies or browser storage; only an application ID travels in Studio links,
and it is checked against the authenticated tenant's application list. Operator
API URLs include `/admin`; operator permission remains server-enforced.
The `servinexa-language` cookie is host-only in single-host mode and has a
separate name from the old domain-wide preference. UI Basic authentication
is a separate perimeter gate: application sign-out clears the bearer identity,
not the browser's cached Basic credentials. Close the private browser session or
rotate that gate to revoke it. Real production OIDC remains a separate milestone.
No application WebSocket/SSE transport is introduced; HTTP/RSC streaming is
preserved by proxying without buffering. Local dev HMR upgrades are forwarded
only by the owned loopback fixture proxy.

The configuration generator requires the verified VM architecture
(`linux/amd64` or `linux/arm64`), project and hostname. This avoids shipping a
Mac-native image to an incompatible VM. Compose selects that platform and real
wrapper operations verify project metadata and host architecture.

The API deliberately requires `NODE_ENV=development` and
`SERVINEXA_MODE=private_demo` (`apps/api/src/demo/config.ts:13-14`). Next.js uses
optimized production builds; **this does not make API demonstration identities
production identities**. Synthetic tokens are random and independently scoped.
Real HTTP configuration is disabled (`apps/api/src/demo/platform.ts:47`),
WhatsApp delivery is simulated and no payment/provider service is enabled.
The Studio USSD fixture also uses a synthetic phone, not a customer number.

Schema initialization refuses an unmarked nonempty database, applies the demo
baseline plus unchanged canonical migrations atomically and records deployment,
schema and key fingerprints. Reinitialization preserves data; key drift fails.
Startup/readiness verify ownership without running DDL
(`apps/api/src/demo/schema.ts:12-20`, `server.ts:11,24-25`).
Keep signing keys and database credentials stable across restarts.
For an existing two-host demo configuration, add `DEMO_HOST=servinexa.honestytech.cd`
without regenerating its keys/passwords or replacing its volume. The old
`DEMO_STUDIO_HOST` / `DEMO_OPERATOR_HOST` settings no longer select routing.

### 4308 migration and legacy UI reuse

The actual **local** published JobAlert menu, version 4, was read through SQLite's
read-only API and converted into `demos/job-alert-4308.studio.json`. This is not a
read or migration of the existing GCP database. The local fixture and explicit
private-demo provisioning seed an authorized draft named **JobAlert (4308)**;
they do not auto-publish or activate any carrier.

The converter is domain-independent: it preserves numeric menu keys, disabled
choices and text, resolves the source's static variables and compiles
unambiguous automatic-return links into explicit canonical choices. Ambiguous
history, execution hooks, connectors, custom error responses and unknown fields
fail closed. Malformed flags are rejected rather than silently changing behavior. The original
payment/PIN text remains text in a terminal node; no payment or PIN collection
operation exists.

Studio now reuses the legacy menu inspector, React Flow graph, shared phone frame
and dial pad, Fluent controls and workspace styling. A UI-only projection bridges
simple numeric menu/end experiences to those components; collected input,
decisions and capabilities retain canonical authoring. That projection is not
the executable definition. The phone sends authenticated requests to Fastify,
not the legacy browser simulator. Drafts/publications restore on application
selection; canvas positions remain separate metadata.

Verified menu routes and ordinary rendering are preserved. Intentional existing
canonical differences remain: an unsupported choice safely re-prompts instead
of returning the Python adapter's 501 fault, invalid input has the canonical
error prefix, and an empty mid-session request does not silently reset a durable
conversation. No claim of live carrier equivalence or complete arbitrary legacy
workflow conversion is made.

The wrapper checks approximately 3 GiB **spare** RAM for runtime, 6 GiB for
building, 8 GiB spare disk, selected ports and owned volumes. These checks are
not a capacity benchmark. Build away from a busy shared VM. 

## Incremental costs and dependencies

USD estimates, 730 hours, reference `us-central1`. The recovered target is in
`africa-south1-b`; its machine type and point-in-time RAM/disk headroom are now
verified, but billing and capacity under load are not. These reference prices
are not a Johannesburg-region quote. See [current VM model](gcp-monthly-cost-model.md)
and [official pricing evidence](gcp-pricing-register.md).

| Alternative | Estimated incremental monthly cost | Approval / qualification |
|---|---|---|
| Reuse sufficient existing VM, disk and public IP | **$0 new fixed compute SKU**, conditional on no resizing | Traffic, retained images and storage growth remain unpriced until actual capacity/billing is verified. |
| Optional legacy snapshot / backups; new demo recovery storage | Unpriced | SignalStudio-only legacy backup is not mandatory. Review shared-resource and new-demo recovery needs; obtain approval for any billable snapshot/storage before creation. |
| Resizing or separate VM if reuse fails qualification | No regional quote yet | Not selected or approved. Use verified `africa-south1` SKU/capacity, not the historical US reference. |

No GKE, Cloud SQL, Redis, NAT, load balancer, registry subscription, new CI/CD
platform or mandatory PR is required for the proposed synthetic baseline.
Public certificate issuance has no certificate fee; DNS/provider fees and
existing infrastructure allocation are unknown. Image retention and backups
consume disk; restore/download traffic can add charges.

Dependencies: an existing authorized deployment path, free host capacity/ports,
compatible retained images, dedicated demo volume, controlled DNS, working host
Nginx/certificate renewal and privately distributed demonstration credentials.
Any new VM/disk/IP/bucket, resizing or firewall change requires a separately
specified resource and cost approval. No such change has been made.

## Staged deployment proposal -- not executed

1. Complete authenticated inventory. Confirm the exact project, VM/zone,
   hostname, architecture, stable IP, disks, PostgreSQL/SQLite ownership, current
   container/project labels, ports, peak resource usage, DNS control and TLS
   renewal path. Record which old entry points/services are being replaced.
   Never infer spare capacity from historical configuration or stop old services
   simply to discover whether the new stack fits.
2. Qualify images and Compose on disposable resources with the selected VM
   architecture. Verify PostgreSQL UID/tmpfs startup, internal-network reachability,
   read-only Next.js/API operation, restart recovery and host proxy behavior.
   Build once with a unique tag; retain images and checksums. Transfer only those
   images using an approved existing connection; do not build on a loaded VM.
3. Review the exact cutover manifest and incremental cost: verified VM/project,
   image tags, disk-backed demo volume, ports, one hostname record, certificate/
   challenge/auth files, proxy includes/reload, backup storage, initialization,
   named old containers/data to remove and recovery commands. SignalStudio-only
   data is disposable: do not require migration, legacy backups or restore tests
   for that discarded data. Preserve shared proxy/DNS configuration and protect
   unrelated applications, credentials and databases. Confirm exclusive ownership
   of any database, role, image, path or network before including it in cleanup;
   the host PostgreSQL listener uses the existing Docker bridge address.
   Do not use blanket prune or unreviewed network/volume removal. Optional legacy
   backups must not become a deployment prerequisite. Approve billable snapshots
   separately; verify consistency/restore for any recovery copies actually relied
   upon. Shared databases, disks and cloud resources are not deletion targets.
4. After approval, create an owner-only configuration with stable random keys:

   ```sh
   node scripts/create-demo-config.mjs --config .env.servinexa-demo \
     --project-id airtel-vas --host VERIFIED_VM_HOSTNAME \
     --platform VERIFIED_DOCKER_PLATFORM
   ```

   Generate Basic-auth credentials privately as a separate host configuration.
   Do not print or commit the dotenv file, passwords or keys.
5. On the approved VM, with selected images and `postgres:16-alpine` already
   present, first validate a dry run:

   ```sh
   bash scripts/deploy-gcp.sh deploy --environment development \
     --stack servinexa-demo --env-file .env.servinexa-demo \
     --version UNIQUE_RELEASE_TAG --no-build --dry-run
   ```

   Review `apps/api/migrations/demo/0000_baseline.sql` and canonical migrations.
   Confirm the selected volume/database is new, empty and dedicated; for any
   repeat operation, first verify a restorable backup of **demo data only**.
   Then, and only after approval:

   ```sh
   bash scripts/deploy-gcp.sh migrate --environment development \
     --stack servinexa-demo --env-file .env.servinexa-demo \
     --version UNIQUE_RELEASE_TAG --confirm-demo servinexa-demo-honestytech \
     --confirm-migration servinexa-demo-honestytech --backup-confirmed
   bash scripts/deploy-gcp.sh deploy --environment development \
     --stack servinexa-demo --env-file .env.servinexa-demo \
     --version UNIQUE_RELEASE_TAG --no-build \
     --confirm-demo servinexa-demo-honestytech
   ```

   `--backup-confirmed` is an operator attestation, not a backup implementation.
   Deploy/rollback never implicitly migrate. No existing database is targeted.
6. Recheck the existing `servinexa.honestytech.cd` record pointing to the
   verified VM address; no DNS change is currently needed. Preserve its
   authoritative record/TTL and distinguish explicit records from wildcard answers.
   Review the actual proxy includes and preserve protected recovery copies.
   Provision the one-name certificate and approved HTTP challenge
   path. Adapt `ops/nginx.servinexa-demo.conf.example` to that host; validate with
   `nginx -t` before an approved graceful reload. Root/wildcard DNS and existing
   unrelated HonestyTech vhosts must remain untouched. Retire only the reviewed
   old application entry points; no compatibility redirect is required.
   Do not assume a firewall edit is needed.
7. For initial acceptance, run loopback verification on the selected VM using an approved isolated
   Node 26/pnpm verification toolchain; do not assume or replace its shared host
   Node version. The CLI checks hostname/configuration ownership and loopback
   ports, so an SSH forward alone does not make it runnable on another machine.
   Privately handle only demonstration keys.

   ```sh
   bin/node scripts/check-private-demo.mjs --config /opt/servinexa/shared/.env.servinexa-demo
   ```

   The deployed portable bundle executes the existing TypeScript verifier.
   This creates synthetic applications/bindings and is not an idempotent health
   check; retain its acceptance output instead of rerunning against the same
   fixed demo binding. Use the wrapper's `status` action for routine health.

   Verify HTTPS authentication, Studio editing/validation/publication, operator
   role separation, USSD, English/French chat, signed simulated WhatsApp,
   `mock-reference-001`, duplicate protection and persistence after an approved
   restart of **only demo services**. Inspect sanitized health/log events.
   The local fixture includes the imported 4308 draft. Its publication and
   binding remain explicit; the three-channel generic demo is a separate proof.
   Exercise `/`, `/portal`, `/studio`, `/admin`, direct refresh/deep links,
   `/admin/_next/` assets, both API prefixes, locale preferences, role rejection
   and sign-out. Do not accept a generic HTTP 200 as workflow qualification.
8. Retire the verified `signalstudio` project containers and their exclusively
   owned data through the approved cutover. Acceptance before removal is preferred;
   an approved maintenance replacement may remove them earlier once the new images
   are qualified and shared-resource boundaries are checked. No legacy-data
   migration, permanent retention or legacy restore gate is required. Remove its
   database/role/images/configuration only when the exact targets are confirmed
   exclusive and included in that cutover manifest. Do not remove the shared
   PostgreSQL cluster, JobAlert databases, Java applications, shared networking,
   reusable access credentials, disks or cloud resources. No permanent Python
   runtime or legacy-domain compatibility remains in the intended deployment.

## Rollback and impact on HonestyTech

Reusing capacity adds bounded CPU/RAM/disk/load to the selected VM. Image transfer
and schema initialization also consume resources. An incorrect shared Nginx
change can affect other sites despite separate containers; therefore exact-vhost
review, saved configuration and `nginx -t` are mandatory before reload.

For later releases, use the wrapper's `rollback` action with the **previous
retained compatible tag**, `--stack servinexa-demo`, the same configuration and
`--confirm-demo servinexa-demo-honestytech`. Preserve database volume and keys;
never downgrade schema or restore over a live/shared database.

On first replacement failure there is no previous Servinexa release. Stop only
the new project's containers, retain its volume/keys and restore shared proxy/DNS
configuration as needed to protect unrelated services. Discarded SignalStudio
data cannot be recovered and its old service availability is not a rollback
guarantee; recovery is a corrected Servinexa deployment, or an optional retained
legacy recovery copy if one was explicitly selected. Do not promise restart of
a deleted old stack. Revalidate Nginx before an approved reload. Do not prune
unrelated images/volumes, remove shared networks or modify root-domain records.
Any database restore first targets separate disposable storage, never a shared
database or the only remaining recovery copy.

## Qualified image release

Release `20261109T042339Z` contains the API, customer frontend and operator
frontend as `linux/amd64` images. An actual cold build exposed browser-test files
referencing excluded fixtures; the Docker context now also excludes `a11y`.
An actual migrator run then exposed workspace links pointing outside the image.
Workspace injection, build-script synchronization and non-legacy `pnpm deploy`
now package those dependencies portably. The API image build explicitly imports
its demo platform as its runtime user, so broken runtime imports fail the build.

Docker Engine 25 also did not publish ports for containers attached only to an
internal network: configured bindings existed but effective bindings were empty.
The separate ingress bridge fixes this without publishing PostgreSQL or joining
the frontends to its internal database network.

The final images passed explicit initialization, all three simulated channels
using one immutable publication, English/French chat and database/API restart
persistence. The actual Nginx template passed syntax checks, private UI Basic
authentication, independently scoped bearer authorization through both API
prefixes, same-host routing and 27 static assets. Local TLS trusted only the
generated test certificate; it is not evidence of valid public HTTPS.
Disposable qualification containers, both networks and database volume were
removed; no cloud services or legacy data were changed.

The installed Compose 2.24 rejects `run --pull never`. The demo migration
wrapper now uses the supported `run` arguments and the migrator service declares
`pull_policy: never`; retained-image checks still precede migration. The existing
wrapper regression covers that command, and actual container migration plus the
full channel/Nginx/restart qualification passed again with this configuration.

Retained session artifacts are outside the repository:
`servinexa-demo-20261109T042339Z-images.tar.gz`, its `.sha256` checksum and
`servinexa-demo-20261109T042339Z-images.jsonl` image manifest. The archive includes
the qualified PostgreSQL image and no runtime dotenv configuration or test
private key. Its SHA-256 is
`8946f748a560edc2756d003f5c85509d49b567863eee6606ef5d9395c87b4015`.
Fresh owner-only VM configuration was generated on the VM; local qualification
credentials and volumes were not transferred.

The owner authorized the dedicated temporary public key, and strict pinned SSH
succeeded. Its metadata authorization expires at `2026-11-09T07:26:09Z`; existing
owner keys and metadata were preserved. Subsequent agent work after expiry needs
fresh authorization, not disabled host verification or shared private keys.

## Deployment readiness and remaining production gates

Statuses distinguish local evidence from cloud qualification.

| Control | Status | Evidence / remaining gate |
|---|---|---|
| TypeScript application packaging and default frontend compatibility | PASS locally | Strict TypeScript/ESLint; portable API production dependency slice and runtime import guard; all three AMD64 images built and run; both optimized private-demo frontend builds. |
| Single-host production frontend routing | PASS on VM/public HTTPS | Portal/Studio/chat/admin/platform routes, root redirect, both asset namespaces, 27 static assets, browser hydration/navigation and disabled legacy proxies passed on the actual deployed host. |
| Dedicated schema and signing-key continuity | PASS locally | Three owned PostgreSQL tests: safe initialization/key drift, authorization/signatures, same publication across channels and application-instance recovery. |
| Studio desktop/mobile regression | PASS locally | Ten browser cases on one loopback origin, including portal creation/selection, base-path operator assets, refresh/sign-out/authorization and all existing 4308, mock, confirmation, English/French and three-channel cases. |
| Local 4308 reference rendering | PASS locally | All nine reachable menu responses match local Python publication 4 byte-for-byte; source database opened read-only. Both currency paths and configured back navigation covered. Error/restart differences are documented above. |
| Broader migration regression baseline | PASS on prior migration run | 241 Runtime/API/equivalence tests, 150 disposable PostgreSQL tests and 202 frozen Python references passed before this routing-only change. Current request separately passed 108 frontend units, strict types/lint, 41 wrapper tests and ten real-PostgreSQL browser cases. |
| Wrapper compatibility and guardrails | PASS locally and on VM | 41 deployment tests; actual VM metadata/architecture/capacity checks, explicit migration, retained-image deployment and final status passed without an implicit migration or cloud-resource creation. |
| Container startup/resources/network, full restart and disaster restore | PARTIAL | All four containers are healthy on the VM with selected quotas/read-only settings. Actual database and all application restarts preserved state. Sustained load and disaster restore remain unqualified. |
| GCP target, VM capacity, existing services and permissions | PASS for approved cutover | Exact pinned host/project, sudo operations and shared-resource boundaries verified; approximately 6272 MiB RAM and 11.46 GiB disk remain available after deployment. No peak-load or production IAM claim. |
| DNS ownership/name availability, HTTPS and renewal | PASS on VM/public HTTPS | Existing DNS retained. Valid exact-host certificate, normal TLS verification, successful renewal simulation, enabled/active timer and scoped reload hook. |
| Private UI access plus API RBAC at the public proxy | PASS on public HTTPS | Browser Basic gate, independent bearer authorization at both API prefixes, operator/tenant rejection, sign-out and no browser bearer persistence verified. |
| Real providers/payments disabled | PASS locally | Demo-only configuration, disabled HTTP capability configuration, simulated WhatsApp and no payment service. |
| Logs/health and usage | PARTIAL | Sanitized API events, readiness and local usage available; host rotation/review, monitoring/alerts and budget acceptance unverified. |
| Backup, retention/deletion and privacy operations | PARTIAL | Actual restart persistence and protected new-demo PostgreSQL snapshot/table of contents verified. Disaster restore, ongoing retention and privacy lifecycle remain unqualified. Approved exclusive legacy database/container disposal completed without touching shared data. |
| Scope-limited replacement recovery | PARTIAL | Retained new images/configuration/volume and initial snapshot exist; unrelated vhost checksum, Java PIDs and shared databases are unchanged. Legacy disposal is irreversible by design. Disaster recovery remains a separate qualification. |
| Production OIDC/secret custody/independent GCP egress/provider reconciliation | FAIL for production | Development-only identity and local secrets; real provider workers, production custody and GCP network policy are not implemented/verified. Not required to activate real providers in this demo. |
| Cloud-side replacement approval | PASS; executed | Existing-VM replacement and exclusive SignalStudio retirement completed within the approved scope. No resizing, new billable resources, shared database/Java changes or blanket cleanup. |

No confirmed exploitable vulnerability was established by the earlier source
review; this is not a security certification. Production blockers remain, with
source evidence in `apps/api/src/infrastructure/oidc-identity.ts:31-50`,
`control-identity.ts:17-22`, `http-capabilities.ts:41-80`,
`apps/api/src/http/channels.ts:234-262` and
`apps/api/src/application/channels.ts:597-609,804-909`.

| # | Severity | File | Lines | Vulnerability | Confidence |
|---|----------|------|-------|---------------|------------|

## Files prepared and retained Python

Created: `Dockerfile.typescript`, its `.dockerignore` companion,
`compose.gcp.demo.yml`, `.env.servinexa-demo.example`, five demo composition
modules plus `config.test.ts`, demo baseline SQL, configuration/verification
scripts, Nginx example, `tests/postgres/private-demo.test.ts`, this report and
the VM cost workbook.

4308/UI additions: `packages/contracts/src/legacy-menu.ts`,
`scripts/import-4308.ts`, `demos/job-alert-4308.studio.json`,
`apps/api/src/infrastructure/legacy-studio.ts`, `web/lib/canonical-menu.ts`,
`web/components/studio-shell.tsx`, `tests/equivalence/legacy-menu.test.ts`.
Related modifications: contracts exports, USSD numeric choice handling, local
and explicit demo draft seeding, canonical Studio restoration/authoring,
existing menu editor/graph/phone components, Studio layout/localization,
fixture data, desktop/mobile browser tests and README.

Single-host replacement additions: customer `/portal` page and
`canonical-portal.tsx`, extracted canonical/legacy operator components and thin
entry pages, `tests/control/proxy.ts`. Changes include both Next build
configurations, operator API prefix, customer application deep links, host-only
preferences/metadata, TypeScript-default deployment wrapper, single `DEMO_HOST`
configuration, `/admin` health checks, one-host Nginx template and browser tests.

Modified: deployment wrapper and its Python tests; API/root package manifests;
root TypeScript scope; both Next configurations; Studio synthetic USSD fixture
and browser synchronization; local omnichannel wrapper and PostgreSQL runner;
readiness index and cost documents. Legacy Compose/Docker recipes remain intact.

Python source is retained as the regression/reference implementation and for remaining
legacy portal APIs, SSO, private documents/invitations, financial/AI accounting
and migration history. Those legacy-only customer-verification/document/financial
features are not exposed by the replacement portal and are not silently backed
by Python. Deployed routes use canonical `/admin`, `/portal`, `/studio` and
`/chat`; legacy `/backend` is disabled. No source removal, old database conversion,
real carrier/WhatsApp activation or production readiness is claimed.

**Basic read-only cloud inventory and owner replacement approval are established;
execution remains blocked on access, image qualification and valid HTTPS.** Reuse the verified
target without redesigning the URL structure. Complete shared-dependency checks,
load and image/container qualification, shared-configuration/new-demo recovery,
TLS and effective deployment access. Disposable SignalStudio data needs no
migration or mandatory backup. The approved scope does not include unrelated
resources or new billable services. No deployment or deletion has executed.
