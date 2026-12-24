# MAKUTA DEV: M-Pesa and Visa qualification

This maps **Servinexa's integration with MAKUTA**, not rent-service, to the
provider's `20250625_v100_makuta_pg_uat_c2b_test_cases_en.xlsx`. MAKUTA's accompanying
instructions limit DEV qualification to M-Pesa and Visa. The other eight operator
sheets and production enablement are outside this qualification.

Source workbook SHA-256:
`208be1329067d93329246fa7adf29c3d3c55955f718c2cd6678af866a6694213`.
The original workbook is unchanged.

**No MAKUTA DEV case is recorded as passed here.** Local coverage below uses
synthetic provider responses, isolated credentials and disposable PostgreSQL.
It proves Servinexa behavior, not operator responses, issuer authentication,
money movement, callback reachability or provider acceptance.

## Ownership and evidence

- The telecom operator alone collects and validates the M-Pesa PIN. It sends its
  result to MAKUTA, which forwards the appropriate outcome to Servinexa. Neither
  Servinexa nor MAKUTA manages the wallet PIN. Do not enter it into Servinexa's
  form, API, logs or evidence report.
- Visa card entry belongs on approved provider-hosted checkout. The issuer/ACS
  owns any 3DS challenge. Servinexa does not implement a challenge form or collect
  PAN, CVV, OTP or authentication cryptograms.
- A create response, browser return, `authenticationStatus`, `eciRaw` or CAVV
  alone cannot mark a payment paid. Native UAT now consumes MAKUTA's existing
  `ctob` result callback for a matched, validated transaction. This is an explicit
  unsigned-callback UAT exception, not authenticated financial evidence.
  Callback processing never performs a provider lookup. TP remains pending and
  matched callbacks stop automatic polling. Separately confirmed reconciliation
  still validates the original reference, transaction, currency, amounts and fees.
  See the [current payment lifecycle](payments-makuta.md).
- The workbook does not define the transaction API envelope for 3DS results or
  operator rejection reasons. Its expected authentication fields are provider-side
  acceptance evidence, not permission to invent API fields or status mappings.
  Synthetic tests include 3DS fields to prove that they do not become authority
  or retained payment data. The documented callback's supplied rejection message
  is retained in bounded encrypted storage, not exposed in history, ordinary logs
  or recipient receipts. Generic TF coverage never establishes a specific cause.

## Coverage references

The current native workbook journeys use the documented direct-callback contract.
Creation alone remains pending; complete results match the validated creation
response transaction ID and retain unsigned provenance. The additional
[`payment-callback-completion.test.ts`](../tests/postgres/payment-callback-completion.test.ts)
suite covers direct unsigned UAT completion, early callbacks, terminal conflicts,
owner delivery and uncertain-write recovery, including zero callback-triggered
provider lookup requests. No provider case is thereby qualified.

| Reference        | Automated coverage                                                                                                                                                                                                                                           |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Native           | [`tests/makuta/makuta-provider.test.ts`](../tests/makuta/makuta-provider.test.ts): exact amounts, Visa email preflight, approved checkout URLs, `TS`/`TF`/`TP`, bounded deadlines and uncertain writes.                                                      |
| Journal          | [`tests/postgres/payments.test.ts`](../tests/postgres/payments.test.ts): durable fences, duplicate delivery, automatic verification, callback recovery and restart safety.                                                                                   |
| Workbook journey | Tests prefixed `Visa 2.1`, `Visa 2.2`, `Visa 2.10a`, `Visa 2.8`, `MPE-001/MPE-012/MPE-013` and `MPE-003` in the Journal suite combine the real native adapter, HTTP handlers, encrypted journal and worker with an injected, non-network provider transport. |
| HTTP             | [`tests/http/payments.test.ts`](../tests/http/payments.test.ts): informational browser returns, untrusted callbacks, source filtering and durable admission errors.                                                                                          |
| Studio           | [`web/tests/payments.test.tsx`](../web/tests/payments.test.tsx): explicit confirmation, hosted checkout guidance, no card/PIN form, read-only status refresh, uncertainty and no automatic financial retry.                                                  |

