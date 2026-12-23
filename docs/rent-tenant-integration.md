# Rent tenant API integration

## Current verified-phone contract

The seven-operation baseline provider contract is
[`bc35fb3b7cb3ea4d37441f1da8a70c87ff6315d7`](https://github.com/honestytech/rent-service/tree/bc35fb3b7cb3ea4d37441f1da8a70c87ff6315d7).
`demos/rent-service.tenant-http.json` also carries the optional support contract.
Its embedded
generation-time deployment label is historical; an independently approved
operator handoff records provider deployment/enabled state. Neither establishes
Servinexa publication, channel activation or live acceptance.

`rentTenantPhoneBindings` in `integrations/rent-tenant/phone-bindings.js` builds
the seven normalized, service-owned POST bindings from explicitly approved
tenant/application, client, landlord, issuer, origin/IP, credential-reference and
approval pins. Its explicit `verified_phone` profile rejects old signing fields.
There is **no outgoing Ed25519 proof, JWT or new signing key** in this profile.
Only the referenced existing dedicated landlord-scoped `tenants:access` bearer
is used over the approved pinned HTTPS origin. Its landlord and `tenant_issuer`
must match the exact protected connection approval. An all-landlord bearer is
not approved for these Servinexa profiles, even if a provider supports that mode.
Never substitute an aggregate/payment token.

### Optional landlord support

Landlord contact is an optional provider capability, not a Runtime dependency.
`rentTenantCapabilities()` and `rentTenantPhoneBindings` retain the original
seven-operation set by default. An independently approved phone profile must
explicitly set `support_enabled: true` to add `rent.tenant.support`; `false` or
omission does not expand existing bindings. The earlier normalized signed-profile
host likewise requires that flag on its exact protected connection, plus an
explicit support binding. Raw-API compatibility does not support this operation.
Installing a new demo or capability catalog does not amend an existing approval,
publication or channel configuration. Obtain a new approved binding revision
before enabling the support-bearing workflow.

The original bundle is retained as `demos/rent-service.baseline.studio.json`.
Private local seeding and acceptance select it for omitted/false support
approval and raw-API compatibility; only explicitly opted-in normalized handoffs
load the support-bearing bundle. Saved drafts are not silently upgraded.
Contact presentation handles all seven nonempty phone/email/WhatsApp
combinations independently and omits labels for unpublished channels.

Support is `POST /api/v1/tenant/operations/support`, operation version `1.0`,
contract version `1.1`, semantic read/R0 without confirmation. Its only input is
`lease_id` (string, maximum 64 characters). The exact output is
`contact_available` (boolean), `phone` (string, maximum 16), `email` (string,
maximum 254), and `whatsapp_url` (string, maximum 64). All fields are required;
additional fields are rejected. Only the provider decides which landlord-published
contacts may be disclosed to a verified, enrolled tenant. Activation-blocked
tenants may request support; that does not unlock balance/payment operations.
An unlinked or foreign-lease request is denied, never translated into an empty
successful contact.

The authored rental and activation-blocked menus offer **Contact my landlord**.
No published contact gets a clear missing-contact message; denial/unavailability
gets a separate safe message without revealing whether a foreign rental exists.
Contact screens retain the provider-authored **Back to rental** navigation,
which clears the contact fields and rechecks authoritative activation before
showing the rental menu; **My rentals** also clears them. There is no fabricated
Studio parent arrow or rent-specific Runtime navigation. The supplied provider
workflow follows its existing English-only authored-text pattern; source-owned
Studio/operator UI remains English/French. Additional channel translations need
explicit authored messages and choices, not automatic translation of phone
numbers, addresses or URLs. Contact lookup neither enrolls a tenant nor changes
activation, initiates payment, sends a message or opens a separate customer CRM.

Use these bindings with the protected native-channel configuration. The shared
HTTP executor sets `X-Rent-Tenant-Subject` from `verified_phone` context, not
workflow inputs, simulator state, a caller header or an operator account.
Authenticated USSD supplies its gateway-asserted international digits without
country guessing; its protected connection must explicitly approve
`verified_phone_format: "international_digits"`. National-number codecs require
separate verified normalization and cannot claim this format. Signed Twilio
WhatsApp and validated Meta messages supply
their authenticated sender phone. The per-turn identity is scoped to the exact
native conversation and never inserted into Runtime variables or journal state.
Missing or noncanonical identity fails closed; Meta provider-only identities
without a verified phone cannot use this profile. Native SMS is not implemented
by this change.

Every request sends `X-Rent-Operation-Version: 1.0`; contract version is `1.0`
for enrollment and `1.1` for the six baseline reads and optional support read. Only enrollment binds
`X-Rent-Tenant-Confirmation` to `confirmation`: the executor emits `confirmed`
only behind the existing durable, exact-invocation confirmation/claim boundary.
Caller headers and workflow booleans cannot supply this authority. Contact-phone
matching does not enroll anyone; the service still requires a private,
landlord-authorized invitation and enforces all rental authorization.

Protected native workflows use the non-retaining journal lifecycle described
below. Prepared channel turns omit collected values, and recovery requires fresh
authenticated input rather than restoring an invitation from a stored event.
Protected Twilio and Meta transport payloads use independent, short-lived
RAM-only encryption keys before their first durable insert. Success, rejection,
cancellation, thrown failures and expiry retire recovery authority; a restart
cannot recover the keys. Ordinary durable encryption is not sufficient for this
boundary because historical ciphertext must not remain recoverable.
Failure after journal commitment but before the channel checkpoint also retires
the private generation. A fresh authenticated redelivery cannot reopen the
invitation from that journal; ordinary nonprivate interrupted turns retain their
existing recovery behavior. Rejected stale messages do not retire an accepted
in-flight turn.
Authorized operator inspection returns safe session metadata and
`inspection: "protected_session"`, not private Runtime state.
An uncertain enrollment remains fenced; only separately authorized discovery
can reconcile it. The optional old signed-profile harness below is compatibility
evidence, not the phone-profile configuration or a production fallback.

Source verification uses isolated synthetic providers and channel events.
It does not call production business endpoints or establish actual live channel
execution. Installing protected bindings still requires the exact existing
publication, provider/channel/market approvals, destination pins and an approved
deployment. This change does not publish, activate or deploy any of them.

## Earlier signed-profile compatibility

The remaining sections describe the earlier signed-profile compatibility host
and its rehearsal, not provisioning for the current native verified-phone profile.

### Implemented boundary

Rent-service is an **optional external integration**, not a Servinexa dependency.
The [independent integration standard](integration-standard.md) defines the normal
path: exact capability contracts, protected HTTP bindings and the shared
server-side executor. Business translation belongs in rent-service or its owned
gateway, not a bespoke Servinexa adapter for each service. The default server
does not import the optional rent module or contact rent-service.

`demos/rent-service.studio.json` is the supplied schema **1.3** Studio document.
It preserves **Add my rental / My rentals**, authored navigation and backend
activation gating. The normalized, service-owned contract endpoints are:

| Operation              | Method and path under `/api/v1/tenant` | Contract |
| ---------------------- | -------------------------------------- | -------- |
| `rent.tenant.enroll`   | `POST /operations/enroll`              | 1.0      |
| `rent.tenant.leases`   | `POST /operations/leases`              | 1.1      |
| `rent.tenant.lease`    | `POST /operations/lease`               | 1.1      |
| `rent.tenant.charges`  | `POST /operations/charges`             | 1.1      |
| `rent.tenant.charge`   | `POST /operations/charge`              | 1.1      |
| `rent.tenant.payments` | `POST /operations/payments`            | 1.1      |
| `rent.tenant.receipts` | `POST /operations/receipts`            | 1.1      |
| `rent.tenant.support` (opt-in) | `POST /operations/support`     | 1.1      |

Every execution `operation_version` is **1.0**, including the 1.1 read contracts.
The shared executor supports the seven baseline contracts, including enrollment,
plus the optional support contract only when explicitly approved and enabled
(eight contracts in that profile). There is no runtime import from a rent-service
checkout and no new rental engine.
The raw DTOs do not satisfy every Studio output: navigation labels, exact money
display, invalid-invitation results and receipt descriptions need provider-owned
normalization. Do not claim that generic field mapping implements those rules.

The earlier signed-profile rehearsal uses the secret-free provider manifest from
rent-service commit `5c6f7b6e640ec21ddf7bfa485526a090abd6ed02`
([provider change](https://github.com/honestytech/rent-service/pull/8)).
It records exact schemas, versions, digests and admission/failure contracts.
Its embedded status describes artifact-generation time, not deployment readiness.
The earlier operator handoff reported deployment, with normalized endpoints
**disabled pending approved admission configuration**. This is a reported
historical provider status, not the current phone handoff, Servinexa live
acceptance or permission to activate anything.

The connected native rehearsal hosts provider-owned normalization and the actual
provider admission verifier in a **test-only fixture** over real HTTP. Production
Servinexa imports neither from a sibling checkout. Each capability's entire input
object becomes the JSON body; the HTTP 200 root is its exact output object.
Read contracts keep semantic `effect: "read"` despite POST, through protected
`transport.read_only: true`. This does not relax ordinary HTTP action policies.

The provider export narrowed `page_size` to `"1"`, `"2"` or `"3"` without narrowing
its workflow producers. The bundled demo adds the same enums to `list_page_size`
and `receipt_page_size`; defaults and authored content are preserved. The compiler
remains strict. The provider should make this correction in its export generator.

The normalized provider must return the exact 1.0/1.1 outputs, including
`{ "result": "invalid", "cleared_code": "" }` for a rejected invitation,
authoritative activation/deposit and integer-string money presentation,
paginated choices/history, and immutable review/reversal receipt descriptions.
403/404 access denial must remain denial, not an apparently successful empty
menu. Enrollment 5xx, timeout or lost/malformed success must remain uncertain.
No provider endpoint is installed or deployed by this Servinexa change.

An integration host can explicitly load protected configuration with
`loadRentTenantConfiguration` from `integrations/rent-tenant/configuration.js`
and pass `operations: rentTenantOperations(configuration, bindings)` as the third
argument to `createProductionPlatform`. The factory is exported from
`integrations/rent-tenant/bootstrap.js`. The core factory accepts an injected,
service-independent operations implementation; it has no rent-specific config
field or adapter selection. Merely setting a rent environment variable does not
install an integration in the default server.

The earlier signed-profile configuration uses the service-neutral
`SERVINEXA_HTTP_OPERATIONS_CONFIG_FILE` format. Its seven capabilities are the
exact supplied contracts; bindings use the approved provider-owned endpoints,
`permission: "rent.tenant"`, bearer credential references,
`context_headers: { "x-rent-tenant-subject": "subject" }`, request-bound
`request_proof` described below, and enrollment
`sensitive_inputs: ["invitation_code"]`. The proposed namespace is:
`subject_prefix: "rent.tenant.subject.v1"`,
`subject_namespace: [<approved landlord>, <credential tenant_issuer>]`, with
signed `landlord_reference` and `tenant_issuer` in `claim_bindings`.
These proposed values are not proof of an existing mapping or approval to replace
one. Use the existing operator-approved mapping key and exact linked identity
namespace; prove continuity before installing any configuration.
Generic credential environment aliases require `SERVINEXA_OPERATION_SECRET_`.

The old raw-API implementation is **temporary compatibility only**.
It requires protected `contract_mode: "legacy_raw_api"` and the explicit
`legacyRentTenantOperations` factory from `integrations/rent-tenant/legacy.js`.
Native failures never fall back to it. Do not copy this adapter pattern for
another business service; remove the compatibility implementation only after
provider-native parity and live migration acceptance.

The separate **Real API workflow test** panel in Sandbox **Applications & Actions**
under **Channels & testing** uses the existing `TrustedExecutionService` journal,
confirmation evidence, authorization, signed results and durable one-use dispatch
fence. Every real API call, including reads, needs an explicit **Authorize and
execute** click. The dialing phone remains a **USSD, mock-only** simulator.
Saving a draft, previewing, configuring, confirming, or opening this panel does
not execute an API call or publish anything.

That earlier test-host implementation does **not** connect native ingress.
The current verified-phone native boundary is described above; neither profile
is automatically installed as a production channel connection. The signed
admission bridge below is not the phone profile's outgoing authentication.

## Local client, production backend, explicit enrollment approval

The integration target is **local Servinexa calling
`https://rent.servinexa.com`**, the **production rent-service API**. No hosted
non-production endpoint is confirmed. Running Studio locally or using a Sandbox
app does not make this backend a test environment.

All seven operations, including enrollment, are supported through the authorized
dispatcher. Protected `access_mode: "enrollment"` enables the enrollment path;
workflow confirmation and separate real-call consent are still required.
`read_only` remains a safe optional restriction, not the limit of the integration.
Editing a workflow or sending API requests cannot change protected permissions.

Obtain the **existing approved** dedicated landlord-scoped `tenants:access`
credential through a **private operator handoff**. Do not generate production
credentials, substitute landlord/operator credentials, or put secrets in Studio,
source control, chat, logs or command-line arguments. The handoff must confirm
the exact landlord, credential `tenant_issuer`, approved destination pins, and
the existing verified principal/subject mapping. Without these, do not call the
production tenant API or invent an identity/link.

Synthetic rentals and invitations belong only to isolated local fixtures with
separate test credentials. Live enrollment requires an operator-designated lease,
its privately supplied invitation and an explicitly approved subject. Requesting
an invitation is itself a production write; this integration does not create
rentals or invitations to manufacture acceptance evidence.

### Dedicated localhost host

`pnpm studio:rent-tenant` explicitly opts into this optional integration. Set
`SERVINEXA_RENT_LOCAL_DIRECTORY` to an absolute private directory outside Git.
The host retains its database, application, encryption key, journal and enrollment
fences there; never run two hosts against that directory.

The host creates protected local access files and a nonsecret
`connection-info.json`. That file records separate `studio_url` and `api_url`
origins. Direct API clients use `api_url` with the private `local-access.txt`
Bearer key; the browser's Basic login is an outer Studio gate, not verified
channel admission. For isolated localhost UI testing, an explicit
`runLocalRentTenant({ browserAuth: false })` skips only that outer
username/password gate. Studio still requires the private access token; protected
API routes remain authenticated and real-call admission is unchanged. The default
keeps the outer gate enabled. This option is not a production authentication setting.
For prompt-free synthetic UI testing, `runLocalRentTenant({ autoLogin: true })`
also uses the existing HTTP-loopback automatic sign-in with a separate, ephemeral
fixture credential. It defaults the outer gate off, never publishes the private
manual access key, and does not persist the fixture credential in browser storage.
That preview identity cannot access real operation-run endpoints; normal manual
credentials and provider admission remain separate. Automatic mode rejects
non-loopback hosts and cross-origin browser API requests. Use
`?local_auth=manual` to test the token sign-in screen explicitly.
An operator privately provisions mode-0600
`connection.json`, `admission.json` and `secrets.json` in that directory. Native
mode (the default, or explicit `contract_mode: "native_http"`) additionally
requires owner-private `operations.json`, an array of exactly seven approved
`HttpIntegration` bindings. Missing bindings disable execution; they are not
guessed from raw API paths. The
connection uses the configuration shape below and `access_mode: "enrollment"`.
The admission must bind the exact actor, tenant/app, landlord, `tenant_issuer`,
production origin, designated lease, invitation SHA-256 and approved opaque
subject, with a lifetime of at most one hour. A separate operator-approved
unlinked subject is required for live rejection acceptance.

This host's test admission requires an actual loopback listener and peer, a
private local login key and the fixed protected identity mapping. A phone number,
simulator ID or caller-provided rental header cannot select an identity. The
provider credential is read privately from `secrets.json`, never inherited by
the frontend. JWT/mapping-key references in the connection are not used by this
local admission path. Missing or invalid handoff files fail closed with no
provider request. Starting the host does not execute the tenant workflow.

For an approved live rehearsal, the operator also supplies private
`acceptance.json` with `invitation_code`, `rental_choice_prefix` and the existing
charge `period`. After building, invoke
`node scripts/accept-rent-tenant.ts --confirm-enrollment` with the same private
directory environment variable and `NODE_ENV=development`. It uses the actual
local dispatcher, writes sanitized private evidence and never prints credentials,
invitations or backend payloads. Do not run it before the live prerequisites and
specific production enrollment are approved.

## Protected server configuration

An operator must first obtain approval for the exact tenant, Sandbox app,
landlord, credential `tenant_issuer`, HTTPS origin, IPv4 pins and verified-admission
issuer. Use the existing approved **dedicated landlord-scoped `tenants:access`
token**, not an administrator token.
Do not paste tokens, invitation codes, subject keys or admission proofs into
Studio, draft JSON, URLs, source files, screenshots or shell history.

Create an API-process-owned regular JSON file, mode **0600**, in a protected
directory; mount it read-only when containerized. Symlinks and group/world
permissions are rejected. An explicit integration host can load its absolute
path through the extension's configuration loader:

```text
SERVINEXA_RENT_TENANT_CONFIG_FILE=/etc/servinexa/rent-tenant.json
```

Use the following shape, replacing the example workspace/app, namespace,
pins, references and times with privately approved configuration. The production
origin and explicit enrollment mode are intentional; **the shown IP is illustrative,
not an approved pin for this host**. Times are integer epoch seconds:
`approved_at <= now <
expires_at`, with an approval lifetime of at most 30 days. The example timestamps
are illustrative, not an approval.

```json
{
  "schema_version": 1,
  "connections": [
    {
      "tenant_id": "approved-workspace",
      "application_id": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "revision": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.r1",
      "contract_mode": "native_http",
      "landlord_reference": "approved-landlord",
      "tenant_issuer": "approved-credential-tenant-issuer",
      "access_mode": "enrollment",
      "egress": {
        "origin": "https://rent.servinexa.com",
        "addresses": ["93.184.216.34"]
      },
      "credential_reference": "CONNECTOR_RENT_TENANT",
      "credential_scope": "tenants:access",
      "credential_environment": "RENT_TENANT_ACCESS_TOKEN",
      "approval_ref": "approved-change-reference",
      "approved_at": 2000000000,
      "expires_at": 2000086400,
      "timeout_ms": 5000,
      "admission_issuer": "https://approved-admission.example",
      "admission_audience": "servinexa.rent.tenant",
      "admission_public_key_environment": "RENT_ADMISSION_PUBLIC_KEY",
      "subject_key_environment": "RENT_SUBJECT_MAPPING_KEY",
      "channels": ["ussd", "whatsapp"]
    }
  ],
  "secret_references": [
    {
      "tenant": "approved-workspace",
      "revision": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.r1",
      "reference": "CONNECTOR_RENT_REQUEST_SIGNER",
      "environment": "SERVINEXA_OPERATION_SECRET_RENT_REQUEST_SIGNER"
    }
  ]
}
```

`revision` must begin with the exact app ID plus `.`. There is at most one
connection per tenant/app. The three environment references must differ.
Credential environment references must also be unique across connections;
a landlord reference cannot be assigned to different Servinexa tenants.
Resolve them through the protected API service environment:

| Environment reference                            | Required value                                                                                         |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| `RENT_TENANT_ACCESS_TOKEN`                       | Dedicated backend token; base64url-style 43–128 characters                                             |
| `RENT_ADMISSION_PUBLIC_KEY`                      | Approved issuer's Ed25519 SPKI public PEM                                                              |
| `RENT_SUBJECT_MAPPING_KEY`                       | Independent cryptographic 32-byte key encoded as 64 lowercase hex characters                           |
| `SERVINEXA_OPERATION_SECRET_RENT_REQUEST_SIGNER` | Approved outbound Ed25519 PKCS8 private PEM; distinct from all credentials, mapping and execution keys |

Additional `secret_references` are scoped to a configured tenant/revision.
Their environment names require `SERVINEXA_OPERATION_SECRET_`, must be unique,
and cannot overwrite or alias credential, admission or mapping references.
For the localhost host, `secrets.json` is a private JSON object mapping these
environment names to their privately supplied values (PEM newlines JSON-escaped).
It is not a Studio file or shell argument.

### Outbound request attestation and HTTP bindings

Incoming channel admission and outgoing provider attestation are separate.
The protected dispatcher signs the actual HTTP request only after its initial
authorization/confirmation preflight, using the verified mapped subject.
The signer is not an endpoint for signing arbitrary caller-supplied requests.
Obtain approval for its public-key pin, `key_id`, existing credential `client_id`,
issuer namespace, origin/IP restrictions and activation on rent-service.
Do not generate or rotate production keys as part of setup.

The seven entries of private `operations.json` are ordinary `HttpIntegration`
bindings. This enrollment entry illustrates the exact shape; substitute only
operator-approved scope, pins and references:

```json
{
  "tenant_id": "approved-workspace",
  "capability_id": "rent.tenant.enroll",
  "version": "1.0",
  "capability_digest": "c0270574fb07856f3829953420aca63057acbfa9d4fb47eb4220979155ff32d0",
  "integration_revision": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.r1",
  "transport": { "method": "POST", "path": "/api/v1/tenant/operations/enroll" },
  "connector": {
    "base_url": "https://rent.servinexa.com",
    "auth_type": "bearer",
    "auth_secret": "CONNECTOR_RENT_TENANT",
    "timeout_seconds": 5,
    "headers": {
      "accept": "application/json",
      "x-rent-operation-version": "1.0",
      "x-rent-contract-version": "1.0"
    }
  },
  "egress": {
    "origin": "https://rent.servinexa.com",
    "addresses": ["93.184.216.34"]
  },
  "body_parameters": { "invitation_code": "invitation_code" },
  "output_parameters": { "result": "/result", "cleared_code": "/cleared_code" },
  "context_headers": { "x-rent-tenant-subject": "subject" },
  "sensitive_inputs": ["invitation_code"],
  "request_proof": {
    "profile": "ed25519_request_jwt_v1",
    "header": "x-rent-tenant-admission",
    "private_key_reference": "CONNECTOR_RENT_REQUEST_SIGNER",
    "key_id": "approved-pinned-key-id",
    "issuer": "approved-credential-tenant-issuer",
    "audience": "https://rent.servinexa.com",
    "claims": { "client_id": "approved-existing-credential-client-id" },
    "ttl_seconds": 60
  },
  "success_statuses": [200],
  "success_contract": "HTTP 200 is the exact provider-owned capability output.",
  "definitive_failure_statuses": [400, 401, 403, 404, 409, 413, 415],
  "failure_codes": {
    "401": "FORBIDDEN",
    "403": "FORBIDDEN",
    "404": "FORBIDDEN"
  },
  "failure_response": {
    "400": {
      "/error/code": ["INVALID_REQUEST", "INVALID_CURSOR"],
      "/error/outcome": "not_applied",
      "/cleared_code": ""
    },
    "401": {
      "/error/code": ["UNAUTHORIZED", "TENANT_ADMISSION_REQUIRED"],
      "/error/outcome": "not_applied",
      "/cleared_code": ""
    },
    "403": {
      "/error/code": "FORBIDDEN",
      "/error/outcome": "not_applied",
      "/cleared_code": ""
    },
    "404": {
      "/error/code": "NOT_FOUND",
      "/error/outcome": "not_applied",
      "/cleared_code": ""
    },
    "409": {
      "/error/code": ["CONFIRMATION_REQUIRED", "ENROLLMENT_CANCELLED"],
      "/error/outcome": "not_applied",
      "/cleared_code": ""
    },
    "413": {
      "/error/code": "INVALID_REQUEST",
      "/error/outcome": "not_applied",
      "/cleared_code": ""
    },
    "415": {
      "/error/code": "INVALID_REQUEST",
      "/error/outcome": "not_applied",
      "/cleared_code": ""
    }
  },
  "failure_contract": "Recognized service rejection envelope proves the request was not applied."
}
```

For each read, copy its `operation_id`, `contract_version`, `contract_sha256`
and `path` from the manifest, keep execution header `1.0`, set the contract header
to `1.1`, and add `transport.read_only: true`. Map every manifest input property
to the identically named body field, and every output to `"/" + fieldName`;
do not add query parameters or identity fields. Remove enrollment's sensitive
input, `/error/outcome` and `/cleared_code` failure checks for reads; allow
`LEASE_NOT_ACTIVE` for read 409. No business-value transformations belong here.
The manifest is reference data, not directly executable protected configuration.

The outbound header is a short-lived JWT with `{alg:"EdDSA",typ:"JWT",kid}`
and `iss`, `aud`, `client_id`, trusted `sub`, actual `method`/`target`,
`body_sha256`, integer `iat`/`exp`. The digest recursively sorts parsed native
JavaScript JSON object keys and hashes UTF-8 JSON with SHA-256; it is not the
engine's Python-number canonicalization. TTL is at most 120 seconds and never
outlives verified admission. Only an authorized confirmed write adds
`confirmation: "confirmed"`. The server-supplied subject header equals signed
`sub`; neither alone bypasses the provider's pinned-key verification.
Proofs and private keys are never journaled or returned as operation output.

Definitive rejection requires both the configured HTTP status and the bounded
JSON envelope checks. An HTML proxy 400, missing/malformed envelope, 5xx,
timeout or lost response leaves enrollment **unknown**, never automatically
retried. A rejected read is failed, not an uncertain write.

`tenant_issuer` must exactly match the existing credential's backend namespace;
it is not the JWT `admission_issuer` URL. It contains 1–64 lowercase letters,
digits, `_` or `-`. Both values come from protected configuration, not menu input,
headers or uploaded workflow JSON.

Treat the subject mapping key, landlord reference, credential `tenant_issuer`,
app scope and admission issuer as a
**permanent identity namespace**, not ordinary rotatable service credentials.
Changing them changes backend tenant subjects and can require a reviewed
identity migration. Credential/configuration revision rotation alone does not
change subjects. Never use the execution signing key as the mapping key.
The existing `rent.tenant.subject.v1` derivation is preserved; this change does
not automatically remap subjects. Verified admission must additionally bind the
exact credential landlord and `tenant_issuer`, and rent-service independently
scopes its links by that credential namespace. The mapping must reproduce the
subject **already linked** at rent-service. A newly generated key or changed
namespace does not recover an existing link; any real namespace migration
requires authoritative review. Do not re-enroll or request an invitation in
production to work around a mapping gap.
Retain the existing execution key as well: its purpose-separated journal
encryption key is needed to authenticate safe checkpoints, durable outcomes and
outstanding dispatch fences. It cannot recover retired private inputs.

Destinations use the existing bounded pinned transport, original-host TLS and
exact approved origin. There are no redirects, arbitrary paths/headers, caller
origin overrides or automatic enrollment retries. Production configuration
rejects loopback and fixture-only permissions. Missing configuration, a missing
credential, expired approval or missing verified admission fails closed.
Inactive/expired approvals disable their own connection, not unrelated API
startup. Structural invalidity still rejects configuration.

`access_mode` defaults to `read_only`; `enrollment` explicitly permits approved
enrollment at the configured public destination. The separate
`fixture_enrollment` mode requires all three fixture gates: protected
`egress.local_fixture: true`, explicit test-composition permission, and
`NODE_ENV=test`. It cannot enable enrollment for a public HTTPS destination.
All seven contracts remain recognized so the supplied workflow imports
unchanged; write authorization/execution is denied server-side in read-only
mode. Studio displays the restriction and disables write consent controls while
retaining cancellation, inspection and authorized reads.

## Verified admission contract and explicit test API

The caller still needs its normal authenticated Developer session and server-side
tenant/app edit permission. A separate **approved channel admission service**
must establish the actual end user's verified identity and provide:

```text
X-Servinexa-Channel-Admission: <short-lived Ed25519 JWT>
```

The JWT must have `alg: EdDSA`, the configured exact `iss` and `aud`, and:

```json
{
  "sub": "stable_opaque_verified_user_reference",
  "jti": "unique_opaque_assertion_reference",
  "iat": 2000000000,
  "exp": 2000000060,
  "admission": "verified-channel",
  "verified_at": 2000000000,
  "channel": "ussd",
  "tenant_id": "approved-workspace",
  "application_id": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "actor_id": "authenticated-developer-actor",
  "rent_landlord_reference": "approved-landlord",
  "rent_tenant_issuer": "approved-credential-tenant-issuer",
  "run_id": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
}
```

`sub` and `jti` must be 16–128 base64url-style characters; an all-digit `sub`
is rejected. Evidence must be current, not future-dated; assertion lifetime and
verification age are at most 60 seconds. Obtain fresh evidence as needed.
The issuer must actually verify and authorize admission; encoding a phone number
as an opaque string is **not** identity verification. An issuer must stop issuing
proof after its authority is revoked; already-issued proof has the stated short
lifetime. Backend rental-link authorization is independently rechecked on every
API request, so link revocation takes effect at the backend immediately.

The signed `rent_landlord_reference` and `rent_tenant_issuer` claims must match
protected configuration exactly; a proof for another namespace is rejected
before any API call. Servinexa derives `X-Rent-Tenant-Subject` by the existing
keyed HMAC over approved tenant/app/landlord/admission issuer and verified `sub`.
The verified principal and stable mapping must already correspond to the
backend rental link before production reads. A simulator `user_id`, raw phone
number, input variable,
lease ID, caller-provided rental header or `inputs.subject` cannot set it.
Permissions are granted only after this verification and are restricted to the
exact registered contract digests.

The SDK provides `operationPolicy(appId)` and
`operationRun(appId, runId, request, admissionProof?)`. A trusted integration
bridge may supply fresh proof; the Studio panel deliberately has no credential,
subject, phone or proof text box. The default server configures no bridge or
production issuer. Without approved admission, it sends **no** rental API request.
Ordinary development identities cannot authorize public egress, even with a
signed assertion. The explicitly enabled, private loopback host described above
uses a separate fixed operator-approved test admission; synthetic admission
remains restricted to isolated test fixtures.

```text
GET  /api/v1/control/studio/apps/{appId}/operation-runs
POST /api/v1/control/studio/apps/{appId}/operation-runs/{runId}
```

POST body: `{ "document": <ExperienceDocument>, "operation": "create" }`.
Subsequent operations are `get`, `input`, `confirm`, `execute`, and `recover`.
Mutations require the latest projected `revision`; inputs additionally require
a fresh 32-lowercase-hex `turn_id` and an `event` containing serialized generic
workflow input JSON. Confirmation requires `confirmed: true` and the projected
`input_digest`; execution separately requires `confirmed: true`.
App/run IDs are 32 lowercase hex characters. Neither the body nor the workflow
can override connection, credential or subject configuration.

The response contains only the current interaction and pending invocation
metadata, not private Runtime state, invitation inputs or provider payloads.
Sensitive state/request values use AES-256-GCM keys held only in the serving
process. The persistent key authenticates a sanitized fallback and cannot decrypt
the transient payload after key retirement. Cached turns store only a redacted
marker. Audit records contain symbolic
actions and an opaque run reference, not invitation values, proofs or tokens.
Dispatch intents and durable outcomes additionally identify the capability,
invocation and status; outcome recording survives an app being offboarded during
an already-dispatched request.
The signed journal remains authoritative if a process stops between result
commit and audit projection. Subsequent authorized inspection/recovery repairs
the outcome metadata without redispatch.
Starts and mutations reserve the shared Sandbox allowances before dispatch.
Completed private histories participate in the existing approved, app-scoped
[retention](runtime-journal-retention.md) and
[privacy deletion](privacy-operations.md) paths using their immutable creation
audit association. Holds, active/unknown effects, missing keys and ambiguous
associations retain data; deletion preserves audits and permanent replay fences.

## Recovery and financial semantics

Enrollment requires workflow confirmation **and** separate real-call consent.
The localhost host additionally reserves the approved invitation exactly once
in immutable audit, with invocation/conversation references. This reservation
survives new runs and restarts. A conservative pre-dispatch failure can consume
the approval without a provider call; inspect the journal and obtain operator
review rather than deleting the fence.
Cancellation never redeems an invitation. Success, cancellation, provider rejection,
timeout and ambiguous dispatched failure retire the process-only invitation key.
Safe recoverable state contains no invitation. If a pending request cannot resume
without its private input, recovery returns a suspended public projection instead
of fabricating a Runtime state. Unsent work expires; claimed/unknown effects remain
fenced, never redispatched. Restoring an older checkpoint cannot restore its retired
generation. The original request digest, attempts and immutable evidence are not
rewritten.

Stale/malformed client requests do not end a workflow or destroy valid confirmation.
An in-flight context pins its key through durable result recording; new contexts
are capacity bounded and cannot evict other tenants' work. Serve active private
conversations from one process (or explicitly approved process affinity). A restart
intentionally expires invitation entry: begin a new run rather than recovering it.
Legacy `private1` checkpoints fail closed with `PRIVATE_CHECKPOINT_UPGRADE_REQUIRED`.
Historical legacy payloads/backups require a separate approved erasure assessment;
this change does not claim retrospective backup erasure or protection against
guessing low-entropy values from immutable digests.

An enrollment timeout, malformed successful response or lost write response
becomes **unknown**, not failure or success. Its one-use fence survives restart.
`execute` and `recover` do not redispatch it. Start a **new run**, choose **My
rentals**, and explicitly authorize discovery reads to reconcile backend state.
Do not reuse the invitation to guess the outcome.

All amounts remain integer strings. Display formatting uses string operations,
not floating point. Deposit balances/activation, rent periods, access, allocation
and receipt status come from rent-service. Review receipts say **Not applied —
contact your landlord**, not payment success; reversals are distinguished.
Full deposit funding is determined only by rent-service. No payment collection,
provider callback or lease-activation operation is registered. The unavailable
collection screens remain explicit; selecting them never transfers money.

## Owned local verification

Use Node 26 and the repository's existing dependencies/PostgreSQL test tools.
The rent-service checkout is **read-only test input**, not a deployment
dependency:

```sh
pnpm verify
pnpm test:integrations
pnpm test:rent-tenant /absolute/path/to/rent-service
SERVINEXA_RENT_SERVICE_FIXTURE=/absolute/path/to/rent-service \
  node tests/postgres/run.ts --rent-tenant-browser
pnpm --filter @servinexa/studio-web test -- tests/operation-tests.test.tsx
pnpm build:frontends
```

If the local read-only checkout predates the merged protocol, set
`SERVINEXA_RENT_HANDOFF_REFERENCE` to an absolute, privately retained **secret-free**
reference snapshot from the pinned provider commit above. It must include the
provider manifest, `src/contracts.ts`, `src/tenant-admission.ts`,
`src/tenant-operation-outputs.ts` and `integrations/servinexa/tenant-api.ts`.
The original checkout still supplies the isolated fixture. The rehearsal hashes
both inputs before/after; it never pulls, modifies or packages either checkout.

The dedicated rehearsal deploys a fresh production-only API dependency closure
into an owned temporary directory and initializes schema 1.3 there without source
overlays. It then uses real local rent-service HTTP, temporary SQLite, an owned
PostgreSQL cluster, ephemeral scoped credentials/signing keys and synthetic data.
The normalized HTTP fixture uses the provider-owned adapter only as read-only
test input, never as a packaged Servinexa production dependency. It covers confirmation/cancellation, forged and missing admission, subject and
tenant isolation, revoked links, pagination, exact balances, review/immutable
receipts, authoritative deposit gating and write-timeout discovery recovery.
The browser fixture's automatic **synthetic** verified-admission bridge exists
only in test code with an explicit read-only checkout and `NODE_ENV=test`.
It is not shipped with the API. Desktop/mobile UI checks keep API execution
explicit and exercise cancellation, sensitive inputs, French and accessibility.

Normal API/Studio deployment packaging supports 1.3; the separately bounded
hybrid/offline archive intentionally remains at its existing qualified versions.
This guide does not qualify 1.3 for that archive or authorize deployment.

## Remaining live integration gates

**Live acceptance: blocked.** The latest rent-service handoff reports that the
normalized endpoint implementation was deployed after owner approval, but
remains disabled pending approved admission configuration. No acceptance
signer handoff, linked/unlinked subjects, designated lease,
private invitation or one-time enrollment approval has been confirmed here.
`https://rent.servinexa.com` is production, not a staging sandbox. This handoff
does not authorize deployment, credential generation/rotation, record creation,
invitation issuance or enrollment.

- Approve the request-proof boundary and exact seven bindings, and configure
  pinned signer/client, issuer, origin/IP restrictions and activation under
  rent-service ownership with separate explicit approval.
  Do not bind the capabilities to raw DTOs or move business normalization into
  Servinexa. The temporary legacy adapter is not an approved workaround for this
  blocked acceptance.
- The operator-private tenant-only handoff has been inspected offline: exact
  production origin, matching landlord scope, only `tenants:access`, no merchant
  accounts and no payment-verifier credential. This is not a business API call,
  active Servinexa configuration, signer approval or network approval.
- Privately supply the approved outbound signer reference; retain its existing
  approved public pin and keep it separate from admission/mapping/execution keys.
- Confirm any historical legacy private-checkpoint/backup treatment separately.
  New operation runs use the process-only input lifecycle described above.
- Privately provision the fixed localhost admission, designated lease/invitation
  and separately approved unlinked identity, then perform live acceptance.
  Real channel onboarding is separate; no simulator/raw-phone ingress is silently
  treated as verified identity.
- Separately integrate and qualify the chosen native channel with this governed
  operation registry. Existing native HTTP-only action rules are not weakened.
- Obtain explicit authorization before publication, live channel activation or
  production changes, then perform deployed readiness/public acceptance.

Local fixture success is not a live backend connection, verified identity
onboarding, channel activation, publication, payment support or deployment.

## Implementation file map

These are the integration's touchpoints, not a claim that unrelated edits in the
checkout belong to this change.

**API composition and configuration**

```text
apps/api/src/app.ts
apps/api/src/config/production.ts
apps/api/src/config/http-operations.ts
apps/api/src/config/protected-json.ts
apps/api/src/bootstrap/production.ts
apps/api/src/bootstrap/http-operations.ts
apps/api/src/bootstrap/configured-http-operations.ts
apps/api/src/integrations/rent-tenant/configuration.ts
apps/api/src/integrations/rent-tenant/bootstrap.ts
apps/api/src/integrations/rent-tenant/local.ts
apps/api/src/http/control-plane.ts
apps/api/src/http/operation-runs.ts
apps/api/src/application/sandbox-limits.ts
```

**Governed execution, transport, identity and private history**

```text
apps/api/src/infrastructure/operation-runs.ts
apps/api/src/infrastructure/http-capabilities.ts
apps/api/src/infrastructure/http-request-proof.ts
apps/api/src/infrastructure/verified-operation-admission.ts
apps/api/src/infrastructure/operation-dispatcher.ts
apps/api/src/infrastructure/operation-audit.ts
apps/api/src/integrations/rent-tenant/adapter.ts
apps/api/src/integrations/rent-tenant/legacy.ts
apps/api/src/integrations/rent-tenant/contracts.ts
apps/api/src/integrations/rent-tenant/verified-admission.ts
apps/api/src/integrations/rent-tenant/local-admission.ts
apps/api/src/infrastructure/private-invocation-journal.ts
apps/api/src/infrastructure/non-retaining-journal.ts
apps/api/src/infrastructure/operation-retention.ts
apps/api/src/infrastructure/runtime-retention.ts
apps/api/src/infrastructure/privacy-preview.ts
apps/api/src/infrastructure/privacy-repository.ts
apps/api/src/bootstrap/runtime-retention.ts
apps/api/src/bootstrap/privacy.ts
```

**Shared contracts, SDK and Studio**

```text
packages/contracts/src/operations.ts
packages/contracts/src/control-plane.ts
packages/contracts/src/index.ts
packages/api-client/src/control.ts
web/components/operation-tests.tsx
web/components/dashboard.tsx
```

**Packaging, tests and documentation**

```text
Dockerfile.typescript
package.json
scripts/verify-rent-tenant.ts
scripts/local-rent-tenant.ts
scripts/accept-rent-tenant.ts
scripts/hybrid/package.ts
demos/rent-service.studio.json
demos/rent-service.tenant-http.json
demos/rent-service.md
tests/http/rent-tenant-adapter.test.ts
tests/http/rent-tenant-configuration.test.ts
tests/http/http-operations-config.test.ts
tests/http/http-request-proof.test.ts
tests/http/verified-operation-admission.test.ts
tests/http/integration-boundary.test.ts
tests/control/contract-native-rent-provider.ts
tests/control/rent-tenant-fixture.ts
tests/control/local.ts
tests/postgres/run.ts
tests/postgres/rent-tenant.test.ts
tests/postgres/rent-tenant-privacy.test.ts
tests/http/non-retaining-journal.test.ts
tests/postgres/rent-tenant-retention.test.ts
tests/postgres/configured-operations.test.ts
web/tests/operation-tests.test.tsx
web/e2e/rent-tenant.studio.spec.ts
docs/README.md
docs/integration-standard.md
docs/rent-tenant-integration.md
docs/runtime-journal-retention.md
docs/privacy-operations.md
```
