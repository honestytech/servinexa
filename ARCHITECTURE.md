# Architecture

Servinexa's deployed path is TypeScript. Python remains a test oracle, not a
runtime fallback. The [OS deployment guide](docs/deployment.md) owns the actual
host topology, ports, storage, ingress and release procedure.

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
These source changes are separate from the accepted live release.

Existing legacy-compatible menu definitions still open directly on the modern
canonical canvas. Loading them does not perform an automatic conversion,
save or publication. Import/projection compatibility is not a Python fallback.

## Security and production scope

The installed deployment uses Google authentication, scoped identities and
server-side policy. Nginx Basic protection is an additional outer gate, not a
replacement for application authentication.

Production is currently restricted to capability-free Web Chat. Documents,
anonymous website chat, external providers and tenant production activation
require separate authorization/readiness work. Database/deployment identity and
signing-key digests are immutable; cosmetic infrastructure renaming must retain
their exact existing values.

Sandbox has a separate, disabled-by-default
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
