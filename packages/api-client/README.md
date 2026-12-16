# Scoped Production and Meta customer onboarding

These clients use authenticated `ControlClient` paths, not the legacy Admin API.
They do not infer authorization from a tenant ID, publication or connection.

The host must explicitly expose `scoped_production_configured: true` and
`meta_onboarding_configured: true` in `/control/api/platform/me` for the
corresponding customer interfaces. Operator `/control/api/platform/me` needs
`scoped_production_configured: true`. Optional auth-configuration fields use the
same names; absent flags preserve the existing UI. Native Meta candidate
availability still uses `native_meta_whatsapp_configured`; explicitly configured
Meta onboarding can also expose its own customer-authorized setup.

Scoped activation requests target existing immutable binding/publication IDs.
Operator pagination, exact publication decisions, reusable global market rules,
workspace qualification and independent suspension have separate controls.
An app reference supplied to the Operator lookup identifies an existing app;
it never creates one. No save, publication, rule or qualification automatically
activates a publication.
Exact inspection distinguishes recorded state from current admission; a recorded
active grant with denied admission is blocked. Paginated Operator records are
explicitly not current eligibility checks. Customer grant expiry is bounded to
30 days and remains subject to earlier policy, qualification and provider expiry.
Recorded authorization-method labels describe the decision method, not approval
of a denied, revoked or currently blocked grant.
When scoped Meta activation is configured, read-only customers may select a
provider and published version to inspect an existing binding's exact status and
Technical IDs, including older bound versions when the latest is unbound.
Selection only changes the local inspection target. Candidate creation,
activation requests and Operator decisions retain their existing permissions;
legacy editor/viewer memberships gain no mutation authority.
Customer denials retain localized explanations when a global standing rule is
missing or inapplicable, explicit Operator approval is required, or an optional
workspace standing rule restricts the request. These are separate gates, not
automatic approval or an invitation to retry an unconfirmed write.

Operator scoped controls supplement rather than replace the legacy release
form: Web Chat and other legacy-supported channels retain explicit activation
and renewal. Legacy release/suspension does not mutate scoped Meta grants;
independent workspace suspension remains a separate control.

Meta signup loads the SDK only after explicit customer preparation, launches
only on a separate click, and requires another confirmation for server-side code
exchange, verification and subscription. Only exact Meta message origins provide
non-authoritative window progress; SDK callbacks remain bound to the server
launch state. Codes stay in component memory, never logs, URLs or browser storage.
Only the scoped session ID is retained for safe status recovery. Unknown outcomes
are read, not redispatched. `ready_to_commit` offers an explicit local-only retry
only while this browser retains the original authorization context; after reload,
contact an Operator rather than repeating the provider exchange.

Source verification uses mocked providers and synthetic records. No deployment,
Meta approval, sending authority or workspace approval is implied.

Run the isolated frontend browser/accessibility fixtures with
`pnpm --filter @servinexa/studio-web exec playwright test --config playwright.scoped.config.ts`.
The fixture starts owned Studio/Operator servers on loopback ports 3461/3462,
intercepts API traffic and supplies a synthetic Meta SDK; it does not call Meta.
