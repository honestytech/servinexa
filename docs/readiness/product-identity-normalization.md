# Servinexa product identity and codebase normalization

Servinexa is the official product at https://servinexa.honestytech.cd.
This change is local source normalization, not production authentication,
provider activation or permission to deploy.

## Source structure and behavior

| Location | Responsibility |
|---|---|
| `apps/api/src/bootstrap/server.ts` | Neutral server entrypoint, readiness and `servinexa.*` lifecycle/HTTP events. |
| `apps/api/src/bootstrap/platform.ts` | PostgreSQL-backed application composition. The currently supported composition explicitly selects restricted simulation adapters. |
| `apps/api/src/bootstrap/{schema,provision}.ts` | Existing schema verification and explicitly approved provisioning; immutable ownership checks and migration SQL bytes/order are unchanged. |
| `apps/api/src/config/deployment.ts` | Deployment identity/database validation, alias normalization and unchanged signing-key digest calculation. |
| `apps/api/src/simulation/{config,adapters}.ts` | Synthetic credential validation, development identities, workflow samples and simulated channel adapters. These remain non-production. |

The old `src/demo/` entrypoints moved; imports, package start/migration commands,
Docker entrypoints and integration tests use the new locations. API package
commands are now `start` and `migrate`. The generic Runtime, authorization rules,
IDs, signatures, channel behavior and immutable publications are not changed.
No production composition was added.

Customer/operator package identities are `@servinexa/studio-web` and
`@servinexa/operator-web`. Active page titles/chrome and EN/FR translations use
Servinexa in both canonical and legacy presentation branches. Simulation notices
remain truthful. Language selection uses `servinexa-language`, retaining
`signal-studio-language` as a read fallback when no valid neutral preference
exists. Existing neutral cookie/storage preferences take precedence, and subsequent
writes use only the neutral key; customer-authored content is not translated.

Future runtime images copy only the three required JSON workflow samples and
exclude compiled `*.test.*` modules. Original media, samples, fixtures and Python
references remain in source.

## Configuration and compatibility

| Neutral name | Temporary legacy alias |
|---|---|
| `SERVINEXA_HOST` | `DEMO_HOST` |
| `API_PORT` | `DEMO_API_PORT` |
| `STUDIO_PORT` | `DEMO_STUDIO_PORT` |
| `OPERATOR_PORT` | `DEMO_OPERATOR_PORT` |
| `TARGET_PLATFORM` | `DEMO_PLATFORM` |

The deployment loader and guarded wrapper accept either form, accept identical
pairs, and reject contradictory pairs, including an explicitly empty neutral
value contradicting a legacy value. Errors name variables, never their values.
The configuration generator/example now use neutral names.

**Use `scripts/deploy-gcp.sh` for deployment.** It resolves aliases from the selected
owner-only environment file and exports canonical values to Compose, ignoring
ambient host/port/platform overrides. Raw Compose requires the neutral names;
legacy-only files must go through the wrapper. Required architecture/port checks,
host/project verification, explicit approval and backup/migration guards remain.
Do not bypass the wrapper or print a credential-bearing `docker compose config`.

The installed `.env.servinexa-demo`, `demo-access.json` and Basic-auth files are
not renamed or regenerated. Do not run `create-demo-config.mjs` over existing
credentials. `DEMO_*` credential names and their required prefixes remain
intentional restricted-simulation configuration, not production secrets.

## Intentional remaining demo, mock and legacy names

- `compose.gcp.demo.yml`, `--stack servinexa-demo`, `--confirm-demo`, retained
  image repository names, physical PostgreSQL identifiers and schema approval
  variables preserve deployment compatibility.
- `SERVINEXA_MODE=private_demo`, `SERVINEXA_PRIVATE_DEMO`, development identities,
  fixture credentials and simulated provider accounts remain explicit guards.
  Changing branding must never activate them in production.
