# Security, identity and tenant authorization model

> Historical pre-TypeScript control proposal. The Python baseline and proposed
> permission matrix below are not the current authorization inventory. Use the
> [TypeScript architecture](../../ARCHITECTURE.md), [Google identity guide](google-sso.md)
> and [accepted deployment](../deployment.md) for current implementation/live scope.
> Workspace verification is reused across apps/channels; provider onboarding is
> customer-owned as explained in the [environment guide](../environments-and-runtime-placement.md).

**Status: proposed architecture controls, not a completed security audit.**

Verified baseline: `ussd_app/api/admin.py:authorized, editor, publisher,
selected_application`, `ussd_app/infrastructure/identity.py:IdentityProvider`,
onboarding approvals and separate `ussd_app/operator_main.py`.
Current coarse admin/editor/viewer roles do not implement the matrix below.

## Isolation boundaries

Tenant/application/environment must scope configuration, capability/provider
registry, channel binding, releases, conversation/inbox, typed business payloads,
invocations, jobs, secret resolution, usage, support cases and retention.
Derive context from verified membership/binding and recheck database ownership.
Never accept tenant headers as authority or trust channel provider identity as a
business principal.

Preserve operator authorization, approved binding-address uniqueness, useful
replay safety and customer verification; default-customer exceptions are not
target invariants. Internal workers carry/recheck trusted
scope; shared database/worker operation does not imply cross-tenant grants.
Database constraints and repository tests must cover jobs as well as HTTP APIs.

## Proposed fine-grained permissions

Roles are permission bundles, not replacements for operation/resource policy.
Every grant is tenant/application/environment-scoped unless explicitly operator.
No role has implicit access to secret values or unrelated customer records.

| Permission                          | Viewer | Author | Integrator      | Service operator | Tenant security admin               | Publisher                         | Platform operator                          |
| ----------------------------------- | ------ | ------ | --------------- | ---------------- | ----------------------------------- | --------------------------------- | ------------------------------------------ |
| `experience.read`                   | Yes    | Yes    | Yes             | Optional         | Yes                                 | Yes                               | No ambient tenant access                   |
| `experience.draft.write`            | No     | Yes    | Optional        | No               | Optional                            | Optional                          | No                                         |
| `capability.integration.configure`  | No     | No     | Yes             | No               | Approval only                       | No                                | Platform egress approval only              |
| `integration.test.development`      | No     | No     | Yes, confirmed  | No               | Optional                            | No                                | Audited delegated support only             |
| `operation.policy.manage`           | No     | No     | Approved config | Scoped grant     | Delegate only                       | No                                | No                                         |
| `invocation.support.read/reconcile` | No     | No     | No              | Scoped, audited  | Delegate only                       | No                                | Case-bound temporary grant                 |
| `membership.role.manage`            | No     | No     | No              | No               | Yes, cannot self-escalate           | No                                | Onboarding/admin scope                     |
| `channel.binding.manage`            | No     | No     | Yes, approved   | No               | Ownership approval                  | No                                | Platform account-policy approval           |
| `release.review/approve`            | No     | No     | No              | No               | Optional independent reviewer       | Yes, not own change               | No automatic business publication          |
| `release.production.activate`       | No     | No     | No              | No               | No by default                       | Separate grant + reviewed release | Deployment approver only by explicit grant |
| `retention.configure/legalhold`     | No     | No     | No              | No               | Policy bounds / separate hold grant | No                                | Legal/case authorization required          |
| `usage.read`                        | Scoped | Scoped | Scoped          | Scoped           | Yes                                 | Scoped                            | Platform aggregate/support scope           |

Operator onboarding reviewer, deployment approver, platform security and billing
operator are distinct bundles. Tenant administrator cannot grant platform
permissions. Publisher approval and deployment approval are distinct; an
author's own production release requires an independent checker. Small-team
exceptions need explicit documented approval and cannot bypass audit.

Existing users keep current behavior until a specifically approved role
migration. Test membership revoke/role change/cache invalidation and historical
AI wallet actor continuity.

## Capability risk and step-up

| Class                     | Generic examples                                                       | Required policy                                                                                                             |
| ------------------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| R0 public                 | Public status/catalog lookup with no sensitive customer leakage.       | Anonymous permitted by tenant policy; abuse/rate limits.                                                                    |
| R1 low-risk write         | Non-sensitive incident submission under a tenant-approved proof model. | Verified contact or business-approved constrained principal, confirmation, quota; channel address is not account ownership. |
| R2 customer-sensitive     | Retrieve/change private business records or sensitive operation.       | Business-issued account proof, resource ownership, fresh step-up, argument-bound confirmation and audit.                    |
| R3 privileged/high impact | Bulk changes, regulated operation, emergency override.                 | Strong MFA/short-lived delegated scope and independent authorization; not a default customer MVP flow.                      |

Step-up methods require business approval: external business login/delegated
token, validated one-time challenge or approved in-person/support proof. Shared
phones, SIM changes and forwarded links affect risk. OTP alone proves possession,
not all required business-account entitlements. Never collect passwords/PINs or
unnecessary sensitive identifiers in USSD/chat.

Authentication and confirmation bind tenant, principal, capability/version,
argument digest, conversation/revision, nonce and expiry. Changes invalidate
proof. Verify at execution/reconciliation/compensation, not just at graph entry.

## Verified linking and separate conversations

Default: each binding/channel conversation is independent. Linking requires
proof of both business identities/sessions, explicit consent, short expiry,
single-use challenge, audit and revocation. Phone/address match is insufficient.
Linking identity does not automatically copy history, state, authorization or
pending invocation work. Handoff is a separately authorized release/target-scoped
operation with replay protection. Protect shared-device logout and recovery.

