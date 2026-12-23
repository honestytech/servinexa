# Servinexa contributor instructions

These requirements apply to the API, Studio and Admin.
Start with `docs/README.md`, `ARCHITECTURE.md` and `DESIGN.md`.
`docs/deployment.md` describes the accepted Linux installation; phase/approval
documents record historical scope, not today's deployment status.

## Contribution scope

Owner-controlled publication is verified at a protected origin branch head:
native rules allow only GitHub user `cmbuyamba` to create or update those branches.
The trusted workflow records an Actions-issued attestation for that SHA. This
content approval persists when the branch moves or is deleted; every new SHA
needs its own proof or UI-only history validation. Attestations from other
publishers are not accepted. An older SHA without an observed attestation must
be republished to an origin branch to establish proof; unobserved historical
pushes do not grant an exception. Publishing contractor content to origin
approves that content, so do not mirror unreviewed contractor commits there.
PR authors and workflow event actors do not grant an
exception. Identical commit SHAs receive identical scope decisions against the
same base; copying owner-controlled content does not authorize edits.
Only main-based audits may publish the canonical scope approval; a different
comparison base cannot authorize merging into main.
All other contributors, administrators and bots may change all Studio and Admin
UI components, pages, styling and UI interactions, but never backend or
infrastructure. Preserve business rules, API contracts, authorization, payment
behavior, accessibility and the approved brand assets.

The enforced allowlist is `.tsx`, `.jsx` and `.css` under
`{web,admin-web}/{app,components}/`, UI component `.test.tsx` files under
`{web,admin-web}/tests/`, `web/public/servinexa-widget.{css,js}`, and raster images
(`png`, `jpg`, `jpeg`, `webp`, `gif`, `avif`) under `web/public/images/`.
API/server directories, Next server entrypoints and `.server.*` modules are
excluded. Files must be
regular, non-executable files; renames must stay inside the allowlist. Backend,
infra, auth/data libraries, contracts, provider integrations, payments, migrations,
dependencies, configuration, CI, policy and deployment are owner-only. The owner
must author any backend or infrastructure change separately.

Every introduced commit must stay within the UI allowlist against every parent,
including edits later reverted. This prevents a previously passing head from
becoming a protected-file revert when `main` advances. Rebase/squash designer
branches if updating them would otherwise bring backend changes into their merge
diffs. The guard refreshes open main PRs after main advances.
Inspection uses a bounded, shared tree cache and at most 200 uncached tree reads
per PR; squash long or complex UI histories if they exceed that budget.
Scope approval is a head-SHA-bound, policy-only GitHub deployment record in
`ui-contribution-scope`, not an application release. Main requires this approval
through a ruleset with no bypass actors. The environment permits workflow
deployments only from `main`, never pull-request merge refs. Fork job names
cannot forge this gate, and it does not rely on API-created Actions check suites
or repeatedly appended scope statuses. Approval records must not automatically
inactivate approvals for other PR heads.

Allowed component files may contain existing effects, permission checks or API
calls. The automated path check does not prove that edits inside them are
UI-only. Required owner review must reject changes to business/auth/payment
logic, network contracts or server behavior, including moving such changes into
a component to evade the path guard. These architecture checks are not a
JavaScript sandbox. Never treat a green scope check as semantic approval.

Designers contribute from forks with read/triage access, never write, maintain or
admin access to this repository. All origin branches must restrict pushes and
branch creation to `cmbuyamba`. Tags must also restrict creation, updates and
deletion to that individual user, so a writer cannot forge an Actions status
through a tagged workflow. Required CI sources must be pinned to GitHub
Actions, not arbitrary status publishers. Keep strict CI and the scope approval
in the no-bypass main ruleset. Only the trusted metadata guard may receive
`deployments: write`; it must never execute contributor code. Do not grant
designers repository write access, which would allow direct deployment API
writes. Do not exempt administrator roles,
teams or apps. Normal contributors cannot approve their own work or update the
policy. Repository/organization administrators can still administratively change
GitHub enforcement settings; do not grant designers administrative access.

Frontend rendering lives in `web/` and `admin-web/`; authoritative backend
behavior stays in `apps/api/` and protected packages. Frontends use only the public
`@servinexa/api-client` and `@servinexa/contracts` interfaces, not server source
imports. `pnpm ui:boundaries`, included in required CI, rejects backend/infra
imports, undeclared server dependencies, computed module loading, server actions
and private environment access throughout UI source. Designer PRs cannot modify
the checker, API client, contracts or frontend auth/data libraries to bypass this
separation. Server authorization remains mandatory regardless of UI state.

Out-of-scope PRs fail the policy workflow, receive no required scope approval,
and get commit-specific feedback. They remain open for UI-only corrections: GitHub's close API cannot
atomically require the inspected head, so automatic closure could reject a
corrected PR. An unverifiable scope fails closed. Allowed UI PRs still require
normal CI and `cmbuyamba` approval.
The guard runs trusted `main` code and compares immutable merge-base/head Git
trees through the base repository without checking out or executing contributor
code. Main must use a no-bypass `required_deployments` ruleset for the exact
`ui-contribution-scope` environment, alongside the three strict existing CI checks.
Do not configure a fourth scope status check. Enforce administrator checks,
prohibit force pushes and deletion, and restrict updates to `cmbuyamba`.
The owner's PR-review exception does not exempt anyone else from scope approval.

