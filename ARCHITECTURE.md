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

## Editing is not publication

Opening, moving or editing a menu changes local working state. Saving persists
a draft. Publishing creates an immutable version and requires the appropriate
permission and version/conflict checks. Channel bindings and explicit production
authorization are separate gates; a publication is not provider activation.

Published versions and audit history are retained. The current UI deletes
saved drafts, not published flows; deleting a draft does not unpublish a flow.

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

## Detailed references

- [Experience definition](docs/architecture/experience-definition.md) and
  [channel adapter contracts](docs/architecture/channel-adapters.md)
- [Domain model](docs/architecture/domain-model.md)
- [TypeScript implementation phase records](docs/README.md)
- [ADRs and decision status](docs/architecture/adr/README.md)
- [Legacy retirement gates](docs/legacy-retirement.md)

The dated target/GCP architecture documents describe proposals and tradeoffs,
not the current Debian single-host deployment.