## All 17 workbook cases

Every provider execution below is **not run**. Workbook annotations are retained
literally; neither a blank status nor `NA` in a partner note is a pass or an agreed
exclusion.

| Case / source row     | Workbook expectation                                            | Servinexa coverage and boundary                                                                                                                                                                                                                       | Required MAKUTA DEV evidence / annotation                                                                                                                                                           |
| --------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MPE-001 / `MPesa!2`   | Successful collection; receipt and confirmation.                | HTTP creation stays pending; a documented TS callback completes the validated transaction directly, preserving exact amounts and unsigned_callback provenance. No callback-triggered provider GET.                                                    | Successful operator payment and MAKUTA confirmation/receipt. A Servinexa journal record is not an invented operator receipt or SMS.                                                                 |
| MPE-002 / `MPesa!3`   | Insufficient balance; rejection and message.                    | Native TF parsing and direct callback failure handling. A supplied rejection message is retained privately, not shown to users. No wallet balance or specific failure reason is invented.                                                             | Operator's insufficient-funds fixture, rejection and displayed message. Specific failure cause is not established by generic `TF` coverage.                                                         |
| MPE-003 / `MPesa!4`   | Wrong PIN; rejection and message.                               | A relayed TF callback establishes unsigned failure directly; its supplied rejection message is retained encrypted, not displayed or logged. Caller-supplied PIN fields are rejected before persistence or provider preparation.                       | Enter the wrong PIN only in the operator environment. Capture the rejection/message there, never the PIN.                                                                                           |
| MPE-004 / `MPesa!5`   | Duplicate declined with already-completed message.              | Journal suppresses concurrent/replayed creation and fences the business reference across restart. This does not qualify MAKUTA's duplicate-rejection message; never resend an uncertain financial request.                                            | Partner note **`NA`**; exclusion remains unconfirmed. Provider duplicate behavior remains untested.                                                                                                 |
| MPE-005 / `MPesa!6`   | Nonexistent recipient; invalid-number rejection.                | Input syntax validation and direct TF callback handling. A syntactically valid phone is not asserted to exist; provider-supplied messages remain private.                                                                                             | Provider-supplied invalid-recipient fixture and resulting error. Partner note **`NA`**.                                                                                                             |
| MPE-006 / `MPesa!7`   | Unregistered subscriber; no push and invalid-number message.    | The same direct TF handling; Servinexa does not infer network registration from a phone number.                                                                                                                                                       | Operator evidence of no push and rejection. Partner note **`NA`**.                                                                                                                                  |
| MPE-007 / `MPesa!8`   | Cancellation before confirmation; cancelled status.             | Operator owns cancellation. TF is failed/non-paid, TP stays pending awaiting another callback. Closing checkout or stopping local tracking never claims cancellation.                                                                                 | Operator cancellation and MAKUTA's actual final response. No distinct cancellation code or `cancelled` state is invented from the checklist. The exact cancelled label is not locally qualified.    |
| MPE-008 / `MPesa!9`   | Daily limit reached; rejection/message.                         | Direct callback failure handling, not a local daily-wallet-limit calculation. Generic TF coverage does not establish a specific rejection reason.                                                                                                     | Operator daily-limit fixture and message; generic `TF` does not prove this reason.                                                                                                                  |
| MPE-009 / `MPesa!10`  | Above configured limit; rejection and no partner-wallet credit. | Exact request amounts and direct callback failure handling. No MAKUTA pricing/AML limit or wallet credit is inferred from initiation.                                                                                                                 | Provider-supplied boundary amount, rejection/message and wallet result. No concrete limit is supplied in the workbook.                                                                              |
| MPE-010 / `MPesa!11`  | Below minimum; rejection and no wallet credit.                  | The same boundary as MPE-009; no minimum or provider rejection text is invented.                                                                                                                                                                      | Status **`N/A`** in the workbook; exclusion remains unconfirmed. Expected text incorrectly refers to exceeding a maximum. Retain the discrepancy rather than coding that message.                   |
| MPE-011 / `MPesa!12`  | Blocked/suspended account; rejection/message.                   | Direct failed-outcome handling, not a local subscriber-status check.                                                                                                                                                                                  | Operator blocked-account fixture and message.                                                                                                                                                       |
| MPE-012 / `MPesa!13`  | Decimal amount accepted; receipt and confirmation.              | Exact native wire amounts and the synthetic decimal collection journey preserve amounts through direct callback completion. No floating-point money conversion.                                                                                       | Accepted decimal example in their agreed currency/precision and resulting provider receipt. `12.50 USD` is a synthetic fixture, not a provider-approved test amount.                                |
| MPE-013 / `MPesa!14`  | Callback received after whitelisting configuration.             | HTTP admits documented callbacks durably and matches locally to validated creation IDs. Suites cover optional filtering, duplicates, early/unmatched results and restart without callback-triggered lookup.                                           | Actual MAKUTA callback delivery to the configured endpoint and subsequent verified result. Local injection does not prove whitelisting or internet reachability.                                    |
| Visa 2.1 / `Visa!2`   | Frictionless success: `Y`, `05`, CAVV present; no challenge.    | Creation, return and 3DS fields are non-authoritative. A matched TS callback completes directly with unsigned provenance; no provider GET or embedded challenge.                                                                                      | Their frictionless-success card; no ACS challenge; provider evidence of `Y`/`05`/CAVV presence and final payment result.                                                                            |
| Visa 2.2 / `Visa!3`   | Frictionless failure: `N`, no CAVV/challenge; clean decline.    | A matched TF callback records unsigned failure directly and removes checkout. Supplied rejection messages stay encrypted/private; the synthetic N/TF pair is not a universal mapping.                                                                 | Their failure card, no challenge/CAVV, clean rejection and actual final financial status. The synthetic `N`/`TF` pair is not an invented universal translation rule.                                |
| Visa 2.10a / `Visa!4` | Successful ACS step-up: `Y`, `05`, CAVV present.                | The approved checkout link remains through TP and disappears after a matched TS callback. TP does not start provider verification. No automatic navigation or financial resubmission.                                                                 | Actual ACS redirect, challenge and successful issuer result. Local tests do **not** execute an issuer challenge. Partner note **`NA`**.                                                             |
| Visa 2.8 / `Visa!5`   | ACS/DS timeout: `U` or timeout error; readable handling/retry.  | Unavailable creation/read responses preserve uncertainty across restart without resending creation. A known transaction consumes TF directly; a lost creation response requires separately confirmed association, never callback-triggered discovery. | Their ACS/DS timeout fixture and returned behavior. Transport-failure coverage is not proof of an ACS timeout simulation. Never repeat an uncertain payment merely because the workbook says retry. |

