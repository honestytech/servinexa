# Bounded Sandbox API integrations

Source implementation, not a deployed provider qualification. The authenticated
phone simulator remains **mock-only**. Separately, a Developer can save a generic
HTTP integration, store app/integration-scoped test credentials and explicitly
exercise an allowlisted provider test API over real pinned HTTPS. No documents,
Production grant, subscription or AI credit is required for this bounded path.
Saving settings or credentials never sends a provider request.

## Supported scope

- Canonical Connect HTTP capability contracts and their scalar input/output
  mappings; the existing secure executor handles authentication, encoding,
  exact capability/integration digests, confirmation and durable dispatch fencing.
- The Connections editor includes a separate **Sandbox API integrations** panel.
  Its contract/configuration editors save immutable integration records. Test
  credentials are password inputs, not authored connector values. Results expose
  only a test ID, environment, symbolic status and replay flag.
- `ControlClient.configureHttp`, `sandboxCredential`, `sandboxHttpTest`,
  `sandboxHttpTestResult` and `sandboxHttpPolicy` are supported canonical client
  methods. Unsaved legacy connector tests are not silently proxied or executed.

This is not a WhatsApp Cloud API, carrier/USSD or other channel adapter. Generic
API calls do not create an inbound webhook, bind provider phone numbers or
shortcodes, authenticate channel events, route end-user conversations or provide
channel delivery receipts. Existing local WhatsApp/USSD fixtures are still
fixtures. Public website chat and Production remain separately governed.

## Explicit configuration and preflight

Disabled by default, including existing installations. Before any separately
approved deployment, the operator must qualify a provider's **test** endpoint
and test credential restrictions, verify public IPv4 addresses out of band and
configure:

- `SERVINEXA_SANDBOX_HTTP=bounded_https`
- `SERVINEXA_SANDBOX_HTTP_KEY`: independent random 32-byte lowercase hex key;
  never reuse the existing execution/WhatsApp signing keys. Preserve this key
  across restarts/backups. Key rotation requires a separately designed migration.
- `SERVINEXA_SANDBOX_HTTP_ORIGINS`: JSON array of at most 32 objects
  `{"origin":"https://provider-test-host","addresses":["public-IPv4-pin"]}`.
  Replace placeholders with qualified values. No paths, wildcards, non-default
  ports, local-fixture flag or private/reserved/metadata IPs are accepted.

The saved integration's `configuration.egress` must exactly match a configured
origin and its pin set; the authenticated policy endpoint supplies those
non-secret approved configurations. DNS is not consulted during dispatch:
connections use the configured public IPv4 pin and verify TLS against the
original hostname. Updating provider DNS requires a reviewed pin update; no
fallback resolver, redirect, TLS bypass or automatic retry is used.
`assertPrivateTransport` remains mandatory; diagnostic HTTP instrumentation
causes fail-closed rejection.

With the existing production database/deployment identity verified, explicitly
approve **only the additive Sandbox HTTP schema**:

```
SERVINEXA_SANDBOX_HTTP_SCHEMA_APPROVED="$DEPLOY_ID" pnpm --filter @servinexa/api migrate:sandbox-http
```

The command requires the production configuration and the original deployment
key digest, the dedicated `servinexa_demo` database/role, and the existing
`studio_immutable_record()` trigger function. It applies the new
`sandbox/0002_http_tests.sql` without changing `sandbox/0001_usage.sql` or earlier
migrations. Immutable `servinexa_sandbox_http_metadata` pins both migration bytes
and the independent Sandbox key digest. API readiness verifies that metadata;
startup does not provision tables or change existing keys.

New tables: `sandbox_http_credentials`, `sandbox_http_usage`,
`sandbox_http_tests`, plus the immutable metadata marker. Back up these and the
canonical invocation journal together with the existing database and keys.
Never apply this provisioning command to a live installation without approval.

## API and isolation

