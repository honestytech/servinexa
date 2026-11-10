# Omnichannel, environments and rollout plan

**Status: proposal; no providers or deployment configuration changed.**

This is the historical channel rollout proposal, not a live-channel inventory.
The [accepted release](../deployment.md) remains capability-free Web Chat only;
other channels require separate qualification. The current source's
[Sandbox/Production and placement model](../environments-and-runtime-placement.md)
supersedes the original development-environment terminology below. Local fixtures
and provider test accounts are not live channel approval.

## Shared contract, independent workstreams

Retain the canonical `InteractionEvent`/`InteractionResponse`, pinned release,
business principal, invocation outcome and semantic output model in
[original adapter proposal](../architecture/channel-adapters.md).
Configured typed collections project into bounded choices with stable IDs;
collection/validation is localized; authentication/confirmation and business
semantics remain identical across adapters. No adapter contains booking or other
vertical-specific types/paths. Run both generic proof definitions through the
same adapter source.

After M2 contracts, all three teams can build fixtures/rendering/auth transport in
parallel. M3 supplies deterministic orchestration and provider results.
M4 live development/sandbox execution requires M3 gates; channels do not depend
on completing Web Chat first. Per-binding feature controls default off; one
channel can be disabled without selecting another interpreter for active sessions.

## USSD workstream

Refactor `api/gateway.py` into the selected carrier codec/profile over the generic
runtime. Reuse useful XML-RPC authentication/serialization and numbered rendering,
not a pinned legacy menu executor. The seven-field/ENG contract is current source,
not a production compatibility requirement. French/English canonical locale and
new gateway behavior are explicit provider/architecture decisions.

Obtain real carrier encoding/text and synchronous timeout profiles. Current
4096-character render bound/256-character input are source limits, not carrier
promises. Compile/paginate safely; `0`/disabled choices preserve precedence.
USSD wait exhaustion returns an authored pending/reference response and closes or
routes safely; later verified lookup reconciles the invocation. Session expiry
does not cancel unknown effects or automatically identify the returning subscriber.

Tests: selected carrier codec/fault/turn behavior; generic numbered collection paging,
bilingual typed input/confirmation, per-turn budgets, terminal/pending recovery and
wrong-shortcode scope. Rollout gate: approved test gateway and measured profile.

## WhatsApp hybrid ownership

**Current responsibility boundary:** the customer completes channel-provider
registration, contracts, KYC and access approval directly with that provider.
Servinexa verifies technical ingress, trusted routing and release authorization;
it does not repeat provider KYC or open a workspace-verification case per channel.
Support customer-owned assets with delegated platform access and technical
connection assistance. Assistance
does not establish platform ownership or a right to transfer every provider asset.
Default each business to its own verified identity and scoped assets; avoid
unapproved cross-business sharing/branding.

Record account mode, legal asset/number owner, billing party, partner grants,
provider identifiers, approved display/brand, credentials and offboarding
responsibility. Platform-provided numbers need explicit use/portability terms.
Any genuinely platform-owned arrangement requires separate provider/tenant
contract approval; it is not assumed enabled.

### Directly verified official documentation

Official pages fetched during planning; recheck provider/API version before use:

- [Cloud API setup](https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started.md/):
  developer/app/business-portfolio/account setup, test messaging, system user
  access and relevant permissions; test tokens are not production readiness.
- [Embedded Signup](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/overview):
  delegated business onboarding, server-side code exchange, phone registration/
  account subscription, ownership and partner-dependent billing prerequisites.
- [Embedded Signup v4](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/version-4):
  documented v2/v3 deprecation; use the supported flow rather than remembered
  old onboarding contracts.
- [Webhook overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview):
  partner advanced permissions/App Review, subscriptions, account/template
  events, and business-scoped user identifiers where phone fields may be absent.
- [Webhook endpoint](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint):
  public valid TLS, verification GET and raw-body HMAC-SHA256
  `X-Hub-Signature-256` POST verification, batching/retries/deduplication.
