# ADR 0007: Explicit tenancy and distinct identity domains

**Status: Proposed. Date: 2026-11-07.**

## Context and evidence

`authorized`/`selected_application` verify customer ownership and RBAC.
`customer_members` uses globally unique email/identity. `UssdApplication` requires
a numeric shortcode. `MOBILE_NUMBER` binds legacy sessions but there is no
business-account principal or proof-based cross-channel linking.

## Proposed decision

Refactor customer ownership into explicit tenant ownership and verification policy.
Existing IDs/default-customer exceptions are not required compatibility.
Separate business applications from approved channel bindings. Carry tenant,
application and environment through API context, state, jobs, secret resolution
and analytics with repository/database invariants.

Fine-grained grants apply to generic resources/operations and capability risk
policies, not built-in booking roles. Operators do not inherit business access.

Separate portal identity, channel participant and business principal. Require
business authorization/assurance for sensitive capability calls; do not merge
customers by phone. Add member lifecycle; normalize multi-membership identity
only when required, preserving invitation and AI-wallet attribution.

## Alternatives

Trusting payload tenant IDs or channel IDs is insufficient. Collapsing operator/
customer permissions breaks existing boundaries. Physical database isolation is
an optional future requirement, not the default for the current MVP.

## Consequences and acceptance

All new async paths need scope checks, not just control APIs. Environment and
business-authentication policy add product decisions. Accept after reviewing
binding ownership, role lifecycle, assurance, revocation and
[domain invariants](../domain-model.md); remove grandfathered approval fallback
and separately document an explicit development seed policy.

## GCP cost-optimized amendment (2026-11-08; Proposed)

Cloud Run IAM is service-level: expose provider/control routes under application
authorization, but put task callbacks in a private role-scoped deployment with
Cloud Tasks OIDC invoker identity. Resolve scope from authorized SQL work/binding
records, not mutable task-body tenant IDs. Recheck revocation/effect permissions.

Use least-privilege workload identity, scoped Secret Manager references and
private objects; retain customer/operator identity boundaries. Existing OIDC
and role controls are reused; no self-hosted Keycloak merely for license savings.
Tenant limits/admission/usage isolation must survive concurrency and retries.
