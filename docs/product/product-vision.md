# Servinexa product vision: Universal Conversational Business Platform

**Product/architecture direction accepted as the proposed baseline; reviewed
2026-11-08. Specific PO/ADR choices and implementation permission remain separate.**

## Outcome

Servinexa is the official product at https://www.servinexa.com, with canonical
Studio and Admin entrypoints on https://servinexa.com. It lets a business
define a service once, review and publish its
experience, and expose it through supported conversational channels. A balance
lookup or appointment operation is a business capability, not a USSD menu.
USSD, WhatsApp and Web Chat are presentations and transports for those services.

**Domain-agnostic clarification:** the core model, engine, registry, APIs and
adapters must not require any business vertical. Capabilities are configurable
typed contracts backed by approved external integrations or generic platform
operations. Appointment booking is an optional reference workflow, never a
mandatory scheduler/module/API or architectural dependency.

The user has aligned the generic product direction and selected Servinexa as the
official brand. Studio covers authoring/publication, Connect channels/integrations,
Runtime generic execution/recovery, and Network future opt-in discovery/agent
interoperability. These are logical capabilities, not four microservices,
databases or repositories. Prefer one monorepo without reorganizing existing
files. [Detailed mapping](../architecture/servinexa-product-organization.md).
`servinexa.com` availability is user-reported, not verified registration.
Direction alignment does not authorize application branding or implementation.

Preserve the existing investment: Python/FastAPI, Next.js/React/TypeScript,
Fluent UI v2, visual authoring, JSON configuration, drafts, publications, REST
execution, customer verification and human-controlled AI authoring. Reuse, not a stack rewrite, is the default. Direct replacement of USSD-centric
domain/state/schema is permitted when explicitly authorized; no old model or
legacy compatibility period is required.

## Product concepts

| Concept         | Meaning                                                                          |
| --------------- | -------------------------------------------------------------------------------- |
| Tenant          | An independently governed business organization; evolves from `Customer`.        |
| Application     | A business-owned service workspace, not necessarily a shortcode.                 |
| Capability      | A versioned operation with typed inputs/outputs and enforced execution policies. |
| Experience      | A deterministic graph coordinating interactions and capabilities.                |
| Channel binding | An approved address/account/widget mapped to an application and environment.     |
| Release         | An immutable experience and dependency manifest approved for deployment.         |
| Conversation    | Durable progress pinned to a release; not proof of customer identity.            |
| End customer    | The person requesting a business service; distinct from portal users.            |

An application can have multiple services/experiences over time. MVP can expose
one active experience per application/environment; that is an explicit scope
limit, not an architectural one-to-one constraint.

## Users and product value

Business authors keep a visual builder, understandable validation and safe
preview. Developers manage the same canonical definition through JSON/APIs;
YAML is an import/export representation, not another engine. Publishers review
diffs and activate releases. Platform operators retain onboarding, verification,
identity/access administration and individual AI-credit management.

End customers use feature phones, smartphones or browsers without needing the
same interface. Design for short numbered choices, plain-language prompts,
recoverable errors, low-bandwidth interaction and accessible text. Rich controls
are enhancements, not a requirement to reach a business capability.

DRC is the initial market, not a domain discriminator. Use configurable locale,
currency, timezone, jurisdiction, address and document requirements. Existing
English/French portal localization is useful but is not an implemented
multilingual conversation engine.

## Phases and deliberate exclusions

| Phase                        | Scope                                                                                                                                                                                                             | Not implied                                                                                                                                            |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1: deterministic omnichannel | Parallel USSD, WhatsApp and Web Chat; typed inputs, validations, conditions, bounded transformations, confirmations, configurable actions, reusable subflows, asynchronous waits/retries/recovery and completion. | Vertical-specific core modules, natural-language routing, automatic identity linking, arbitrary code execution, real payments or carrier provisioning. |
| 2: additional adapters       | SMS, IVR, Messenger, Telegram and other explicitly supported channels.                                                                                                                                            | Identical rich UI or session semantics on every channel.                                                                                               |
| 3: natural language          | Resolve intent to registered capabilities or graph transitions, then use the same validation, authorization and execution.                                                                                        | An LLM making authorization, publication or payment decisions.                                                                                         |
| 4: discovery and agents      | Opt-in verified business listings and selected capabilities exposed through approved agent interfaces, including MCP where suitable.                                                                              | Automatic listing of all tenants, unrestricted tool discovery or universal access to ChatGPT/Copilot.                                                  |

