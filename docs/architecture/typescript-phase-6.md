# Phase 6: local omnichannel execution

## Outcome and scope

**Complete for local simulated use.** One immutable published experience executes
through USSD, Web Chat and signed WhatsApp fixtures using the same canonical
contracts, deterministic Runtime, trusted execution, confirmation and PostgreSQL
journal. The channels have separate owned conversations; a shared definition
does not imply cross-channel identity linking.

No GCP deployment, operational migration, real provider/account activation,
payment activation, production credentials or Python removal occurred.

The Phase 5 adapter and existing channel ADR/rollout proposal were the reference:
`application/ussd.ts`, `infrastructure/ussd-store.ts`,
`docs/architecture/channel-adapters.md`,
`docs/architecture/adr/0003-channel-adapter-model.md` and
`docs/readiness/omnichannel-rollout-plan.md`. The implementation preserves the
proposed hybrid account model without equating delegated platform management
with legal platform ownership.

## Shared contracts and adapter architecture

`packages/contracts/src/channels.ts` defines typed normalized text, selection
and confirmation input; public interactions; conversation handles; bounded
English/French presentation metadata; provider-neutral inbound/status events;
outbound messages and delivery states; and WhatsApp account modes.

`apps/api/src/application/channel-execution.ts` extracts only genuinely shared
operations from USSD: exact published mock-capability matching, conversation
restoration/claim recovery, original prepared-event/revision replay, trusted
confirmation and ready-only mock dispatch. USSD now uses those operations,
without adopting browser or messaging transport behavior.

`application/channels.ts` implements Web Chat and WhatsApp adaptation over those
ports. It normalizes scalar text and choice replies, projects only public
interactions, binds immutable publications and manages channel-owned receipts
and delivery intentions. It has no business-specific graph, HTTP client,
PostgreSQL dependency or replacement workflow interpreter.

`http/channels.ts` owns fixed server-authored JSON schemas, authenticated chat
requests and exact-byte webhook verification. No tenant-provided schema is
compiled. `infrastructure/channel-store.ts` owns PostgreSQL advisory locking,
receipt reservation and atomic channel/outbound commits. `local-platform.ts`
explicitly injects development identities, HMAC keys, account catalog, secret
references, local provider and publication constraints.

`packages/runtime` is unchanged and remains independent of transports,
frameworks, databases and GCP. Canonical schema versions 1.0/1.1, numeric
representation, serialization and fingerprints are unchanged.

### Channel differences and constraints

| Concern | USSD | Web Chat | WhatsApp fixture |
| --- | --- | --- | --- |
| Transport | Synchronous XML-RPC request/response | Server-mediated JSON commands and explicit reconnect | Signed inbound callbacks; separately dispatched outbound intentions and delivery callbacks |
| Input/presentation | Numbered choices, bounded scalar text, `1`/`2` confirmation | Accessible buttons/forms, typed scalar normalization, confirmation controls and message log | Stable interactive reply IDs; numbered text fallback; text collection and prompt-bound confirmation |
| Turn identity | Required carrier sequence and exact request digest | Client message ID plus expected next sequence; stale-tab protection | Provider event/message IDs, not contiguous provider sequences; server assigns turns under locks |
| Continuity | Absolute one-hour session, at most 256 turns | Absolute 24-hour conversation, at most 256 turns | Absolute seven-day conversation, at most 256 turns; separate 24-hour customer messaging window |
| Text limits | 256 input / 4096 rendered Unicode code points | 2048 input; bounded public interaction/display | 2048 normalized input / 4096 outbound text; fixture buttons limited to three with 20-code-point titles |
| Unknown outcomes | No unsafe automatic redispatch | Pending display and explicit reconnect, never browser-authorized dispatch | Runtime uncertainty and delivery uncertainty remain separate; an unknown send is never automatically resent |

These are **local fixture profiles**, not verified carrier/provider service
guarantees or permanent domain limits. Production profiles require provider
qualification and current policy review.

