# Governed Twilio WhatsApp

The optional native Twilio BSP adapter runs the canonical workflow engine with
confirmed, pinned HTTPS actions. It is disabled by default. Saving provider
metadata or a release candidate does not approve execution or send messages.
Other BSP protocols and the existing mock-only Meta pilot are not implicitly
enabled by this adapter.

## Configuration and approval

1. Explicitly provision the existing provider extension and enable
   `SERVINEXA_PROVIDER_ONBOARDING=workspace`. Create a Production
   `whatsapp_bsp` connection with `provider_id: "twilio"` and its exact Twilio
   Account SID as `account_id`. Record external provider approval and expiry.
   Store the customer-owned Twilio **Auth Token** in the write-only
   `webhook_secret` slot. Synchronous TwiML replies do not use an `api_key`;
   generic BSP connections retain their existing two-slot requirements.
2. Separately approve the additive native ingress schema for this deployment:
   set `SERVINEXA_NATIVE_WHATSAPP_SCHEMA_APPROVED` to `DEPLOY_ID`, then run
   `pnpm --filter @servinexa/api migrate:native-whatsapp` in the qualified release.
   The command verifies the existing deployment and original execution key.
   Startup never creates tables.
3. Set `SERVINEXA_NATIVE_WHATSAPP=twilio`,
   `SERVINEXA_NATIVE_WHATSAPP_APPROVED=DEPLOY_ID` (the actual deployment value),
   and `SERVINEXA_NATIVE_WHATSAPP_CONFIG_FILE` to an explicitly mounted,
   owner-private canonical absolute regular file. Symlinks, extra hard links,
   duplicate JSON keys and files over 256 KiB are rejected.
4. Start with `{ "schema_version": 1, "connections": [] }` to author candidates
   without admitting provider traffic. The server advertises
   `native_whatsapp_configured: true`. In Production,
   **Applications & Actions → Production WhatsApp · Twilio** saves a binding
   for an existing Twilio connection and immutable published version. Reloading
   shows the saved candidate; another version requires another candidate.
5. Review and pin the candidate in the protected configuration, select an
   approved market profile, and separately obtain workspace verification and
   the actual Operator activation grant for that exact binding/version
   fingerprint. Restart with the reviewed configuration. None of the previous
   steps substitutes for these independent gates.

Compose forwards the optional mode, approval and configuration-path variables;
an approved override must explicitly mount policy/configuration files read-only
and forward the selected connector-secret environment aliases. No source
change authorizes live provisioning, deployment or provider traffic.

## Exact protected scope

The root contains `schema_version: 1` and at most 20 `connections`. Each closed
connection object contains:

| Fields | Required meaning |
| --- | --- |
| `market_id`, `eligibility` | Exact assigned version-2 market profile; country, sector, `whatsapp`, `whatsapp_bsp`, `managed_gcp` and processing region |
| `tenant_id`, `application_id`, `binding_id`, `version_id` | Exact Production publication |
| `fingerprint` | Contracts `digest({ binding, version })`, not just the workflow fingerprint |
| `approval_ref`, `approved_at`, `expires_at` | Reviewed non-secret reference and Unix timestamps; approval valid for at most 30 days |
| `provider_connection_id`, `provider_revision` | Exact approved encrypted provider credential revision |
| `account_sid`, `whatsapp_number` | Twilio Account SID and canonical `+E164` business sender |
| `webhook_url` | Exact public HTTPS URL, including any reverse-proxy prefix, ending in `/channels/whatsapp/twilio/{provider_connection_id}/webhook`; no query or fragment |
| `locale` | `en` or `fr` |
| `grants`, `integrations`, `secrets` | Explicit canonical capability/version/permission/risk/resource grants, pinned HTTP registrations and revision/reference/environment-name mappings |

Use the typed [configuration parser](../apps/api/src/config/native-whatsapp.ts)
and [HTTP integration contract](../apps/api/src/infrastructure/http-capabilities.ts).
Every action must use an approved HTTP capability and require confirmation.
Private/loopback egress is unavailable in deployment configuration. External
credentials belong in their approved environment aliases, never in the JSON
or workflow. Account/number, provider connection and binding routes cannot be
duplicated. Provider revision, market, publication or lifecycle changes fence
the old configuration rather than silently accepting a newer approval.

## Provider transport and consent

Twilio posts signed `application/x-www-form-urlencoded` messages to the configured
webhook. The official SDK validates `X-Twilio-Signature` against the pinned
external URL and all bounded unique form fields, never caller Host/proxy headers.
Account SID, business recipient, canonical sender, message SID and text limits
are checked. Media, malformed/duplicate fields and query strings are rejected.
No Twilio request is made by configuration or readiness checks.

The first incoming message opens the workflow; it is not also a workflow answer.
Menu numbers refer to the displayed order, regardless of internal choice IDs.
Confirmation requires the exact displayed `CONFIRM {token}` or French
`CONFIRMER {token}` challenge. The token is bound to the peer's conversation,
binding, sequence and fingerprint. Bare `1`, stale challenges and another
conversation's challenge never authorize an action. `CANCEL`, `ANNULER` or `0`
declines confirmation.

The signed provider sender establishes the provider-verified phone exemption.
It is not a Google Developer/Operator identity and does not grant capabilities.
Production simulation and manual sends remain unavailable. Replies are bounded,
XML-escaped TwiML text, including approved end-node result fields.

## Durability, usage and limits

Ingress persists encrypted original turn arguments before canonical execution.
Message SID and exact scoped keyed request digests deduplicate retries; a changed
request under the same SID conflicts. Per-peer pending-message fencing and
expiring claims preserve order across replicas and restart. An old claim cannot
complete or release its replacement. Completed retries return identical saved
TwiML, subject to current provider, market, publication and Production guards.

The canonical invocation journal prevents blind retries of uncertain HTTPS
effects. An expired or changed conversation with prepared/pending work requires
recovery; it cannot be bypassed by opening a new version. Do not delete ingress,
channel or invocation history to force a retry. The preview-retention policy
does not purge these records. Provider redelivery of TwiML is not a claim of
globally exactly-once WhatsApp delivery, and no outbound delivery receipt,
template/broadcast, media or proactive-send implementation is implied.

With managed conversation metering enabled, the existing channel store commits
the first durable conversation and its one usage unit atomically. Turns and
retries are not additional conversation charges. Included allowance and capped
overage govern new sessions; these units are not Twilio/Meta message tariffs.
Customer-owned provider fees remain separate. Hybrid usage is not made billable
by this managed adapter.

Owned local qualification covers signed Fastify ingress, actual Production
approval, canonical confirmed HTTPS against an owned TLS fixture, result
rendering, stale/cross-peer consent, reconstruction/replay, credential/approval
expiry and fractional-clock claim recovery. No real Twilio traffic, customer
credentials or live acceptance is claimed.
