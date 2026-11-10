# TypeScript migration: Phase 1

This guide records the Phase 1 scope and results. The separately authorized
[Phase 2 implementation](typescript-phase-2.md) now adds durable PostgreSQL
execution, trusted development authorization, confirmation and recovery.
Statements below about unported application services describe the Phase 1
snapshot, not the current Phase 2 status.

## Scope and status

The accepted target is strict TypeScript, Node.js LTS, pnpm, Fastify and a
modular monolith. This milestone adds canonical contracts, a pure Runtime,
a health-only API factory and Python equivalence testing. It does **not**
replace the Python application, expose business execution endpoints or port
durable execution, authorization services, REST/HTTP connectors or platform APIs.
No application database, migration, Dockerfile, deployment script or GCP resource
was changed.

Fastify is the composition boundary, not a dependency of the domain packages.
The existing Next.js, React, Fluent UI v2 and React Flow applications stay in
their current directories. PostgreSQL and the existing Compose/GCP deployment
approach remain the later cutover target.

## Workspace and dependency rules

```text
apps/api/                    Fastify health-only factory and test
packages/contracts/          TypeBox models, static JSON Schemas, semantic validators
                             lossless JSON, canonical hashing, invocation proofs
packages/runtime/            five-node pure transition engine and redacted summaries
web/                         existing Studio/customer application
admin-web/                   existing operator application
tests/equivalence/           unchanged-Python oracle, TypeScript harness and corpus
scripts/demo-typescript-runtime.ts
ussd_app/                    unchanged Python reference/application
```

There are five application/library workspaces plus the private root package.
Do not create packages for empty future layers. Studio and Connect application
services will be internal modules of `apps/api` when separately authorized.
Network remains outside the MVP.

### File inventory

Created:

* Root: `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `.node-version`,
  `tsconfig.base.json`, `tsconfig.json`, `vitest.config.ts`, `eslint.config.js`.
* `apps/api`: `package.json`, `tsconfig.json`, `src/app.ts`, `src/app.test.ts`.
* `packages/contracts`: `package.json`, `tsconfig.json`, `tsconfig.build.json`,
  `src/index.ts`, `src/models.ts`, `src/validation.ts`, `src/json.ts`,
  `src/invocations.ts`.
* `packages/runtime`: `package.json`, `tsconfig.json`, `tsconfig.build.json`,
  `src/index.ts`.
* `tests/equivalence`: `reference.py`, `harness.ts`, `equivalence.test.ts`.
* `scripts/demo-typescript-runtime.ts` and this guide.

Modified: `.gitignore`, `README.md`, `docs/README.md`,
`.github/copilot-instructions.md`, `web/vitest.config.ts`,
`web/tests/dashboard.test.tsx`, `web/scripts/start.mjs`.
Generated dependency/build artifacts are ignored, not source deliverables.

Allowed dependencies:

* Runtime imports contracts and its own implementation only.
* Contracts import their own implementation, TypeBox, Ajv and deterministic
  hashing primitives only. They never import Runtime, applications or providers.
* API composes application services and infrastructure; domain packages never
  import API.
* Frontends must use public contracts/API boundaries for future features.
  Their existing `admin-web -> web` shared UI/helper imports are retained for
  this milestone, with a single React version through workspace overrides.
  No additional shared frontend package is necessary to consume the pure port.
  Extract that legacy seam when the relevant frontend feature is migrated,
  together with its build-context changes, rather than duplicating or moving
  functioning portals now.

ESLint enforces the new domain-package import allowlists and forbids Runtime
network, clock, randomness, timer and host-environment primitives. Package
exports expose source only under the explicit `development` condition used
by TypeScript/Vitest; normal Node consumers load emitted `dist` JavaScript and
declarations. Build packages before consuming them from ordinary Node.

## Local toolchain and commands

Use Node **26.13.0 LTS** (`.node-version`) and pnpm **11.21.0**
(`packageManager`). The root engine range is `>=26 <27`.
The root `pnpm-lock.yaml` is authoritative for workspace development;
existing frontend npm lockfiles and Docker recipes remain unchanged.
Only esbuild's dependency build script is explicitly allowed.

The equivalence oracle needs the existing `.venv/bin/python` with the project's
Python requirements installed. Python is a development reference, not a
dependency imported by the TypeScript libraries.

```sh
pnpm install --frozen-lockfile
pnpm verify
pnpm build
pnpm build:frontends
pnpm --filter ussd-menu-studio --filter signal-studio-operator -r typecheck
pnpm --filter ussd-menu-studio test
pnpm --filter ussd-menu-studio smoke
.venv/bin/python -m pytest -q \
  tests/test_capability_contracts.py tests/test_experience_contracts.py \
  tests/test_runtime.py tests/test_generic_actions.py
