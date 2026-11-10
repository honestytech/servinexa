# Servinexa contributor instructions

These requirements apply to the API, Studio and Admin.
Start with `docs/README.md`, `ARCHITECTURE.md` and `DESIGN.md`.
`docs/deployment.md` describes the accepted Linux installation; phase/approval
documents record historical scope, not today's deployment status.

## Architecture and compatibility

- Use the TypeScript/pnpm/Fastify modular monolith and generic typed contracts.
  Studio, Connect, Runtime and future Network are logical boundaries, not four
  mandatory services. No business vertical is a required engine dependency.
- Separate domain rules, application orchestration, HTTP adapters, persistence,
  frontend rendering and providers through focused injected contracts.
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
