# Servinexa branding: application-only release

Prepared release: **20261109T064825Z-normalization**.
Previous release: **20261109T042339Z**.
Target: `airtel-vas / africa-south1-b / airtel-4308`, existing
`https://servinexa.honestytech.cd`.

**This is a proposed runbook, not deployment authorization. No cloud commands
in this document were executed during preparation.**

## Scope and compatibility

Replace only API, Studio and operator images using the existing wrapper and
Compose project `servinexa-demo-honestytech`. Keep the old image set and old
release directory. No migration, provisioner, provider activation, database
replacement, secret generation, key rotation, DNS, Nginx or renewal change.

The bundle intentionally contains only the Compose file, existing guarded
wrapper, read-only fingerprint query, release manifest and readiness evidence.
It is **not a rebuildable source checkout**: always use `--no-build`.
The SQL query is an operational read-only comparison, not a migration.

Preserve the database service/container, `servinexa_demo` role/database,
`servinexa-demo-honestytech_demo-postgres` volume, metadata, ingress/internal
networks, `signalstudio-app` bridge, shared PostgreSQL, JobAlert and Messaging.
Keep existing credential and certificate paths, including:

- `/opt/servinexa/shared/.env.servinexa-demo`
- `/opt/servinexa/shared/demo-access.json`
- Existing Basic-auth files, signing keys and renewal configuration

Use the neutral effective variables `SERVINEXA_HOST`, `API_PORT`, `STUDIO_PORT`,
`OPERATOR_PORT`, `TARGET_PLATFORM`. The new wrapper explicitly resolves legacy
aliases and rejects conflicts. **Do not rewrite the live environment file**:
keep its legacy-compatible keys for the old wrapper throughout the rollback
window. This compatibility exception preserves rollback; it is not permission
to regenerate or copy credential values into another file.

The running mode remains `private_demo`, `NODE_ENV=development`, with real
providers forbidden. Branding does not provide production identity, expiring
sessions or production WhatsApp.

## Release artifacts and local evidence

The visible local directory is:

```text
/Users/cmbuyamba/backend-projects/servinexa-release-20261109T064825Z-normalization
```

It contains `application-bundle.tar.gz`, `application-images.tar.gz`,
`release-manifest.json`, `SHA256SUMS`, this runbook and local qualification/
recovery results. `SHA256SUMS` is the integrity reference for transfer. Compare
image IDs with the manifest after loading; never reuse this tag for other bytes.
No live secret file, synthetic credential file, TLS private key or database dump
belongs in this directory or either archive.

The local qualification uses the actual three Linux AMD64 images, disposable
PostgreSQL and the unchanged Nginx template with local-only upstreams and a
synthetic certificate. It checks routes/assets, Basic/bearer separation, roles,
desktop/mobile sign-in/out and EN/FR Web Chat, mocked results, simulated USSD/
WhatsApp, restart persistence and retained old images. Certificate validation
here proves local TLS wiring, **not the current live certificate**.

The exact new API image is also checked with an old-image-created synthetic
backup: restore, table fingerprints including immutable metadata, new startup,
EN/FR session reads, idempotent provisioning locally, and old-image startup
rollback. No live provisioning is authorized by that local test.

Full normalization checks are recorded in
`docs/readiness/product-identity-normalization.md`; exact image qualification
and recovery outputs accompany this release. Native Meta compatibility is
assessed separately in `docs/readiness/whatsapp-cloud-api-readiness.md`.

### Recorded release verification

| Check | Result |
|---|---|
| Three uniquely tagged Linux AMD64 application images | PASS |
| Local pinned TLS, Nginx syntax, root redirect, five UI routes and assets | PASS |
| Independent Basic/bearer authentication and role rejection | PASS |
| Real-image desktop/mobile portal login/logout, Studio and operator access | PASS |
| Real-image EN/FR Web Chat confirmation and mocked result | PASS |
| Simulated USSD/WhatsApp, immutable publication and delivery receipt | PASS |
| Database/API restart with all public table/sequence fingerprints preserved | PASS |
| Old-image synthetic backup restored; exact new API startup and old-image rollback | PASS; 11 complete table fingerprints including immutable metadata |
| Prior image set retained; protected core/SQL/Nginx source | PASS; 45 files byte-identical to pre-normalization baseline |
| Strict root TypeScript, focused ESLint, PostgreSQL channel/reference regression | PASS; 33 TypeScript and 33 Python tests |
| Previous full normalization checks | PASS, retained evidence; not relabeled as a new full-suite run |
| Current live TLS/routing, capacity and fresh live backup restoration | NOT TESTED during preparation; rollout gates |
| Live mutation-based channel acceptance | NOT TESTED; separate scoped approval required |
| GCP application replacement or Meta activation | NOT PERFORMED |