## Visa implementation and local gaps closed

The existing native Visa CNP route requires email, accepts only configured checkout
origins and never collects card details. No undocumented 3DS initiation endpoint,
ACS allowlist or callback authentication scheme has been added.

Studio now explicitly tells an unresolved Visa customer to continue on MAKUTA's
hosted checkout, explains that a bank challenge may or may not occur, and warns
that returning does not establish payment. A missing approved link has a readable
explanation without offering a replacement payment. Checkout actions are hidden
on paid, failed and not-sent records even if a stale view contains a link.

The combined Workbook journey tests close the previous gap between separately
mocked adapter, HTTP and journal suites. They verify the Servinexa handoff and
financial-state behavior, not a simulated implementation of the issuer's 3DS
engine. Provider-owned scenarios in the table remain open until actually run.

## Interactive DEV payment test app

### Real MAKUTA execution must use GCP

MAKUTA accepts signed requests only from the approved GCP server. Real DEV
payments must therefore use that backend, where the existing native adapter
signs the requests with protected server-side credentials. A local backend or
public callback tunnel does not bypass this provider-origin restriction.

Local tests validate Servinexa with synthetic responses; they are not MAKUTA
qualification. A local UI may use an explicitly authorized GCP API configuration,
but provider requests and verification must still originate from GCP, and MAKUTA
must reach the configured callback endpoint there. Never copy signing keys to the
browser or a local backend to make testing easier.

