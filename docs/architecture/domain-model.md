# Proposed core domain model

> Historical pre-TypeScript model proposal; entity names and relationships are
> conceptual, not today's storage contract. See the [current architecture](../../ARCHITECTURE.md)
> and [immutable app environments and promotion](../environments-and-runtime-placement.md).
> The pre-production/no-compatibility assumptions below do not authorize changes
> to the [accepted installation](../deployment.md).

**Status: proposal; not database DDL or an applied migration.**

The user confirms this is pre-production. Replace USSD-centric model assumptions
directly; no old-app resource, schema reader, session drain or global publication
integer is required. Existing functional safeguards are reusable.

The mandatory domain contains tenant/application/experience/capability/release/
binding/conversation/invocation entities, not appointments, slots, orders or
other vertical aggregates. Business payload types are configurable schemas;
generic platform operations and approved HTTP integrations share the invocation
contract. Vertical-specific modules, if ever separately approved, are optional
providers and cannot become a platform dependency.

## Aggregates and ownership

| Aggregate/entity                 | Invariants and responsibilities                                                                                             | Existing relationship                                                                                                |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Tenant                           | Business owner, jurisdiction/profile, approvals and suspended/active policy.                                                | Refactor `Customer`; explicit policy, no implicit grandfathered default tenant.                                      |
| PortalUser / Membership          | Identity independent of tenant membership; membership has role, status and revocation.                                      | Extend globally unique `customer_members` email/identity model without losing invitations or actor credit ownership. |
| BusinessApplication              | Tenant-owned service workspace; no mandatory channel address.                                                               | Replace `UssdApplication`; no compatibility resource.                                                                |
| Environment                      | Tenant/application-scoped development or production policy and approved credentials.                                        | New; preview executions are isolated, not a third default business environment.                                      |
| Capability / CapabilityVersion   | Stable business-operation name, immutable contract and integration reference; explicit access/retry/confirmation policy.    | Wrap and reuse embedded `Action`/`Connector`, rather than equating HTTP with a complete capability.                  |
| IntegrationRevision              | Approved request configuration and credential aliases, no secret values.                                                    | Reuse current safe REST configuration and secret resolver.                                                           |
| Experience / Draft               | Canonical typed graph; mutable draft has optimistic edit revision.                                                          | Replace menu/draft shape; no separate immutable revision catalog duplicating releases.                               |
| Release                          | Immutable validated experience snapshot and dependency manifest with stable approver/audit data.                            | Replace menu versions with one release lineage; revision and schema version remain distinct.                         |
| DeploymentPointer                | Application/environment active release plus compatible enabled bindings.                                                    | New; current selection is latest menu version.                                                                       |
| ChannelBinding                   | Trusted app/environment/provider/account/address/widget, ownership proof, lifecycle and profile.                            | Shortcode becomes USSD-only binding data, not universal application identity.                                        |
| Conversation                     | Tenant/application/environment/binding scope, pinned release, revision, state, typed variables, deadlines/history.          | Replace phone/sequence state directly; no old-session drain.                                                         |
| ChannelParticipant               | Address/provenance for a binding; may be anonymous and shared.                                                              | Phone/session binding currently exists, but no portable participant object.                                          |
| BusinessPrincipal                | Business-issued identity/assurance, scopes and expiry; linking is explicit.                                                 | New; never infer from `MOBILE_NUMBER` or portal OIDC.                                                                |
| InboxEvent                       | Scoped source event identity, digest, receive time, expected conversation/prompt revision and processing status.            | Generalize request claims/replays; provider message IDs are not sequence numbers.                                    |
| CapabilityInvocation             | Stable invocation ID, pinned contract/input digest, principal/confirmation evidence, status, typed result and retry policy. | New outcome journal around REST execution.                                                                           |
| SemanticOutput / MessageDelivery | Committed runtime response versus per-channel send attempt/receipt.                                                         | New conversational delivery; distinct from current business completion outbox.                                       |
| UsageEvent / AuditEvent          | Durable scoped usage and stable actor/event attribution with minimized payload.                                             | Extend telemetry and audit without changing historical records.                                                      |

## Relationship diagram

