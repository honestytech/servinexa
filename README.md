# Servinexa

Configurable conversational workflows with a visual Studio, a TypeScript
Runtime and an operator console.

- **Studio:** https://servinexa.com/studio
- **Admin:** https://servinexa.com/admin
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

### Studio menu files

In **Menu Studio > Saved drafts**, import a UTF-8 `.studio.json` file (up to
800 KB) as a new saved draft, or export the current menu. Import never publishes
or executes a workflow. Unsaved API previews, connection settings and menu edits
require replacement consent. Pending or unknown Sandbox API tests must be
reconciled before importing; use their check-without-resending control.
Imported connection IDs are preserved, but connections missing from the
destination app are flagged for reconfiguration in **Applications & Actions**.
Connection checks resolve only referenced IDs through a bounded, tenant/app-scoped
lookup, without loading or locking the full workspace. Loading and unavailable
checks do not claim a saved connection is missing.

## Customer starter templates

In **Create app > Menu source > Experience template**, choose an English `(EN)`
or French `(FR)` starter. Six journeys are available in both languages
(12 templates):

| Starter                                            | Included flow                                                                                                               |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Job alerts / Alertes emploi                        | CDF/USD selection, five job domains, daily/weekly/monthly/yearly validity, review and confirmation                          |
| Customer support request / Demande d'assistance    | Issue category, private description and request review                                                                      |
| Appointment request / Demande de rendez-vous       | Service selection, preferred date/time, review, change date and confirmation                                                |
| Order status lookup / Suivi de commande            | Private order reference, status-routing branches and an explicit API-not-connected fallback                                 |
| Offers and subscriptions / Offres et souscriptions | Currency, activate/deactivate, one editable item list, daily/weekly/monthly/yearly periods, payment method and confirmation |
| Utility bill payment / Paiement de factures        | Electricity/water/internet, private billing reference, API lookup routing and payment review; no invented invoice           |

Each creates an independent editable Sandbox draft, not an activated service.
JobAlert prices are deliberately **unconfigured**: set `cdf_daily_price`,
`cdf_weekly_price`, `cdf_monthly_price`, `cdf_annual_price` and their `usd_…` counterparts in shared
variables. No template creates a subscription, takes payment, submits a ticket,
books an appointment or invents a live order result. Configure real integrations
using the [bounded Sandbox HTTPS path](docs/sandbox-http-integrations.md).

For Offers and subscriptions, edit `offer_1_name`, `offer_2_name` and
`offer_3_name` in shared variables: the list and confirmation use the same names.
The example items are News alerts, Job alerts and Learning tips, not separate
Offer/Bundle/Service categories. Configure the shared period prices for CDF and
USD; these tariffs apply to all three items. For different item tariffs, duplicate
the period step and point each item to its own prices. Deactivation has its own confirmation
and never visits the payment path. Utility bill payment defaults to
`bill_status=not_connected`; connect your lookup and map `bill_status=found`
and `amount` before using its payment-review branch.

After creation, choose **Open workspace > Menu Studio**: the new app's template
draft opens automatically. Use **Saved drafts** to select another saved revision.
Customize the independent copy rather than the catalogue source; catalogue
updates never rewrite existing apps or drafts.

**Menu Studio > Real API testing** opens the separate real-workflow panel.
On self-service installations, authorize your public HTTPS API when saving its
connection; the server resolves and pins public IPv4 addresses without manual
hostname approval. Save and publish the Sandbox workflow, configure isolated
test credentials and explicitly confirm each real action. The ordinary phone
simulator remains mock-only; private-network APIs need a separately qualified
connection.

Name your draft and use **Save draft** for permanent server storage. Applied
working changes can recover across session expiry and Google reauthentication
in the same browser tab for up to 24 hours, only after the same author and
workspace are verified and the app is authorized again. This recovery excludes
unapplied editor text, credentials and simulator state; explicit sign-out or
confirmed workspace discard clears it. Tab recovery is not a permanent save.
Choices are sorted numerically by their input keys when **Apply step** is used;
labels, routes and variable assignments remain attached to their choices.

In **Menu Studio**, use **Export menu** to download the current valid working
experience as a `.studio.json` file, including its capability contracts, canvas
positions/names and public API setup. Export does not save working changes.
Open **Saved drafts**, use **Import menu**, choose a `.studio.json` file of at most 800 KB, name the draft
and select **Validate and save draft**. Confirm replacement if you have unsaved
menu changes. Server validation and the current app's version/permission checks
must pass before the new draft replaces your working copy. Existing drafts and
publications are retained. The file contains no stored credentials, channel
bindings or simulator state; app-scoped connection references may need
reconfiguration in the destination app. Import/export never publishes a version,
executes an API action or activates a channel.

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
