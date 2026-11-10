# Scoped production activation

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

Workspace KYC is reused across apps and channels; provider onboarding belongs to
the customer and its provider. See the [environment and responsibility policy](../environments-and-runtime-placement.md).

## Production authorization and historical qualification

The dated records below describe earlier rollout states, not the current live
inventory. The OS deployment guide is authoritative for the accepted installation.

Release `20261109T212500Z-production-guidance` is deployed at
https://servinexa.honestytech.cd with the additive activation schema and scoped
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
The live release remains `20261109T212500Z-production-guidance`.

The website adapter is separate from signed-in member Web Chat and is opt-in
with `SERVINEXA_WEBSITE_CHAT=public`. Private verification-document storage must
also be configured. Merely publishing, enabling the adapter or saving a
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
  src="https://servinexa.honestytech.cd/servinexa-widget.js"
  data-binding="REPLACE_WITH_THE_SAVED_CONNECTION_ID"
  data-language="fr"
  defer
></script>
```

The browser uses an ephemeral 256-bit start nonce and a separate, signed
origin/binding/fingerprint/expiry-scoped proof, never a forged Google identity.
No visitor cookies or browser storage are used. Exact request receipts make
retries idempotent and reject changed replays or out-of-sequence turns.
Every new turn and cached response rechecks current verification, evidence,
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
the protected backup and document extension, explicitly provision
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