- `MockCapabilityExecutor`, `executeMock`, `deterministic_mock`, `.mock.json`,
  fixture TLS/loopback controls and safe simulators remain unchanged.
- Existing workflow/account/actor IDs, `mock-reference-001`, signed results,
  publications, audit history and migration files are not cosmetically rewritten.
- Historical readiness/architecture evidence and original media retain original
  names. Frozen Python/equivalence references remain available.
- Old deployment recipes and the `signalstudio-app` bridge are not deleted.
  Shared PostgreSQL still depends on that bridge; retirement is separate work.

## Production authentication risks remain

The current API explicitly requires development/private simulation mode and
refuses production/provider credentials. `simulationAdapters` uses the existing
`DevelopmentControlIdentity`, whose static bearers have no server-side expiry
or logout revocation. Neutral bootstrap names do not change this behavior.
Local OIDC and carrier/webhook fixtures are not a production identity strategy.

Production needs an independently approved verified identity/session lifecycle,
tenant memberships, operator allowlists, provider authentication and secret
custody. Keep the private perimeter until replacement access is verified.
Preserve signing keys for recovery; naming normalization is not key rotation.
The prior security/header, tenant, recovery, capacity and real-provider acceptance
gates remain independent.

## Local verification

Run with the repository's Node 26 / pnpm toolchain and local PostgreSQL tools:

```sh
pnpm typecheck
pnpm lint
pnpm test
.venv/bin/python -m pytest -q tests/test_deploy_gcp.py
pnpm test:postgres
pnpm --filter @servinexa/studio-web test
pnpm build:frontends
pnpm --filter @servinexa/studio-web --filter @servinexa/operator-web -r typecheck
pnpm test:studio
cd web && pnpm exec playwright test a11y/workspace.spec.ts --grep 'all customer screens localize'
```

PostgreSQL and Studio runners provision and remove their own loopback clusters;
they reject external database URLs. Browser scenarios cover desktop/mobile
branding, preference migration, drafts, validation/publication, authorization,
English/French chat, mock results, USSD and simulated WhatsApp.

Additional local qualification compares old/new Compose output using synthetic
configuration, checks migration SQL hashes, and restores an old-image-created
synthetic backup into disposable PostgreSQL 16. The restored dataset must pass
new-image readiness, record fingerprint checks and old-image rollback readiness.
No live backup or live credential retrieval is needed for this qualification.

### Recorded results, 2026-11-09

| Check | Result |
|---|---|
| Strict backend/workspace and both frontend TypeScript checks | PASS |
| ESLint, zero warnings | PASS |
| Backend/unit/equivalence tests | 247 passed |
| PostgreSQL TypeScript integration tests | 150 passed |
| Python PostgreSQL/reference tests | 202 passed; existing deprecation warnings only |
| Deployment wrapper tests | 53 passed, including neutral/legacy aliases and conflict rejection |
| Frontend unit tests | 111 passed |
| Both frontend production builds | PASS |
| Canonical desktop/mobile browser workflows | 12 passed |
| Additional desktop/mobile EN/FR preference/accessibility scenarios | 2 passed |
| Real Compose configuration and guarded wrapper dry-runs | PASS for neutral and legacy-only input; resource/credential/limit equivalence |
| Normalized Linux AMD64 API image build/import/content isolation | PASS |
| Old-image synthetic backup to normalized-image recovery | PASS; 11 complete table fingerprints including immutable metadata unchanged |
| Re-provisioning/old-image startup rollback on restored synthetic data | PASS; no fingerprint changes |
| Migration SQL, pure Runtime, authorization and Nginx template bytes | Unchanged |

This is local evidence, not live deployment or production-readiness acceptance.
The local API qualification image is `servinexa-normalization-api:local-20261109`;
it is not a new deployed release tag. All owned recovery containers/networks and
disposable PostgreSQL/browser helpers were removed after qualification.

## Exact proposed GCP rollout: separate approval required

