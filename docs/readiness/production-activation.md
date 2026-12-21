# Scoped production activation

## Customer-owned channel menus (source, not deployed)

A server-revalidated workspace administrator can activate or roll back immutable
menus on an already verified, owned WhatsApp number or configured USSD service
without a new Operator decision for each publication. The recorded authorization
method is `channel_owner`; request bodies cannot attest ownership. Changing a menu
does not transfer its number, shortcode, workspace or provider credentials.

Menu revisions may reuse the exact previously approved operation contracts.
New or modified operations, including payment operations, retain the existing
approval path. Workspace verification, provider approval, commercial entitlement,
availability, suspension, explicit platform restrictions and grant expiry remain
enforced. Revoking a channel publication prevents a customer from circumventing
that decision with another publication, even before static routing has been
registered. An explicit Operator approval of an eligible replacement clears the
channel restriction with an immutable, decision-linked audit event; it does not
activate or rewrite the revoked, possibly unpublished publication.
An expired or revoked replacement never silently restores the previous live menu.

WhatsApp uses the managed registry to supersede a retained static template,
fencing pending static work and preserving its Graph version and address pins.
Static commerce-enabled templates cannot yet be converted to managed menus:
unsupported replacements are denied rather than losing catalog or order behavior.
USSD retains its authenticated service routing and selects the owner-authorized
publication using a transactionally allocated channel revision for both customer
and Operator approvals, not wall-clock ordering. Selection is rechecked under
execution authority after the session lock. Existing session IDs and receipts
survive menu changes; superseded sessions cannot execute a replacement menu.
Studio exposes paginated USSD publication selection and scoped activation for
configured services, including read-only decision inspection. Legacy native
deployments remain pinned to their existing binding. Protected configuration must
not assign the same tenant/app/service identity to multiple authenticated gateways.
Recorded workspace market qualification remains authoritative for USSD admission.
Changes retain immutable publications, audit and request history.
No provider payment is initiated, no existing migration is rewritten, and source
implementation alone neither deploys this policy nor activates a live channel.
Before rollout, explicitly run the existing scoped-production schema provisioner:
the additive `0005_customer_channel_menus.sql` retains all channel records
and historical SQL bytes while allowing same-owner bindings for multiple versions.
It keeps account/service ownership guards and rejects cross-application reuse.
The subsequent `0006_local_ussd_identity.sql` preserves unambiguous local USSD
bindings without changing any preceding migration bytes.
`0007_channel_menu_heads.sql` backfills indexed USSD selections, including revoked
heads, and adds bounded ownership/restriction lookup indexes. Routine admission
does not allocate revisions or scan retained menu history.
`0008_channel_controls.sql` adds indexed live-session retirement and durable,
audited channel restrictions, backfilling historical revocations without changing
existing grants or preceding SQL bytes.
Startup refuses an unqualified schema rather than upgrading it implicitly.

## App and version availability

Implemented in source; deployment is separate. See [OS deployment](../deployment.md)
for the accepted live release. A tenant administrator manages the entire app in
**App settings → Availability**, or one immutable publication in
**Versions / Audit → Manage availability**. Every change requires a reason.

| Action                        | New channel sessions                   | Existing channel sessions                      |
| ----------------------------- | -------------------------------------- | ---------------------------------------------- |
| Pause                         | Blocked                                | May continue                                   |
| Unpublish                     | Blocked                                | Subsequent requests and cached retries blocked |
| Resume / Restore availability | Allowed only when all other gates pass | Same                                           |

App-wide restrictions override version availability. Version restrictions follow
the session's pinned version, not the latest publication. Publishing another
version does not clear either restriction. Authoring and draft simulation remain
available. Immutable versions, bindings and audit records are retained; this is
not deletion. Already-admitted work can finish; unpublishing is not cancellation.

Availability never grants production approval, renews expired evidence, resumes
tenant-wide suspension or enables a provider. Other apps' production grants are
unchanged. There is no separate “deactivate” action: use Pause for new-session
maintenance or Unpublish to withdraw channel access.

The authenticated `GET` / `PUT /control/api/studio/apps/:appId/availability`
accepts an optional `version_id`. PUT requires `state` (`active`, `paused` or
`unpublished`), the current scope's `revision`, and a reason of 1–2,000 characters
without credentials. Conflicting revisions return HTTP 409. Metadata is persisted
transactionally with a scoped audit entry; no database migration is required.