Canonical menus retain stable IDs. WhatsApp omits disabled interactive buttons;
numbered fallback displays disabled entries as unavailable. Every enabled choice
remains available; no active choice is silently truncated. Large/long-label menus
fall back to numbered text. Object/file/rich-widget input is unsupported, not
silently converted into a workflow decision.

The local factory installs a publication-validation port. Canonical message,
choice and declared display bounds must fit the local channel profile **before
an immutable version is created**. Binding-specific translations are validated
again before local activation. Oversized required content fails rather than
truncating a confirmation or committing an unrenderable publication.

French/English controls and validation text are built in. Business content comes
from authored, bounded per-node/per-choice binding presentation metadata;
missing translations fall back to the original canonical content. The metadata
does not change executable definitions, variables, policy or fingerprints.
Conversation locale is pinned; it cannot be changed by a later inbound message.

## Web Chat implementation and demonstration

`web/components/web-chat.tsx` is a reusable React widget receiving a small
`WebChatTransport` interface. It does not receive full Runtime state or trusted
executor credentials. It renders menus, collection hints, confirmation,
validation, pending and completion; uses labeled controls and a live message
log; wraps mobile content; and supports reconnect and a new conversation.

Failed sends retain the original message ID, sequence and input. Retry/reconnect
reuses that command, not a new transition. Session storage contains only a
conversation handle, never a token or private execution state. Refresh restores
the latest public interaction/result; historical messages displayed during a
mounted session are not a complete server-side transcript/history product.

Studio includes a separate local channel panel and immutable-version selector,
reusing existing applications and Fluent UI. The standalone `/chat` page
demonstrates embedding the same widget. It accepts the printed **chat-only
customer development credential**, which cannot administer Studio or Platform.
Studio author previews can use their existing verified workspace identity.
Chat tokens are verified independently against private hashes and server-owned
tenant/actor context; knowing another conversation ID is insufficient.

New endpoints, relative to `/control/api`:

| Method and path | Behavior |
| --- | --- |
| `POST /connect/apps/:appId/channel-bindings` | Tenant admin local binding to an immutable version, exact mocks and validated presentation; WhatsApp account must belong to the tenant |
| `POST /channels/web-chat/conversations` | Verified chat identity starts/replays a binding-scoped conversation with a client ID and locale |
| `GET /channels/web-chat/conversations/:id` | Tenant/actor-owned public projection and reconnect |
| `POST /channels/web-chat/conversations/:id/messages` | Actor-owned message ID / expected sequence / normalized input; original-receipt replay and stale-tab rejection |
| `GET /connect/apps/:appId/whatsapp-conversations/:id` | Authorized tenant editor/admin inspection of public interactions and delivery records |
| `POST /connect/apps/:appId/whatsapp-conversations/:id/dispatch` | Authorized explicit fixture delivery, never live provider execution |

Run with supported Node 26 and local PostgreSQL tools:

```sh
pnpm install --frozen-lockfile
pnpm studio:local
```

The owned runner prints Studio, operator, `/chat`, XML-RPC URLs and synthetic
credentials. In Studio: create/select an application, author/save the canonical
experience, configure exact mocks, publish and bind local Web Chat. Use the
widget there, or copy the binding ID to `/chat` and use the printed chat customer
credential. Stop the foreground runner with Ctrl-C; its data and owned processes
are disposable. No Python is needed for this boot/execution path.

The reusable widget is currently a same-origin React embedding foundation.
Anonymous public widgets, arbitrary third-party origins, browser OIDC/session
cutover, production session revocation and cross-origin credential/CSRF policy
are not claimed implemented.

## WhatsApp foundation and local demonstration

The standalone endpoint is:

```text
POST /channels/whatsapp/:accountId/webhook
```

The server selects a configured account/key from the path, retains raw request
bytes, validates HMAC-SHA256 `X-Hub-Signature-256` using constant-time comparison,
then decodes fatal UTF-8 and validates the fixed envelope. Payloads are bounded
to 64 KiB. A signed fixture `issued_at` has a five-minute freshness allowance.
Wrong signatures, account keys, extra fields and stale fixture requests fail
before Runtime processing.

