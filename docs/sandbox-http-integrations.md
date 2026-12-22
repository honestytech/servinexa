# Bounded Sandbox API integrations

Bounded API testing, not a provider qualification. The authenticated
phone simulator remains **mock-only**. Separately, a Developer can save a generic
HTTP integration, store app/integration-scoped test credentials and explicitly
exercise an authorized public test API over real pinned HTTPS, either as a
single action or an immutable published multi-step Sandbox workflow. No documents,
Production grant, subscription or AI credit is required for this bounded path.
Saving settings or credentials never sends a provider request.

The live installation was accepted on 2026-11-12 in release
`20261112T185000Z-customer-templates`, source `100e41c`: self-service
`bounded_public_https` is enabled with an independent protected key and the
qualified additive Sandbox HTTP schema. No static origin list or manual
per-host approval is required. Actual Linux AMD64 qualification exercised
server-resolved public pins, verified TLS, mapped output-dependent branching
and two separately consented actions against Servinexa's own public metadata
endpoint. It did not qualify any customer's provider or use customer credentials.
Other installations remain disabled until their admission mode, independent
key and additive schema are explicitly qualified and provisioned.
Developers then configure their real endpoint and
store restricted test credentials in **Applications & Actions**
and explicitly choose a real API test or published real workflow from
**Menu Studio > Real API testing**. Ordinary phone
simulation must not silently start sending real requests.

## Developer setup, test and node binding

The following workflow improvements are implemented in source; they have not
been deployed to the live installation.

Applications & Actions provides an **API Studio** with a searchable library
and method/path cards, without separate Request, Connection or Test API navigation.
Search by name, method or path; selecting an API does not send a provider request.
The Request view opens a Postman-inspired request bar and icon tabs for parameters,
authorization, headers, body, response fields and OpenAPI. The primary save action
sits beside the method and endpoint; a lower response pane previews the saved
response schema, not a fabricated live response. **Send** sits beside Save.
When setup or inputs are missing it opens an inline test panel without dispatching.
Once ready, Send requires confirmation before one request; supplied authorization
values are stored through the write-only credential API, never in OpenAPI.
Read-only developers can inspect APIs but
cannot change their setup. Pending or unresolved tests block API switching and
specification updates until the same recorded test is inspected.

1. In **Applications & Actions**, choose **Add API** and create a request with its
   method, full HTTPS endpoint, typed path/query parameters, authorization scheme,
   public constant headers, and flat JSON body/response fields. Importing a public
   OpenAPI specification and choosing an operation is an optional shortcut.
   Choose **Save request**, then save the flow/draft: bounded `api_imports` authoring
   metadata preserves the exact public specification and operation when that
   saved document is reopened. Never include credentials in the specification.
2. Choose **Send**, set the API base URL and save the connection in its inline panel.
   Self-service installations require explicit authorization consent.
   Connection-loading failures are visible and can be retried.
3. Enter restricted test credentials in **Authorization** (Token, Username/Password
   or API key value). Under **Test this endpoint**, enter the required inputs,
   choose the toolbar **Send** button and explicitly consent to the real test.
   Inspect its recorded test ID; use
   **Check this test without sending again** for unresolved outcomes.
   Simulation mock responses are available in this view without provider calls.
   Mock editors load the latest saved response for the exact action contract,
   using a built-in template only when no matching saved response exists.
   Failed reads block editing and saving until retried. An indexed lookup uses
   the app and exact contract digest, without scanning unrelated mock history.
   Multi-action views use at most four concurrent lookups; cancellation or a
   failed lookup stops further queued reads without returning partial results.
   HTTP mock settings load only after explicit **Send**; a clean panel can be
   hidden and reopened without reloading. Closing is blocked while mock edits
   or a mock save are pending, keeping Save and Discard reachable.
   Unsaved mock fields, including invalid buffered values, block action switching,
   adding APIs and HTTP contract changes. Save or **Discard mock changes** to
   continue; hiding settings and changing interface language retain edits.
   JSON examples must be applied with **Use example** or cleared before saving;
   unapplied text never silently saves the previous response. Selected-action
   mock settings remain available before the action is connected to a flow node.
   Loading a draft, restoring history or reloading the live flow requires
   confirmation before discarding mock edits, and is blocked during mock saves.
   Canvas undo/redo is blocked while API edits or saves are pending.