External workspace approval is reused across apps and channels; provider onboarding belongs to
the customer and its provider. See the [environment and responsibility policy](../environments-and-runtime-placement.md).

## External workspace approval (source, not deployed)

An authenticated, server-revalidated Operator records the externally completed
workspace decision at
`POST /control/api/platform/tenants/:tenantId/workspace-approval`. Approval needs
the current `revision`, `state: "approved"`, a bounded non-secret `reference`,
a `reason` and a future numeric `expires_at` within one year. Revocation needs
the current revision, `state: "revoked"` and a reason. Conflicting revisions
fail rather than overwrite another operator's decision. Actor and time come
from the server, not the request.

Missing, expired or revoked approval blocks Production, including cached Runtime
retries. Sandbox authoring and mock preview remain document-free. Reapproval
does not revive an old technical grant: approve the exact publication fingerprint
again. Commercial entitlement and provider qualification are separate gates;
workspace approval never activates either.

This uses existing activation JSON and immutable production audit events; it
adds no DDL or edits to historical migrations. Historical profiles/documents
remain available but are optional and cannot establish external approval.
Before rollout, inventory any active grants and arrange explicit operator
decisions; never synthesize approvals or document metadata to preserve access.
Rollback is not an approval migration: qualify the older binary against retained
records with fail-closed expectations, without backfilling historical evidence.

## Configurable workspace commercial onboarding (source)

This is a generic workspace workflow, not a tariff or implementation tied to one
customer. Sandbox remains free, bounded and document-free. The
[commercial-team requirements and use cases](commercial-team-requirements.md)
define the operational responsibilities and remaining requirements; that document
does not imply a sales CRM, granular commercial-team RBAC or payment collection
has been implemented.

The focused commercial service persists versioned billing identity/address,
jurisdiction, ISO currency/exponent, explicitly agreed tax treatment, invoice
payment terms, Runtime placement and opaque contract references. It assumes no
country, currency, tariff, tax percentage or provider approval. Source references
and private business notes remain in server-only profile history, not response
DTOs or audit-event payloads. References are identifiers, not signed URLs.
Secret-bearing input is rejected with the shared public-content policy.

An authenticated operator publishes an immutable offer containing the exact
profile snapshot and an existing/new immutable `CommercialPlan`, validated through
the existing billing service. Only that workspace's authenticated **Developer**
account, backed by the existing internal `admin` permission, can accept its exact
offer ID. Editors, viewers, operators acting as
customers, development identities and cross-workspace identities cannot accept.
Configuration changes do not rewrite offered or accepted versions. New terms or
prices require a new offer and customer acceptance.

Developer review/acceptance lives in the existing **Billing & usage** panel,
accessible from the workspace catalogue and app navigation. It is not another
customer-facing approval chain on the simplified Production-access status page.
The separate internal Operator surface configures the workspace and offers;
it cannot accept them on the Developer's behalf.

Commercial activation requires that acceptance and an injected current
workspace-verification eligibility check (the current external workspace approval
in the production composition); suspension is operator-only. Historical private
document storage is not a commercial-activation prerequisite. Neither
commercial activation nor Runtime placement grants provider readiness or exact
publication/release authorization. Workspace business verification is reused
across apps/channels, never a new provider-specific KYC case. Invoices remain
drafts with no legal number, no automatic tax calculation and no collection.

### Composition and recovery

- Construct `PostgresCommercialOnboardingRepository(pool)`, then
  `createCommercialOnboarding({ repository, billing, clock, validateActor,
isCredential, assertWorkspaceEligible })`. `billing` is the existing
  `BillingService` public `plan`, `status` and `entitlement` port.
- Register `registerCommercialOnboarding(app, service, actor)` behind explicit
  installation configuration and the existing trusted control-identity resolver.
  The root is `/control/api/commercial/tenants/:tenant`, with bounded offer pages,
  profile, immutable offers, customer acceptances, activations and
  `POST /activations/:id/reconcile`. There is no anonymous commercial-write API.
  The production composition now wires this service when
  `SERVINEXA_COMMERCIAL_ONBOARDING=workspace`, requiring
  `SERVINEXA_BILLING=invoice_first` and `SERVINEXA_BILLING_ADMISSION=enforced`.
  The default is disabled. Authenticated `GET /control/api/commercial/config`
  reports configuration with `collection_enabled:false`. Both interfaces check
  this before reading workspace records; disabled or malformed configuration
  cannot expose active commercial forms or trigger those record requests.
