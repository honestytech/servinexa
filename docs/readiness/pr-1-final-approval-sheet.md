# Servinexa PR #1: final approval sheet

**Updated 2026-11-08. The user accepted these initial boundaries/limits and scoped
ADR 0001/0002/0005 decisions, then explicitly authorized the four-file foundation.**
The declarations/tests are implemented. GitHub/PR/Actions/external-review gates
were removed for solo development. No later runtime milestone or actual deployment
is authorized.

## 1. ADR approval scope

Exact existing titles; all three records currently remain **Proposed**.

| ADR / title | Decision for approval | Consequences / conflicts |
|---|---|---|
| [0001: Evolve a modular monolith](../architecture/adr/0001-modular-monolith.md) | One monorepo/backend codebase; domain/application/infrastructure boundaries; generic capabilities; no required vertical or Network module. Retain distinct customer/operator grants. | Pure domain contracts must not import infrastructure. GCP deployment roles are not microservices per product area; no deployment changes in PR #1. No remaining first-PR architecture conflict. |
| [0002: Explicit canonical experience schema](../architecture/adr/0002-canonical-experience-schema.md) | Canonical JSON, schema version `"1.0"` distinct from draft/release/build identity; approve the internal four-node subset below. | Breaking development cutover is allowed later; no legacy reader/facade. Full MVP has nine node kinds, so this partial contract must not be advertised as executable/publication-ready 1.0. YAML, UI, migration and execution are excluded. |
| [0005: Versioned business capability registry](../architecture/adr/0005-capability-registry.md) | Versioned bounded input/output contracts with HTTP or generic-operation binding and explicit policy declarations. | Names/business types are configuration. No registry persistence, dispatch or authorization execution. Actual assurance, receiver idempotency and reconciliation remain later execution gates. Approve the schema/binding/policy vocabulary below. |

The contract questions are resolved here as **accepted foundation choices**.
This approval does not authorize
runtime, providers, infrastructure or later contracts.

## 2. Approved internal v1 contract boundary

### Experience

Required: `schema_version`, `id`, `name`, `entry`, `default_locale`, `messages`,
`nodes`. Optional: `variables:{}`, `capability_refs:{}`,
`navigation:{"history_return":false}`. Reject unknown fields. `presentation`,
history-return enablement and multilingual message structures are outside this
initial subset; locale metadata alone does not implement localization.

| Node discriminator | Allowed content / validation |
|---|---|
| `menu` | Message reference; ordered choices with `id`, literal `label`, `enabled` (default true), `target`. Enabled choices need a valid target; disabled choices have no executable target. |
| `collect` | Message, declared `variable`, `next`; optional `validation` overrides using typed length/minimum/maximum bounds, which may narrow but not widen the variable contract. |
| `decision` | Ordered cases `{variable, operator:"equals", value, target}` and required `default`; values match the declared variable type. |
| `end` | Message reference only; no completion-effect hook. |

Validate entry/message/variable/choice/node references, unique choice IDs,
reachability and a path to an end. Preserve choice/case ordering. Permit
intentional cycles with an exit; do not require every graph to be a DAG or
pretend to enforce runtime transition budgets.

Variables: strict `string`, `integer`, `number`, `boolean`; optional typed
default/enum; explicit `sensitivity` (`public`, `internal`, `sensitive`) and
`persistence:"conversation"`. Strings use `min_length`/`max_length`, numbers
`minimum`/`maximum`; values must be bounded and finite. No implicit coercion,
null default, author regex, nested objects or arrays in this initial subset.

Capability aliases select exact `{id, version}`; `version` maps to the target
capability's `contract_version`. References are declarations, not registry
lookups or execution permission.

### Capability

Required: `id`, `contract_version`, `inputs`, `outputs`, `execution`, `policy`;
optional bounded `description`. No credentials, hosts or client-asserted tenant/
environment/principal fields.

* `inputs`/`outputs`: flat object schemas with scalar properties, explicit
  `required` and `additionalProperties:false`. Use the JSON Schema 2020-12
  vocabulary subset `type`, `properties`, `required`, `additionalProperties`,
  `enum`, `minLength`, `maxLength`, `minimum`, `maximum`; optional `$schema`
  must be exactly `https://json-schema.org/draft/2020-12/schema`.
  This is a bounded compatible subset, not arbitrary JSON Schema support.
* HTTP binding: existing spelling `kind:"http"`, `integration_revision`,
  `method` (GET/POST/PUT/PATCH/DELETE/HEAD/OPTIONS), `path`. Path must start with
  one `/`, be relative to the referenced integration and contain no host,
  traversal segment or secret template. No request is constructed or sent.
* Generic binding: approved exact spelling `kind:"generic_operation"`,
  `operation_id`, `operation_version`. These are bounded references, not
  plugin imports or proof of trusted allowlist membership.
* Policy: required `effect:"read"|"write"`, `risk:"R0"|"R1"|"R2"|"R3"`,
  `confirmation_required:boolean`; no permissive policy defaults. R0 must
  be read-only; every write and every R1-R3 declaration requires confirmation.
  Reads may use POST: HTTP method alone does not determine business effect.

### Approved resource/version limits