4. Choose **Connect on a node** to open **Menu Studio**. Add or select an
   **API action** node and choose its **API capability** in the node editor.
   Review input and output variable mappings and success/failure routes on that
   node. Add collection steps for required inputs not already supplied upstream.
   Importing the API declares input and output variables without fabricating values.
   Flow settings contains only global flow settings and variables, not API setup,
   credentials, tests or node binding.
   Save and validate the flow before publishing or starting a real workflow.

Use the **Params**, **Authorization**, **Headers**, **Body**, and **Response** tabs
to edit a saved API. These fields describe the request contract: actual input
values belong in the inline test panel or the flow node, not in the public specification.
**Body > Raw**, with **JSON** or **XML** as its language, accepts a public flat example
instead of field rows. Inline **None / Raw** controls and **Beautify** follow
[Postman's raw-body layout](https://learning.postman.com/docs/use/send-requests/create-requests/parameters/#raw-data).
Beautify indents JSON/XML without changing numeric precision or string contents.
Enter retains indentation, adds two spaces after an opening brace/tag and positions
the caret between opening and closing delimiters. Switching languages retains each draft.
Its scalar values derive the body input types and are exported as an OpenAPI
example, never as flow-variable defaults or automatically dispatched values.
Select **None** to remove the body. Nested objects, arrays and null are rejected.
XML requests use `application/xml`, one named root and up to 32 flat elements.
Their text values create string inputs; existing typed schemas are preserved.
The executor escapes mapped values rather than interpolating literal XML examples.
DTD/entity declarations, namespaces, attributes, comments and nested XML are rejected.
Response mapping remains JSON-only.
**Specification** edits the OpenAPI JSON directly; **Download specification**
exports the current valid public specification, including unsaved request edits,
without stored credentials. Save or discard edits before testing, changing APIs,
or connecting a node. Review affected node mappings after request changes.
Header, authorization, and endpoint changes produce a new request revision and
require a matching immutable connection. Authorization values remain write-only
credentials; they must not be placed in public header values.

Alternatively, choose **Update API specification**, upload the new public
specification and review the endpoint, version, changed fields and affected node
count before choosing **Update operation**. The same operation ID can change
version or endpoint. Existing nodes and mappings are retained for review, while
their capability references move to the new version. Removed or incompatible
fields must be corrected before saving and publishing. A changed specification
clears its working-draft connection selection; configure and explicitly test the
updated operation again.

Use **Edit connection** to change its URL or timeout. Saving creates a separate
immutable connection and selects it for the working flow, rather than mutating a
published connection. Store restricted test credentials again: they are never
copied to the new record. Bounded `api_connections` metadata pins the chosen
connection by operation/version. Published workflows use that exact app-scoped,
contract-matching record, reject missing/mismatched selections, and reject
ambiguous unselected connections instead of guessing. Existing published versions
retain their previous selection.

Importing, saving and binding do not dispatch API calls. Import metadata grants
no execution permission and contains no stored test credentials. Read-only
users cannot configure, test or bind; Production execution remains separately
governed. Phone simulation remains mock-only.

## Supported scope

Request bodies and responses support bounded scalar fields in flat JSON objects,
not nested objects, arrays, arbitrary raw payloads or multipart uploads.
The operation extension `x-servinexa-headers` carries up to 20 public constant
headers. Reserved, credential-like, duplicate, interpolated and CRLF headers are
rejected. JSON bodies require `application/json` when overriding Content-Type.
`x-servinexa-request-editor: true` fingerprints request configuration for immutable
connection matching. Neither extension grants execution authority.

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

This is not a WhatsApp Cloud API or carrier/USSD adapter. Generic
API calls do not create an inbound webhook, bind provider phone numbers or
shortcodes, authenticate channel events, route end-user conversations or provide
channel delivery receipts. Existing local WhatsApp/USSD fixtures are still
fixtures. Public website chat and Production remain separately governed.

## Explicit configuration and preflight

Disabled by default, including existing installations. A separately approved
deployment must select and qualify one admission mode:

- `SERVINEXA_SANDBOX_HTTP=bounded_public_https`: self-service admission.
  Developers explicitly confirm authorization when saving their public HTTPS
  API connection. No manual per-host approval is required. The server resolves
  IPv4 addresses and replaces client-supplied pins, rejects the entire result
  if any address is private/reserved, and signs the admitted origin, pins,
  capability and tenant/app scope. Admission consumes the existing durable
  minute/day allowance before DNS resolution; failed resolution is not free.
  `SERVINEXA_SANDBOX_HTTP_ORIGINS` may be omitted or `[]`.
- `SERVINEXA_SANDBOX_HTTP=bounded_https`: existing operator-reviewed mode.
  Qualify the provider's **test** endpoint and credential restrictions and
  verify its public IPv4 addresses out of band. A nonempty
  `SERVINEXA_SANDBOX_HTTP_ORIGINS` list is mandatory.

Both modes require:

- `SERVINEXA_SANDBOX_HTTP_KEY`: independent random 32-byte lowercase hex key;
  never reuse the existing execution/WhatsApp signing keys. Preserve this key
  across restarts/backups. Key rotation requires a separately designed migration.
- `SERVINEXA_SANDBOX_HTTP_ORIGINS`: JSON array of at most 32 objects
  `{"origin":"https://provider-test-host","addresses":["public-IPv4-pin"]}`.
  Replace placeholders with qualified values. No paths, wildcards, non-default
  ports, local-fixture flag or private/reserved/metadata IPs are accepted.

In operator-reviewed mode, saved `configuration.egress` must exactly match a
configured origin and pin set; the authenticated policy endpoint supplies
those non-secret configurations. In self-service mode, the configuration-save
request includes `authorized: true`; server-signed admission metadata binds the
resolved pins to that app and capability. The flag is not persisted as a
credential or a Production approval.

DNS is not consulted during dispatch: connections use immutable saved public
IPv4 pins and verify TLS against the original hostname. Updating provider DNS
requires saving a newly admitted configuration (or reviewing static pins); no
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

For approved app offboarding, `SandboxHttp.revokeApplicationCredentials(actor,
appId)` revalidates the real admin session and requires an already archived
Sandbox app before deleting only its scoped rows. The credential table is
`sandbox_http_credentials(tenant_id, application_id, integration_id, reference,
sealed)`; the first four columns form its primary key. Repeated deletion is
idempotent. Quota rows, test reservations, invocation journals, immutable
publications and audit evidence are not deleted or reset.

Deleting credentials alone is not workflow revocation: unauthenticated
integrations have no credential dependency, and already resolved/in-flight
effects cannot be recalled. Archive/unpublish first, then revoke credentials,
and retain/reconcile any unknown effects independently. The normal Sandbox scope
checks reject archived apps before new execution or secret resolution.

## API and isolation

All paths below are under `/control/api`; all revalidate the real Google session
through the existing authentication hook. Mutations/results also revalidate the
session and membership inside the scoped PostgreSQL transaction, require write
permission and derive the tenant from the actor. Archived, Production and legacy
environment-less apps cannot use the test executor or credential store.

| Method | Path                                                      | Purpose                                                                                |
| ------ | --------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| GET    | `/connect/sandbox-http`                                   | Enabled state, `self_service`, static origins/pins and bounds                          |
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

## Real multi-step Studio workflows

The same Connections panel offers **Real Sandbox workflow** after selecting an
HTTP integration. Choose an immutable published Sandbox version and start a run.
This is a distinct mode (`sandbox_http`), not an upgrade of a mock phone session.
Starting, choosing a menu option or supplying a collected value never dispatches
HTTP. Each pending action requires **Authorize this real Sandbox action** and
fresh consent for that exact invocation/input digest/revision. Even an authored
read action without a confirmation requirement requires this explicit real-call
consent. One approval executes one action, never the rest of the flow.

The server loads the version and its exact capability digests from the scoped
application, then selects the unique matching HTTP integrations in that app.
The selected integration must belong to that version; no submitted definition,
capability catalogue, integration configuration, actor, tenant or channel context
is accepted. At most 32 capabilities and 128 registry records are supported per
run. Mixed mock/HTTP catalogues or ambiguous/missing exact integrations fail
closed rather than silently mocking a step. HTTP outputs feed the existing
deterministic engine's variable mappings, decisions and following actions.
No second workflow engine, channel authority or Production execution port exists.

The API is under the same authenticated, disabled-by-default Sandbox HTTP service:

```
POST /control/api/connect/apps/:app/integrations/:integration/sandbox-workflows/:version/:run
GET  /control/api/connect/apps/:app/integrations/:integration/sandbox-workflows/:version/:run
```

Version, run and operation IDs are 32 lowercase hex characters. POST accepts
exactly one of:

```json
{"operation":"create","operation_id":"32-lowercase-hex"}
{"operation":"input","operation_id":"32-lowercase-hex","revision":1,"event":"{\"type\":\"value\",\"value\":\"synthetic\"}"}
{"operation":"execute","operation_id":"32-lowercase-hex","revision":2,"confirmed":true,"invocation_id":"server-invocation-id","input_digest":"server-64-lowercase-hex-digest"}
```

Input events use the existing typed, lossless Runtime event contract. The Studio
control sends plain text for string variables and JSON scalar text for numeric
or boolean variables. The response includes a sanitized `view`: current node,
authored message/choice templates, enabled choices, input type, revision and
pending invocation identifiers/status. Provider values, interpolated output
templates, final display data and journal state are withheld. A successful
operation status means the turn was processed, not that every provider action
in the journey succeeded; inspect the resulting node and pending state.

Every POST, including create/input turns, consumes the same durable daily,
minute, retained-record and conservative journal-storage allowance as an API
test. GET only inspects the run and never dispatches or reserves storage.
Operation IDs fence replay across processes; changed payload/scope conflicts.
A replay returns the durable operation status and current sanitized run view,
which may have advanced since that operation. A crash before journal creation
can return a null view: inspect the durable operation rather than resubmitting
with a new ID. The panel exposes copyable run and operation IDs. The existing
`GET /connect/apps/:app/integrations/:integration/sandbox-tests/:operation`
endpoint reads an operation reservation even if journal creation did not finish.
Failed and ambiguous reservations are not refunded.

Runs are pinned to tenant/app/version/integration and the authenticated Developer
actor. A new process or renewed session for that same actor can inspect them.
Session/membership, active Sandbox application/version and exact integrations
are revalidated before dispatch. Paused/unpublished/archived or Production apps
fail closed. Unknown write outcomes stay fenced; there is no recovery API,
automatic retry or reconciliation that could send a second provider request.

The author-only Studio path does not accept synthetic channel actors or mock
phone/OTP proofs. Channel tester routing and the phone simulator remain
mock-only. The opt-in authenticated Web Chat path above separately enforces the
customer-owned Twilio gate for real channel actions.

Each explicit single-capability test creates a one-action trusted Sandbox-only conversation with
its own derived result key and exact capability grant; there are no Production
grants. A committed workspace reservation precedes every outgoing call. Tenant
advisory locks and transactional counters serialize replicas and replays.
Reuse of a test ID returns its durable status without sending again; changed
integration/input/actor scope conflicts. Crashes can leave `started`, and
disconnects or ambiguous outcomes produce `unknown`/`pending`. No automatic
redispatch, refund or reconciliation is implemented. Use the GET endpoint and
check the provider before explicitly authorizing a genuinely new attempt.

## Authenticated canonical Web Chat with real Sandbox APIs

**Open real Sandbox Web Chat** in the Connections panel explicitly opts into
real execution for the selected immutable version and integration. It uses the
existing canonical Web Chat widget and authenticated per-turn endpoints, not
the author-only workflow endpoint or a separate conversation engine. Opening
the panel or choosing a version never binds, sends SMS or executes HTTP.

Binding requires `sandbox_http: {confirmed:true,integration_id:"…"}` on the
existing `POST /connect/apps/:app/channel-bindings`, with `channel:"web_chat"`
and the immutable `version_id`. The server validates the real Google session,
tenant/app scope, Sandbox environment, exact capability integrations and approved
egress. It records server-derived publication fingerprint/consenting actor and
leaves the binding disabled for Production and local/mock dispatch. Starting
through `POST /channels/web-chat/conversations` separately requires
`sandbox_http:{confirmed:true}`; ordinary starts cannot select this route.

All subsequent GET/message requests use existing ownership, sequence,
receipt-replay, prepared-turn and expiry checks. The actual request's Google
actor/session is passed through a server-owned execution context, revalidated
against the scoped Sandbox store, and never replaced with a privileged synthetic
Google identity. Only the actor ID is persisted, not its session credential.
The response mode is `sandbox_http`, distinct from `mock` and `production`.

Every action in this channel mode requires explicit confirmation, even when the
authored read action did not require it. Confirmation leads to the existing
customer-owned Twilio Verify phone gate: enter the phone, receive an actual
provider verification, then check its code. Both the channel gate and the
executor adapter verify the exact invocation-bound, unexpired real proof before
HTTP dispatch. `session.sandbox` does not select mock verification here.
Mock-sealed approvals, the simulator's `123456`, authenticated-phone shortcuts
and proofs for another request/scope cannot grant execution. Credentials remain
the customer's app-scoped encrypted Twilio configuration. Missing/disabled
configuration fails closed; neither a platform SMS account nor mock proof is
borrowed.

Every canonical turn, including phone/code attempts, conservatively reserves
64 KiB against the shared durable Sandbox quota, in addition to workflow
journal mutations. Replay does not charge or send again. Wrong OTPs send no
HTTP; a valid OTP permits exactly that one pending invocation. The next action
requires fresh confirmation and its own phone proof. Lost responses use the
same canonical message ID/sequence; journal fencing prevents a second HTTP call.

Composition requires `sandboxHttp: sandboxHttp.channel` in `ChannelsOptions`,
alongside the existing real `phoneVerification` service. Existing
`PostgresChannelStore` now provides strictly Sandbox-only publication lookup;
normal Production publication lookup/approval and the capability-free managed
Production Runtime are unchanged. No new migration or provider-enabling flag
is introduced. The already optional Sandbox HTTP and phone-verification schemas,
keys, origins and customer configuration must be separately approved/provisioned.

Owned proof exercises real HTTPS with isolated credentials plus fake Twilio:
canonical confirmation → phone send → wrong/mock OTP (zero HTTP) → correct OTP
(one HTTP) → exact message replay (still one HTTP), real actor ownership and
rejection of a transplanted mock approval. This is source fixture evidence, not
live provider qualification. Public/anonymous website chat, WhatsApp and carrier
routes remain outside this real Sandbox Web Chat path.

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

Raw provider bodies, headers, secrets, internal signed results and journal state
are never returned. Single-action and author-only workflow endpoints also
withhold projected values. Canonical Web Chat returns its normal authored
interaction, including explicitly mapped scalar display data, not a provider
response dump. Saved authored
contracts/configuration remain inspectable, so they must contain references and
non-sensitive data only.

## Remaining provider/channel qualification

Before any real provider can be claimed supported, obtain its test account and
permitted test API, restricted credentials, vetted origin/public pins,
authentication and success/failure/idempotency/reconciliation contracts, and run
explicitly approved provider acceptance. No such external traffic is part of the
owned fixture proof.

WhatsApp, carrier and public inbound/outbound channel journeys additionally need an implemented
provider-specific adapter, authenticated webhook/carrier codec and replay
protection, environment-scoped bindings/identifiers, end-user routing, bounded
channel metering, provider delivery/reconciliation handling and qualification.
Production HTTP remains disabled and operator authorization remains mandatory;
the Sandbox endpoint cannot activate existing providers or billing entitlement.
