# Governed native USSD

The canonical XML-RPC adapter can execute approved, confirmed HTTPS actions in
Production. It is disabled by default. Local carrier simulation remains a
separate development-only path; a Production request cannot select simulation
or assert its own authenticated phone identity.

## Independent gates

- Enable `SERVINEXA_NATIVE_USSD=xmlrpc`, set
  `SERVINEXA_NATIVE_USSD_APPROVED` to the immutable `DEPLOY_ID`, and provide
  `SERVINEXA_NATIVE_USSD_CONFIG_FILE`.
- Mount that configuration as an owner-private, canonical absolute regular file,
  without symlinks or additional hard links, at most 256 KiB. Optional Compose
  overrides must explicitly mount the native and commercial policy files
  read-only and forward the approved connector secret environment aliases.
- Provision the existing provider schema explicitly; enabling the adapter never
  migrates a database. `SERVINEXA_PROVIDER_ONBOARDING=workspace` exposes the
  credential/configuration controls.
- Select an approved version-2 commercial market profile for the exact
  tenant/application/Production scope. A version-1 policy, missing assignment,
  different market/provider/region, or expired approval cannot authorize ingress.
- Maintain an externally verified workspace and an actual Operator Production
  activation grant for the exact USSD binding/version fingerprint.
- Maintain an approved Production `ussd_xmlrpc` provider connection with the
  matching service key and an encrypted `gateway_secret`. Changing its revision,
  assets, approval or expiry fences the configured connection.

Creating a binding is only candidate authoring, not permission to serve it.
`/control/api/platform/me` advertises `native_ussd_configured: true` when the
adapter is configured. An empty protected connection list permits candidate
authoring without admitting any carrier traffic.

## Protected connection scope

The JSON root is `{ "schema_version": 1, "connections": [] }`, with at most
20 connections. Each connection requires the following closed-schema fields:

| Field | Meaning |
| --- | --- |
| `market_id` | Exact commercial profile ID, not a country-code fallback |
| `eligibility` | Approved country, sector, `ussd` channel, `ussd_xmlrpc` provider, `managed_gcp` placement and processing region |
| `tenant_id`, `application_id`, `binding_id`, `version_id` | Exact immutable publication scope |
| `fingerprint` | Contracts `digest({ binding, version })` for that publication |
| `approval_ref`, `approved_at`, `expires_at` | Reviewed technical approval, valid for at most 30 days |
| `service_key` | Carrier short-code/service key |
| `provider_connection_id`, `provider_revision` | Exact encrypted provider credential revision |
| `grants` | Explicit canonical capability/version/permission/risk grants, optionally restricted to resource fields and IDs |
| `integrations` | Exact canonical HTTP integration registrations, success/failure contracts and public HTTPS origin/IP pins |
| `secrets` | Exact integration revision/reference/environment-name mappings; never plaintext credentials |

See the typed parser in
[`config/native-ussd.ts`](../apps/api/src/config/native-ussd.ts) and the canonical
[`HttpIntegration`](../apps/api/src/infrastructure/http-capabilities.ts) contract.
Private/loopback egress is unavailable in deployment configuration. Only owned
tests can supply their private TLS certificate explicitly.

Every action in the approved version must use a pinned HTTP capability and
require confirmation. The engine applies the configured grants; knowledge of a
carrier credential does not grant another capability or tenant's resources.
Use trusted channel-context inputs and/or resource-restricted grants where the
underlying customer API needs subscriber-specific authorization.

## Transport and execution

The carrier sends the existing seven-field `USSD_MESSAGE` XML-RPC request to
`POST /api/v1/ussd/endpoint` over the approved HTTPS ingress, authenticating with
`Authorization: Bearer <gateway_secret>`. Authentication precedes XML parsing.
The credential selects one exact binding; request fields cannot select a tenant
or another connection. Reusing the same credential across configured bindings
is ambiguous and denied.

Only this authenticated carrier path establishes the telecom-authenticated
phone exemption. `/ussd-simulate` is forbidden in Production. Nonhuman channel
principals are derived server-side; they are not Google Developer sessions.

The adapter uses the existing canonical engine and durable invocation journal.
It persists the original turn before execution, requires confirmation, and
does not resend uncertain business effects on retry or process restart.
Publication and provider changes, workspace/activation revocation and expiry
are rechecked before accepting turns, including receipt replay.

## Usage and qualification

When managed conversation metering is enabled, the first durable USSD session
and its one billing usage unit commit atomically. Messages, retransmitted
sequences and recovery do not add conversation charges. Included allowance and
approved overage/spend caps apply to new sessions. Durable billing receipts
prevent a deleted session from becoming a free restart. Per-sequence request
and response-character counters remain separate operational telemetry.

Owned PostgreSQL/API qualification exercises real synthetic HTTPS execution,
market selection, carrier authentication, activation, confirmation, replay,
restart, provider revocation and rejection of forged simulation. This is not
live carrier certification, deployment approval, remote Runtime billing or a
vendor-specific WhatsApp BSP implementation.