- Explicitly provision
  `apps/api/migrations/commercial/0001_workspace_commercial.sql` after the existing
  control/customer schema. The separate
  `provisionCommercialOnboardingSchema` helper enforces the retained dedicated
  database/role identity and records an immutable SHA-256 schema marker;
  `verifyCommercialOnboardingSchema` verifies it without applying DDL.
  Startup verifies rather than provisions it. The separate guarded
  `dist/bootstrap/provision-commercial.js` command requires
  `SERVINEXA_COMMERCIAL_SCHEMA_APPROVED` to equal the retained deployment ID,
  verifies the existing deployment/auth/billing schemas, then provisions the
  extension. Billing independently requires its own migrations 0001–0003.
  No live provisioning or configuration change is implied by source qualification.
- Writes use serialized tenant-scoped CAS revisions and append-only history.
  Activation first commits an audited pending claim, releases its commercial
  connection/lock, calls finance with immutable stable entitlement/period IDs,
  then commits audited completion. Concurrent retries reconcile that same claim.
  Suspension/resume retain the same period for the same accepted offer/interval,
  preserving subscription deduplication.
- These are **independent commits**, not a transaction spanning commercial and
  finance repositories. A crash can leave finance active while commercial
  completion is pending. Inspect authoritative status and reconcile the same ID;
  never create a replacement to evade a pending claim. Recovery rechecks current
  workspace verification before an active finance operation. A finance revision
  conflict or revoked verification remains a visible operator reconciliation
  issue, not permission to silently rebase/reprice the request. Separate
  Production verification/release gates remain enforced throughout.
- Offer preparation also commits its immutable plan independently before the
  offer CAS. A concurrent configuration change can leave an unused immutable plan;
  it does not create an entitlement, invoice, charge or payment.

Focused source tests cover trust boundaries, exact immutable acceptance, CAS,
private-data redaction, and failure before finance, after its commit/lost response,
and before commercial completion. The owned PostgreSQL test is
`tests/postgres/commercial-onboarding.test.ts`, including a one-connection pool
to detect nested pool-client acquisition. Fluent customer review and operator
setup have English/French, role, error, busy and tenant-switch regressions in
`web/tests/commercial-onboarding.test.tsx`. These are source/owned-fixture proof,
not actual Google, live provider, live SSH or statutory invoicing acceptance.

The owned browser journey is `web/e2e/commercial-approval.spec.ts`, run through
`tests/control/workspace-approval-qualification.ts` against a fresh loopback
production-composed API and PostgreSQL. Portal assets come from an explicitly
selected local preview; business API mutations never reach that preview's
backend. Login uses synthetic sessions issued in the actual server-side store;
the explicit auth-configuration presentation stub is not Google acceptance.
The fixture checks persisted offer/acceptance/activation counts, one retained
billing period across suspension, and private-note retention versus public/audit
redaction. The browser cases also check English/French, read-only roles,
immutable-version rejection and feature-scoped accessibility/reflow. A passing
run qualifies only this bounded source increment, not a live commercial launch.

Actual selling-entity approval, agreed prices, currency/tax/payment terms,
agreement references and independent workspace/provider/release decisions are
prerequisites for each real commercial activation. Their absence for a particular
customer is not an engineering blocker to implementing and testing this generic
workflow. Automatic renewals, statutory invoicing/payment collection, granular
commercial-team permissions and customer-premises delivery remain outside this
increment; no CRM/ERP roles or modules are introduced.

## Production authorization and historical qualification

The dated records below describe earlier rollout states, not the current live
inventory. The OS deployment guide is authoritative for the accepted installation.

Release `20261109T212500Z-production-guidance` was deployed on the previous
portal origin with the additive activation schema and scoped
production composition. No tenant was activated. Google SSO, HTTP Basic, signing
keys, existing business records and shared resources are preserved.

This release retains isolated first Studio registration and the
activation schema from `20261109T201700Z-production-web-chat` without migration.
Registration creates an unverified workspace, not a production approval.

Studio now distinguishes configured production from tenant approval. Catalogue,
creation dialogs and app workspaces show the production Web Chat prerequisites,
not sandbox-only local test-code instructions. Local USSD controls are hidden
in production. Existing sandbox guidance and all activation gates are preserved.

