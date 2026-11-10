# Servinexa platform design

**As-is source/configuration reference; reviewed 2026-11-08.** These Mermaid
diagrams describe implemented capabilities and a checked-in single-VM GCP recipe,
not verified live infrastructure. The user confirms no production deployments,
customers or sessions. Optional integrations are marked explicitly. Health checks and
menu previews do not establish a working carrier, subscription or payment
integration.

The accepted proposed Servinexa direction, including Cloud Run/SQL/Tasks rather
than a mandatory VM, is in [the documentation index](docs/README.md) and
[GCP architecture](docs/architecture/gcp-cost-optimized-architecture.md).
Implementation/deployment remains unauthorized.

## Deployment and trust boundaries

```mermaid
flowchart LR
    Customer["Customer browser"] --> Portal["portal.honestytech.cd"]
    Operator["Operator browser"] --> Admin["admin.honestytech.cd"]
    Telco["Telco XML-RPC client"] --> Gateway["studio.honestytech.cd"]
    Google["Google OIDC<br/>Independent customer and operator clients"]

    subgraph VM["Configured VM/Nginx recipe; not a production deployment"]
        Nginx["Nginx TLS and role-specific routing"]
        CustomerWeb["Customer Next.js<br/>Loopback port 3100"]
        OperatorWeb["Operator Next.js<br/>Loopback port 3102"]
        CustomerAPI["Customer FastAPI<br/>Private Docker port 8080"]
        OperatorAPI["Operator FastAPI<br/>Private Docker port 8080"]
        PostgreSQL["PostgreSQL<br/>TLS-only application access"]
        Worker["Durable delivery worker"]
        Nginx --> CustomerWeb --> CustomerAPI
        Nginx --> OperatorWeb --> OperatorAPI
        CustomerAPI --> PostgreSQL
        OperatorAPI --> PostgreSQL
        CustomerAPI --> Worker
        Worker --> PostgreSQL
    end

    Portal --> Nginx
    Admin --> Nginx
    Gateway -->|"Only POST /api/v1/ussd/endpoint<br/>through customer rewrite"| Nginx
    CustomerWeb --> Google
    OperatorWeb --> Google
    CustomerAPI --> Google
    OperatorAPI --> Google
    CustomerAPI --> GCS["Private verification-document bucket"]
    OperatorAPI --> GCS
    CustomerAPI -. "Configured navigation actions only" .-> Business["Approved business applications"]
    Worker -. "Configured completion actions only" .-> Business
    CustomerAPI -. "Explicitly selected and configured provider" .-> AI["OpenAI or private Ollama"]
```

The gateway is a restricted route, not another portal or container. Customer
credentials cannot authorize operator operations. Operator APIs do not expose
customer menu or gateway routes. PostgreSQL is not publicly exposed.

Nginx access logs omit query strings; request-level Nginx error logs are disabled
to avoid retaining OAuth callback codes. Application logs use request IDs,
route templates, status and duration, not subscriber numbers or request bodies.
Redis and OpenTelemetry exporters are optional capabilities, not additional
services implied by the existing recipe or required by the Servinexa baseline.

## Backend responsibility boundaries

```mermaid
flowchart TB
    HTTP["FastAPI HTTP / XML-RPC adapters"]
    Auth["Verified identity and authorization"]
    Application["Application services<br/>Sessions, configuration, AI, delivery"]
    Domain["Domain models<br/>Menu graph, rendering, navigation"]
    Infrastructure["Infrastructure adapters<br/>Transactions, connectors, storage, model providers"]
    HTTP --> Auth --> Application
    Application --> Domain
    Application --> Infrastructure
    Infrastructure --> Database["PostgreSQL in GCP / SQLite locally"]
    Infrastructure --> External["Explicitly approved external providers"]
```

Business navigation does not contain FastAPI or SQL operations. Configuration
defines text, choices, destinations and approved actions; it does not require
changing the USSD engine for ordinary menu edits.

## Google sign-in and authorization

```mermaid
sequenceDiagram
    actor User
    participant Browser as Customer or operator browser
    participant Google as Google OIDC
    participant API as Matching portal API
    participant Store as Membership and policy storage
    User->>Browser: Choose Google sign-in
    Browser->>Browser: Create PKCE, state and nonce
    Browser->>Google: Authorize with that portal's client and redirect
    Google-->>Browser: Authorization callback
    Browser->>Browser: Check callback state
    Browser->>API: Exchange authorization code with PKCE proof
    API->>Google: Exchange and verify Google identity
    API->>API: Check issuer, audience, expiry and nonce
    alt Customer portal
        API->>Store: Resolve invited, customer-scoped membership and role
    else Operator portal
        API->>API: Require verified honestytech.cd email
        API->>API: Require explicitly allowlisted Google subject
    end
    API-->>Browser: Authorized identity or rejection
```