## Task and model coordination

- For substantial delegated implementation/debugging, use `gpt-6.1-sol`.
  For substantial architecture, SOLID or UI/design review, use
  `claude-opus-5.5`. These are task-routing preferences, not universal rankings.
- Keep small tasks direct. Do not spawn agents simply to change models or
  duplicate work. Routine test/build/lint agents use configured lightweight
  defaults; use independent review when the change's risk warrants it.
- If a preferred model is unavailable, use the configured available default
  and disclose the fallback. Respect explicit user choices and credit limits;
  never start a large workflow merely to obtain multiple model opinions.
- Instructions do not switch the main conversation's model. `/model auto`
  enables CLI-managed selection; do not silently change global settings.
- Track implementation, verification, deployment and external approvals
  separately. Documentation alone never closes an implementation task.

## Architecture and compatibility

- Use the TypeScript/pnpm/Fastify modular monolith and generic typed contracts.
  Studio, Connect, Runtime and future Network are logical boundaries, not four
  mandatory services. No business vertical is a required engine dependency.
- Separate domain rules, application orchestration, HTTP adapters, persistence,
  frontend rendering and providers through focused injected contracts.
- Extract by cohesive responsibility, not arbitrary line counts. Keep composition
  roots thin, separate reusable policy from orchestration, and isolate rendering
  from state/effects where that reduces coupling. Do not introduce dependency
  cycles or abstractions that only rename an existing responsibility.
- Give styles explicit foundation, shared-control or feature ownership. Preserve
  import/cascade order, specificity, responsive and accessibility behavior when
  extracting legacy styles; entrypoint stylesheets are not feature dumping grounds.
- Prefer indexed, bounded data access and atomic idempotent counters. Keep
  payment/provider control calls off the synchronous Runtime path; prove
  performance and recovery before promising capacity or service guarantees.
- Keep Runtime deterministic and free of database, network, clock, random,
  credential and AI I/O. The orchestrator owns effects and durable recovery.
- Preserve lossless JSON/canonical numbers, schema versions, epoch doubles,
  signed bigint locks, journal fencing, semantic deduplication and conflict
  protection. Unknown/ambiguous writes must never automatically redispatch.
- Python is a frozen test reference, not a production fallback. Read
  `docs/legacy-retirement.md` before deleting reference code or UI components.
- Preserve useful legacy import/projection behavior and stable authored IDs.
  Do not rewrite migration SQL bytes, immutable metadata, key digests or stored
  references as a cosmetic rename. Environment aliases reject conflicts.
- Ordinary legacy transport fixes preserve XML-RPC `USSD_MESSAGE`'s seven string
  fields: `SEQUENCE`, `END_OF_SESSION`, `LANGUAGE`, `SESSION_ID`, `SERVICE_KEY`,
  `USSD_BODY`, `MOBILE_NUMBER`. Carrier codecs, not the generic Runtime, own these.
  Platform bindings do not allocate telecom shortcodes.

## Product and trust boundaries

- Enforce tenant/app scope and role permissions server-side. Never trust a
  frontend-supplied tenant or use customer credentials for operator actions.
- Expose one customer Developer account, not a customer role catalogue or required
  team setup. It uses existing internal `admin` permissions; do not rename stored
  roles or elevate legacy `editor`/`viewer` memberships. Servinexa `operator`
  access and independent platform approvals remain separate. Business personas
  and external parties do not require extra accounts; channel end users do not
  need Studio roles.
- Servinexa is a workflow orchestration platform, not a CRM or ERP. Keep personas as
  business responsibilities; commercial features concern workspace terms,
  acceptance, activation and billing/usage, not leads, opportunities, pipelines,
  contact management, campaigns, sales forecasting or commissions.
  Do not expand platform billing into general accounting, procurement,
  inventory, HR or other ERP modules. Integrate with customer business systems
  through approved generic capabilities instead of rebuilding them.
- Keep working edits, saved drafts and immutable publications distinct.
  Preview, restore, AI proposals and saving never automatically publish.
  Draft deletion is audited and never deletes publication/audit history.
- Generate cryptographically strong resource IDs when Add is clicked; do not
  require manual IDs. Show friendly names, with full stable IDs/references and
  Copy ID in collapsed Technical details accessible to read-only users.
- Preserve verified authored content; never invent prices, enabled branches,
  PIN/payment behavior or provider success. Fixtures do not constrain arbitrary
  user-authored generic workflows.
- Preserve automatic Return precedence/history/replay semantics. Render
  history-based Return, not fabricated fixed-parent arrows.
- Connectors describe connections; actions describe operations. Keep friendly
  names, repeated name/value inputs, managed headers, secret references and
  bounded transport. Never display credentials or provider response payloads.