## Credentials and privileged access

Reuse approved backend references initially; keep channel/provider aliases scoped
to tenant/environment. No credentials in browsers, releases, logs, previews or
AI. The GCP proposal selects scoped Secret Manager references; approve the actual
encrypted credential/resolution wiring before adding dynamic credentials.
No service is provisioned and no secret is resolved by the contract-only PR.

Separate provider access token, app signature secret and webhook verification
token. Least privilege, expiry monitoring, rotation/revocation, overlap only when
provider supports it, and audited key-ID usage are required. Verify signatures
against raw body, not reserialized JSON; support bounded rotation handling.
Offboarding cancels grants/jobs by explicit policy without deleting unknown
invocation evidence. Untrusted preview PRs cannot receive production secrets.

Privileged support access: approved case, scoped time-limited grant, step-up,
reason and immutable audit; no blanket operator customer-data access.
Proposed review cadence: monthly privileged grants and quarterly ordinary
memberships, plus immediate review on incident/offboarding. These are policy
recommendations, not completed reviews.

## Audit and security gates

Record stable actor/principal references, scope, permission/risk decision, release/
operation version, input digest, confirmation evidence, transition, outcome and
recovery action. Minimize/redact payloads; protected audit store/retention and
access history. Preserve older role-only records without fabricating attribution.

Future implementation gates: threat model; tenant/role bypass and replay tests;
dependency/secret/static scanning; targeted security review; signed-webhook tests;
session/CSRF/origin protection; generic resource authorization/replay tests; retention
verification and documented incident response. No exploitable findings or legal
certification are asserted by this planning document.

## Dependency advisory gate — 2026-11-10

GitHub advisory metadata re-fetched with `gh api` at **2026-11-11 01:39 UTC**
(2026-11-10 19:39 UTC−6) contained **36 open Dependabot alert records**
(6 critical, 12 high, 16 moderate,
2 low), including duplicate advisories across manifests/locks. These are not
36 verified exploitable findings; no exploit testing or alert dismissal occurred.
Local fixes were rechecked on source `9c1e544` plus the uncommitted remediation,
not inferred from GitHub's still-open alert state.

| Boundary | Alert records | Source remediation / remaining gate |
| --- | --- | --- |
| Shipped Node production | #1–10, #13–18, #20, #23–27 | Fastify **5.12.5** and AJV **8.20.0**, including Fastify's transitive AJV paths, replace affected versions in the canonical pnpm lock. |
| Development/build-only | #11–12, #19, #21–22, #28–30 | Vitest and `@vitest/mocker` **4.1.12**; tinypool removed from the canonical tree. Advisory fixes require the bounded Vitest 3→4 upgrade; its worker `execArgv` configuration was migrated without changing browser-storage behavior. |
| Development/build-only, blocked | #31 | Minimatch **10.2.6** remains through ESLint, `@eslint/config-array` and typescript-eslint. Advisory GHSA-g3hv-75wg-m249 fixes **11.0.1+**; published 10.x remains 10.2.6. Latest ESLint 10.14.0, config-array 0.23.5 and typescript-estree 8.72.2 all require `^10` ranges. No compatible fixed resolution, arbitrary override or suppression. Await supported upstream ranges or separately qualify a bounded parent upgrade. |
| Obsolete npm source, removed | #32–36 | Removed exactly `web/package-lock.json`. Canonical CI/image builds use root `pnpm-lock.yaml`; Python oracles never install frontend dependencies, and frozen deployment-wrapper tests simulate Docker. Only historical, already unqualified npm Docker/Compose recipes referenced this stale lock. Their unsupported rebuild boundary is explicit in the [retirement guide](../legacy-retirement.md); no deployment image, recipe or Python reference was deleted. |
| Frozen Python reference | No alerts in this snapshot | Requirements and oracles unchanged. Canonical production stages contain Node, not Python; CI installs Python only for differential/reference coverage. Absence of alerts does not establish safety. |

The canonical API image uses `pnpm deploy --prod`; frontends copy Next standalone
output. Production dependency-tree inspection excludes Vitest, mocker, tinypool
and minimatch. Development/CI risks still count. Deployment images and legacy
reference recipes were not changed or rebuilt.

Minimatch source review at **19:10 UTC** found ESLint/config-array matchers passing
`{ dot: true }`, and typescript-estree's optional `allowDefaultProject` matcher
doing the same. Installed minimatch defaults `optimizationLevel` to **1**; the
advisory's amplification path is enabled at **≥2**. No inspected callsite enables
it, and repository lint patterns come from checked-in scripts/configuration, not
tenant-authored Runtime input. This bounds observed exposure, not a declaration
of non-exploitability or a substitute for patching. Preserve isolated,
time-bounded CI (currently 30 minutes, `contents: read`, no production credentials);
do not accept tenant-supplied glob patterns or enable aggressive optimization in
lint tooling. Recheck upstream patch ranges before dependency updates.

Locally, **35 alert records are addressed; 1 remains** (#31). GitHub still
reports the original 36 until reviewed changes are pushed and re-scanned;
no live remediation is claimed. Full per-alert metadata, registry constraints
and installed/production trees are retained in the session's
`files/dependency-triage/` artifacts, not in application configuration.

Fresh validation at **2026-11-11 01:40 UTC**: package/API build, 34
HTTP/auth/reference/deployment-boundary tests, 64 frontend unit tests and targeted
ESLint passed. The earlier frontend typecheck also passed. No further dependency
install or manifest change was required for this recheck. Before release, run
canonical `pnpm verify`, full Studio unit tests, both frontend builds/typechecks
and existing CI parity/browser jobs. The enterprise-access/security umbrella
remains open: fine-grained RBAC, service identities and credential rotation
are separate unfinished gates.
