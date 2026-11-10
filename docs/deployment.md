# Servinexa: OS deployment

This guide describes the existing installation on **Debian 12 (bookworm),
Linux x86_64**, not the proposed future Cloud Run architecture.
The host is `airtel-4308`, in GCP project `airtel-vas`, zone `africa-south1-b`.
Source is maintained at <https://github.com/honestytech/servinexa>.

**Verified 2026-11-10:** accepted release
`20261110T074500Z-modern-studio`, promoted at **07:57 UTC**. The previous accepted
release is `20261110T071700Z-modern-studio`. Treat this as a dated snapshot;
use the read-only commands below to identify a later running release.

The application runs as **four Docker containers on one existing VM**.
Nginx, Docker/containerd, certificate renewal and unrelated applications run
on the host OS. Servinexa is not installed as a host Node.js service, and
production is not a Git checkout.

## OS deployment diagram

```mermaid
flowchart TB
    browser["Customer / operator browser"]
    google["Google sign-in"]

    subgraph vm["airtel-4308: Debian 12 / Linux AMD64"]
        nginx["nginx.service<br/>TLS :443 / HTTP :80<br/>UI HTTP Basic perimeter"]
        certbot["certbot.timer<br/>Let's Encrypt renewal"]

        subgraph docker["docker.service + containerd.service"]
            subgraph compose["Compose project: servinexa-demo-honestytech"]
                studio["studio container<br/>Next.js / user: node<br/>container port 3000"]
                operator["operator container<br/>Next.js / user: node<br/>container port 3002"]
                api["api container<br/>Fastify / user: node<br/>container port 8080<br/>Google sessions + tenant permissions"]
                database[("database container<br/>PostgreSQL 16<br/>user: 70:70 / port 5432")]
            end
        end

        releases["/opt/servinexa/releases/TAG<br/>Compose, scripts, manifests, acceptance<br/>current symlink selects accepted release"]
        config["/opt/servinexa/shared<br/>Protected environment, Google config<br/>retained keys and database backups"]
        volume[("Docker-managed volume<br/>servinexa-demo-honestytech_demo-postgres")]
        shared["Unrelated host services: preserve<br/>PostgreSQL 15 / Java :8081 and :8083<br/>shared signalstudio-app network"]
    end

    browser -->|"HTTPS 443"| nginx
    browser -.->|"Sign-in redirect"| google
    api -->|"Google HTTPS exchange / verification"| google
    nginx -->|"/studio and other customer pages<br/>127.0.0.1:3120 -> 3000"| studio
    nginx -->|"/admin<br/>127.0.0.1:3122 -> 3002"| operator
    nginx -->|"Scoped control API prefixes<br/>127.0.0.1:8120 -> 8080"| api
    api -->|"database:5432<br/>private demo network"| database
    database -->|"/var/lib/postgresql/data"| volume
    releases -.->|"Select retained images / configuration"| compose
    config -.->|"Compose environment + read-only Google bind mount"| api
    certbot -.->|"Certificate renewal / scoped Nginx reload"| nginx
```

The diagram shows routing and ownership, not a high-availability deployment.
The API uses the dedicated PostgreSQL **16 container**, not the unrelated
PostgreSQL 15 cluster on the host. No provider, payment or carrier activation
is implied.

## Host services and application processes

| Component            | OS deployment                                                  |
| -------------------- | -------------------------------------------------------------- |
| Reverse proxy        | Host `nginx.service`; HTTPS termination and hostname routing   |
| Container management | Host `docker.service` and `containerd.service`                 |
| Certificate renewal  | Enabled `certbot.timer`; existing certificate custody retained |
| API                  | `servinexa-demo-honestytech-api-1`                             |
| Customer Studio      | `servinexa-demo-honestytech-studio-1`                          |
| Operator Admin       | `servinexa-demo-honestytech-operator-1`                        |
| Dedicated database   | `servinexa-demo-honestytech-database-1`, `postgres:16-alpine`  |

There are no separate `servinexa*.service` application units.
The four containers use Docker's `unless-stopped` restart policy.
The API/frontends run as `node`; PostgreSQL runs as `70:70`.
Application containers use read-only filesystems and temporary `/tmp` storage.

## Ports and request routing

| Public route                          | Host loopback upstream         | Container        |
| ------------------------------------- | ------------------------------ | ---------------- |
| `/studio`, `/portal`, customer assets | `127.0.0.1:3120`               | Studio `:3000`   |
| `/admin`, `/admin/…`                  | `127.0.0.1:3122`               | Operator `:3002` |
| `/servinexa-api/control/api/…`        | `127.0.0.1:8120/control/api/…` | API `:8080`      |
| `/admin/servinexa-api/control/api/…`  | `127.0.0.1:8120/control/api/…` | API `:8080`      |
| PostgreSQL                            | No published host port         | Database `:5432` |

HTTP redirects to HTTPS, and `/` redirects to `/studio`.
The UI's HTTP Basic perimeter and the API's Google/session authorization
are separate. The scoped API locations disable HTTP Basic and independently
enforce application authentication and permissions.

Studio, Operator and API share `servinexa-demo-honestytech_ingress`.
API and PostgreSQL share the internal `servinexa-demo-honestytech_demo`
network. PostgreSQL is not attached to the ingress network.
These published application ports bind only to loopback; they are not public
wildcard listeners.

## Files and persistent storage