This uses the conventional raw-body HMAC mechanism, but the fixture envelope
is **not the actual Meta/BSP webhook schema**. A real provider decoder,
subscription verification challenge, batching, account/template events and
provider-specific retry/freshness policy still need implementation and approval.
No real WhatsApp Business Account was selected or activated.

Normalized starts have no user input; subsequent events contain text or
interactive replies. Provider IDs remain opaque. They are deduplicated by both
message and event ID. WhatsApp does not require a carrier-style sequence:
normal events omit `sequence`, and the server assigns the next turn under the
conversation lock. An optional sequence is a fixture expected-prompt hint, not
a provider ordering requirement.

Sequence-free continuation must reference the current outbound prompt through
`reply_to`; confirmation replies are always prompt-bound. Buttons `confirm` /
`decline` normalize into the existing trusted confirmation operation, which
issues actor/invocation/input-bound evidence server-side. Stale or causally
ambiguous text is rejected, not guessed into whichever question is current.
Timestamp checks supplement prompt checks; they do not replace causal proof.
Actual unquoted-provider-message handling/re-prompt UX needs the provider decoder.

Accounts are configured server-side, scoped to one tenant and locally bound
once. `account_mode` supports `business_owned` and `platform_managed`.
Platform-managed means delegated/assisted management, **not inferred legal
ownership, number-transfer rights or shared cross-business branding**.
Credential references and per-account verification keys stay server-side.
Fixtures exercise both modes and a separately keyed other-tenant account.
Legal asset owner, grants, billing party, portability and offboarding approval
remain production/account-lifecycle work, not synthetic approvals.

Outbound messages have stable local IDs and persisted intentions. Explicit
fixture dispatch commits `unknown` **before** calling the injected local
provider, passes an idempotency key and cancellation signal, and bounds the
attempt to three seconds. A lost response, timeout, process interruption or
post-send result-persistence failure cannot put that intention back in `queued`.
Later sends wait behind queued/unknown predecessors. Signed delivery callbacks
can resolve uncertainty; duplicate and reordered statuses cannot downgrade a
delivered/read message or resume business execution.

The customer messaging window is checked at dispatch, not only at queue time.
After 24 hours, only a configured local English/French resume-template reference
is submitted; workflow text is not sent outside the window. The delivery record
marks `template_used`. This is a fixture policy test, not proof of approved
templates, consent or current provider entitlement.

Inbound processing reserves durable identity before effects, then waits for
bounded local mock processing before returning its acknowledgement. Outbound
delivery is asynchronous/separate. A production inbox worker/lease queue that
acknowledges independently of long-running business processing is still absent.
No external exactly-once delivery or execution guarantee is claimed.

For an automatic owned HTTP demonstration:

```sh
pnpm channels:demo
```

It provisions disposable resources without Python, creates/publishes/configures
the experience through Fastify, runs USSD/Web Chat/signed WhatsApp events,
dispatches local outbound messages, submits a signed `read` callback, checks the
shared result/fingerprint and cleans up. No message leaves the local fixtures.

## Same-workflow evidence

The demonstration published the existing configuration-driven
`demos/service-request.mock.json` experience once, then used that version for all
three bindings. Observed fingerprint:

```text
54b44f0a8a6f5ca9c8645f5b5069af6e5461c2b220ee4b0fd67c8480b74578b7
```

| Step | USSD | Web Chat | WhatsApp |
| --- | --- | --- | --- |
| Start | Collect synthetic category | Same collect | Same collect |
| Category input | Collect description | Same collect | Same collect |
| Description input | Confirmation | Same confirmation | Same confirmation, interactive buttons |
| Confirm | Trusted mock; end | Same trusted mock; end | Same trusted mock; end |
| Declared result | `mock-reference-001` | `mock-reference-001` | `mock-reference-001`; simulated delivery `read` |

