# TypeScript migration: Phase 3

## Result and scope

The secure non-production HTTP capability foundation is ported into the existing
TypeScript modular monolith. It reuses the canonical contracts, pure Runtime,
trusted authorization and PostgreSQL journal. Python remains unchanged and
continues serving the existing applications.

No real provider, production secret, live database, deployment script, GCP
resource or channel adapter was activated or changed. Fastify remains health-only.
No schema migration or competing connector/journal table was introduced.

## Actual file inventory

Created:

| Path | Responsibility |
| --- | --- |
| `apps/api/src/application/connectors.ts` | Shared REST configuration, authentication references, template substitution, request encoding and scalar JSON pointers |
| `apps/api/src/infrastructure/http-egress.ts` | Default-deny origin/address policy, literal socket connections, peer/TLS verification and bounded streaming |
| `apps/api/src/infrastructure/http-capabilities.ts` | Provider-neutral scoped secrets, approved integration fingerprints, claim-bound HTTP execution and signed outcomes |
| `tests/http/fixtures.ts` | Owned loopback HTTP/HTTPS servers, synthetic credentials and temporary certificates |
| `tests/http/reference.py` | Thin oracle invoking unchanged Python REST and HTTP services |
| `tests/http/connectors.test.ts` | REST/egress equivalence and focused transport/credential negative tests |
| `tests/postgres/http-support.ts` | HTTP capability fixtures using the existing disposable schema helpers |
| `tests/postgres/http.test.ts` | PostgreSQL-backed HTTP equivalence, fencing, authorization, rollback and recovery tests |
| `docs/architecture/typescript-phase-3.md` | This report |

Modified:

* `apps/api/src/application/execution.ts`: injected HTTP executor port,
  verified claim-to-tenant lookup and atomic HTTP result/fallback orchestration.
* `tests/postgres/worker.ts`: guarded HTTP mode for independent-process fencing.
* `tests/postgres/support.ts`: narrow the shared start helper's required fields.
* `tests/postgres/run.ts`: also run unchanged Python HTTP and REST action suites.
* `package.json`, `tsconfig.json`, `vitest.config.ts`: include HTTP tests and build
  emitted modules before tests needing real Node subprocess consumers.
* `README.md`, `docs/README.md`, `docs/architecture/typescript-phase-2.md` and
  `.github/copilot-instructions.md`: current scope and report links.

No new dependency was required. The pnpm lockfile, Drizzle declarations,
Alembic history, contracts package, pure Runtime and frontend source remain
unchanged. Generated build outputs are not source deliverables.

## Python-to-TypeScript behavior mapping

| Actual Python reference | TypeScript counterpart and preserved behavior |
| --- | --- |
| `application/connectors.py::ConnectorClient.request_headers` | `ConnectorClient.prepareRequest`: case-insensitive connector/action overrides, none/header/bearer/basic/API-key authentication, scoped references, basic username delimiter rejection, managed transport/idempotency headers and CRLF bounds |
| `substitute_text`, `substitute`, `prepare_request` | Text/secret placeholders, exact typed variable placeholders, escaped path values, repeated query/form values, action overrides, legacy GET query behavior, JSON/form/raw/multipart-text encoding |
| `ConnectorClient.pointer` | Scalar-only JSON pointers, escaped property names, finite/lossless numbers and canonical indexes for secure HTTP mappings; no inherited property traversal |
| `domain/menu.py::Connector` and parameter/header validators | Same connector fields/defaults/reference syntax, field/size limits and Python's ASCII-escaped parameter-configuration budget; no arbitrary expression evaluation |
| `http_capabilities.py::HttpIntegration` | Same tenant/capability/revision scope, approved connector/origin, input/output maps, explicit provider contracts, size limits and canonical fingerprint fields |
| `EnvironmentSecrets`, `ScopedConnectorClient` | `SecretProvider` and `EnvironmentSecrets`: operator-approved tenant/revision/reference-to-environment aliases, fresh resolution, bounded secret values and no raw credentials in definitions/state |
| `_validate_integration` | Exact capability digest and revision, matching path slots, mapped input/output contracts, safe method body restrictions, write confirmation, managed correlation/encoding headers and query-secret denial |
| `http_egress.py::EgressPolicy`, `PinnedBackend`, `PinnedStream` | Approved origin and globally routable IPv4 pins; literal connect without DNS/proxy lookup; checked peer, original-host TLS identity, certificate validation, cancellation and deadlines |
| `HttpCapabilityExecutor.for_claim/execute` | `forClaim/execute`: verified tenant/claim, immutable pinned configuration, preflight authorization, secret resolution, second authorization and durable one-use dispatch fencing |
| Response classification/`strict_json` | Explicit terminal success statuses, contracted definitive failures, 202 pending, conservative write unknown outcomes, strict duplicate/nonfinite JSON rejection, typed outputs and credential-echo rejection |
| `application/execution.py::execute_http` | `TrustedExecutionService.executeHttp`: claim first, atomic result persistence, forbidden failure before an uncommitted dispatch, unknown after a committed dispatch/result-commit failure, no unsafe redispatch |