Bounded reusable subflows and asynchronous orchestration are part of the revised
MVP. Advanced domain-specific forms/modules remain optional. Preserve the
existing reviewed AI authoring throughout every phase;
AI availability must not affect deterministic conversation execution.
Network is future scope and cannot become a prerequisite for private service
publication, capabilities, identity, channel activation or the initial MVP.

## MVP completion criteria

The same immutable, dependency-pinned experience completes equivalent approved
business paths through all three initial channels. Visual and developer edits
operate on one definition with conflict detection.
Useful blocked-choice, replay, effect and reviewed-release safety remains;
old wire/ID/schema parity is not required for this pre-production platform.

The first architectural proof must run two different business workflows from
configuration alone using the same frozen engine/registry/adapters, without a
workflow-specific source change. Proposed examples are service-status lookup
and incident intake; appointment booking may be another optional fixture.
See [generic proof and scope](../readiness/mvp-scope.md).
Delivery has distinct [technical proof, pilot release and enterprise launch gates](../readiness/delivery-gates-and-estimates.md);
passing proof is not a production or contractual-service approval.

Tenant and environment isolation covers APIs, adapters, runtime, workers,
integrations and analytics. Duplicate inputs do not duplicate internal
transitions; external effects remain at least once unless the business system
provides an enforceable deduplication contract. Sensitive actions require a
verified business principal and confirmation where policy demands it.

WhatsApp release readiness depends on an approved provider account and verified
messaging/webhook policies. If access is unavailable, finish adapter contracts
and sandbox work but report the channel as blocked, not live. A successful
simulator is not a production business integration.

## Product-owner decisions by implementation scope

These are decisions, not requests to pause this assessment. Suggested defaults
allow planning, but must be approved before their corresponding behavior changes.
The [four-file first-PR gates](../readiness/final-architecture-first-pr-review.md)
require bounded contracts and scoped approval, not every live provider, retention,
tariff or enterprise decision below.

| Decision                                  | Suggested starting position                                                                                                                                      | Consequence / owner evidence needed                                                                             |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| First architectural proof                 | Two independently configured workflows, proposed status lookup and incident intake.                                                                              | Prove no workflow-specific core/registry/API/adapter code; real pilot selection remains separate.               |
| WhatsApp provider/account ownership       | Explicit tenant binding, platform-assisted onboarding; compare direct and approved provider options.                                                             | Access, number ownership, consent, policy, pricing and legal review; no provider selected here.                 |
| Anonymous versus authenticated services   | Public navigation allowed; business-sensitive capabilities require business-issued authentication.                                                               | Define assurance and authorization for each capability; a phone number is not authentication.                   |
| Cross-channel continuity                  | Separate conversations by default; opt-in handoff after verified linking.                                                                                        | Decide linking proof, recovery, expiry, consent and shared-device handling.                                     |
| MVP workflow scope                        | Generic typed collection/validation, transformations, conditional routes, confirmation, capability execution, subflows, asynchronous waits and bounded recovery. | Approve primitive/complexity budgets; no mandatory vertical module.                                             |
| Languages and business content            | French and English at launch; preserve authored content.                                                                                                         | Release-pinned translations, USSD encoding and accessibility review.                                            |
| USSD and asynchronous budgets             | Measure carrier/provider limits before setting launch SLOs.                                                                                                      | Obtain request deadlines, character/encoding limits, concurrency and timeout behavior.                          |
| Environments                              | Development and protected production; isolated previews.                                                                                                         | Dedicated stable staging needs a provider-specific approval exception.                                          |
| Tenant administration                     | Retain operator onboarding; add scoped member lifecycle and channel administration.                                                                              | Decide self-service invitations, multi-organization memberships and fine-grained roles.                         |
| Usage and commercial model                | Operational usage counts separate from current per-user AI credits.                                                                                              | Approve channel-cost attribution, quotas, billing and retention; no payment billing engine assumed.             |
| Data retention and jurisdiction           | Configurable minimization/retention with explicit defaults per pilot.                                                                                            | Legal basis, deletion, backups, messages, customer identity and third-party processing need review.             |
| Pause/suspension and emergency revocation | Stop new conversations on normal pause; policy revocation can stop sensitive execution immediately.                                                              | Existing approval checks can already block active USSD requests; decide this independently of version rollback. |
| Approval and discovery                    | Human release approval; discovery disabled until separately verified and opted in.                                                                               | Decide approver separation and what information may become public.                                              |

See [current state](current-state-assessment.md) for implemented boundaries and
[MVP backlog](mvp-backlog.md) for the proposed sequence. The
[revised approval register](../readiness/product-decision-register.md) records
which appointment-first assumptions were superseded; no code is approved.