.venv/bin/ruff check tests/equivalence/reference.py
```

Vitest remains on the existing frontend-compatible 3.2.4 version. The frontend
test worker disables Node's host Web Storage so jsdom supplies browser storage.
The dashboard safeguard allows only the existing `en`/`fr` language preference,
not credential persistence. Application authentication behavior is unchanged.
The customer startup helper supports both original flat standalone builds and
pnpm's nested `web/server.js` output, copying assets beside the actual server.

`apps/api` exports `createApp()` and `/health`; it does not start a listener.
There are no capability execution routes. This shell is not a replacement for
the existing FastAPI application.

## Canonical contract and numeric decisions

Schema versions **1.0 and 1.1 are unchanged**. No intentional breaking wire
change is introduced, so no numerical contract-change approval is outstanding.
The reference is Python's normalized, sorted, compact UTF-8 JSON, **not RFC 8785**.

| Concern | Python reference | TypeScript representation |
|---|---|---|
| Integer tokens | Exact Python integers | Safe native integers or `bigint` |
| Decimal/exponent tokens, including `1.0` | IEEE-754 floats distinct from integers | Immutable `PythonFloat` |
| Large native JS integer numbers | Cannot recover already-rounded input | Reject; require `bigint` or explicit `PythonFloat` |
| Float negative zero | `-0.0` | Preserved by `PythonFloat(-0)` and the lossless parser |
| Integer digit guard | Default CPython limit of 4,300 decimal digits | Same parsing/serialization bound |
| Nonfinite numbers | Forbidden | Forbidden, including overflow during parsing |
| String length | Unicode code points | Ajv structural checks and explicit code-point validation |
| Key ordering | Unicode code-point order | Explicit code-point sorting, not UTF-16 sorting |
| Explicit null/defaults | Null must be omitted; defaults normalized | Same explicit semantic normalization |

Use `parseJson()` for canonical JSON and `canonicalJson()` for serialization.
For example, `parseJson('{"value":1.0}')` retains the float category;
`canonicalJson(9007199254740993n)` retains the exact integer.
Native integral `number` arguments mean integers: use `new PythonFloat(1)`
when float identity matters. `JSON.stringify(PythonFloat)` intentionally throws;
native `JSON.parse`/`JSON.stringify` are not valid substitutes for canonical
workflow/state transport.

Canonical documents are limited to 256 KiB after normalization, exactly as in
Python. Valid transport whitespace does not consume that canonical budget.
Raw HTTP body limits belong at the future transport boundary, not in the pure
document codec. The parser rejects duplicate keys,
malformed JSON and nonfinite numbers; model validators reject malformed Unicode,
cycles, non-JSON values and unknown fields. A depth guard exceeds all supported
canonical nesting. Intermediate checkpoint copies are not serialized through
the document-size guard, so a rejected oversized transition preserves the
previous checkpoint and the Python error category.

TypeBox supplies application-owned structural JSON Schemas. Ajv compiles only
a fixed registry at module initialization, without coercion, defaults or field
removal. Tenant scalar schemas are interpreted as the existing bounded subset;
they are **never** passed to a compiler. Structural schemas alone do not express
all graph, policy, numeric-category or mapping constraints: use `parseExperience`,
`parseCapability` and the other exported semantic parsers.

## Runtime and invocation equivalence

The port preserves menu, collect, ordered decision, end and action behavior;
definition snapshots/fingerprints; initialization/restoration; typed interactions
and errors; checkpoint rollback; total/automatic budgets; exact capability
resolution; input/output assignability; pending confirmation/invocation;
signed result validation; terminal receipt deduplication/conflicts; stale-result
rejection and sticky unknown outcomes.

Invocation IDs include caller-owned execution identity, definition, node,
transition ordinal, capability digest and input digest. The Runtime performs
zero external execution attempts. Requests retain `max_attempts: 1`; no automatic
retry is introduced.

`reference.py` executes the unchanged Python implementation from stdin cases.
The TypeScript harness executes the same cases and compares complete normalized
contract JSON, traces, errors, states, requests/results, fingerprints and proofs.
Resume steps round-trip checkpoint JSON in each language, including pending
confirmation, pending execution, unknown outcomes and committed result receipts.
Every emitted TypeScript trace outcome also passes its canonical outcome parser.
The corpus reuses all four existing workflow fixtures, covers both schema
versions and rejected inputs, and checks 20,000 deterministic IEEE-754 bit
patterns plus fixed edge cases against Python serialization.

This is executable equivalence evidence, not a proof over every possible input
or every floating-point bit pattern. Preserve these vectors and expand them
whenever a new edge case is found. Keep CPython's integer guard and toolchain
settings consistent with the documented reference.

## Executable mock workflows

These reuse existing JSON fixtures and the same Runtime/invocation interface.
The CLI signs configured fixture responses outside Runtime. It logs redacted
state/request summaries and displays the authored completion data.

```sh
pnpm demo:runtime demos/status-inquiry.mock.json \
  '[{"type":"value","value":"synthetic"}]'