There is one shared REST encoder, consumed by the secure executor, not a parallel
REST integration/orchestration system. Canonical HTTP execution intentionally uses
the same typed path/query/JSON subset as Python's `MappedRequest`; the shared
encoder also preserves the legacy body formats for future control-plane reuse.
The existing legacy REST test UI and application APIs still run on Python.
They were not exposed through new TypeScript endpoints.

## Transport and egress design

Node's core HTTP/TLS clients are used instead of ordinary `fetch()`. They provide
explicit socket creation and raw bounded response streaming without automatic
redirects, proxy configuration, decompression or retries. Each request uses a
new single-connection agent, which is destroyed afterward.

The agent connects directly to a fixed operator-approved literal address,
checks the actual peer address/port, and only then wraps the socket in TLS.
SNI and certificate identity use the original approved hostname, not the pin.
Certificate verification is explicitly required. A custom fixture CA is accepted
only for a literal loopback fixture policy; production trust customization is
not enabled.

Default egress allows HTTPS only, with an exact approved origin and up to eight
globally routable IPv4 pins. Internal/metadata/local names, private/link-local/
shared/multicast/reserved networks, translated addresses and global IPv6 are
denied. Loopback HTTP/HTTPS exceptions require an explicit fixture flag and a
matching literal loopback host/pin. Destination approval is checked again on the
prepared request. There is no second DNS resolution or automatic address fallback.

Headers are bounded to 8 KiB; configured request/response limits are 1-64 KiB.
Requests are measured before fencing. Responses use a hard parser header bound,
early Content-Length rejection and cumulative streamed-byte limits. Encoded
successful responses are rejected with `Accept-Encoding: identity`; no
decompression occurs, so a small gzip bomb cannot expand in memory. Status-only
outcomes close the response without buffering its body.

Timeout/cancellation cover secret preflight and the HTTP/TLS operation.
Cancellation before dispatch produces a definitive local failure. Once a
dispatch is fenced, ambiguous writes remain unknown, including disconnects,
timeouts, malformed/oversized/compressed responses and lost persistence.
Database transaction/lock waits are governed by the journal, not aborted by the
HTTP socket deadline; future public API request budgets need their own policy.

No request URL, body, raw response/header or provider exception is logged.
The executor returns symbolic signed errors; the service logs symbolic codes.
Active known Node HTTP debug/diagnostic channels fail closed before credential
resolution and dispatch. Host-level instrumentation still requires production
review; this is not universal protection against arbitrary process inspection.

## Trusted durable execution and secrets

The verified executor principal and stored claim determine tenant identity.
Invocation ownership, exact capability/grant/risk/resource scope and the pinned
request are validated before secrets are resolved. Customer authority,
confirmation expiration/consumption and lease validity are checked again before
the journal commits its dispatch fence and integration fingerprint.

Result contracts, correlation digests, signatures and claim ownership are
validated by the existing trusted service. State, result and duplicate receipts
commit atomically. Identical valid results are idempotently accepted; forged,
stale or cross-session results reject without partial commitment.

Pending provider acceptance remains claimed. Explicit lease recovery produces
unknown, not a new request. Authenticated late accounting and trusted
reconciliation retain Phase 2 semantics. Provider idempotency headers are
forwarded only with an explicit reviewed-contract declaration; even then the
local attempt bound remains one. No external exactly-once guarantee is claimed.

`SecretProvider.resolve` receives tenant, integration revision, reference and an
optional cancellation signal. Local environment aliases resolve afresh for
rotation; sensitive values are not included in the integration fingerprint,
workflow definition, serialized state, result or logs. Raw and authorization-
encoded credential echoes are rejected before accepting outputs.

Future GCP Secret Manager support must enforce approved aliases, tenant and
revision scope, least-privilege secret-version access by the service identity,
audited rotation and revocation. No production provider or secret access was
implemented or enabled.

## Security and equivalence evidence

