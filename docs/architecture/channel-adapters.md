# Proposed channel adapter contracts

> Historical pre-TypeScript adapter proposal. Python seams and Cloud Run role
> recommendations below are not current production topology. See
> [TypeScript channel simulation](typescript-phase-6.md),
> [native Meta qualification](../readiness/jobalert-whatsapp-pilot.md) and
> [accepted deployment](../deployment.md). The live Runtime remains restricted to
> capability-free Web Chat; fixture support does not qualify a live channel.

**Status: design proposal; existing XML-RPC API is not changed.**

## Responsibilities and separation

Channel adapters and external transport belong logically to **Servinexa Connect**;
transition/state/invocation policy belongs to **Servinexa Runtime**. These names
do not prescribe deployment topology. Reuse useful gateway composition without
legacy wire/schema/ID parity. A dedicated ingress needs latency/load/trust
evidence; the proposed private same-image task role is already justified by
request-billed scale-to-zero and service-level IAM, not a separate runtime.
See [product/deployment mapping](servinexa-product-organization.md) and
[the GCP baseline](gcp-cost-optimized-architecture.md).
No adapter requires Servinexa Network discovery or agent access.

An adapter authenticates channel ingress, resolves an approved binding,
normalizes events, renders committed semantic output and reports delivery
receipts. It does not own business routing, execute a second workflow engine,
infer business identity or select arbitrary tenant credentials.

Adapters consume semantic typed messages/choices/inputs and opaque capability
results, never appointment/slot/order-specific APIs or types. Different workflows
use the same adapter source and contract. Specialized controls need a generic
affordance and safe channel fallback, not vertical-specific branching.

Current seam: `api/gateway.py:ussd` handles XML-RPC transport and invokes
`SessionService.process`. `MenuConfig.render` and `application/ussd.py:validate`
still contain USSD-specific semantics. Refactor those into a selected carrier
codec/profile while replacing the core directly. No compatibility boundary or
exact historical fault/ID parity is required in this pre-production product.

## Proposed ports

| Port                    | Input -> output                                            | Required behavior                                                                               |
| ----------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `verify_ingress`        | Raw provider request -> authenticated provenance           | Verify signature/token/session proof and bounded payload; fail closed before enqueue.           |
| `resolve_binding`       | Provenance + trusted address/account -> binding context    | Resolve tenant/application/environment on server; ambiguous/inactive bindings reject.           |
| `normalize`             | Raw payload + binding -> `InteractionEvent`                | Pure mapping; distinguish user input, close, start, delivery receipt and internal result.       |
| `describe_capabilities` | Binding/provider configuration -> channel profile          | Versioned limits, supported controls, timing/encoding and delivery mode.                        |
| `render`                | Committed `InteractionResponse` + profile -> message parts | Stable choices, safe text fallback, explicit oversize/unsupported failure; no action execution. |
| `deliver`               | Persisted message intent -> submission result              | Bounded I/O with stable local identity/provider deduplication if available.                     |
| `accept_receipt`        | Verified receipt -> delivery update                        | Out-of-order/duplicate receipt handling; never repeat business execution.                       |

These are application contracts, not new public endpoint signatures.
Transport acknowledgement is separate from runtime processing success.

## Common interaction event

Illustrative normalized event; all identities are synthetic:

```json
{
  "event_version": "1.0",
  "event_id": "event_demo_001",
  "binding_id": "binding_demo_web",
  "conversation_id": "conversation_demo",
  "kind": "select",
  "input": { "choice_id": "check_service" },
  "expected_prompt_revision": 3,
  "locale": "fr",
  "received_at": "2026-11-07T12:00:00Z"
}
```

Kinds include `start`, `select`, `text`, `cancel`, `close` and internal
`capability_result`/`timeout`. Provider delivery receipts are channel events, not
user transitions. Trusted context includes tenant/application/environment,
channel participant and any separately verified business principal.
Clients cannot mint internal result events or author their own assurance.

USSD sequence/digest handling is provider-specific adapter provenance, not the
canonical conversation identity. WhatsApp event identity is not a contiguous sequence; Web Chat
uses scoped client idempotency keys and server-issued conversation authorization.
Receive timestamps assist ordering but do not alone prove causal order.

## Common interaction response

Illustrative committed response:

```json
{
  "response_version": "1.0",
  "response_id": "response_demo_001",
  "conversation_revision": 4,
  "prompt_revision": 4,
  "message": { "text": "Choose a service." },
  "choices": [
    { "id": "check_service", "label": "Check availability" },
    { "id": "leave", "label": "Exit" }
  ],
  "input": { "type": "choice" },
  "lifecycle": "awaiting_input"
}
```

