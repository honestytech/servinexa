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

## Dependency advisory gate — current source

At pre-push qualification, `gh api` reported **three open Dependabot records**:
Fastify #37 and #38 (low, including duplicate lock records), and minimatch #31
(medium). These are advisory records, not three independently demonstrated
exploits. Qualified source patches all three targets: Fastify
**5.12.6** and minimatch **11.0.1**. The actual installed recursive graph contains
only those patched versions for these packages. GitHub closure still requires
observing a successful rescan after pushing the changes; live and retained
deployment images are not thereby patched.

| Boundary | Alert records | Source remediation / remaining gate |
| --- | --- | --- |
| Shipped Node production | Earlier #1–10, #13–18, #20, #23–27; current #37–38 | Fastify **5.12.6** and AJV **8.20.0**, including Fastify's transitive AJV paths, replace affected versions in the canonical pnpm lock. |
| Development/build-only | #11–12, #19, #21–22, #28–30 | Vitest and `@vitest/mocker` **4.1.12**; tinypool removed from the canonical tree. Advisory fixes require the bounded Vitest 3→4 upgrade; its worker `execArgv` configuration was migrated without changing browser-storage behavior. |
| Development/build-only, patched with a qualified override | #31 | A bounded pnpm override selects **11.0.1** for `minimatch@>=7.0.0 <11.0.1`, including ESLint/config-array/typescript-eslint paths. This deliberately crosses upstream major ranges; it is not an upstream semver-supported resolution. Canonical full lint, builds and regression suites qualify compatibility. Keep the override until supported upstream ranges permit removal; do not suppress the alert or restore the vulnerable graph. |
| Obsolete npm source, removed | #32–36 | Removed exactly `web/package-lock.json`. Canonical CI/image builds use root `pnpm-lock.yaml`; Python oracles never install frontend dependencies, and frozen deployment-wrapper tests simulate Docker. Only historical, already unqualified npm Docker/Compose recipes referenced this stale lock. Their unsupported rebuild boundary is explicit in the [retirement guide](../legacy-retirement.md); no deployment image, recipe or Python reference was deleted. |
| Frozen Python reference | No alerts in this snapshot | Requirements and oracles unchanged. Canonical production stages contain Node, not Python; CI installs Python only for differential/reference coverage. Absence of alerts does not establish safety. |

The canonical API image uses `pnpm deploy --prod`; frontends copy Next standalone
output. Production dependency-tree inspection excludes Vitest, mocker, tinypool
and minimatch. Development/CI risks still count. Deployment images and legacy
reference recipes were not changed or rebuilt.

Earlier exposure review of the unpatched minimatch paths was a mitigation
assessment, not a declaration of non-exploitability; the current graph replaces
them. Preserve isolated time-bounded CI, `contents: read` and no production
credentials. Never accept tenant-controlled lint glob patterns.

The current composed increment passes canonical `pnpm verify` (383 Vitest and
16 Runtime archive/recovery tests), Studio's 337 unit tests, Studio typecheck and
targeted changed-file lint. The broader ad hoc Studio lint scan also exposes
pre-existing errors outside the canonical lint target; it is not reported clean.
Full database/browser/release qualification remains separate from dependency
resolution. No exploit review, independent assurance, MFA enforcement, privileged
access review, legal certification or live remediation is claimed.