Browser API requests were paced below the unchanged Nginx rate limit; the
qualification did not disable or loosen the perimeter.

## Gates before any cloud action

Require explicit approval of **this application-only release** first. Stop for
an unexpected current release, mismatched image/volume/key/schema identity,
insufficient capacity, failed backup/restore, unhealthy shared services or any
required secret/configuration change. Do not repair those conditions by
pruning Docker, changing resources, migrating the database or rotating keys.

The wrapper requires at least 3 GiB spare RAM and 8 GiB spare deployment disk
for an image-only replacement. Image transfer/loading needs additional headroom.
The isolated restore also needs its own 512 MiB allowance; verify capacity first.
No on-VM build or new GCP resource is required.

The temporary pinned SSH authorization may expire. Obtain approved renewed
access if needed; do not bypass host-key checking or modify IAM as a workaround.

## 1. Approved transfer and staging

Only after explicit approval, from the local machine with valid pinned access:

```sh
ARTIFACT_DIR=/Users/cmbuyamba/backend-projects/servinexa-release-20261109T064825Z-normalization
SSH_CONFIG=/Users/cmbuyamba/.copilot/session-state/81db1475-7093-4782-a21d-a877138ff168/files/servinexa-ssh.config
ssh -F "$SSH_CONFIG" servinexa-approved \
  'umask 077; mkdir /home/contact/servinexa-stage-20261109T064825Z-normalization'
scp -F "$SSH_CONFIG" \
  "$ARTIFACT_DIR/application-bundle.tar.gz" \
  "$ARTIFACT_DIR/application-images.tar.gz" \
  "$ARTIFACT_DIR/release-manifest.json" \
  "$ARTIFACT_DIR/SHA256SUMS" \
  servinexa-approved:/home/contact/servinexa-stage-20261109T064825Z-normalization/
ssh -F "$SSH_CONFIG" servinexa-approved
```

Run subsequent commands **on the approved VM**, not in Cloud Shell or locally:

```sh
set -euo pipefail
umask 077
NEW_TAG=20261109T064825Z-normalization
OLD_TAG=20261109T042339Z
STAGE=/home/contact/servinexa-stage-$NEW_TAG
NEW_RELEASE=/opt/servinexa/releases/$NEW_TAG
OLD_RELEASE=/opt/servinexa/releases/$OLD_TAG
ENV_FILE=/opt/servinexa/shared/.env.servinexa-demo
DB=servinexa-demo-honestytech-database-1

test "$(hostname)" = airtel-4308
test "$(readlink -f /opt/servinexa/current)" = "$OLD_RELEASE"
test -r "$ENV_FILE"
test "$(stat -c %a "$ENV_FILE")" = 600
cd "$STAGE"
sha256sum --check SHA256SUMS
test ! -e "$NEW_RELEASE"
sudo -n install -d -m 0750 -o contact -g contact "$NEW_RELEASE"
tar --no-same-owner -xzf application-bundle.tar.gz -C "$NEW_RELEASE"
cmp release-manifest.json "$NEW_RELEASE/release-manifest.json"
sudo -n docker load -i application-images.tar.gz > "$STAGE/image-load.log"

for service in api studio operator; do
  sudo -n docker image inspect "servinexa-demo-$service:$OLD_TAG" >/dev/null
done
python3 - "$STAGE/release-manifest.json" <<'PY'
import json, subprocess, sys
manifest = json.load(open(sys.argv[1]))
for item in manifest["images"]:
    image = json.loads(subprocess.check_output(
        ["sudo", "-n", "docker", "image", "inspect", item["reference"]]))[0]
    assert image["Id"] == item["id"]
    assert (image["Os"], image["Architecture"]) == ("linux", "amd64")
print("Exact new image IDs/platform verified; old images retained.")
PY
python3 - "$STAGE/release-manifest.json" <<'PY'
import json, subprocess, sys
manifest = json.load(open(sys.argv[1]))
for item in manifest["retainedPreviousImages"]:
    name = "servinexa-demo-honestytech-" + item["service"] + "-1"
    running_image = subprocess.check_output(
        ["sudo", "-n", "docker", "inspect", "--format", "{{.Image}}", name],
        text=True).strip()
    assert running_image == item["id"], "Unexpected current app image: " + name
print("Current three application images match the retained rollback set.")
PY
```

`SHA256SUMS` covers the two archives and external manifest only; the bundled
readiness files are already covered by the bundle checksum.

## 2. Protected preflight and verified fresh backup

