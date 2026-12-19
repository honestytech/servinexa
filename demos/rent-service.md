# Rent-service Studio draft

`rent-service.studio.json` is an editable Studio `ExperienceDocument`, not a
backend menu registration or an installed application. Its definition and
capabilities are serialized JSON strings, with empty canvas metadata for layout
in Studio. It contains no credentials or real rental records.

The screens, messages, choices and navigation belong in Studio. Load this
document into an authorized Sandbox application's saved draft through the
existing Studio control plane, using that application's current base version.
This handoff does not add a file-upload button to Studio, save a server-side
draft, publish a version, or bind a WhatsApp account.

The seven `rent.tenant.*` operations now have a bundled server-side adapter
and governed, explicit Sandbox operation tests. See
[configuration and integration gates](../docs/rent-tenant-integration.md).
The standalone rent-service `integrations/servinexa/tenant-api.ts` remains the
read-only reference, not a production module dependency.
The workflow uses `invitation_code`; the adapter translates that to
rent-service's existing `invitation_token` HTTP body field. Do not put an actual
invitation or service credential into this public document.

Real requests use Servinexa's approved scoped HTTP transport, protected server
configuration and durable execution controls. An operator must configure these
and approve verified channel admission before calls are possible. Supply
the opaque rental subject only from trusted channel admission, never from menu
inputs or a user-entered phone number. Redact invitation values from ingress,
execution journals and logs. A read must always recheck active rental access.
The schema 1.3 draft does not initiate payments or process provider callbacks.
The dialing phone remains USSD/mock-only; the separate Real API workflow test
panel requires explicit authorization for each backend call.

Regenerate the document from the rent-service checkout with Node 26:

```sh
pnpm --silent menu:export --studio > /path/to/servinexa/demos/rent-service.studio.json
```