The exact AMD64 images passed synthetic production lifecycle and desktop/mobile
interface qualification, including suspension and complete backup recovery.
A fresh protected live backup was restored before application replacement;
no database migration was required. Live image,
readiness, resource and public Google-handoff acceptance passed before promotion.
The preparation manifest remains immutable; the installed release's separate
`deployment-acceptance.json` records actual deployment. A real customer production
pilot, original-evidence review and tenant activation remain separate approvals.

## Qualified private onboarding candidate, not deployed

Candidate `20261109T222500Z-private-onboarding` adds the missing canonical
business-profile, private-document and review journey. It is not the live
release named above. Temporary SSH authorization expired before rollout; no
live schema, account, verification decision or production grant was changed.

The actual AMD64 images passed signed synthetic Google exchanges, desktop/mobile
profile editing and binary upload, original-byte Admin download, submission and
review, activation/suspension and encrypted-document recovery after complete
backup restoration. Google token/JWKS endpoints were replaced only inside owned
fixtures; no real Google user or provider was authenticated by qualification.

The implementation requires `SERVINEXA_DOCUMENTS=private_postgres` and an explicitly
provisioned document extension. Configuration defaults to disabled; the source
production overlay opts in. `DOCUMENT_RETENTION_DAYS` defaults to the existing
365-day policy and accepts 1–3650 days. AES-256-GCM uses a domain-separated HKDF
key derived from the retained execution key, with tenant/document associated
data. Neither existing key is rotated.

Only PDF, PNG and JPEG attachments up to 5 MiB are accepted, with MIME/magic
checks; these checks are not malware scanning or proof of document authenticity.
Downloads are authorized, audited, `no-store`, `nosniff` attachments. Per-tenant
limits are 20 documents/50 MiB, with a serialized 512 MiB global payload cap.
Expired retention denies downloads immediately and purges ciphertext at startup
and once per minute. Document mutation locks onboarding, checks revision and
current Google authority, invalidates verification and preserves the audit trail.
Metadata without stored bytes cannot satisfy submission or activation.

Deployment must preserve the baseline/auth/production schemas and keys, prove a
fresh protected backup restoration and explicitly run
`dist/bootstrap/provision-documents.js` with
`SERVINEXA_DOCUMENT_SCHEMA_APPROVED` equal to the existing deployment ID. The
guarded production migration command now includes that idempotent extension.
Do not use the previous migration-free signup rollout for this candidate.
Review the exact bounded upload location in
`ops/nginx.servinexa-demo.conf.example`; ordinary API body limits and the
private Studio/Admin perimeter remain unchanged. Live proxy changes, live
acceptance and current-link promotion have not been performed.

This candidate does **not** implement production carrier routing, an anonymous
website widget or unrestricted WhatsApp. The carrier profile/assigned shortcode
and the Meta-versus-BSP connection/assets remain unconfirmed.

## Anonymous website adapter (qualified locally, not deployed)

AMD64 candidate `20261110T000312Z-website-chat` passed the owned production-image
qualification recorded in
`production-release-qualification-20261110T000312Z-website-chat.json`.
This includes actual desktop/mobile connection setup, strict-CSP widget turns,
private-document review/downloads, suspension and original anonymous-proof
recovery after a full database backup restoration. Google token/JWKS endpoints
were stubbed; no real user, business, carrier or WhatsApp number was activated.
At that qualification, the live release was `20261109T212500Z-production-guidance`.
The [OS guide](../deployment.md) records the current accepted live release.

The website adapter is separate from signed-in member Web Chat and is opt-in
with `SERVINEXA_WEBSITE_CHAT=public`. The historical candidate required private
verification-document storage; current source instead uses external workspace
approval and keeps historical document storage optional. Merely publishing, enabling the adapter or saving a
connection never grants production access.

In **Applications & Actions → Website chat**, a tenant administrator selects an
immutable published version, enters a title, up to eight exact HTTPS origins
and a company privacy URL hosted on one of those origins, then saves the
connection. Paths, wildcards, opaque origins and non-HTTPS origins are rejected.
The operator sees an explicitly anonymous publication candidate and its origins
and must separately approve that exact binding/version fingerprint. Changes
to the origin list, title, privacy URL, enabled state or version invalidate the
approval and existing visitor authority.