The following is a runbook, **not an authorization or a command already executed**.
Choose a unique reviewed release tag; never overwrite `20261109T042339Z`.

1. Retain the old release `/opt/servinexa/releases/20261109T042339Z`, old image
   archive/checksums and current protected configuration. Build/qualify all three
   `linux/amd64` targets locally with the same new tag:
   `servinexa-demo-api:$NEW_TAG`, `servinexa-demo-studio:$NEW_TAG`,
   `servinexa-demo-operator:$NEW_TAG`. Review/export/checksum the image set and
   minimal release bundle. Transfer only after explicit deployment authorization;
   never include live secrets in that bundle.
2. On the approved VM, stage `/opt/servinexa/releases/$NEW_TAG`, verify bundle/image
   checksums and load the retained new images. Do not edit the installed old
   release. Record current images, volume mount, network identities and the
   protected environment-file checksum without printing its contents.
3. Before replacement, obtain a fresh protected custom-format backup using the
   current database container and verify a local isolated restore. Confirm the
   app/version/journal/metadata fingerprints and no active simulation operations.
   Do not rely only on a backup TOC.
4. Verify the existing project, service names, DB mount, role/database and key/schema
   digests. Dry-run the exact new wrapper command below first. Do not invoke
   `migrate`, `provision`, the mutating workflow checker or a config generator.
5. After approval, replace **only** the three application services:

```sh
NEW_TAG=<reviewed-unique-release-tag>
NEW_RELEASE=/opt/servinexa/releases/$NEW_TAG
bash "$NEW_RELEASE/scripts/deploy-gcp.sh" deploy \
  --environment development \
  --env-file /opt/servinexa/shared/.env.servinexa-demo \
  --version "$NEW_TAG" --stack servinexa-demo --nginx --no-build \
  --confirm-demo servinexa-demo-honestytech
```

The wrapper uses the exact existing Compose project and `up --no-deps --no-build
--pull never` for `api`, `studio`, `operator`. The database service, data volume,
Nginx, certificate renewal and shared services are not restarted or changed.

6. Require healthy containers, local readiness, valid HTTPS and authorized
   `/portal`, `/studio`, `/admin` routing, EN/FR preference retention and unchanged
   publication/journal/metadata fingerprints. Synthetic write-based acceptance
   needs explicit approval separate from read-only checks. Only then update
   `/opt/servinexa/current` to the new release and record the actual acceptance.

Never change these identities during this rollout:
`servinexa-demo-honestytech`,
`servinexa-demo-honestytech_demo-postgres`,
`servinexa_demo` database/role, `servinexa_demo_metadata`, existing networks and
credential/signing-key paths/values. Baseline SQL comment/content changes alter
the schema digest and are prohibited. The `signalstudio-app` bridge and JobAlert/
Messaging/shared PostgreSQL are outside this rollout.

## Exact rollback

Abort on configuration conflicts, resource/digest mismatch, missing old images,
failed backup restore, unhealthy application services or changed record
fingerprints. No automatic rollback or database downgrade is performed.

Use the **old release's** wrapper and Compose file, not the new migrator:

```sh
bash /opt/servinexa/releases/20261109T042339Z/scripts/deploy-gcp.sh rollback \
  --environment development \
  --env-file /opt/servinexa/shared/.env.servinexa-demo \
  --version 20261109T042339Z --stack servinexa-demo --nginx --no-build \
  --confirm-demo servinexa-demo-honestytech
```

Verify the old image readiness, routes, original volume mount and record
fingerprints; return `/opt/servinexa/current` to the retained old release if it was
advanced. Keep the existing environment file in its legacy-compatible form during
the rollout window so the old wrapper remains usable. Neutral-only credential
configuration migration, resource renaming, DNS/certificate edits and signing-key
rotation are not part of this rollout.

This normalization performs no schema migration, so rollback needs no database
restore. If unexpected data modification occurs, stop and investigate; do not
silently overwrite newer records with the backup.
