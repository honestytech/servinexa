# Environments and Runtime placement

## Two independent choices

| Dimension               | Options                                   | Rule                                                                    |
| ----------------------- | ----------------------------------------- | ----------------------------------------------------------------------- |
| Application environment | Sandbox / Production                      | Isolated app IDs, drafts, versions, integrations, bindings and sessions |
| Runtime placement       | Servinexa-managed GCP / customer premises | Only the Runtime moves; Studio remains on Servinexa's GCP               |

Neither an environment selector nor an on-premises installation is a production
authorization. Production KYC, operator approval and publication controls apply
regardless of where execution runs.

## Customer journey

1. Sign in and create a Sandbox app. No business documents or production
   approval are required to design, save, publish a sandbox version or run the
   authenticated, mock-only Studio preview.
2. Complete one workspace-level business-verification process when requesting
   Production. Servinexa reviews the business profile and original required
   documents once for the customer, not for each app, version, channel or Runtime.
   Expired, missing, suspended or unapproved evidence cannot authorize promotion;
   renewal follows workspace verification policy, not channel creation.
3. Explicitly promote an immutable sandbox version. This creates a draft in its
   separate Production counterpart, not a deployment or automatic publication.
   Review and publish it, configure production connections separately, and
   obtain the existing exact-publication operator approval.

Promotion copies the definition, capability contracts and canvas, with source
version/fingerprint provenance. It never copies mock responses, integrations,
credentials, bindings, sessions, customer data or production approvals. Repeating
the same promotion returns its existing draft; later versions create new drafts
in the same Production counterpart without overwriting existing work.

The app's environment cannot be edited or changed by renaming it. Existing apps
without environment metadata retain Production classification; they are not
silently moved or newly approved. New apps default to Sandbox. Logical isolation
uses the existing tenant/application storage boundaries, not dedicated databases
or infrastructure per environment.

Sandbox preview cannot contact real providers or external APIs and does not
enable public website chat, a live carrier or WhatsApp. Production drafts may
also be previewed safely by authorized authors; preview never invokes the
production executor. Real sandbox-provider integrations require a separate,
explicitly governed implementation.

## Sandbox abuse controls

Current source enforces workspace-wide Sandbox limits atomically in PostgreSQL,
shared by members and API replicas. Defaults are three apps (including archived
apps), 100 preview starts per UTC day, 60 mutating preview requests per minute,
20 saved drafts per app and 20 MiB of authoring metadata. Starts consume both
daily and minute budgets; input, confirmation, execution and retry attempts
consume the minute budget, not another daily start. Read-only inspection does
not consume that minute budget. Production apps do not consume Sandbox counters.

Counters survive process restarts and archive operations; failed workspace
transactions roll back their quota changes. Cleanup that reduces storage remains
available when a workspace exceeds a lowered limit. Authenticated Studio displays
usage/reset times and preserves working input when a request is declined.
Production startup requires separately approved provisioning of the immutable
Sandbox extension; this source increment is **not deployed**. Owned browser
fixtures use explicit generous synthetic limits, not the production defaults.

The metadata cap is not a complete Runtime-journal storage cap. Account/IP/global
throttling, active-preview concurrency leases, journal retention and an audited
per-workspace increase workflow remain gates. Keep real provider traffic disabled
and AI usage under its separate credit budget. Qualify effective limits against
pilot usage; a quota increase must not require Production KYC.

## Channel-provider responsibility

The customer completes channel-specific registration, contracts, KYC and access
approval directly with its telecom, messaging or other channel provider.
Servinexa does not repeat that provider's business-verification process.

Servinexa configures and validates the technical connection: assigned identifiers,
scoped credentials, authenticated requests, routing, retries and publication
authorization. A provider sends requests to the selected Runtime, whether managed
on GCP or on premises, not to the Studio authoring interface. Provider approval
does not replace Servinexa workspace verification or grant execution authority;
technical publication approval does not start another KYC case.
Replies and outbound messages also belong to the Runtime: channels are not
necessarily inbound-only. Authenticate provider requests independently of the
customer's provider approval and derive tenant routing from trusted bindings.

## Placement architecture

```mermaid
flowchart LR
  Author[Customer authors] --> Studio
  subgraph GCP[Servinexa GCP]
    Studio[Studio and control plane]
    KYC[Private KYC and operator approval]
    Releases[Reviewed immutable releases]
    Managed[Managed Runtime]
    Studio --> KYC
    Studio --> Releases
    Releases --> Managed
  end
  subgraph Customer[Customer premises - optional Runtime placement]
    Agent[Release admission boundary]
    Runtime[Customer Runtime]
    Carrier[Customer USSD gateway]
    Local[Local credentials, sessions and business integrations]
    Agent --> Runtime
    Carrier --> Runtime
    Runtime --> Local
  end
  Releases -. Approved transfer contract .-> Agent
```

The managed GCP Runtime remains an option; on-premises is not mandatory for
telecoms or any other customer. Customers may require USSD gateway connectivity,
execution, provider credentials and session/business data to remain on premises.
Cloud Studio must not become a proxy for those credentials or session payloads.
Draft definitions, approved release metadata and private business-verification
documents have distinct purposes and retention/access policies.

## Hybrid delivery status and gates

The current deployment remains the managed GCP composition described in
[OS deployment](deployment.md). The diagram's remote release-transfer boundary
is a target architecture, **not an implemented on-premises connector or a claim
that a customer Runtime is installed**.

Use outbound HTTPS retrieval as the proposed default: an identified customer
Runtime retrieves only its approved, tenant/environment/runtime-scoped release
bundles. Do not require public inbound access to the customer's network.
VPN/Interconnect or disconnected signed-bundle transfer remain customer-specific
decisions, not silently enabled alternatives.

Before offering an on-premises Runtime package, implement and qualify:

- Versioned, signed release bundles with exact dependency hashes, compatibility
  checks, provenance and separate customer/runtime trust enrollment.
- Explicit release admission, rollback and revocation policy, including bounded
  offline authorization and fail-closed behavior after expiry.
- A Runtime-only deployment/composition, local secrets and journals, approved
  carrier bindings, backup/recovery and bounded redacted operational telemetry.
- Contract and failure tests proving tenant/environment/runtime isolation,
  signature/replay protection and no cross-boundary business-data or secret
  transfer.

No automatic provisioning, remote execution, real telco routing, production
activation or infrastructure changes are authorized by an environment choice.