The PostgreSQL equivalence test checks identical stored definition text,
equivalent public transitions/results and separate actor identities across all
three channels, including the same synthetic telephone provenance in USSD and
WhatsApp. No telephone-only identity association is created.

Desktop/mobile browser cases additionally publish a generic menu-plus-collection
variant once, execute it through all three adapters, reload Web Chat, and run a
French conversation against the same definition. No hardcoded business workflow
exists in the adapter source.

## Persistence and security

`0003_omnichannel.sql` is an explicit local additive extension:

* Unique account binding index on existing `connect_bindings`.
* `connect_channel_sessions` for adapter state, immutable definition/mock
  snapshots and original prepared turns.
* `connect_channel_receipts` for account/binding-scoped event/message identities
  and frozen responses; completed receipts cannot be changed.
* `connect_channel_outbound` for account-scoped durable delivery intentions.

The four existing operational Runtime journal tables and frozen Alembic history
are unchanged. The new tables are channel metadata, not a competing execution
journal. Receipt reservation can precede session creation, intentionally avoiding
a session foreign key on the reservation table. Receipts are bounded per session.

Session advisory locks use the existing signed 64-bit lock-ID helper and
independent PostgreSQL connections. The original event/revision is persisted
before Runtime effects. Channel result receipt, session update and outbound
intent commit together after those effects; an interruption is repaired by the
prepared Runtime turn rather than a new dispatch. Unsafe connection cleanup
destroys the connection, never returning a leaked advisory lock to the pool.

Actual SIGKILL tests cover both USSD and the generic channel store after a
committed trusted claim. A fresh instance with the same injected key recovers
the claim as unknown, leaves attempts at one and does not redispatch. Existing
late-result, authorization, dispatch-fence, rollback and HTTP protections remain
covered by the frozen/reference suites.

Public Web Chat projections include only interaction, choices/input kind,
explicitly declared display data, immutable version/fingerprint, sequence,
expiry and mode. They exclude private state, invocation inputs, claims,
permissions, confirmation evidence and executor secrets. Tenant and actor checks
run server-side. Provider participants are HMAC-scoped to account/channel; they
are not forced into phone-number identity.

Known development/carrier/chat credentials and configured webhook-key
representations are rejected in channel inputs and caller-supplied identifiers
before preparation persistence. This is defense in depth, not universal detection
of arbitrary unknown secrets. Production construction/use remains denied and
real HTTP/provider executors are not enabled.

## Validation results

| Command/gate | Measured result |
| --- | --- |
| `pnpm install --frozen-lockfile` | Passed with the root API-client workspace dependency and reproducible lockfile |
| `pnpm verify` | Strict package/API/root checks, ESLint and 228 unit/contract/Runtime/HTTP equivalence cases passed |
| `pnpm test:postgres` | 147 cases passed: 37 durable, 56 HTTP, 17 control, 10 USSD, 5 platform, 22 omnichannel |
| Frozen Python reference gate | 202 tests passed; nine existing Starlette/Alembic deprecation warnings |
| `pnpm test:studio` | Six desktop/mobile browser cases passed, including dedicated-customer Web Chat, signed sequence-free WhatsApp, English/French, refresh, menus, confirmation, mobile overflow and accessibility scans |
| `pnpm --filter ussd-menu-studio test` | 108 frontend cases passed, including lost-response retry identity and French public-handle restoration |
| `pnpm build:frontends` | Both existing Next.js production builds and TypeScript checks passed; `/chat` included |
| `pnpm channels:demo` | Python-free three-channel HTTP demonstration passed with the shared fingerprint/result and simulated `read` delivery |

Coverage includes tenant/actor denial; wrong account signatures and freshness;
provider event/message conflicts; server-assigned WhatsApp ordering and stale
prompts; browser stale sequences/retries; typed scalar/menu validation;
confirmation/decline; immutable-version pinning; absolute expiration;
independent-connection concurrency; receipt interruption; SIGKILL;
delivery-order fencing; signed duplicate/reordered/late statuses;
post-send rollback and timeout; template-window policy; secret rejection;
and existing USSD/Python regressions.