Other response input types include bounded text and confirmation. Completion,
policy denial and recoverable validation failure are explicit semantics.
Do not return raw business payloads, credentials or full state to channel clients.
The selected USSD codec can produce carrier body/terminal fields; those are not
canonical runtime response keys. Existing wire shape is reusable, not mandatory
backward compatibility.

## Initial channel profiles

| Concern    | USSD                                                                                                    | WhatsApp                                                                     | Web Chat                                                                                                          |
| ---------- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Transport  | Existing XML-RPC request/response.                                                                      | Verified webhook ingress, provider outbound API, asynchronous receipts.      | Same-origin or explicitly allowed embed origin; authenticated/anonymous scoped HTTP commands and bounded polling. |
| Routing    | Trusted gateway context + approved shortcode binding.                                                   | Approved provider account/business address binding.                          | Server-issued widget binding/session proof; never an unrestricted tenant selector.                                |
| Input      | Numbered selections and bounded text when experience/carrier supports it.                               | Stable interactive IDs or numbered text fallback; text collection.           | Accessible buttons/forms plus text fallback.                                                                      |
| Response   | Short text; selected carrier's synchronous budget/encoding/fault contract, not historical fault parity. | Provider-supported controls/text; policy-governed sends.                     | Accessible message history with controls and explicit pending/retry states.                                       |
| Ordering   | Carrier-specific session/turn identity and digest.                                                      | Durable deduplication, serialized processing, stale-prompt/causal checks.    | Expected revision and idempotency key; stale-tab protection.                                                      |
| Continuity | Short session; history and carrier-close semantics.                                                     | Longer asynchronous conversation, configured inactivity/continuation rules.  | Refresh/reconnect through scoped conversation proof and cursored output retrieval.                                |
| Identity   | Mobile number is provenance/binding only.                                                               | Channel address is provenance only.                                          | Browser session is not a business account unless separately verified.                                             |
| Failure    | Selected carrier's XML-RPC fault or authored bounded fallback.                                          | Durable acknowledgement, delivery retry/dead-letter and support diagnostics. | Explicit pending/error/retry without duplicate transitions.                                                       |

No third-party account, provider contract, business-number ownership, messaging
window, template approval, pricing or production permission was verified during
this repository assessment. Implementation must check the selected provider's
current authoritative policies. Do not hard-code remembered platform limits into
the domain model or promise rich controls everywhere.

The current backend `LANGUAGE=ENG`, 256-character input and 4096-character rendered
limit are current source constraints, **not carrier service guarantees** or
target core limits. Selected profiles must be proven against actual budgets/encoding.

## Rendering, fallback and deterministic input resolution

Compile one experience against each enabled channel profile before activation.
Keep capability arguments, policy and branching identical. Presentation metadata
may select numbered labels, buttons, text layout and safe pagination.

Pagination is renderer/prompt state, not a business action: changing a page must
not repeat on-enter effects or invent graph edges. Persist the prompt mapping and
stable IDs so a retry or old button cannot select the wrong operation.
Define explicit return/blocked-choice precedence in the generic navigation
contract and reuse the useful no-repeat-effect behavior; no historical fixture
value is an immutable architecture constraint.

Unsupported required interactions block channel activation unless an authored
and validated equivalent exists. Never silently truncate a confirmation, drop
choices, accept an unsupported attachment or hide an authorization challenge.
Use adapter-specific negotiated limits without forking the experience engine.

## Async reliability and Web Chat access

Commit inbox identity before acknowledging a valid asynchronous input. Serialize
processing per conversation with a bounded queue and fenced leases. Stale or
ambiguous text is rejected/re-prompted according to a documented policy rather
than guessing which earlier question it answers.

Commit semantic output and delivery intent with state. Retries redeliver committed
output, not rerun transitions. If a provider lacks send deduplication, duplicate
outbound messages remain possible; status/reconciliation must be honest.
Receipts can arrive before the send worker records submission and must reconcile
by the persisted provider correlation identity.

Web Chat launch requires origin/CSRF/session controls, bounded reconnect polling,
rate limits, unpredictable session proof and explicit retention. Do not expose
portal admin tokens to embeds or assume CORS itself is authentication.
WebSockets are optional later, not an MVP infrastructure requirement.

## Acceptance contract

Adapter tests use fixtures/mocked providers: signature/token rejection, wrong
binding/environment, duplicate/conflicting events, stale prompts, reordered
receipts, unsupported/oversized content, encoding, reconnect, timeout and delivery
recovery. Cross-channel golden tests assert equivalent capability inputs and
outcomes, not identical pixels or protocol envelopes.

Future SMS/IVR/Messenger/Telegram/agent adapters implement these contracts with
explicit capability profiles. No external platform access is implied.
