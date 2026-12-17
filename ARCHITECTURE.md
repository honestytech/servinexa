# Architecture

Servinexa's deployed path is TypeScript. Python remains a test oracle, not a
runtime fallback. The [OS deployment guide](docs/deployment.md) owns the actual
host topology, ports, storage, ingress and release procedure.

## Installation, implementation and authority

The accepted installation is a TypeScript/Fastify modular monolith on one
GCP-hosted Debian VM, with separate Next.js Studio/Admin containers and
PostgreSQL. Studio, Connect and Runtime are logical boundaries, not independent
Cloud Run services. PostgreSQL's journal and outbox are authoritative for
execution and recovery; neither an in-memory queue nor a proposed cloud service
replaces them.

Keep four kinds of evidence separate:

- **Deployed code:** the qualified image contents, including retained accepted
  frontend overlays, not merely the repository head or a merged PR.
- **Enabled features:** the installed configuration, explicitly provisioned
  schemas and accepted startup/readiness state. Included code can remain off.
- **Execution authorization:** current workspace, market, provider, binding and
  exact-publication approvals, including expiry and revocation. A deployment
  or renewal of another grant does not confer this authority.
- **External approval:** provider account/asset permissions, consent and
  independent reviewer/App Review authorization. Local readiness and a recorded
  historical send outcome do not prove current provider approval or delivery.