```mermaid
erDiagram
    TENANT ||--o{ MEMBERSHIP : authorizes
    PORTAL_USER ||--o{ MEMBERSHIP : holds
    TENANT ||--o{ BUSINESS_APPLICATION : owns
    BUSINESS_APPLICATION ||--o{ ENVIRONMENT : operates
    BUSINESS_APPLICATION ||--o{ EXPERIENCE : contains
    TENANT ||--o{ CAPABILITY : governs
    CAPABILITY ||--o{ CAPABILITY_VERSION : versions
    EXPERIENCE ||--o{ EXPERIENCE_DRAFT : edits
    EXPERIENCE ||--o{ RELEASE : publishes
    RELEASE ||--o{ RELEASE_DEPENDENCY : pins
    CAPABILITY_VERSION ||--o{ RELEASE_DEPENDENCY : referenced_by
    ENVIRONMENT ||--o{ DEPLOYMENT_POINTER : activates
    RELEASE ||--o{ DEPLOYMENT_POINTER : selected_by
    ENVIRONMENT ||--o{ CHANNEL_BINDING : routes
    CHANNEL_BINDING ||--o{ CONVERSATION : receives
    RELEASE ||--o{ CONVERSATION : pinned_by
    CONVERSATION ||--o{ INBOX_EVENT : accepts
    CONVERSATION ||--o{ CAPABILITY_INVOCATION : invokes
    CAPABILITY_VERSION ||--o{ CAPABILITY_INVOCATION : constrains
    CONVERSATION ||--o{ SEMANTIC_OUTPUT : commits
    SEMANTIC_OUTPUT ||--o{ MESSAGE_DELIVERY : delivered_as
    BUSINESS_PRINCIPAL o|--o{ CONVERSATION : authenticated_in
```

Relationships are conceptual. A conversation can authenticate or lose assurance
over time; invocation-specific principal snapshots retain the actual decision
evidence. Multiple participants or devices require explicit authorization
instead of changing this diagram into implicit phone-based joining.

## State machines

Conversation:
`created -> awaiting_input -> executing -> awaiting_input | completed`.
Additional states are `waiting_external`, `expired`, `cancelled` and
`blocked_by_policy`. Timeout and resume are explicit events. Completion does
not mean an asynchronous business effect or outbound message has succeeded.

Invocation:
`planned -> running -> succeeded | pending | failed | unknown`.
`pending` awaits an authoritative result/lookup under its configured deadline.
Only retryable outcomes may return to queued/running. `unknown` requires
receiver reconciliation or safe deduplicated retry; never a new operation key.

Delivery:
`pending -> leased -> submitted -> delivered | failed | dead`.
Where a provider has no delivery receipt, `submitted` is the strongest confirmed
status. Retries do not re-run the experience or business action.

Release:
`draft revision -> validated -> reviewed immutable release -> activated`.
Activation/rollback moves a pointer; existing conversations keep their pinned
release. A disabled policy/credential can still stop future invocations within
an old release.

## Persistence strategy and keys

New records carry tenant, application and environment scope wherever execution
or access depends on them. Enforce ownership through repository contracts and
database constraints; a guessed ID or header never establishes ownership.
Use a global immutable internal ID with scoped uniqueness for public keys.

Examples of required unique identities:

- Provider ingress: binding + provider event ID, with digest conflict handling.
- Web Chat command: conversation + client idempotency key, bounded replay lifetime.
- USSD input: trusted binding + provider session/turn identity and digest under the selected carrier contract; numeric sequence is adapter provenance only.
- Invocation: conversation + accepted turn + executable graph position + ordinal.
- Response delivery: committed semantic output + binding + recipient + message part.
- Deployment: application + environment + selected experience, with optimistic revision.

Tenant scope must travel into queued commands, lease ownership and trace/usage
records. Derive it from trusted bindings/principals and compare it at every
repository boundary. Do not use frontend-selected IDs or raw webhook tenant IDs.

Store graph/release artifacts and bounded state/results as JSON documents backed
by relational ownership/index columns. SQLite-compatible Text JSON is adequate
initially; PostgreSQL indexes can optimize production. Avoid whole-message or
credential storage unless explicitly needed and protected by retention policy.

Approved development schema redesign may replace current tables/identifiers.
Choose an explicit export/import or reset plan for valuable local data; no
destructive action is authorized here. Release revision, document schema version
and runtime build identity remain separate concepts without an old-menu catalog.

## Business identity versus channel identity

A verified provider message or phone number establishes channel provenance only.
Sensitive capabilities require a principal authenticated by the business or a
trusted delegated provider with explicit scopes/assurance. Authorization
rechecks tenant, operation, resource access, expiry and confirmation on every
invocation.

Handoff tokens must be short-lived, single-use and bound to the intended
conversation/release/principal/target; revoke or expire them explicitly. Reusing a
phone number, forwarding a link or sharing a browser must not automatically
transfer account access. Full handoff UI is deferred unless required for MVP.

See [capability and experience contracts](experience-definition.md) and
[runtime architecture](target-architecture.md).