Coordinate a pause in demonstration activity before the backup/fingerprint
window. Do not expose a new public maintenance endpoint or stop shared services.
Use safe narrow inspections, never an unfiltered `docker inspect` or `env`
that would print credentials.

```sh
sudo -n docker inspect --format '{{.State.Health.Status}}' "$DB"
test "$(sudo -n docker inspect --format '{{.State.Health.Status}}' "$DB")" = healthy
test "$(sudo -n docker inspect --format '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Name}}{{end}}{{end}}' "$DB")" \
  = servinexa-demo-honestytech_demo-postgres
sudo -n docker volume inspect --format '{{index .Labels "com.docker.compose.project"}}' \
  servinexa-demo-honestytech_demo-postgres | grep -Fx servinexa-demo-honestytech
sudo -n docker network inspect signalstudio-app >/dev/null
sudo -n sha256sum "$ENV_FILE" /opt/servinexa/shared/demo-access.json \
  /etc/nginx/sites-available/servinexa-demo \
  /etc/nginx/servinexa-demo.htpasswd \
  /opt/servinexa/shared/servinexa-demo.htpasswd \
  /etc/letsencrypt/renewal-hooks/deploy/servinexa-demo-nginx \
  > "$STAGE/protected-files.before.sha256"
sudo -n docker inspect --format '{{.Id}} {{.Image}}' "$DB" > "$STAGE/database.before"
sudo -n docker exec -i "$DB" psql -X -qAt -U servinexa_demo -d servinexa_demo \
  < "$NEW_RELEASE/ops/servinexa-release-fingerprints.sql" > "$STAGE/records.before"

BACKUP=/opt/servinexa/shared/servinexa-pre-$NEW_TAG.dump
test ! -e "$BACKUP"
sudo -n docker exec "$DB" pg_dump -Fc -U servinexa_demo -d servinexa_demo > "$BACKUP"
test -s "$BACKUP"
chmod 600 "$BACKUP"
sha256sum "$BACKUP" > "$BACKUP.sha256"
sudo -n docker exec -i "$DB" psql -X -qAt -U servinexa_demo -d servinexa_demo \
  < "$NEW_RELEASE/ops/servinexa-release-fingerprints.sql" > "$STAGE/records.after-backup"
cmp "$STAGE/records.before" "$STAGE/records.after-backup"
```

Inspect shared service health and available disk/RAM privately before proceeding.
If the database changes during the snapshot window, coordinate the activity and
repeat the backup; do not accept a mismatched fingerprint.

Restore into an exclusively owned disposable container with **no network or
host ports**. It uses no existing data volume and no live signing credentials:

```sh
RESTORE=servinexa-release-restore-$NEW_TAG
if sudo -n docker container inspect "$RESTORE" >/dev/null 2>&1; then
  printf '%s\n' 'Restore name already exists; stop, do not adopt it.' >&2
  exit 1
fi
sudo -n docker run -d --name "$RESTORE" --network none --read-only \
  --user 70:70 --cap-drop ALL --security-opt no-new-privileges:true --memory 512m \
  --label "com.servinexa.release-restore=$NEW_TAG" \
  --tmpfs /tmp:rw,noexec,nosuid,size=32m \
  --tmpfs /var/run/postgresql:rw,noexec,nosuid,uid=70,gid=70,mode=0700 \
  --tmpfs /var/lib/postgresql/data:rw,nosuid,uid=70,gid=70,mode=0700,size=256m \
  -e POSTGRES_USER=servinexa_demo -e POSTGRES_DB=servinexa_demo \
  -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16-alpine >/dev/null
trap 'sudo -n docker rm -f "$RESTORE" >/dev/null' EXIT
for attempt in $(seq 1 60); do
  if sudo -n docker exec "$RESTORE" pg_isready -U servinexa_demo -d servinexa_demo >/dev/null; then break; fi
  sleep 1
done
sudo -n docker exec "$RESTORE" pg_isready -U servinexa_demo -d servinexa_demo >/dev/null
sudo -n docker exec -i "$RESTORE" pg_restore --exit-on-error --single-transaction \
  -U servinexa_demo -d servinexa_demo < "$BACKUP" > "$STAGE/restore.log" 2>&1
sudo -n docker exec -i "$RESTORE" psql -X -qAt -U servinexa_demo -d servinexa_demo \
  < "$NEW_RELEASE/ops/servinexa-release-fingerprints.sql" > "$STAGE/records.restored"
cmp "$STAGE/records.before" "$STAGE/records.restored"
sudo -n docker rm -f "$RESTORE" >/dev/null
trap - EXIT
```

The 256 MiB disposable data allowance is intentionally bounded; a larger backup
needs a capacity review, not use of the live volume. These row hashes are
consistency checks, not cryptographic authentication; archive/backup transfer
integrity uses SHA-256. Schema compatibility additionally requires new-image
readiness against the existing immutable schema/key metadata.