- Explicit connector/action tests require permission, tenant scope and
  confirmation for every real call. Unsaved sample inputs/results are temporary;
  editing, assigning or saving never executes a test.
- Secure HTTP uses exact approved origins/public IPv4 pins, original-host TLS,
  tenant-scoped secrets, bounded I/O and durable one-use fencing. Loopback and
  non-production permissions are fixture-only, not production authority.
- Google customer access uses the External audience. Operator access requires
  a verified `honestytech.cd` email **and** an explicitly allowlisted subject.
- Verification requirements remain jurisdiction-configurable. Do not equate
  uploads with authenticity/legal compliance or publication with production
  authorization. Keep evidence, expiry and audit boundaries intact.
- DRC is the first market, not a domain constraint. Keep country/currency,
  jurisdictional KYC/tax, payment-provider and residency policies configurable;
  never hardcode DRC tax or USD pricing as universal platform behavior.
- Keep Sandbox testing document-free and resource-bounded. Production business
  verification belongs to the customer/workspace, not each app or channel;
  customers complete provider-specific onboarding directly with their provider.
- Studio remains on Servinexa GCP. Only Runtime placement may vary between
  managed GCP and customer premises; neither placement grants production access.
- AI creates reviewed proposals, never automatic publication. Use configured
  OpenAI server-side; never silently switch providers or send credentials/KYC
  documents. AI credits start at zero and use audited grants, atomic reservations,
  actual settlement, retry protection and uncertain-usage reconciliation.
  Do not confuse credits with subscriptions, telco/session charges or payments.

## UI and accessibility

- Apply `DESIGN.md`'s canonical canvas-first rules to both new and existing
  legacy-compatible definitions. No opt-in, conversion, automatic editor opening,
  dirty state or publication is required simply to display a flow.
- Use genuine Fluent UI v2 React controls, theme tokens and shared components.
  No JSX inline styles or custom imitations of dropdowns.
- Keep primary actions, dialogs and expanded/mobile navigation labeled.
  Compact contextual/table actions may be icon-only with record-specific names,
  tooltips, permission explanations and 44px targets.
- Preserve keyboard navigation, visible focus, dialog focus management,
  screen readers, forced colors, enlarged text and desktop/mobile reflow.
  Automated accessibility checks do not establish legal ADA certification.
- Preserve manual positions and all routes. Use short friendly canvas headings,
  wrapped cards, local expand/collapse for long choices and history-based Return.
  Hide the return toggle when no explicit return routes exist. Choice editors
  retain values/validation when collapsed.
- Use Fluent tables with natural column sizing, wrapping and accessible mobile
  record reflow. Preserve scoped server pagination, allowlisted sorting, accurate
  totals, stable tie ordering, nulls last and visible mobile sort controls.
- Versions, Audit and Outbox retain full values and record-specific actions.
  Explain completion delivery separately from SMS/history; show next attempts
  only for pending deliveries. Cancelled loads stay on history.
- Preserve navigation collapse/expansion and unsaved state. Operator registration
  has Cancel, protects edits and clears on confirmed sign-out. Clear stale credit
  balances/history/reasons when switching users.
- Use shared Fluent badges and semantic colors without color-only meaning.
  Counts/unknown states remain neutral; configured-but-unverified is not healthy.
- Localize source-owned customer/operator UI into English/French at presentation,
  including validation, dates/numbers, tooltips and accessible names. Preserve
  authored text, names, IDs, URLs, JSON and provider output. Do not translate DOM
  content, protocol values or permission comparisons.
- Use the persisted shared language selector with native-language tooltips,
  accessible selected state and keyboard access. Language changes preserve edits.

## Operations and verification

- Live changes require current explicit approval and relevant local verification.
  A GitHub push does not deploy. Use the production-only deployer and OS guide;
  never introduce automatic deployment or infer approval from historical plans.
- Preserve credentials, signing keys, the existing database volume/identity,
  certificates, DNS and unrelated host services. Prove a fresh backup restores
  before an approved destructive change. Never run two operational workers or
  PostgreSQL containers against the same journal/storage.
- Private documents, anonymous website chat and providers remain disabled in
  the accepted production configuration. Do not enable them while cleaning names.
- Use owned isolated fixtures and synthetic data; never stop another user's
  fixture or run real load/payment/provider operations without authorization.
- Run relevant types, lint, behavior, build and browser/accessibility checks.
  Claim live behavior only after deployed readiness/public acceptance.
- Future Cloud Run/SQL/Tasks/GCS/Secret Manager architecture is a proposal,
  not the current VM. SQL journal/outbox remains authoritative; request-billed
  scale-to-zero cannot rely on lifespan polling. Extra infrastructure needs
  measured justification and approval.
- Preserve requested proposal/media deliverables; captures exclude credentials
  and customer data. Document actual endpoint/proxy differences accurately.
- Keep durable contributor requirements here, not duplicated milestone status,
  secrets, subscriber numbers, private documents or temporary test values.