### Initiating and observing a DEV case

In an existing, authorized Sandbox workspace, open **Connections >
Channels & testing > Payments**. The **Test a payment** card is shown directly, without
a phone frame, launch toggle or preparation step. This is the
dedicated real-request test app, **not** Menu Studio's mock-only workflow simulator.
It reuses the authenticated, app-scoped UAT payment service, approvals, confirmation,
durable request/business-reference fences and automatic status processing.
It does not register a new tenant application or approve a connection automatically.

1. Select a workbook case. A single approved connection is under **Details**;
   when several connections are approved, choose one above the scenario.
   All 17 cases are available in the catalog; methods absent from the selected
   connection are disabled. Expectations are under **Details**;
   N/A annotations stay visible, not automatically
   treated as exclusions or passes. Case titles retain the supplied English
   workbook wording. Guidance and N/A explanations support English and French;
   literal provider messages, protocol fields and case IDs remain unchanged.
2. Selecting a case opens its form. Enter the phone and exact
   amount manually; no contact or amount is prefilled. The app generates a
   case-tagged business reference and reason, available under **Details**
   rather than requiring extra inputs. Email stays visible when required for Visa;
   optional email is under **Details**. Confirm the configured currency and
   fee policy. Never change references to bypass an unresolved payment.
3. Review and explicitly confirm the UAT request. Only this confirmation initiates
   payment. Case selection does not send an undocumented scenario flag to MAKUTA
   or force a success/failure; use its approved operator/issuer test fixtures.
   Wrong PIN, wallet cancellation, limits and 3DS challenges happen outside Servinexa.
4. For Visa, open the validated hosted checkout link and complete any issuer
   authentication there. The form never asks for card details or a wallet PIN.
5. Watch **History** below the form. Empty history is collapsed; recorded results
   open automatically. **Unverified callback hint received** is
   separate from the payment result and does not establish its sender. Actual
   MAKUTA delivery needs provider-side delivery evidence. Under the explicit
   native unsigned-UAT policy, a complete matched result can turn pending into
   paid/failed. Incomplete or unmatched callbacks remain retained for local matching
   or separately authorized reconciliation; receiving one never starts a provider
   lookup. The badge does not authenticate the sender. No raw callback body, PIN,
   CAVV or rejection message is displayed. Supplied rejection messages remain
   privately encrypted, not discarded or invented.

The visible payment page refreshes recorded history every ten seconds under the
existing twelve-cycle limit. It also watches for late callback hints on terminal
payments in the displayed page and rotates exact-request reads for tracked
payments outside that page. Once paused, **Refresh**
continues that rotation. History refresh never resends creation or makes a provider
verification request. Native callback processing is direct; separately confirmed
reconciliation and eligible pre-callback recovery remain independent operations.
Missing callbacks, polling expiry and unknown results do not imply failure.

Local tests exercise initiation for every catalog entry with manually supplied
contacts, plus callback-before-result and result-before-callback display.
The browser regression exercises the compact form on desktop/mobile with intercepted
synthetic API responses; it never contacts MAKUTA or an issuer.
No live application, protected configuration or deployed endpoint was changed.

## Local checks and provider execution record

From the Servinexa repository, using Node 26 and the pinned pnpm:

```bash
pnpm verify
pnpm test:payments
pnpm --filter @servinexa/studio-web exec vitest run tests/payments.test.tsx
pnpm --filter @servinexa/studio-web typecheck
```

For each authorized DEV execution, record the case ID, execution time, approved
environment, non-sensitive Servinexa/provider references, observed result,
sanitized evidence location and pass/fail/blocked decision. Record exclusions
with MAKUTA's confirmation rather than converting a partner note into a pass.
Use approved access-controlled storage for transaction evidence, not committed
provider bodies or personal payment details. Record only **CAVV presence**, never
the value; omit PINs, PAN/CVV, OTPs, tokens, signatures and checkout session URLs.

This document and its local checks do not authorize a provider call, activate a
route, change callbacks/whitelisting, publish a branch or deploy anything.
