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
  matching credential asset/service key and an encrypted `gateway_secret`.
  Customer-owned routes reference their own connection; managed routes reference
  the gateway's Servinexa-controlled credential source. Changing its revision,
  assets, approval or expiry fences every route using that source.

Creating a binding is only candidate authoring, not permission to serve it.
`/control/api/platform/me` advertises `native_ussd_configured: true` when the
adapter is configured. An empty protected connection list permits candidate
authoring without admitting any carrier traffic.

## Protected connection scope

The JSON root is `{ "schema_version": 1, "connections": [] }`, with at most
20 connections. Version 1 retains the existing customer-owned authentication
model. Each connection requires the following closed-schema fields:

| Field                                                     | Meaning                                                                                                         |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `market_id`                                               | Exact commercial profile ID, not a country-code fallback                                                        |
| `eligibility`                                             | Approved country, sector, `ussd` channel, `ussd_xmlrpc` provider, `managed_gcp` placement and processing region |
| `tenant_id`, `application_id`, `binding_id`, `version_id` | Exact immutable publication scope                                                                               |
| `fingerprint`                                             | Contracts `digest({ binding, version })` for that publication                                                   |
| `approval_ref`, `approved_at`, `expires_at`               | Reviewed technical approval, valid for at most 30 days                                                          |
| `service_key`                                             | Carrier short-code/service key                                                                                  |
| `provider_connection_id`, `provider_revision`             | Exact encrypted provider credential revision                                                                    |
| `grants`                                                  | Explicit canonical capability/version/permission/risk grants, optionally restricted to resource fields and IDs  |
| `integrations`                                            | Exact canonical HTTP integration registrations, success/failure contracts and public HTTPS origin/IP pins       |
| `secrets`                                                 | Exact integration revision/reference/environment-name mappings; never plaintext credentials                     |

### Servinexa-managed HTTPS/XML-RPC gateways

The selected carrier transport is an **existing operator/partner gateway
forwarding HTTPS/XML-RPC requests**, not a Servinexa SS7/SIGTRAN implementation.
No operator, shortcode, tariff or live route is selected or enabled by this
source increment.

A protected version-2 configuration has exactly
`{ "schema_version": 2, "gateways": [], "connections": [] }`.
Both lists are bounded to 20 entries and the existing private-file, deployment
approval and 256-KiB limits still apply.

Each gateway has these closed-schema fields:

| Field                                                        | Meaning                                                                                              |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| `id`, `operator_id`                                          | Explicit gateway namespace and operator identifier; neither grants a market or allocates a shortcode |
| `tenant_id`, `application_id`                                | Servinexa-controlled workspace/application owning the encrypted gateway credential                   |
| `provider_connection_id`, `provider_revision`, `service_key` | Exact approved Production provider credential source and its registered credential asset/service key |
| `approval_ref`, `approved_at`, `expires_at`                  | Independent reviewed gateway approval, valid for at most 30 days                                     |

The credential source is an existing `ussd_xmlrpc` provider registration with
an encrypted `gateway_secret`. Gateway ownership and actual operator agreement/
routing authority must be verified externally; an identifier or a configuration
file alone does not establish them.

A managed connection uses all ordinary publication, market, integration and
grant fields, but replaces `provider_connection_id` and `provider_revision` with
`gateway_id`. Customer applications do not need their own carrier credential
for that route. Customer-owned connections remain supported in the same
version-2 file; mixing both authentication shapes on one route is rejected.

The gateway authenticates before XML parsing. Its server-derived namespace plus
`SERVICE_KEY` selects exactly one configured customer binding. A caller cannot
supply a tenant or application, and cannot access a managed route by asserting
its binding ID. Shortcodes may be reused across independently authenticated
gateways, but duplicates inside one gateway, dangling references and duplicate
gateway credential sources are rejected. Credentials shared across different
authentication namespaces fail closed rather than choosing a customer by
guessing.

Every mapped customer still requires its own workspace verification, exact
Production release, approved market and publication fingerprint. Gateway
approval expiry, credential rotation/revocation and provider expiry fence
existing sessions and receipt replay as well as new requests. Mapping another
shortcode requires actual operator routing and a separately reviewed connection;
it does not inherit an allocation from the gateway's credential asset key.

This gateway-routing foundation is included in accepted release
`20261113T174820Z-managed-gateway`, from source `76927c3`, but native USSD,
provider onboarding and managed carrier routes remain disabled. Real-SIM Trial execution,
operator-specific total/idle limits, operator cost schedules and full
commercial/support lifecycle remain separate increments; the current native
session TTL is unchanged. No schema migration, credential copying or live
activation is performed.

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
For a customer-owned connection the credential selects one exact binding.
For a managed gateway it selects the gateway namespace, then the authenticated
request's service key selects an exact configured binding. Request fields cannot
select a tenant or an unconfigured connection. Reusing the same credential across
different authentication namespaces is ambiguous and denied.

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
