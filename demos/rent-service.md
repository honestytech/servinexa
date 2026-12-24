# Rent-service Studio draft

`rent-service.studio.json` is an editable Studio `ExperienceDocument`, not a
backend menu registration or an installed application. Its definition and
capabilities are serialized JSON strings, with empty canvas metadata for layout
in Studio. It contains no credentials or real rental records.

`rent-service.baseline.studio.json` retains the original seven-operation
document. The private local runner and acceptance script select this baseline
unless the protected normalized connection explicitly enables support. Raw-API
legacy handoffs always use the baseline. Existing saved drafts are never
automatically replaced when a handoff or demo changes.

The screens, messages, choices and navigation belong in Studio. Load this
document into an authorized Sandbox application's saved draft through the
existing Studio control plane, using that application's current base version.
This handoff does not add a file-upload button to Studio, save a server-side
draft, publish a version, or bind a WhatsApp account.

The seven original `rent.tenant.*` operations use generic, protected HTTP bindings
and governed, explicit Sandbox operation tests. See
[configuration and integration gates](../docs/rent-tenant-integration.md).
The current verified-phone profile follows the exact provider-owned normalized
contracts in `rent-service.tenant-http.json`. The seven-operation baseline is
pinned to rent-service commit
`bc35fb3b7cb3ea4d37441f1da8a70c87ff6315d7`; support is the explicit extension
described below. Enrollment sends
`invitation_code` unchanged; no rental normalization happens in Servinexa.
Do not put an actual invitation or service credential into this public document.

The support-bearing draft additionally offers **Contact my landlord** for active
and activation-blocked rentals through the optional `rent.tenant.support` read.
Install it only with a newly approved, explicit `support_enabled: true` profile
and its eighth normalized binding. Existing seven-operation approvals remain
unchanged; saving or importing this draft does not extend them. Missing published
contacts and denied access have distinct safe outcomes. The authored **Back to
rental** / **My rentals** routes clear contacts; the former reloads activation.
The workflow retains its existing English authored locale, independently of
English/French Studio/operator UI. The provider alone authorizes disclosure of published phone, email
and WhatsApp contacts; lookup does not send messages or activate the rental.

Only the opt-in `legacy_raw_api` compatibility adapter translates
`invitation_code` to the older raw API's `invitation_token`. The earlier
signed-subject compatibility profile uses an opaque admission subject and
request proofs. Neither is the current verified-phone profile or its fallback.
Provider reference code remains test-only, not a production module dependency.

Real requests use Servinexa's approved scoped HTTP transport, protected server
configuration and durable execution controls. An operator must configure these
and approve verified channel admission before calls are possible. The current
profile sets `X-Rent-Tenant-Subject` server-side from the authenticated channel's
canonical E.164 phone, never menu inputs, workflow variables or caller headers.
It uses the existing tenant-only HTTPS bearer without an outgoing JWT/proof.
Enrollment confirmation comes only from the verified renter confirmation event.
Redact invitation values from ingress,
execution journals and logs. A read must always recheck enrolled rental access;
the support read is permitted while activation is blocked.
The schema 1.3 draft does not initiate payments or process provider callbacks.
The dialing phone remains USSD/mock-only; the separate Real API workflow test
panel requires explicit authorization for each backend call.

Regenerate the document from the rent-service checkout with Node 26:

```sh
pnpm --silent menu:export --studio > /path/to/servinexa/demos/rent-service.studio.json
```