The shared Google OAuth audience remains External. A company-domain email alone
never grants operator access. Operator enrollment is privileged control-plane
provisioning, not a public self-enrollment endpoint. Development credentials are
available only in development mode.

## USSD request, retry and completion lifecycle

```mermaid
sequenceDiagram
    participant Telco as Telco gateway
    participant API as XML-RPC adapter
    participant Service as Session service
    participant DB as Relational store
    participant Apps as Approved business applications
    participant Worker as Delivery worker
    Telco->>API: USSD_MESSAGE with seven string fields
    API->>Service: Validated request
    Service->>DB: Resolve SERVICE_KEY and claim session sequence
    alt Identical accepted retry
        DB-->>Service: Cached response
        Service-->>API: Same result
    else Conflicting input, invalid binding or skipped sequence
        Service-->>API: Protocol fault
    else New accepted request
        DB-->>Service: Pinned menu version and session context
        opt Configured navigation actions
            Service->>Apps: Bounded request with stable idempotency key
            Apps-->>Service: Data for declared variables and routing
        end
        Service->>DB: Commit state and cached response
        opt Terminal node with completion actions
            Service->>DB: Enqueue outbox in the same commit
        end
        Service-->>API: Rendered response and terminal flag
    end
    API-->>Telco: XML-RPC response or fault
    opt Completion delivery exists
        Worker->>DB: Claim leased outbox event
        Worker->>Apps: Deliver with stable idempotency key
        Apps-->>Worker: Success or failure
        Worker->>DB: Record success, backoff or dead letter
    end
```

The fields are `SEQUENCE`, `END_OF_SESSION`, `LANGUAGE`, `SESSION_ID`,
`SERVICE_KEY`, `USSD_BODY` and `MOBILE_NUMBER`. Sessions retain their subscriber,
application and published version. External I/O happens outside database
transactions. Completion delivery is at least once; the receiver must
deduplicate to achieve exactly-once business effects.

## Editing, preview and publication

```mermaid
flowchart LR
    Published["Immutable published version"] --> Working["Editable working copy"]
    Working --> Local["Fixed-height phone preview<br/>No session or connector calls"]
    Working --> Trusted["Authenticated backend rendering<br/>No publication or business actions"]
    Working --> Validate["Graph, text and connector validation"]
    AI["Reviewed AI proposal"] --> Working
    Validate --> Draft["Saved, application-scoped draft"]
    Draft --> Review["Human review and expected-version check"]
    Review -->|"Authorized, approved customer"| NewVersion["New audited publication"]
    Review -->|"Stale version"| Conflict["Conflict: reload and review"]
    NewVersion --> NewSessions["New sessions use the new version"]
    Published --> Existing["Existing sessions retain their pinned version"]
```

Saving, restoring, previewing and accepting AI proposals never publish
automatically. Activation and carrier provisioning are separate from publishing.
The current-app selector is first in the top bar. Node/Shared settings occupies
the left third of the workspace and spans its full layout height. Form contents
scroll internally without expanding the inspector or moving the canvas.
The right two thirds contains the canvas above
side-by-side phone and trusted backend previews. Panels stack on narrow screens.
Choice forms are collapsible, with at most one expanded at a time; collapsing
keeps their working values and validation state. Inspector tabs stay visible
and the node selector remains sticky; stacked layouts use a stable 40rem form.
The inspector includes a Save changes action outside its scrolling content.
It collects a draft name and saves the complete working menu; publication
remains a separate, explicitly confirmed operation.
The canvas provides an overview and a selected-menu route view. Directional
arrows group choices sharing a destination; returns, conditional branches and
action-error routes remain distinct. Unsupported choices are visible on cards
without executable edges. Layout and highlighting never change configuration.
Normal return arrows are hidden by default and can be shown or hidden from the
canvas toolbar. Conditional and action-error paths remain visible; viewport
fitting uses only visible edges while node positions and menu routes stay intact.
Automatic Return is an opt-in shared setting, synthesized on non-entry,
non-terminal cards and previews unless an explicit `0` choice exists. Cards
identify it as history-based rather than guessing a fixed parent edge. Runtime
sessions persist a private stack in the existing JSON context, outside connector
variables; the simulator tracks a separate local stack. Return pops the previous
visited screen without repeating enter actions or rolling back values. Accepted
retries reuse the cached response, and entry/reset/end clear history. The stack
retains 256 transitions and falls back to entry when exhausted. No publication
or existing session setting changes automatically.
Cards show an optional friendly name, editable separately from subscriber-facing
text; the stable ID is in the selected inspector's collapsed Technical details,
not on the card (`web/components/menu-graph.tsx:MenuCard`). Older nodes use a short ID-derived label,
without generated UID suffixes; setting a name never changes USSD rendering or routing.
The phone frame stays the same height during navigation; its response area
scrolls and its size respects enlarged-text settings.

