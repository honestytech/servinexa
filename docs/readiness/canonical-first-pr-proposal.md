# Servinexa canonical-contract first PR and review package

**Updated 2026-11-08: the user approved and authorized this four-file foundation.
It is implemented as internal declarations/tests only, not executable experiences.**

The latest [PR #1 final approval sheet](pr-1-final-approval-sheet.md) records
exact internal-v1 fields, safe schema vocabulary, resource limits, static policy
rules. Those choices are accepted for the foundation. GitHub/PR/Actions and
external reviewers are optional; the solo developer uses local quality checks
and AI-assisted inspection, with local commits only where Git exists.

Supersedes the unused legacy-adapter proposals in
`first-pr-implementation-proposal.md` and `first-pr-review-package.md`.
The user confirms no production compatibility requirement. No facade, dual
runtime or legacy-schema support is justified for this first PR.

## Smallest useful scope

The approved implementation is a **partial
S06/S09 contract foundation**. It defines the initial canonical experience shape
and configurable typed capability reference/contracts with focused unit tests.
This is useful product architecture, not an unused old-executor abstraction.
Full registry, orchestration and all advanced node execution remain later work.

| Files | Proposed change |
|---|---|
| `ussd_app/domain/experience.py` (new) | Canonical 1.0 metadata, bounded typed values, stable choice/node references and initial `menu`, `collect`, `decision`, `end` definitions; strict validation/serialization. No legacy parser. |
| `ussd_app/domain/capabilities.py` (new) | Versioned bounded input/output schema and configurable external/generic execution binding/policy declarations; no business-specific operation names or actual I/O. |
| `tests/test_experience_contracts.py` (new) | Valid graph/round-trip, dangling reference, invalid type/limit and unsupported-version cases using synthetic data. |
| `tests/test_capability_contracts.py` (new) | Contract/binding/policy validation, typed result limits and invalid configuration cases; no provider calls. |
| Existing files | None expected in this first PR; evidence requiring another edit needs an approved scope amendment. |

These four files now exist and use current Pydantic and
existing test/lint conventions. Do not add a schema engine/package, a second
runtime, product-named directories or speculative plugin framework.
Canonical node variants for transform/confirm/action/subflow/wait must be reviewed
before extending this initial contract; initial types must not be published as a
complete MVP. Unknown unsupported nodes fail clearly, not disappear on import.

The first PR establishes schema/configuration declarations only. Declaring risk,
confirmation or secret-reference policy is **not** execution authorization;
runtime enforcement, safe resolution and publication approval remain required.
Minimal schema validation must reject unsafe/unsupported shapes rather than
pretend it supports arbitrary JSON Schema or arbitrary expressions.

## Compatibility and development data

Breaking internal APIs/models/schema are allowed in later explicitly approved
implementation. This first PR does not wire APIs, change `MenuConfig` consumers,
alter a database or replace local data; small contract isolation keeps review
tractable, not a commitment to maintain both models forever.
No migration or feature flag is needed for pure contract modules. The next
approved cutover replaces old consumers/tests together and removes obsolete
models. Decide selected offline import/export versus development reset before
that data-bearing PR; no default-customer compatibility resource is added.

## Test/review evidence after approval

```bash
.venv/bin/python -m pytest -q tests/test_experience_contracts.py tests/test_capability_contracts.py
.venv/bin/ruff check ussd_app/domain/experience.py ussd_app/domain/capabilities.py tests/test_experience_contracts.py tests/test_capability_contracts.py
.venv/bin/ruff format --check ussd_app/domain/experience.py ussd_app/domain/capabilities.py tests/test_experience_contracts.py tests/test_capability_contracts.py
```

Run relevant existing checks locally; the optional CI file checks backend plus customer
frontend. Operator/onboarding CI expansion remains S23, not hidden first-PR scope.
Focused contract tests and Ruff checks pass. Tests should
exercise meaningful invalid graphs/contracts, not trivial property accessors.

Review: one canonical source of truth; independent schema versus release revision;
no vertical-specific types/branches; bounded validation; synthetic fixtures;
no effect during validation; clear partial-node support; serialization preserves
meaning; no facade/legacy routing; exact allowed file diff; no source/deployment
wiring, credential or database changes. Use AI-assisted inspection; no external
reviewer or actual PR is required. If using a PR, fix underlying issues before
resolving threads.

## Approval record, blockers and definition of done

The user approved the schema subset/policy bounds, ADR 0001/0002/0005 foundation
and exact four files on 2026-11-08. Git/PR/reviewer gates are removed by the
solo-development instruction. The directory is not a Git worktree; no remote/branch/
PR or branch protection is configured by this plan. Do not initialize, rename or
move the repository to unblock planning.

Definition of done: persistent contract/test files, targeted
tests/lint green and AI-assisted inspection, no runtime/API/database/provider/deployment
effects, and documented next cutover scope. Rollback is an ordinary reviewed
revert of new contracts/tests, with no data rollback.
This partial PR does not complete S06/S09, prove orchestration or authorize pilot.

First-PR decisions: canonical node/type/keyword/bounds and version/reference
grammar; external/generic binding and policy declarations/owner. These foundation
choices and implementation permission are recorded. Development
import/reset, live assurance/provider and cloud decisions gate their later work,
not this isolated four-file PR. See [final scoped readiness](final-architecture-first-pr-review.md).
Technical proof, pilot and enterprise launch remain
separate [delivery gates](delivery-gates-and-estimates.md). Network remains future.