All paths below are under `/control/api`; all revalidate the real Google session
through the existing authentication hook. Mutations/results also revalidate the
session and membership inside the scoped PostgreSQL transaction, require write
permission and derive the tenant from the actor. Archived, Production and legacy
environment-less apps cannot use the test executor or credential store.

| Method | Path                                                      | Purpose                                                                                |
| ------ | --------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| GET    | `/connect/sandbox-http`                                   | Enabled state, approved origins/pins and bounds                                        |
| POST   | `/connect/apps/:app/integrations`                         | Existing canonical HTTP registry save; `approved` and `execution_enabled` remain false |
| PUT    | `/connect/apps/:app/integrations/:id/sandbox-credential`  | `{reference:"CONNECTOR_…",value:"test-value"}`; `null` removes it                      |
| POST   | `/connect/apps/:app/integrations/:id/sandbox-test`        | `{test_id:"32-lowercase-hex",confirmed:true,inputs:"{…}"}`                             |
| GET    | `/connect/apps/:app/integrations/:id/sandbox-tests/:test` | Read a result; **never dispatches**, even if the ID does not exist                     |

Use the existing capability/configuration contracts, not arbitrary authored
headers containing credentials. Secrets are AES-256-GCM encrypted with
authenticated tenant/app/integration/reference scope. They are write-only,
cannot fall back to environment aliases or Production secrets, and are never
copied on promotion. A provider must issue genuinely restricted test credentials;
Servinexa cannot infer a provider account's privileges from an opaque token.

`inputs` is a bounded **JSON string**, like authored capability/configuration
documents, not a native JSON object. The server parses it losslessly; the focused
UI preserves its source text rather than rounding large integers or float epochs
through `JSON.parse`/`JSON.stringify`.

Each explicit test creates a one-action trusted Sandbox-only conversation with
its own derived result key and exact capability grant; there are no Production
grants. A committed workspace reservation precedes every outgoing call. Tenant
advisory locks and transactional counters serialize replicas and replays.
Reuse of a test ID returns its durable status without sending again; changed
integration/input/actor scope conflicts. Crashes can leave `started`, and
disconnects or ambiguous outcomes produce `unknown`/`pending`. No automatic
redispatch, refund or reconciliation is implemented. Use the GET endpoint and
check the provider before explicitly authorizing a genuinely new attempt.

## Bounds

Shared across all Sandbox apps and members in a workspace:

- 100 attempts per UTC day; 10 per UTC minute.
- At most 1,000 retained test reservations and 20 MiB of conservatively reserved
  execution/journal storage. These lifetime ceilings intentionally do not reset
  with daily quotas, archiving or process restarts. No unreviewed purge/reset API
  exists; exhausted history/storage requires a reviewed retention/increase plan.
- At most 64 scoped credential records, each 8–4,096 UTF-8 bytes.
- At most 16 KiB scalar sample input, 16 KiB outgoing request and 16 KiB response,
  existing bounded headers, and at most ten seconds of provider execution.
- Failed/unknown attempts retain their usage/storage reservation. The main
  authoring/app/draft/preview budgets remain separate and unchanged.

Raw provider bodies, projected values, headers, secrets, internal signed results
and journal state are never returned by these endpoints. Saved authored
contracts/configuration remain inspectable, so they must contain references and
non-sensitive data only.

## Remaining provider/channel qualification

Before any real provider can be claimed supported, obtain its test account and
permitted test API, restricted credentials, vetted origin/public pins,
authentication and success/failure/idempotency/reconciliation contracts, and run
explicitly approved provider acceptance. No such external traffic is part of the
owned fixture proof.

Real inbound/outbound channel journeys additionally need an implemented
provider-specific adapter, authenticated webhook/carrier codec and replay
protection, environment-scoped bindings/identifiers, end-user routing, bounded
channel metering, provider delivery/reconciliation handling and qualification.
Production HTTP remains disabled and operator authorization remains mandatory;
the Sandbox endpoint cannot activate existing providers or billing entitlement.
