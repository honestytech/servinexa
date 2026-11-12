# Servinexa

Configurable conversational workflows with a visual Studio, a TypeScript
Runtime and an operator console.

- **Studio:** https://servinexa.honestytech.cd/studio
- **Admin:** https://servinexa.honestytech.cd/admin
- **Source:** https://github.com/honestytech/servinexa
- **Operations:** [actual Linux deployment, diagram and recovery](docs/deployment.md)

The deployed service uses Google authentication and restricted, capability-free
production Web Chat. A published version does not automatically enable production,
connect a carrier, send WhatsApp messages or enable external capabilities.
Private documents, anonymous website chat and external providers are not enabled
in the accepted production configuration.

Source includes later app/version availability and Sandbox/Production work; it is
not evidence that those changes are live. See
[environments and Runtime placement](docs/environments-and-runtime-placement.md)
for document-free mock preview, workspace verification and promotion boundaries.
Studio stays on GCP; customer-premises Runtime delivery remains a target, not an
available installation package.

## Local development

Use Node 26 and the pnpm version pinned in `package.json`. PostgreSQL tools
(`initdb`, `pg_ctl`, `psql`) must be available for database/browser fixtures.
Python reference tests additionally require the project's `.venv`; it is not
part of the deployed application.
The root `pnpm-lock.yaml` is authoritative for every Node workspace; run installs
from the repository root, not with npm or a frontend-local lockfile.

```bash
pnpm install --frozen-lockfile
pnpm studio:local
```

The local runner prints the owned fixture's URLs and access information. Keep
that process alive while working; stopping it removes its disposable database.
Do not use production credentials or stop somebody else's local fixture.

## Checks

```bash
pnpm verify                   # canonical packages/API typecheck, lint and unit tests
pnpm build:frontends           # Studio and Admin production builds
pnpm test:postgres            # owned PostgreSQL integration and reference assertions
pnpm test:control             # canonical control-plane integration
pnpm test:studio              # owned browser fixture and frontend regressions
```

Frontend tests/typechecks also live in the `web` and `admin-web` workspaces.
For focused runs against the same owned Studio fixture, set
`SERVINEXA_STUDIO_GREP` (a test-title regular expression, up to 1000 characters)
and optionally `SERVINEXA_STUDIO_PROJECT=desktop` or `mobile` before
`pnpm test:studio`. Omit both to qualify the full desktop/mobile matrix.
Drawer geometry also exercises a reserved 15px scrollbar gutter on overlay-scrollbar
hosts. Mock configuration checks read persisted API state, not transient notifications.
Browser PostgreSQL and private-document fixtures live in named
`test-results/postgres-studio` and `test-results/studio-documents` directories;
the runner removes only its own resources on exit.
Studio exposes native-USSD release-candidate authoring only when the authenticated
API explicitly advertises `native_ussd_configured`. A saved candidate is not
carrier execution approval or shortcode allocation; the native panel never offers
Production simulation. Without that capability, existing local behavior is unchanged.
Database and browser runners create temporary owned resources; they do not
target the live installation. See the [phase records](docs/README.md) for
specific prerequisite/reference-test details.

## Source map

| Path                   | Responsibility                                                                         |
| ---------------------- | -------------------------------------------------------------------------------------- |
| `apps/api/`            | Canonical Fastify API, authorization, orchestration, persistence and production policy |
| `packages/contracts/`  | Shared experience and invocation contracts                                             |
| `packages/runtime/`    | Pure deterministic workflow transitions                                                |
| `packages/api-client/` | Shared browser clients and error semantics                                             |
| `web/`                 | Customer Studio, canonical canvas and local simulator                                  |
| `admin-web/`           | Operator console                                                                       |
| `tests/`               | TypeScript behavior, HTTP, persistence, browser and reference comparisons              |
| `ussd_app/`            | Frozen Python reference; not the production service                                    |

## Guides

- [Architecture and ownership](ARCHITECTURE.md)
- [UI design invariants](DESIGN.md)
- [Documentation index](docs/README.md)
- [Production deployment](docs/deployment.md)
- [Legacy retirement and retained compatibility identities](docs/legacy-retirement.md)

Use `scripts/deploy-production.sh` for the installed production stack.
The older `deploy-gcp.sh` and `demo` recipes are reference/simulation tooling,
not the current production entry point. Never run schema creation, regenerate
keys or replace the existing volume as a naming cleanup.