```text
/opt/servinexa/
  current -> releases/<accepted-release-tag>
  releases/
    <release-tag>/
      compose.gcp.demo.yml
      compose.gcp.google-auth.yml
      compose.gcp.production.yml
      scripts/deploy-gcp.sh
      release-manifest.json
      qualification.json
      deployment-acceptance.json
  shared/
    .env.servinexa-demo
    google-auth.json
    demo-access.json
    servinexa-pre-<release-tag>.dump
    servinexa-pre-<release-tag>.dump.sha256

/etc/nginx/sites-available/servinexa-demo
/etc/letsencrypt/live/servinexa.honestytech.cd/

/var/lib/docker/
  volumes/servinexa-demo-honestytech_demo-postgres/_data/
```

Release directories contain deployment material; application binaries and
dependencies are inside retained Docker images under `/app`.
The Google configuration is mounted read-only into the API at
`/run/servinexa/google-auth.json`. The environment file is used by Compose;
it is not a source file to commit or a frontend asset.

Shared configuration, credentials, signing keys and database dumps remain
protected on the VM. Never print their contents into tickets, screenshots,
GitHub or CI logs. Manage database storage through PostgreSQL/Docker; do not
edit the volume's data files directly.

## Effective production composition

The installation retains the existing deployment identity
`servinexa-demo-honestytech`, but its effective API mode is **production**,
with scope `web_chat_capability_free`, Google authentication and isolated
Studio registration. A deployment does not approve or activate a tenant.

**The repository's production overlay is not identical to the accepted live
overlay.** Source includes private-document configuration and an optional
website adapter. The accepted Studio release deliberately preserves the
live overlay instead:

```yaml
services:
  api:
    environment:
      NODE_ENV: production
      SERVINEXA_MODE: production
      SERVINEXA_AUTH_MODE: google
      SERVINEXA_STUDIO_SIGNUP: isolated
      SERVINEXA_EXECUTION_KEY: ${DEMO_EXECUTION_KEY:?Retain the existing execution key}
      SERVINEXA_WHATSAPP_KEY: ${DEMO_WHATSAPP_KEY:?Retain the existing channel key}
```

The Google overlay additionally selects the protected configuration mount.
Do not replace the live composition with repository defaults or the newer
Nginx example without a separate feature/migration/proxy review.
Private document storage, anonymous website chat and real providers remain
disabled in this installation.

## Release and rollback procedure

Pushing to GitHub `main` **does not deploy the VM**. Releases are manually
authorized, built and qualified as Linux AMD64 images, then transferred with
checksums. Nothing is built or installed into the host's Node environment.

1. Verify the approved SSH target, current release, architecture, free disk
   and memory. Preserve shared services and existing deployment identities.
2. Build unique retained `api`, `studio` and `operator` image tags using
   `Dockerfile.typescript`. Qualify the actual images with an isolated database,
   including existing-menu and new-flow desktop/mobile workflows.
3. Package image archives, checksums, qualification and a manifest. Preserve
   the exact live production overlay. Keep credentials outside the package.
4. On the VM, verify checksums, save a fresh protected PostgreSQL dump and
   checksum, and prove that dump restores in a separate isolated container.
   Record protected configuration and existing-row fingerprints.
5. Load images and verify their filesystem layers/effective configuration.
   Use the staged release's guarded
   [`scripts/deploy-gcp.sh`](../scripts/deploy-gcp.sh), retained images and
   explicit Google/production flags. This UI repair requires **no migration**.
6. Require healthy application images, unchanged existing data/configuration
   and shared resources, correct production readiness, public HTTPS and
   desktop/mobile Google handoff. Only then atomically promote
   `/opt/servinexa/current` and retain `deployment-acceptance.json`.

The wrapper's `--environment development` selects this retained stack identity;
`--production-web-chat` selects its effective production composition. Do not
change the environment file to bypass these guards. Review
`bash scripts/deploy-gcp.sh --help` for the required confirmation, protected
configuration, `--no-build`, `--dry-run` and backup-attestation flags.
The wrapper does not itself create or prove a backup.

For an explicitly approved rollback, use the previous accepted release's
composition and retained image tag with the wrapper's `rollback` action and
the same Google/production safeguards. Re-run internal/public acceptance before
atomically restoring the `current` link. Rollback changes application images,
not database schema; a database restore requires a separate recovery decision.

Never use `docker compose down -v`, blanket pruning, baseline reprovisioning or
shared PostgreSQL/Java changes as part of a Studio release.

## Read-only OS verification

Run these commands through the existing approved SSH connection on the VM:

```bash
readlink -f /opt/servinexa/current
systemctl is-active nginx docker containerd postgresql@15-main certbot.timer
sudo -n docker ps \
  --filter label=com.docker.compose.project=servinexa-demo-honestytech \
  --format '{{.Names}} | {{.Image}} | {{.Status}} | {{.Ports}}'
curl --fail --silent --show-error http://127.0.0.1:8120/ready
```

The accepted release link, all three application image tags and their healthy
states must agree. Readiness must report `mode: production`,
`production_enabled: true` and `production_scope: web_chat_capability_free`.
Inspect the accepted release's manifest and acceptance record for detailed
evidence; do not dump container environments to verify a release.

## Visual verification

Open <https://servinexa.honestytech.cd/studio>, sign in and open the intended
app's **Menu Studio**. Hard-refresh with **Cmd+Shift+R** on macOS or
**Ctrl+Shift+R** on Windows/Linux.

Existing and new menus should open directly in the modern canvas, with compact
icon controls, a right-side **Flow settings** drawer and a separate **Simulator**.
There should be no permanent left Node/Settings inspector, no required
**Design on canvas** button and no React Flow attribution. Opening a menu
must not rewrite, save, publish or activate it.

The `base v…` indicator is a **menu version**, not an application deployment
version. Browser appearance alone does not prove which images are running;
use the OS verification above to identify the accepted deployment.

Historical cutover inventory is retained in
[`gcp-private-demo-deployment.md`](readiness/gcp-private-demo-deployment.md).
Do not treat its older authentication or release snapshot as current state.