The English/French widget runs in an isolated shadow root, provides menu and
typed-input conversations, retry recovery, completion and privacy guidance,
and does not require Google sign-in. It sends content as text, never HTML.
Its external script and stylesheet work without `unsafe-inline` or `unsafe-eval`;
the embedding site's `script-src`, `style-src` and `connect-src` policies must
allow the Servinexa origin. Example after the connection is saved:

```html
<script
  src="https://servinexa.com/servinexa-widget.js"
  data-binding="REPLACE_WITH_THE_SAVED_CONNECTION_ID"
  data-language="fr"
  defer
></script>
```

The browser uses an ephemeral 256-bit start nonce and a separate, signed
origin/binding/fingerprint/expiry-scoped proof, never a forged Google identity.
No visitor cookies or browser storage are used. Exact request receipts make
retries idempotent and reject changed replays or out-of-sequence turns.
Every new turn and cached response in current source rechecks external workspace approval,
publication fingerprint, activation expiry and suspension.

The canonical `TransitionEngine` executes the same immutable capability-free
definition in a separate atomic, encrypted anonymous-session journal. Canonical
state serialization preserves fractional values. No external actions, business
connectors, payment operations or provider mock execution are permitted.
AES-256-GCM uses a domain-separated HKDF key and authenticated scope metadata.
Sessions expire after 30 minutes and hold at most 64 turns/128 KiB of encrypted
payload. There are at most 100 retained sessions per binding, 20 new sessions
per binding per minute, and 1,000 retained sessions globally. A per-instance
20-request/second budget with burst 40 and two concurrent public operations
protects the shared API pool. Expired payloads are purged at startup and once
per minute, including when the public adapter is subsequently disabled.
Backup retention remains an independent operator policy.

Origins constrain browser embedding, not visitor identity or bot legitimacy.
Retain the reverse-proxy rate limits and normal capacity monitoring; these
bounded defaults are not a high-volume carrier or provider load certification.

For disposable localhost document testing, `pnpm studio:local` instead uses an
owned `0700` temporary folder printed at startup, with `0600` encrypted files
and authenticated attachment downloads. It needs no cloud storage or Google
configuration. Missing files cannot satisfy submission requirements; deletion,
expiry and rollback cleanup remove the encrypted payloads. Stopping the runner
removes the folder, execution key and local fixture database. Use synthetic
documents. This local filesystem composition is forbidden in production and
does not enable the anonymous production adapter in the local demo.

The guarded deployment wrapper requires both `--production-web-chat` and
`--public-website-chat`, ignores inherited feature/approval variables and
preserves an already-enabled adapter during application replacement. After
the protected backup, explicitly provision
`dist/bootstrap/provision-website-chat.js` with
`SERVINEXA_WEBSITE_SCHEMA_APPROVED` equal to the existing deployment ID.
This adds only `servinexa_website_sessions` and its immutable schema marker;
startup/readiness fail closed when the selected extension is absent.
Review only the exact public script/stylesheet and `/servinexa-public/`
locations in the Nginx example. Studio/Admin remain private, and control APIs
still require their own Google credentials.

This implementation has not been installed on the production VM. Real USSD
and WhatsApp remain outstanding pending the approved carrier contract,
assigned shortcode and Meta/BSP business assets.

Current source qualification can be repeated after the normal API/package build
with `node tests/control/website-qualification.ts`. This bounded runner owns its
own PostgreSQL cluster, API and loopback TLS proxy; it does not reuse or restart
existing previews. Chromium maps synthetic website names only inside the browser
and trusts only the fixture certificate's SPKI. No production origin/TLS policy
is relaxed and no third-party traffic is allowed. Ephemeral certificates, keys
and database files are removed; completion screenshots remain under
`web/test-results/website-production/`.

The desktop/English and mobile/French journeys use server-store-issued synthetic
nondevelopment customer/operator sessions, not real Google login. They perform
external workspace approval, publication, independent exact-origin approval,
embedded widget turns, durable replay after a deliberately corrupted upstream
success response, changed-replay and cross-origin proof rejection, expiry
recovery, changed-setting invalidation, pause and suspension against the actual
API/PostgreSQL. Only the owned API process clock advances for expiry testing.
Keyboard focus and automated WCAG A/AA checks cover the welcome and completion
states; these are not legal accessibility certification or public rollout proof.
The customer connection badge requires the current candidate fingerprint to
match its grant; customer administrators cannot self-approve production.