## 3. Exact guarded application replacement

Dry-run first. Do not call `migrate`, `provision`, the mutating workflow checker
or the configuration generator:

```sh
sudo -n bash "$NEW_RELEASE/scripts/deploy-gcp.sh" deploy \
  --environment development --env-file "$ENV_FILE" --version "$NEW_TAG" \
  --stack servinexa-demo --nginx --no-build \
  --confirm-demo servinexa-demo-honestytech --dry-run
```

After review, the same command without `--dry-run` replaces only three apps:

```sh
sudo -n bash "$NEW_RELEASE/scripts/deploy-gcp.sh" deploy \
  --environment development --env-file "$ENV_FILE" --version "$NEW_TAG" \
  --stack servinexa-demo --nginx --no-build \
  --confirm-demo servinexa-demo-honestytech
```

The wrapper uses `up --no-deps --no-build --pull never api studio operator`;
database, migrations and Nginx are not selected.

## 4. Read-only acceptance and promotion

```sh
curl --fail --silent --show-error http://127.0.0.1:8120/ready > "$STAGE/readiness.json"
sudo -n docker inspect --format '{{.Id}} {{.Image}}' "$DB" > "$STAGE/database.after"
cmp "$STAGE/database.before" "$STAGE/database.after"
sudo -n sha256sum --check "$STAGE/protected-files.before.sha256" >/dev/null
sudo -n docker exec -i "$DB" psql -X -qAt -U servinexa_demo -d servinexa_demo \
  < "$NEW_RELEASE/ops/servinexa-release-fingerprints.sql" > "$STAGE/records.after"
cmp "$STAGE/records.before" "$STAGE/records.after"
```

Require all three application health checks, exact new image IDs, expected
loopback ports and unchanged database/volume/network identities. Verify real TLS
and redirects for `/`, `/portal`, `/studio`, `/chat`, `/admin`, assets and
independent bearer rejection. Read approved credentials only securely on the VM;
never put them in command arguments, screenshots, traces, output or documentation.
Inspect existing EN/FR conversations/publications without mutation. Check shared
PostgreSQL, JobAlert and Messaging remain healthy.

Fresh chat turns, publication, simulated USSD/WhatsApp execution and result
delivery **write live state**. They were tested locally. Repeating them live
requires explicit approval for scoped synthetic acceptance; do not silently run
the mutable checker. Label them NOT TESTED live unless that approval is given.

Only after acceptance, atomically advance the symlink:

```sh
test ! -e /opt/servinexa/current.branding-next
sudo -n ln -s "$NEW_RELEASE" /opt/servinexa/current.branding-next
sudo -n mv -Tf /opt/servinexa/current.branding-next /opt/servinexa/current
test "$(readlink -f /opt/servinexa/current)" = "$NEW_RELEASE"
```

Keep old images, archive, release directory and verified backup through the
rollback window. Do not prune or remove containers/volumes for naming consistency.

## Exact rollback

Any health, route, image, resource, digest or fingerprint failure blocks
promotion. Use the retained **old wrapper and old Compose file**, with the
unchanged legacy-compatible credential file:

```sh
sudo -n bash /opt/servinexa/releases/20261109T042339Z/scripts/deploy-gcp.sh rollback \
  --environment development \
  --env-file /opt/servinexa/shared/.env.servinexa-demo \
  --version 20261109T042339Z --stack servinexa-demo --nginx --no-build \
  --confirm-demo servinexa-demo-honestytech
```

Verify old image health/routes, the original database container/volume and
protected-file/record fingerprints. If the current symlink was promoted, return
it atomically:

```sh
test ! -e /opt/servinexa/current.branding-rollback
sudo -n ln -s /opt/servinexa/releases/20261109T042339Z /opt/servinexa/current.branding-rollback
sudo -n mv -Tf /opt/servinexa/current.branding-rollback /opt/servinexa/current
```

No schema downgrade or database restoration is needed for this naming release.
If live writes occurred, do not overwrite them with the backup: stop and
investigate. Rollback changes application images only.

## Required approvals and remaining risks

Application replacement is still awaiting explicit approval. Live synthetic
write-based acceptance needs its own scoped approval. The prior private-demo
authentication risks remain: static fixture tokens, no server-side expiry/
revocation and client-only logout. Previously noted HSTS/API-header gaps also
remain; the release intentionally does not alter Nginx or authentication rules.

Meta schema/identity/secret custody, callback exposure, account onboarding and
real-message activation are separate approvals. No approval of this release
implicitly approves WhatsApp or any real business connector.