## Business verification gates

```mermaid
flowchart LR
    Draft["Draft business profile"] --> Documents["Required private documents"]
    Documents --> Submitted["Submitted"]
    Submitted --> Review["Under review"]
    Submitted --> Information["Needs information"]
    Review --> Information
    Information --> Submitted
    Review --> Rejected["Rejected"]
    Review --> Approved["Approved with a future review date"]
    Approved --> Allowed["Production access allowed"]
    Approved --> Information
    Approved --> Suspended["Suspended"]
    Suspended --> Blocked["Production access blocked"]
    Approved -->|"Review date or document expiry"| Blocked
```

Requirements are configurable by jurisdiction. Upload validation does not prove
document authenticity or legal KYC compliance. Approvals, decisions and changes
are audited. Approved status without valid review/document dates is insufficient
for production access.

## Per-user AI credits

```mermaid
sequenceDiagram
    actor User as Customer member
    participant API as Customer AI API
    participant Ledger as Per-user credit ledger
    participant Model as Explicitly configured model provider
    participant Operator as Operator reconciliation
    User->>API: Request explanation or proposal
    API->>Ledger: Atomically reserve weighted usage budget
    alt Insufficient credits
        Ledger-->>API: Reject reservation
        API-->>User: Credit limit message
    else Reservation accepted
        API->>Model: Menu and request, excluding credentials and KYC
        alt Usage confirmed
            Model-->>API: Result and usage
            API->>Ledger: Settle actual usage and release unused reservation
            API-->>User: Explanation or reviewable proposal
        else Definitive unused failure
            API->>Ledger: Release reservation
        else Usage uncertain
            API->>Ledger: Keep unresolved reservation
            Operator->>Ledger: Reconcile using provider usage evidence
        end
    end
```

New users receive zero initial credits. Grants require an audited operator action.
AI credits are not subscription fees, telco charges or automatic payment
collection. AI is outside the live USSD routing path.

## JobAlert: currency-first configuration

`menus/default.json` remains the observed baseline.
`menus/job_alert_currency_first.json` is a separately validated configuration
for an unpublished draft, not an automatic replacement of a published definition.

```mermaid
flowchart TB
    Currency["Choose payment currency first"]
    Currency -->|"CDF"| WelcomeCDF["Existing welcome menu"]
    Currency -->|"USD"| WelcomeUSD["Copy of the verified welcome menu"]
    Currency -->|"0: Retour resets entry"| Currency
    WelcomeCDF -->|"Subscribe"| DomainCDF["Existing job-domain choices"]
    WelcomeUSD -->|"Subscribe"| DomainUSD["Copy of the verified job-domain choices"]
    WelcomeCDF -->|"Quit"| Goodbye["Existing closing menu"]
    WelcomeUSD -->|"Quit"| Goodbye
    DomainCDF -->|"Choose domain"| PlansCDF["Existing CDF validity menu"]
    DomainUSD -->|"Choose domain"| PlansUSD["Existing USD validity menu"]
    DomainCDF -->|"Back"| WelcomeCDF
    DomainUSD -->|"Back"| WelcomeUSD
    PlansCDF -->|"Verified daily route"| Instruction["Existing terminal PIN/payment instruction"]
    PlansCDF -->|"Back"| Currency
    PlansUSD -->|"Back"| Currency
    PlansCDF -. "Unverified weekly/monthly routes stay disabled" .-> Unsupported["No invented action or payment"]
    PlansUSD -. "Unverified payment routes stay disabled" .-> Unsupported
```

The two USD-specific nodes retain the exact existing welcome/domain text.
Separate routes retain the selected currency without adding engine features or
inventing session-variable actions. Existing node IDs, prices, labels and
unsupported branches are preserved. The entry menu's `Retour` returns to that
same entry screen rather than bypassing currency selection.

## Operational checks

`/health` checks API/database readiness; it is not a complete end-to-end probe.
Check public HTTPS, container state, both private API health endpoints, storage,
Google sign-in and the relevant user workflow independently. Investigate failures
using browser Network status and `X-Request-ID`, structured container logs and
the query-free Nginx access log.

Frontends can be rebuilt independently without restarting APIs or changing the
protected environment. Back up configurations and data before mutations or
migrations. Local preview instructions use isolated build snapshots on ports
3000/3002 and API ports 8082/8084; this does not assert those processes are running.