| Requirement | Automated evidence |
| --- | --- |
| Authentication and encoding reuse | Frozen Python comparisons for five auth variants and legacy/none/JSON/form/raw bodies; multipart repeated fields, query API-key helper behavior, Unicode, booleans and lossless integers |
| HTTP methods and compatibility | Seven real HTTP method comparisons against the same owned server and separate Python/TypeScript PostgreSQL schemas; full views, signed receipts, fingerprints and normalized durable rows match |
| Unknown/pending/failure classification | Nine additional direct Python/TypeScript write comparisons: redirect, large, invalid, duplicate, compressed, error, echo, contracted failure and pending |
| Endpoint/private/metadata restrictions | Python egress-decision corpus, exact origin/method constraints, explicit documented IPv4 alias difference, private/tunneled address rejection and no fixture escape |
| DNS/peer protections | Actual fixture requests with DNS lookup forced to fail; literal public-address connect assertion with fake mismatched peer and socket closure |
| TLS | Valid fixture CA/IP identity succeeds; untrusted and wrong-IP certificates fail before any HTTP credentials reach the server |
| Bounded/decompression-safe responses | Content-Length and chunked oversize, oversized headers, real gzip bomb, malformed/nonfinite/duplicate JSON, media-type and canonical-index failures |
| Authorization/confirmation | Cross-tenant and unconfirmed write rejection, no secret resolution after revocation, confirmation expiring during resolution, missing credentials and preflight-size rejection |
| Durable concurrency | Four independent Node processes competing on one HTTP claim produce exactly one fixture request; additional independent database connections test one fence and one duplicate-result commitment |
| Recovery/rollback | In-flight cancellation/timeouts produce unknown; fresh service restoration rejects redispatch and accepts trusted fixture reconciliation; post-HTTP result-commit fault rolls back and persists unknown |
| Redaction | Header/body/short credential echoes, provider exceptions, debug/diagnostic fail-closed behavior, no secrets in serialized conversation/result/receipt data or symbolic logs |
| Existing guarantees | All 37 Phase 2 PostgreSQL tests and the existing schema 1.0/1.1 contracts/Runtime equivalence tests remain passing |

### Recorded validation

| Command/check | Result |
| --- | --- |
| `pnpm install --frozen-lockfile` | Passed; no dependency or lockfile update |
| `pnpm verify` | Strict TypeScript and ESLint passed; 221 tests passed: 195 existing contracts/Runtime/API and 26 REST/transport tests |
| `pnpm test:postgres` | 93 passed: 56 HTTP tests, including 16 direct HTTP Python comparisons, plus 37 durable regressions |
| Frozen Python suites run by the owned PostgreSQL runner | 163 passed, no skips: durable execution, invocation migration, HTTP capabilities and REST actions; eight existing Alembic deprecation warnings |
| Ruff check/format for the new oracle | Passed |
| Package/API builds and `pnpm build:frontends` | Passed; both existing Next.js applications still build |

Use the existing pinned Node/pnpm toolchain and Python virtualenv, with native
PostgreSQL tools and OpenSSL on PATH. `pnpm test` builds emitted modules first
for genuine subprocess execution. `pnpm test:postgres` refuses external URLs
and provisions its own loopback PostgreSQL cluster and guarded schemas. HTTP
fixtures also bind only loopback. Temporary sockets, timers, certificates/keys
and the named PostgreSQL directory are closed/removed after the completed run.

## Known intentional differences

* Transport is Node HTTP/TLS rather than HTTPX/HTTPCore, while preserving explicit
  pins, original-host verification, no redirects/retries/proxies/decompression
  and the tested outcome behavior.
* JSON request bodies use the existing lossless canonical encoder. Key ordering
  may differ from legacy insertion-order JSON; typed values, UTF-8, digests and
  signed results remain compatible.
* WHATWG URL normalization requires rejecting IPv4 aliases such as `127.1`,
  which Python's hostname parser accepts as a name. Non-ASCII host spellings,
  zero ports and some special-use IPv4 ranges are also conservatively rejected
  pending separate review. No broader endpoint permission is introduced.
* Node response-header framing limits and UTF-8/depth validation are stricter
  than Python's parsed-header/JSON-byte behavior. Unsafe or ambiguous writes
  still become unknown, not an automatic retry.
* Secrets may resolve asynchronously with a bounded preflight deadline and a
  per-request resolved snapshot. Typed DTOs reject malformed values rather than
  relying on Pydantic coercion.
* Mock/HTTP implementation selection uses trusted injected interfaces instead
  of Python exact-class checks. Registrations are private copied snapshots;
  changes require a new approved executor, not mutation of a live registry.
* Instead of scoped HTTPX DEBUG filtering, known active Node debug/diagnostic
  instrumentation fails closed. Approved redacting telemetry is later work.

These are documented representation, validation or implementation differences,
not accepted weakening of canonical contracts, authorization, tenant isolation,
dispatch safety or recovery.

## Remaining production gaps and recommended Phase 4

Production activation still requires real verified customer/executor/reconciler
identity, durable grant/revocation administration and reviewed actor-bound
confirmation UX. Development tokens and result keys are fixtures, not IAM.

Deployment-independent pins are not a substitute for reviewed GCP egress
controls. Firewall/proxy policy, private/metadata-service denial, controlled
pin updates, outbound quotas and host telemetry must be established separately.
Production Secret Manager/IAM/rotation, approved endpoint/method/configuration
publication and factual provider success/failure/idempotency/reconciliation
contracts remain gates. Business-state encryption, retention, audit and
heuristic credential/DLP limitations remain from Phase 2.

Recommended **Phase 4: port the remaining Studio/Connect control-plane
application APIs and integrate the existing Next.js applications** against the
TypeScript monolith, using Python tests as the reference. Reuse existing
configuration/publication models and reviewed identity boundaries; keep HTTP
activation disabled and test all tenant, role, mutation, testing and publication
paths locally. Obtain separate authorization before public Runtime endpoints,
operational database cutover, Python removal, production HTTP or deployment.