## Author phone preview repair (implemented, not deployed)

The phone preview previously offered a start button while the installed
production backend rejected every preview with `SANDBOX_COMPOSITION_REQUIRED`.
Source now composes a separate mock-only author adapter for authenticated tenant
administrators and editors. Business verification and production activation
are not prerequisites for previewing a draft.

Each operation revalidates Google authority and session expiry. Preview
conversations use `preview.` identities and an independently derived signing
key. Only explicitly configured exact-contract mock results are executable;
HTTP execution, real providers, publication and production grants are unchanged.
Viewer, foreign-tenant and foreign-author access remains denied. Canvas layout
changes preserve the phone session; changing its definition, capability
contracts, client or application invalidates it.

This repair is not installed live and is not included in the already-qualified
`20261110T000312Z-website-chat` images. An already-running localhost fixture must
be restarted to load backend changes. Its disposable documents and database
are removed on shutdown, so use synthetic files and re-upload them afterward.

## Supported live scope

The following describes the accepted live release, not the new locally
implemented website adapter above.

The separate production composition supports **Google-authenticated, tenant-member
Web Chat** for immutable publications with no capability contracts, capability
references, action nodes or mock responses. Menu, collection, decision and end
nodes use the existing canonical Runtime, PostgreSQL conversation journal and
idempotent channel receipts. Production conversations have a separate keyed
identity namespace and return `mode: "production"`.

This is not public anonymous chat or full legacy production parity. External HTTP
capabilities, telco/USSD, WhatsApp/Meta, payments, paid credits and production
author simulations are not implemented by this composition and remain denied.
The existing sandbox composition and its mock-only guards are unchanged.
Author simulation requires that separate sandbox; production does not silently
substitute mock execution. Existing JobAlert publications and bindings are not
promoted or changed. Do not approve payment/PIN instructions or claim an external
business operation is available merely because a workflow has no action nodes.

## Activation and revocation

An approved operator activates a specific set of 1-20 production binding/version
pairs, not the tenant's entire catalogue. Activation requires:

- Complete approved business verification, with a future review deadline.
- Current required document metadata, with valid expiry and retention dates.
- At least one tenant administrator bound to Google.
- A reference to original evidence the operator actually reviewed outside this
  portal, an audit reason and an explicit expiry.
- Eligible production Web Chat bindings belonging to that tenant.

Document-byte upload/download and automated verification are still unavailable.
An external reference is an operator attestation, not proof that this application
inspected or stored the original document bytes. This initial path requires an
already verified tenant with legitimately provisioned document metadata; it does
not complete self-service document onboarding. Do not fabricate metadata to
unblock activation.

Expiry cannot exceed 30 days, the business review deadline, or any document's
expiry/retention. Activation pins the onboarding revision, profile and document
metadata digest (including hashes), and exact binding/publication digests.
Changing verification, losing the bound administrator, expiring evidence,
archiving an application or changing a binding blocks execution. A fresh operator
approval is needed after a revision/digest change; no grant is inferred from a
workflow or a successful sign-in.

Each read, new turn and cached retry checks current eligibility and the caller's
real Google session again at the execution boundary. Profile/member review,
activation and turns serialize on the same tenant onboarding row. Publication and
member rows are locked during the turn. An already authorized turn finishes
before a concurrent suspension commits; after suspension returns, subsequent
turns and cached retries are denied. Logout and role/identity changes also deny
queued requests whose earlier authentication is stale.

Changes use compare-and-swap `revision` (initially 0), increment it and append a
complete immutable audit event, including actor, reason, evidence reference and
publication grants. Re-activation replaces the previous grant set; it is not an
implicit union. Suspended or blocked records retain their history.

## API and interfaces

All routes retain existing Google authorization and `Cache-Control: no-store`.

| Route                                                     | Authorization                    |
| --------------------------------------------------------- | -------------------------------- |
| `GET /control/api/platform/production`                    | Current tenant member            |
| `GET /control/api/platform/tenants/:tenantId/production`  | Operator or that tenant's member |
| `POST /control/api/platform/tenants/:tenantId/production` | Approved operator only           |

Activation request:

```json
{
  "revision": 0,
  "state": "active",
  "reason": "Original evidence and publication reviewed",
  "evidence_ref": "approved-external-review-reference",
  "expires_at": 1800000000,
  "grants": [
    {
      "binding_id": "00000000000000000000000000000000",
      "version_id": "11111111111111111111111111111111"
    }
  ]
}
```

IDs, reference and timestamp above are placeholders, not approved resources.
Suspension requires only the current revision, `"state": "suspended"` and a reason.
Status distinguishes configured, inactive, active, suspended and effectively
blocked states, and lists eligibility blockers and eligible publications.
The ordinary demo composition reports `configured: false` and refuses activation.

The existing Admin review screen provides separate activation/suspension
controls, evidence reference, reason, expiry and publication selection. Verification
approval alone never activates production. Studio distinguishes production
bindings and only offers the chat for a granted publication. Backend enforcement
remains authoritative if a screen becomes stale. English and French are supported.

## Provisioning and rollout gate

Do not run a live migration or replace applications just to enable a flag.
The following work requires a separately approved release:

1. Qualify new image archives and the production composition against a freshly
   restored, privately owned backup. Exercise the actual production images,
   Google customer membership and logout, UI, capacity limits, privacy/retention,
   suspension and recovery before selecting a pilot.
2. Keep deployment ID, dedicated database/role, baseline/auth metadata, keys,
   volumes, Google configuration and shared resources unchanged. Production
   startup validates the existing baseline and Google digests. Never rotate
   signing keys or initialize a new database as a mode-switch workaround.
3. Explicitly provision the new additive activation schema using the API's
   `migrate:production` command. It requires
   `SERVINEXA_PRODUCTION_SCHEMA_APPROVED` equal to the existing `DEPLOY_ID`, valid
   production configuration, the existing dedicated database/role, and already
   provisioned baseline/Google schemas. It is idempotent and provisions no grants.
   Startup does not create tables.
4. Select `SERVINEXA_MODE=production`, `NODE_ENV=production` and
   `SERVINEXA_AUTH_MODE=google` for the separately qualified production
   composition. Keep the existing protected Google configuration path.
   Explicitly map the existing execution/channel signing-key values to
   `SERVINEXA_EXECUTION_KEY` / `SERVINEXA_WHATSAPP_KEY`; these are configuration
   names, not a request for new keys or new credential copies. Existing dedicated
   `DEPLOY_ID` and PostgreSQL resource names are intentionally retained. The
   deployment wrapper requires `--production-web-chat`, the existing protected
   `--google-config`, `--confirm-production DEPLOY_ID` and `--backup-confirmed`.
   Include `compose.gcp.production.yml` in the qualified release. Migration
   additionally requires `--confirm-migration DEPLOY_ID` and provisions only the
   additive production schema. Existing resource-selection flags retain their
   dedicated demo identities; the explicit overlay selects production execution.
   Never replace an already-production API with the sandbox composition.
5. Confirm the production readiness response includes
   `production_scope: "web_chat_capability_free"`. This means the composition is
   configured, not that any tenant is approved. A tenant administrator creates
   an eligible immutable publication and production Web Chat binding; an operator
   separately reviews content and original evidence and grants that exact scope.
6. Conduct one approved pilot. Confirm customer Google access, legitimate
   verification, privacy notices, data retention and operator suspension.
   External providers and paid-credit operations require their own implementation
   and approval, not this grant.

## Recovery

Suspend the affected tenant first. Preserve the activation/event tables and all
canonical journal/receipt records in backup and restore. Replace only with a
qualified production-capable image and the same keys/configuration; schema or key
mismatch must keep startup closed. Never recover by changing the mode to bypass
authorization, replaying business operations or restoring demo-token login.
Restoring an older backup can restore older grants/sessions: keep ingress closed,
review and suspend stale grants, and revoke stale sessions before reopening.
Suspension is not a substitute for review of a restored database.

## Local checks

`pnpm build && node tests/postgres/run.ts --production` provisions and removes
its own disposable PostgreSQL cluster; external database URLs are refused. It
covers activation prerequisites, authorization, CAS, complete immutable audit,
production turns and replay, restart, publication/evidence changes, suspension
ordering, stale sessions and sandbox/provider isolation, plus existing platform,
Google, channel and additive-schema regressions. UI tests are in
`web/tests/production-activation.test.tsx` and
`web/tests/operator-canonical.test.tsx`. Local qualification is not evidence of
real provider activation, production load qualification or a deployed release.