Both documents: <=256 KiB canonical serialized JSON. Experience: <=128 nodes,
64 variables, 64 capability aliases, 256 messages; <=32 choices/cases per node.
Capability: <=32 properties per input/output object, <=64 enum entries.
Text/scalar strings <=4096 characters; names/choice labels <=120, description
<=500, locale metadata <=32 and HTTP path <=2048. String maxima and finite
numeric minimum/maximum must be declared; all constraints must be consistent.

IDs/aliases/property names: ASCII letter or digit followed by letters/digits/
`_ . -`, <=64 characters. Capability/operation versions use two nonnegative
integer components (e.g. `"1.0"`, no leading zeroes), <=16 characters; no
unversioned `latest`. Experience parser accepts only `schema_version:"1.0"`.
These are approved foundation-resource limits, **not carrier or business limits**.

## 3. Contract-layer security constraints

Reject unknown/unsupported nodes, schema keywords, `$ref`, combinators, arrays/
nested object schemas, executable expressions, uploaded handlers, credential
fields and invalid policy combinations. Validate fixed resource/type/reference
bounds and safe binding shape without fetching secrets, schemas or integrations.
No API, FastAPI, HTTPX, SQLAlchemy store, cloud or AI dependency in these modules;
experience may depend one-way on capability declarations.

**Static validation is not authorization:** tenant isolation, principal assurance,
confirmation proof, trusted operation allowlists, approved egress, retries,
idempotency and actual outcomes are enforced by later authorized orchestration,
not by accepting policy flags. Secret scanning/review is still required; models
cannot prove arbitrary human-authored text contains no sensitive information.

## 4. Exact allowed implementation files

| New file | Expected change |
|---|---|
| `ussd_app/domain/experience.py` | Existing Pydantic conventions; internal v1 metadata/variables/references, four discriminated nodes, bounded structural/type/graph validation and semantic serialization. |
| `ussd_app/domain/capabilities.py` | Version/reference, bounded schema, HTTP/generic binding and policy declaration models/validation; no dispatcher or I/O. |
| `tests/test_experience_contracts.py` | Synthetic positive/round-trip and negative graph/type/reference/bound/unsupported-node cases. |
| `tests/test_capability_contracts.py` | Synthetic schema/binding/version/policy/limit cases and validation-without-effects evidence. |

**No existing source/config edits, new dependencies, runtime, channel adapters,
API wiring, infrastructure, migrations or unrelated refactoring.** No package
initializer change, legacy facade or public schema exposure. All four files
now exist. Any extra contract implementation file requires a scope amendment.
The separate deployment wrapper/docs have their own explicit authorization.

## 5. Automated tests and acceptance

Experience: valid four-node graph and exited cycle; ordered semantic round-trip;
dangling/duplicate references; invalid defaults/predicates/overrides; boundary and
over-limit cases; no-terminal graph; unsupported versions/advanced nodes.
Capability: valid HTTP and generic declarations; typed bounded scalar schemas;
invalid version/path/schema/policy; widening/unknown fields, nonfinite values,
wrong scalar types, remote references and executable configuration rejected.
Imports/validation must cause no application startup, persistence or provider I/O.

After separate authorization and implementation:

```bash
.venv/bin/python -m pytest -q tests/test_experience_contracts.py tests/test_capability_contracts.py
.venv/bin/ruff check ussd_app/domain/experience.py ussd_app/domain/capabilities.py tests/test_experience_contracts.py tests/test_capability_contracts.py
.venv/bin/ruff format --check ussd_app/domain/experience.py ussd_app/domain/capabilities.py tests/test_experience_contracts.py tests/test_capability_contracts.py
```

Acceptance: exact four-file diff; approved subset implemented without silent
field dropping/coercion or vertical-specific types/branches; focused tests and
relevant local checks green and AI-assisted inspection, underlying issues fixed
before resolving any optional PR threads. Full-runtime proof is not a foundation
acceptance criterion. The 193 focused contract tests and Ruff checks pass.

## 6. Git, CI and reviews: verified versus proposed

| Control | Evidence / required resolution |
|---|---|
| Git repository / remote / branch | Directory is not a Git worktree; none initialized. GitHub, feature branches and PRs are not development prerequisites; local commits only where Git exists. |
| Branch protection | Not required for this solo-development milestone; none configured. |
| CI | `.github/workflows/ci.yml` exists: push/PR; `backend` Ruff/format/pytest, Python 3.12 and PostgreSQL 16; `frontend` customer typecheck/Vitest/Playwright accessibility/build, Node 22. New backend tests are auto-discovered. Remote required-check settings/runs are not verified. |
| Review | Local automated checks and AI-assisted inspection; no external reviewer or PR required. No remote review is claimed. Operator/onboarding CI expansion remains later S23. |

## 7. Blocking issues and approval outcome

**GO for the four-file contract foundation:** decisions and implementation
permission are recorded, GitHub gates are removed, and local contract tests/lint
pass. No broad architectural redesign was needed.

This is **foundation approval only**. Live
business assurance, provider accounts, WhatsApp/Web Chat, full runtime schema,
data cutover, GCP deployment and enterprise gates remain entirely outside this
approval. This sheet neither initializes Git nor authorizes later milestones.
