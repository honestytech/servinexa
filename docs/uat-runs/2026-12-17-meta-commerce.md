# Meta commerce: before/after evidence

Source-only verification for [PR #7](https://github.com/honestytech/servinexa/pull/7),
recorded 2026-12-17 UTC. This is not a deployment or live Meta/payment acceptance.

## Capture conditions

- Before: actual Studio source at base `836a959`.
- After: maintained PR branch; the PR comment identifies the maintenance commit.
  All four after frames were recaptured after the final UI race fixes and matched the
  previously hosted images byte-for-byte, so their existing asset URLs are retained.
- Separate owned loopback Studio instances; Chromium at 1440x1000 and 390x844.
- Identical synthetic app, provider, catalog, variant and submitted-cart fixtures.
  The fixed 2023 timestamps are fixture data, not current merchant activity.
- All API/provider outcomes shown are intercepted fixtures. No customer data,
  credentials, real Meta account, payment or inventory operation appears.
- Payment integration is deliberately unconfigured in these captures.

## Before and after

The base exposes the existing Meta candidate controls but no commerce panel.
The new panel adds confirmed catalog access and scoped request inspection.
The final captures show a separately confirmed availability change, explicit
observation and local physical-stock attestation. These are not reservations,
accepted orders or payment proof.

| State | Desktop | Mobile |
| --- | --- | --- |
| Before: existing Meta candidate controls | ![Before, desktop: Meta candidate configuration only](https://github.com/user-attachments/assets/0eb866ee-04b9-4567-a9ec-806fa4653e65) | ![Before, mobile: Meta candidate configuration only](https://github.com/user-attachments/assets/5c042797-7314-4e63-8ba9-f053308f8d4b) |
| After: catalog and received request, before stock actions | ![After, desktop: catalog and request with payment disabled](https://github.com/user-attachments/assets/d9bb7e78-63de-44d5-be5e-aa146d8fcee9) | ![After, mobile: catalog and request with payment disabled](https://github.com/user-attachments/assets/0448ea95-db91-4818-abd7-fd118db6b99b) |
| After: confirmed fixture availability and physical check | ![After, desktop: observed unavailable product and dated seller check](https://github.com/user-attachments/assets/7eeb71ad-edc1-45f4-91bf-9a5de3003977) | ![After, mobile: observed unavailable product and dated seller check](https://github.com/user-attachments/assets/853ed81a-1693-4514-bd9c-21ddb249a0b1) |

For each device, capture assertions established zero reads/writes on load,
one catalog read after confirmation, zero writes after cancelling an update,
and exactly one availability write and one local seller check after separate
confirmations. No payment command ran. The after panel had no selected axe
WCAG A/AA violations, horizontal overflow or hydration/page errors.

## Maintenance verification

The original push's PostgreSQL job passed 586 tests but failed on a disconnect
race during fixture shutdown:
[original job](https://github.com/honestytech/servinexa/actions/runs/49968433774/job/154020516069).
Commerce fixture pools now use the existing teardown helper that awaits actual
client disconnection before stopping their owned cluster.

Executed under Node 26:

- Backend/contracts build, root TypeScript and ESLint.
- Focused commerce, catalog transport, checkout and webhook HTTP suites:
  110 passed.
- Meta workflow PostgreSQL runner: 108 passed.
- Full affected commerce, managed Meta, static authority, production-market and
  channel and managed-metering PostgreSQL suites: 189 passed.
- Commerce UI components: 39 passed.
- Full Studio component suite: 531 passed across 45 files.
- Active Studio commerce desktop/mobile browser and accessibility cases:
  2 passed.
- Studio production build and TypeScript.

Regressions cover exact numeric cart-price tokens and replay conflicts,
two-connection checkout/reconciliation/catalog access, guarded provider calls,
actor revocation/expiry, pre-dispatch proof backoff, post-verification native
node identity, continuing-session billing admission, revision boundaries,
live checkout expiration, visible status retry, epoch-second dates and fresh
shared availability without clearing uncertain-write fences.
The second review also covers pre-turn interactive-body limits, enabled-schema
readiness after startup, proven non-dispatched checkout settlement, empty-history
error recovery, monotonic checkout/stock merges, in-flight refresh races and
record-specific English/French technical copy controls.
The third review adds atomic standalone-cart usage/allowance enforcement,
continuing-conversation non-duplication, receipt/outbox rollback recovery and
numeric display bounds whose scientific notation hides their possible decimal width.
The fourth review covers credential-like cart content quarantine, exact huge
integer display/template bounds, gateway credentials rejected before checkout
intent creation, scoped disabled status without commerce tables on managed-only
installations, action-specific EN/FR confirmations and separate phone/BSUID details.
The fifth review distinguishes explicit Meta HTTP 401/403 write rejections from
uncertain transport outcomes. Rejected requests stay idempotent and allow only
a newly confirmed operation after permissions are corrected; ambiguous writes
remain fenced.
A subsequent CI failure exposed scope-initialization and in-flight-history error
races. Controlled regressions preserve checkout and physical-check errors until
a successful history reload started after the failure; the original click timing
is retained rather than hidden by test sequencing or larger timeouts.

The repository's existing runners remain the source of executable checks:
`node tests/postgres/run.ts --meta-workflow`, the focused `vitest` files, and
`pnpm --filter @servinexa/studio-web exec playwright test --config playwright.scoped.config.ts --grep "Meta commerce requires"`.
GitHub CI and Copilot review are separate from these local results.