- [Business messaging policy](https://business.whatsapp.com/policy):
  opt-in/opt-out, accurate business identity, templates for initiated/out-of-window
  messages, documented 24-hour reply window and escalation requirements.

Do not perpetuate assumptions that every phone must be unused, marketing
templates are universally prohibited or account portability is unconditional.
Official onboarding supports approved Business App coexistence; eligibility
still requires validation. The official account model is evolving/beta:
store opaque provider account types/IDs and API revision, not a permanent
assumption that one WABA owns all phone/template/billing/webhook roles.
Business-scoped participant identifiers must not be forced into phone fields.

### Prerequisites and offboarding

Choose direct/partner path; confirm business/number eligibility, authorization,
App Review/access verification as applicable, token scope, billing arrangement,
French/English template approval and support escalation. No production account,
permissions, billing method, template or credential is verified in this repository.

Commit verified inbox before ACK; dispatch committed outputs asynchronously;
handle duplicate/reordered messages/receipts and template pause/rejection.
Recheck send-window/consent at dispatch, not just when output is queued. Provider
submission is not confirmed delivery; retries may duplicate messages if the
provider has no send deduplication.

Offboarding: stop new ingress/sends, define pending-job/unknown-invocation recovery,
remove subscriptions/delegated access, revoke/rotate credentials, export only
authorized tenant data, preserve required audit/holds and execute documented
number/account migration where provider permits. Exact portability/credit-line/
asset-removal procedures require selected partner documentation and legal signoff;
not established by the pages above.

Tests: raw signature/token challenge, batched payloads, wrong asset/tenant, opaque
participant IDs, stale choices, queued out-of-window sends, locale templates,
retries/reordered receipts, key rotation and offboarding. Independent flag and
provider-approved development account gate.

## Web Chat workstream

Anonymous public entry uses a scoped unpredictable session proof with rate limits;
authenticated entry uses verified business identity, not portal admin tokens.
Bind origin/widget/environment; apply session/CSRF protection to credentialed
requests and allowlisted embed policy. Localized accessible buttons/text/date
forms, screen-reader announcements and full keyboard/200% text behavior required.

Persist semantic history/cursors, idempotent commands and expected prompt
revision. Bounded HTTP polling/reconnect is MVP; refresh/tab duplication cannot
repeat an effect. Signout/revocation blocks sensitive continuation. Delivery
status distinguishes pending server work from displayed message.

Tests: anonymous versus principal policy, forbidden origin, expired proof,
stale tabs, duplicate commands, dropped/reordered polling pages, replay/reconnect,
screen reader/keyboard/mobile/localization and tenant scoping. Independent widget
binding flag; no production-public embed until approved.

## Development, previews and protected production

The product environments are **Sandbox** and **Production**, immutable per app;
they are independent of Runtime placement. Authenticated Studio preview is
document-free and mock-only, including when previewing a Production draft.
It cannot use real provider credentials, external APIs or customer documents.
Disposable development fixtures and any separately approved provider test
resources are engineering infrastructure, not a third product environment or
permission for real writes from Studio preview.

Required production controls: retained source/release history, AI-assisted
inspection, security/test checks, immutable
artifact promotion, independent deployment approval, scoped feature controls,
additive migration backups/upgrade tests, restore/rollback runbooks and audited
emergency procedure. GitHub/PR/Actions/external reviewers are not required by the
current solo workflow. Nothing in this plan configures production controls.

### When preview is enough versus staging exception

| Test                                             | Preview suitability                                                                 | Dedicated stable staging needed when                                                                                                                |
| ------------------------------------------------ | ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Canonical/identity/tenant/UI/runtime concurrency | Isolated preview plus PostgreSQL fixtures sufficient.                               | Production-like recovery/performance must be exercised beyond disposable lifetime.                                                                  |
| External business capability                     | Mock plus authorized provider sandbox resources often sufficient.                   | Callback URL/IP/certificate allowlists are fixed; eventual consistency/reconciliation spans days; provider certification requires stable resources. |
| WhatsApp                                         | Fixtures/test account for contract behavior; temporary callback may be permissible. | Shared account callback would redirect production; review/templates/offboarding/invoice tests require stable account/URL and identities.            |
| Carrier USSD                                     | Protocol fixtures sufficient for internal parity only.                              | Carrier certification needs assigned test code/network route and actual timing/encoding.                                                            |

A staging exception is an explicit PO-06/PO-15 infrastructure/provider approval,
not an automatic third environment or permission to use production credentials.

## Promotion, canary and rollback

Sandbox-version promotion creates a separate Production draft with provenance,
not an active release. Integrations, secrets, bindings, sessions and approvals
are not copied. The following rollout controls apply only after separate
Production review, publication, connection configuration and authorization.

Promote the same reviewed artifact; bind production credentials separately.
Pin schema/interpreter/subflow/locale/provider feature versions. Verify channel
compatibility, tenant approval and independent publisher/deployer grants.
Canary selected bindings only; abort on fault/budget/unknown-invocation/backlog
thresholds approved from pilot baseline.

Rollback pointer/flags for future new conversations; keep workers compatible
for active/pending work. Do not reverse an external effect by schema rollback,
rerun actions under new keys or delete journals. Suspended authorization/credentials
can stop sensitive work independently of normal release rollback.