Targeted selections overlap the full gate and are not additional distinct test
counts. There is no claim of real-provider qualification or identical
cross-channel wire/pixel output.

## Files created and modified

Created:

| Area | Files |
| --- | --- |
| Contracts | `packages/contracts/src/channels.ts` |
| Application | `apps/api/src/application/channel-execution.ts`, `apps/api/src/application/channels.ts` |
| Transport/infrastructure/schema | `apps/api/src/http/channels.ts`, `apps/api/src/infrastructure/channel-store.ts`, `apps/api/migrations/0003_omnichannel.sql` |
| Frontend | `web/components/web-chat.tsx`, `web/components/canonical-channels.tsx`, `web/components/local-web-chat.tsx`, `web/app/chat/page.tsx` |
| Verification/demo | `apps/api/src/channel-rendering.test.ts`, `tests/postgres/channels.test.ts`, `tests/control/omnichannel-demo.ts`, `web/tests/web-chat.test.tsx`, `web/e2e/omnichannel.spec.ts` |
| Report | `docs/architecture/typescript-phase-6.md` |

Modified:

| Area | Files |
| --- | --- |
| Workspace/client/contracts | `package.json`, `pnpm-lock.yaml`, `packages/api-client/src/control.ts`, `packages/contracts/src/index.ts`, `packages/contracts/src/control-plane.ts` |
| API application/wiring | `apps/api/src/app.ts`, `apps/api/src/application/control-plane.ts`, `apps/api/src/application/ussd.ts`, `apps/api/src/http/control-plane.ts` |
| Infrastructure integration | `apps/api/src/infrastructure/local-platform.ts`, `apps/api/src/infrastructure/control-repository.ts` |
| Existing frontend integration | `web/components/canonical-studio.tsx`, `web/components/canonical-ussd.tsx`, `web/lib/messages-fr.ts`, `web/app/studio/studio.css` |
| Owned fixtures/process tests | `tests/control/fixture-data.ts`, `tests/control/support.ts`, `tests/control/local.ts`, `tests/postgres/run.ts`, `tests/postgres/ussd-worker.ts` |

Only an existing API-client workspace dependency was added at the root for the
typed demonstration; no new external package, frontend application, service or
cloud resource was introduced. This directory is not a Git worktree; the
inventory is not a commit diff.

## Readiness, remaining dependencies and next phase

**GO** for local canonical omnichannel mock execution and reusable same-origin
Web Chat. **NO-GO** for public/production embedding, live WhatsApp/telecom/provider
execution, complete Python replacement or production cutover.

Production gaps: real OIDC/customer session assurance and revocation; scoped
anonymous/widget session proofs, origin/CSRF policy, rate/abuse controls and
retention; provider-specific decoding/challenge/batching/retry semantics;
verified account grants, consent/opt-out, template lifecycle and legal
owner/billing/offboarding records; production key rotation/secret custody;
durable async worker leases/operational reconciliation/dead-letter handling;
provider egress policies and approved sandbox qualification. Local resume
templates and fixture signatures are not production entitlements.

Python remains the frozen contract/Runtime/durable/HTTP/USSD/onboarding/migration
oracle and still supports legacy root frontend APIs/SSO, private documents,
invitation delivery, financial/AI-credit accounting, legacy outbox and uncut-over
carrier/provider paths. Canonical local Studio/chat/WhatsApp/USSD boot and
execution do not depend on Python.

Recommended next phase: separately authorize **customer identity, channel
account lifecycle and production-readiness qualification**. Complete scoped
public-widget identity/origin/session controls, private documents/invitations
and browser OIDC cutover; select and implement the approved WhatsApp provider
decoder/onboarding/template/offboarding model; establish async recovery,
key/secret/egress safeguards and operational account/reconciliation controls.
Agree ledger and essential legacy equivalence/cutover gates before enabling
providers or removing Python. Deployment/live migration remains a separate
decision.