pnpm demo:runtime demos/service-request.mock.json \
  '[{"type":"value","value":"synthetic"},{"type":"value","value":"Synthetic description"},{"type":"confirmation","confirmed":true}]'
```

The first displays `available`. The second pauses for confirmation, then displays
`mock-reference-001`. No HTTP server, database or provider is contacted.
The hardcoded signing key and execution ID are synthetic demonstration fixtures,
not usable production credentials or conversation identifiers.

## Limitations and remaining phases

Local verification passed: frozen workspace installation; strict checks and
ESLint; 195 new tests (189 shared Python/TypeScript cases, five focused checks
including numeric sampling, and one health-shell test);
305 unchanged Python contract/Runtime/action tests; 106 existing
frontend tests; Ruff check/format for the Python oracle; emitted package/API
builds and ordinary Node imports; both optimized Next.js builds; both mock
workflows; and the customer standalone login plus 12 CSS/JS assets over an
owned ephemeral loopback port.

HMAC proof establishes fixture-result integrity/correlation, **not customer
authentication or business authorization**. Confirmation is the pure Runtime's
declared boolean, not the durable actor-bound, expiring, single-use evidence
implemented by the unchanged Python trusted service.

State is caller-owned and may contain collected sensitive business data.
Redaction helpers are for logging, not resumable checkpoints or encryption.
Never inject secrets/credentials into variables. There is no TypeScript tenant
authorization, durable journal, locking, outbox, reconciliation worker, connector
transport or exactly-once guarantee in this milestone.

The API shell cannot yet safely parse canonical numeric payloads through
Fastify's default JSON parser. Enforce a raw body limit and register a lossless parser before
exposing canonical APIs in a later phase. Do not connect portals or channels to
this shell as if platform API parity existed.

Future work requires separate authorization:

1. **Phase 2: durable execution and trusted authorization.** Port the existing
   journal, transactional dispatch intent, tenant ownership/grants, confirmation,
   receipts and recovery into internal API modules with PostgreSQL/Drizzle.
   Preserve existing schema semantics and prove locking, rollback and concurrency
   against disposable PostgreSQL, not SQLite alone. This is the recommended next
   milestone.
2. **Phase 3: secure connectors.** Port and reuse REST request/auth/mapping
   functionality and the trusted HTTP execution fence, scoped secrets, fixed-IP
   egress, bounded I/O and unknown-outcome semantics. Keep live providers disabled.
3. **Phase 4: platform API/frontend cutover.** Migrate bounded vertical slices of
   existing Studio/Connect APIs, reuse portals, and extract shared frontend code
   where needed. Keep Python only as the reference during the shortest practical
   parity window; do not remove it before feature/security equivalence.
4. **Separately approved deployment cutover.** Adapt existing Docker/Compose
   packaging to pnpm/Node and verify standalone paths. Preserve PostgreSQL and
   the cost-efficient GCP approach. Existing npm/Node 22 Dockerfiles have not been
   adapted or certified for this workspace; do not point production deployment
   at the health-only shell. No live migrations or cloud changes are authorized.
