# Legacy retirement

The live application is the TypeScript API and two Next.js frontends.
Python is not installed in the production images and is not an API fallback.
Use [OS deployment](deployment.md) for running services and recovery.

## What is retired from the production path

- Production deploys through `scripts/deploy-production.sh` and
  `compose.gcp.servinexa.yml`, not the legacy/private-simulation deployment helper.
- The production deployer has no legacy stack, Python, build, provisioning,
  migration or provider-enabling option.
- Production uses `servinexa-*` image names and the `servinexa-honestytech`
  Compose project. Protected configuration uses `.env.servinexa` and `access.json`.
- Old Python proxy prefixes remain denied. Canonical Studio and Admin never
  silently call the reference service.

The root `pnpm-lock.yaml` is the authoritative Node dependency graph. The obsolete
`web/package-lock.json` was removed after verifying that canonical CI/image builds
and Python oracles do not consume it. The historical `web/Dockerfile` and
`compose.yml`/legacy `compose.gcp.yml` npm build recipes are retained as reference,
not supported rebuild paths; their npm lock is no longer supplied. Use root pnpm
installs and the `studio` target in `Dockerfile.typescript` for qualified Studio
builds. Frozen wrapper tests simulate Docker and do not install frontend packages.
Retained production images, Python dependencies and reference behavior are unchanged.

## What must not be deleted yet

| Code or identity                                     | Current dependency                                                          | Removal gate                                                                                                                                                              |
| ---------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ussd_app/`, Python dependencies                     | Python oracles in `tests/equivalence/`, `tests/http/` and `tests/postgres/` | Replace differential coverage with reviewed independent vectors for canonical numbers, Runtime, HTTP, persistence and recovery; prove equivalent coverage before deletion |
| `web/components/menu-editor.tsx`, `menu-graph.tsx`   | Noncanonical reference UI and its tests                                     | Port any unique workflow/accessibility coverage to canonical tests, then remove the reference entry points and components together                                        |
| `admin-web/components/legacy-operator.tsx`           | **Current Admin entry point**                                               | This name is misleading, not evidence of dead code; preserve behavior and imports during a separately built/qualified rename                                              |
| Legacy menu import/projection                        | Existing customer menu definitions and migration fixtures                   | Retain import/read compatibility until stored definitions and round-trip behavior have an approved migration                                                              |
| Old deployment recipes and wrapper                   | Simulation, historical recovery and wrapper tests                           | Keep reference-only; remove obsolete selectors and recipes with their targeted tests, not by deleting unrelated Runtime coverage                                          |
| `servinexa_demo`, database role, volume and metadata | Existing persistent data and immutable deployment/key-digest checks         | Separate backed-up migration; never disable immutable triggers or reinitialize storage for cosmetic naming                                                                |
| Old certificate webroot                              | Existing Certbot renewal configuration                                      | Migrate and dry-run renewal separately; do not rename certificate paths during application cleanup                                                                        |

`demo` and `mock` remain correct names for synthetic fixtures, local simulation
and example flows. Historical names inside immutable records are provenance,
not the application's current runtime mode.

## Step 1: canonical CI boundary

The [CI workflow](../.github/workflows/ci.yml) maintains Node 26 and the pinned
pnpm workspace: canonical types/lint/behavior, both frontend builds/typechecks,
owned PostgreSQL/reference assertions and canonical desktop/mobile browser checks.
Python is prepared only for jobs that invoke frozen references, not as the
production backend or a standalone legacy lint/test gate.

The runners create their own disposable database and browser services; no
production credentials, deployment or external provider calls are configured.
The existing historical frontend build-composition flag does not enable
simulation authentication or alter the production API.

## Remaining removal order

1. Replace reference-only frontend tests with canonical equivalents and remove
   unsupported reference routes/components as one bounded change.
2. Extract independent golden vectors, remove Python oracles, then remove the
   frozen application, Alembic/reference deployment recipes and unused dependencies.
3. Handle storage and certificate naming separately from code deletion.

Each step requires an import/reference audit, relevant regressions and a
qualified production build. Do not equate an old filename with unused code,
delete publication/audit history, or change migration SQL bytes/digests.