The [accepted-installation record](docs/deployment.md#accepted-installation)
owns dated releases and enabled-state evidence. Historical phase prohibitions
record their original authorization, not today's deployment status.

## Boundaries

| Layer              | Owns                                                                                                               | Must not own                                                                   |
| ------------------ | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| Studio and Admin   | Editing, validation feedback, authenticated control actions and inspection                                         | Direct database access, provider secrets or production authorization decisions |
| `apps/api`         | Trusted identity, tenant isolation, draft/publication lifecycle, durable execution, capability dispatch and policy | Frontend-supplied identity/tenant claims as authority                          |
| `packages/runtime` | Deterministic transitions over canonical experience state                                                          | Network, clock, random values, database, credentials or provider side effects  |
| Contracts          | Shared definitions, invocation and channel-independent semantics                                                   | Carrier, WhatsApp or business-specific policy in the generic engine            |
| PostgreSQL         | Tenant-scoped durable state, journal, recovery and immutable metadata                                              | A reason to bypass migration/identity guards                                   |

The orchestrator owns effects and persistence around the pure Runtime.
Invocations have durable lifecycle/recovery semantics; integrations remain
outside the deterministic transition function.

## Source ownership

`control-plane.ts` coordinates authoring; `experience-document.ts` owns canonical
normalization, `public-content.ts` owns public-content/credential policy and
`control-policy.ts` owns shared role checks and rejection types. Existing public
exports stay compatible. ESLint prevents extracted policies and lifecycle/
environment services from importing runtime values from the composition root;
type-only contracts remain allowed.

The React dashboard coordinates the session and guarded editing actions. Focused
components own lifecycle dialogs, navigation, inspector/draft shells, saved-draft
history and outbox presentation. `use-workspace-navigation.ts` owns responsive
navigation and keyboard/focus effects. This separation preserves asynchronous
session guards, unsaved edits and explicit publication rather than moving them
into unrelated presentation components. See [style ownership](DESIGN.md) for the
ordered foundation/shared/feature stylesheet boundaries.

## Editing is not publication

Opening, moving or editing a menu changes local working state. Saving persists
a draft. Publishing creates an immutable version and requires the appropriate
permission and version/conflict checks. Channel bindings and explicit production
authorization are separate gates; a publication is not provider activation.

Published versions and audit history are retained. The current UI deletes
saved drafts, not published flows; deleting a draft does not unpublish a flow.

Current source separates immutable Sandbox/Production apps; new apps default to
Sandbox and legacy apps without environment metadata remain Production.
Promotion creates a separate Production draft from an immutable Sandbox version,
not a deployment, integration copy or activation. One customer/workspace
verification is reused across apps and channels; customers complete provider
onboarding directly, while Servinexa verifies technical routing and release
authorization. See [environment and placement boundaries](docs/environments-and-runtime-placement.md).
Publication and activation remain separate even when both implementations are
present in the accepted images.

Existing legacy-compatible menu definitions still open directly on the modern
canonical canvas. Loading them does not perform an automatic conversion,
save or publication. Import/projection compatibility is not a Python fallback.

## Security and production scope

The installed deployment uses Google authentication, scoped identities and
server-side policy. The public website uses `www.servinexa.com`; Studio, Admin,
control APIs and the shared Meta callback use `servinexa.com`. These canonical
origins have no Nginx Basic challenge. Public UI access never grants API access.
Customer Developer access uses existing internal `admin` permissions; Operator
access independently requires the verified corporate domain and allowlisted
Google subject. Frontend tenant selection is never authorization.

The base Production scope remains capability-free Web Chat. Separately
configured Meta ingress and the exact authorized WhatsApp menu are additional
bounded paths, not general customer-provider activation. Private documents and
anonymous website chat remain disabled. Database/deployment identity and
signing-key digests are immutable; cosmetic infrastructure renaming must retain
their exact existing values.

Shared Meta ingress verifies the callback/signature and tenant/account mapping
before storing an encrypted durable inbox item. Ingress alone neither publishes
nor executes a flow. Separately enabled execution uses durable input/output
fences and the journal/outbox around the deterministic Runtime. Unknown or
ambiguous sends must not automatically redispatch. Renewing a grant never
replays, backfills or releases previously fenced work.

The scoped activation, managed routing and customer Meta onboarding code is
included in deployed images; inclusion is not enablement or universal approval.
Scoped activation and managed routing are enabled in the accepted installation,
but no new business decisions, standing rules, qualifications, scoped grants or
managed customer routes were created by setup. Customer Meta Embedded Signup
remains disabled pending independent Meta configuration and approval facts.
Their independent configuration/schema gates, workspace qualification, exact
publication grants and provider consent remain authoritative. Standing rules
cannot bypass suspension, expiry or provider/market eligibility, and customer
onboarding cannot manufacture external permission. See
[scoped grants](docs/scoped-production-grants.md) and
[customer Meta signup](docs/meta-embedded-signup.md); the installation record,
not historical source-only labels, determines live enablement.

Sandbox has a separate, enabled in the accepted installation but disabled-by-default
[bounded HTTPS integration-test path](docs/sandbox-http-integrations.md), not a
Production executor or channel adapter. It reuses trusted claims and pinned
transport with isolated encrypted credentials and pre-dispatch durable quotas.
The phone simulator remains mock-only; provider API fixture evidence does not
qualify real carrier or messaging channels.

Studio remains hosted on GCP. Source includes a bounded Runtime-only package
(capability-free managed delivery; explicitly signed operator-machine operations
in the local fixture composition) and signed enrollment/delivery with durable one-shot HTTPS
synchronization, signed lease renewal and an optional dedicated TLS delivery
factory. Deployment is disabled by default and no customer installation is qualified. See the
[placement and hybrid operations guide](docs/environments-and-runtime-placement.md).
Managed GCP remains supported; placement and environment selection do not bypass
production authorization.

## Detailed references

- [Experience definition](docs/architecture/experience-definition.md) and
  [channel adapter contracts](docs/architecture/channel-adapters.md)
- [Domain model](docs/architecture/domain-model.md)
- [TypeScript implementation phase records](docs/README.md)
- [ADRs and decision status](docs/architecture/adr/README.md)
- [Legacy retirement gates](docs/legacy-retirement.md)
- [Enterprise scale and persistence](docs/architecture/enterprise-scale-and-persistence.md)

The dated target/GCP architecture documents describe proposals and tradeoffs,
not the current Debian single-host deployment.
