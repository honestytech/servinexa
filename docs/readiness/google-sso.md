# Google SSO for the canonical Servinexa backend

**Google SSO foundation first deployed in `20261109T183623Z-google-sso`, following explicit application and
additive-authentication-schema approval. Real Google operator sign-in is
confirmed; customer and live logout/expiry acceptance remain pending.**
Both portals select Google; live desktop/mobile checks reached
the native server-transaction/PKCE handoff without authenticating a user.
Only the three application containers were replaced. A new protected Google
configuration and three additive authentication tables were installed; existing
database records, signing keys, credential files, Nginx, DNS and providers were
not changed.

The [accepted release and deployment procedure](../deployment.md) supersede the
original rollout procedure. This guide retains identity contracts and dated
acceptance evidence; it does not establish fresh real-account acceptance.

Earlier release `20261109T212500Z-production-guidance` retained this foundation,
the scoped production composition and isolated first Studio registration.
Studio guidance distinguishes production availability from tenant approval and
hides unsupported local USSD controls in production. The signup and guidance
replacements required no database migration or Google credential change.

## Identity and session boundaries

The customer Google button retains this server/PKCE flow and uses the
[official Google branding guidance](https://developers.google.com/identity/branding-guidelines).
Its multicolor mark is self-hosted from Google's approved Android/Web sign-in
asset bundle; no Google SDK, remote font or additional authentication flow is
introduced for styling.

Optional customer email-code authentication has a separate, disabled-by-default
configuration and additive schema, documented in [deployment.md](../deployment.md).
Existing Google accounts must explicitly enable email sign-in while authenticated
to retain the same account/workspace. Operators remain Google-only.

- Google authorization code flow uses PKCE, state and nonce. A durable, ten-minute,
  single-use server transaction binds all proofs to the customer or operator portal.
  Tokens are verified with Google's pinned JWKS, issuer, audience, authorized party,
  signature, expiry, nonce and verified-email requirements.
- With Studio signup disabled, customers require an existing `customer_members`
  invitation or subject binding. Disabled remains the configuration default;
  the installed production overlay explicitly enables isolated registration.
  Roles and tenants come exclusively from PostgreSQL, never Google/client role claims.
  Gmail and matching signed Workspace domains can claim an unbound email invitation;
  other email domains require an explicitly prebound Google subject. Ambiguous
  case-insensitive invitations are rejected. No sign-in grants access to an
  existing tenant without an eligible invitation or subject binding.
- Operators require both an explicitly allowed Google subject and an allowed
  Workspace domain matching the signed `hd` claim. A customer cannot become an
  operator by email domain alone. Configured operators cannot sign in as customers.
- Google tokens and client secrets remain server-side. The browser receives a random
  Servinexa bearer token, held only in memory. PostgreSQL stores its SHA-256 hash.
  Expiry is the earlier of the configured lifetime and the Google ID-token expiry.
  No refresh token, indefinite session or automatic refresh is implemented.
- Customer membership, role, bound subject and operator allowlists are checked on
  every request. Member removal, identity changes, expiry and logout reject reuse.
  Logout revokes the Servinexa session, **not the user's global Google session**.
  Both interfaces clear expired sessions, including unsaved work; failed
  server logout remains visible instead of falsely claiming successful revocation.
  Upstream Google account revocations are not continuously polled. Use bounded
  sessions and membership removal or reviewed operator-allowlist changes;
  protected configuration changes require an approved API restart.
- Google mode replaces **both** control-plane and Web Chat authentication. Static
  demo credentials and directly supplied JWTs are rejected; there is no fallback.
  Explicitly simulated carrier/WhatsApp credentials remain separate test fixtures.

Google authentication alone does not activate real providers or grant production
business authorization. The separately deployed scoped production composition
still requires verification and explicit publication grants; see
[production activation](production-activation.md).

## Optional managed Workspace policy (source implementation, not deployed)

The existing protected Google JSON file accepts optional
`"tenantDomains": {"tenant-id": ["workspace.example"]}`. Only tenants explicitly
listed are restricted; omitted/empty policy preserves ordinary Google sign-in.
At most 50 tenant rules and 1–10 exact lowercase domains per rule are accepted.
The server first resolves existing membership, then requires the cryptographically
verified Google `hd` claim to match that tenant's rule. Email suffixes, client
headers and lookalike domains cannot satisfy it. This grants no new membership,
role, Operator access or business authorization.

Session proofs are namespaced by a canonical digest of the complete policy.
Changing it invalidates pre-change proofs without modifying the authentication
schema. Coordinate the protected configuration and API restart across instances
and require reauthentication; reordering identical rules does not revoke sessions.
Operator subjects/domains and current membership/session revalidation remain
independent. Google Workspace administrators must enforce their actual MFA policy:
this integration does not infer MFA from an ID token or claim to implement it.

## Bounded noninteractive service access (source implementation, not deployed)

The opt-in service-access module is a separate authentication boundary, **not**
a Google account, a customer persona or a `ControlIdentity`. The customer still
has one Developer account backed by existing `admin` permissions. Legacy
`editor`/`viewer` permissions and separate internal Operator access are unchanged.

`SERVINEXA_SERVICE_ACCESS=read_only_metadata` is the only enabled selection;
unset/`disabled` registers no service-access routes. Google authentication is
required. Startup/readiness must verify the independently provisioned schema via
`verifyServiceAccessSchema`; API startup never applies migrations. The guarded
`dist/bootstrap/provision-service-access.js` requires
`SERVINEXA_SERVICE_ACCESS_SCHEMA_APPROVED` to equal the existing deployment ID,
verifies deployment/signing-key and Google-schema ownership, and adds only
`migrations/service-access/0001_service_credentials.sql` plus its own immutable
digest metadata. Existing accepted migration bytes/metadata are not rewritten.
No live schema approval, provisioning, configuration change or deployment has
been performed for this module.

The HTTP surface is deliberately narrow:

| Caller                             | Endpoint                                                                  | Authority                                                                                                                                                                       |
| ---------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Current Google Developer (`admin`) | `POST /control/api/service-access/apps/:appId/credentials`                | Body: exact `environment`, `audience: "application.metadata.read"`, integer `ttl_seconds` from 300 to 86400. Returns the random bearer **once**, alongside non-secret metadata. |
| Same current issuing Developer     | `GET /control/api/service-access/apps/:appId/credentials?environment=...` | Own app/environment-scoped metadata only, at most 100 records; never token/hash/subject.                                                                                        |
| Same current issuing Developer     | `POST /control/api/service-access/apps/:appId/credentials/:id/revoke`     | Body: exact `environment`. Idempotent, one immutable revocation audit event.                                                                                                    |
| Scoped service bearer only         | `GET /control/service-api/apps/:appId/metadata?environment=...`           | Only application ID, environment, active/archived status and version. No names, authored documents, integrations, secrets or business/customer records.                         |

The explicit environment is mandatory; legacy apps without environment metadata
retain their Production default. A credential authorizes exactly one tenant,
app, environment and the single audience above. Service identity has explicit
`kind: "service"` and a credential-based actor ID internally; it is never passed
to ordinary human-control or Runtime APIs. All ordinary control verifiers reject
the bearer format. There is no service grant for writes, publication, credential
reads, members, billing, approval, provider calls or Runtime business execution.
Do not install this verifier as a fallback for human/Runtime authentication.

Tokens contain 256 random bits; only SHA-256 hashes persist. Issuance rechecks the
live Google session while holding the current membership lock in the same SQL
transaction. Each read joins current owner membership, role, bound-identity hash,
tenant and app/environment and checks expiry/revocation. Removal deletes that
owner's credentials through a foreign key; immutable issuance evidence remains.
Role downgrade or subject rebinding denies existing credentials while the change
is present. Upstream Google account revocation is **not** continuously polled.
Human logout blocks new lifecycle operations but does not revoke a separately
issued service grant: revoke explicitly or remove the owner membership.

Issuance is serialized per tenant: at most 10 unexpired/unrevoked credentials per
app and 100 stored credential records per tenant, including expired/revoked
records. A 200-event lifetime audit ceiling reserves space for outstanding
revocations; issuance fails closed if either bound is reached. Membership
deletion does not free audit capacity. There is no automatic history pruning or
per-read durable log growth. Repeated revocation creates no extra event. Rotate
by explicitly issuing a replacement, distributing it out of band and revoking
the prior credential; no automatic renewal or background provider traffic.
Capacity reclamation/retention changes require separately reviewed operational
work, not deletion of audit evidence.

Lifecycle audit contains only scope/credential/member IDs, fixed action and
timestamp, never the token, token hash, Google subject or request body. List/read
DTOs never return credentials; the issuance response is the sole one-time secret
delivery. Responses are `no-store`; the canonical API logger is disabled.
Preserve proxy/monitoring authorization-header and response-body suppression.
The Google credential-content detector also rejects service-token-shaped values
from authored public content. No browser storage or UI secret display is added.

Focused local checks use synthetic sessions and an owned loopback PostgreSQL
cluster, without Google/provider traffic:

```bash
pnpm exec vitest run apps/api/src/service-access.test.ts
node tests/postgres/service-access-run.ts
```

Local qualification on 2026-11-10 passed all **4 service-policy tests**, the
**2 existing Google-identity unit tests**, and **9 owned PostgreSQL/HTTP tests**,
including concurrent issuance and historical storage/audit limits. Targeted
ESLint, API/root TypeScript checks and the shared package/API build also passed.
This validates the bounded source module, not live registration, IdP acceptance
or deployment. The owned PostgreSQL fixture was stopped and removed.

### Real IdP and MFA gates remain open

The existing Google flow supplies one OIDC provider and portal separation, not
generic enterprise federation, SAML, SCIM, enterprise-domain onboarding or
tenant-configured IdP discovery. Operator subject/domain allowlists do not
establish MFA. No `acr`/`amr` step-up assurance or per-operation MFA enrollment is
enforced. Real Google/Workspace MFA enrollment, recovery and organization policy,
real external-customer sign-in acceptance and any future application-level
step-up require separately approved IdP/account actions and evidence. Service
tokens are noninteractive and must not be described as MFA sessions.

The enterprise-access umbrella is **not complete**. Fine-grained delegated
permissions, comprehensive enterprise federation/MFA and credential rotation
automation are not supplied by this narrow module. The development-tooling
minimatch advisory also remains an upstream dependency gate; see the exact
supported-range and exposure limits in the
[security identity guide](security-identity-model.md#dependency-advisory-gate--2026-11-10).

## HonestyTech portal policy

- **Admin (`/admin`):** configure `operatorDomains` as exactly
  `["honestytech.cd"]`. An operator must also have an explicitly approved Google
  subject and a signed Workspace `hd` claim matching that exact domain. Gmail,
  other domains, subdomains and lookalike suffixes cannot grant Admin access.
  An `honestytech.cd` address alone does not grant operator privileges.
- **Studio (`/studio`):** Google accounts from any email domain, including Gmail,
  are eligible. The Admin domain restriction does not apply. Existing tenant
  membership/invitation and role checks still apply to existing tenants. With
  isolated registration enabled, a new verified Google customer gets its own
  unverified workspace, never unrestricted tenant access. Claiming an existing
  invitation with a non-authoritative third-party email still requires an
  explicitly prebound Google subject.

## First Studio sign-in repair (deployed)

The invite-only policy creates an onboarding dependency: a new customer cannot
sign in to complete a profile, while invitations require verification approval.
The source now supports explicit `SERVINEXA_STUDIO_SIGNUP=isolated` with Google
authentication. It defaults to disabled and rejects unknown modes. The candidate
production overlay first enabled it in the
`20261109T205100Z-studio-signup` release.

After a fully validated Google customer exchange, an unregistered identity gets
one new isolated workspace, an empty draft business profile and its own bound
tenant-administrator membership, atomically with a registration audit event.
Concurrent first sign-ins for the same Google subject serialize and reuse that
workspace. Repeat sign-in retains the database role. New Google accounts from any
email domain can register without claiming somebody else's email invitation.
Existing email assignments, ambiguous invitations and subject ownership are not
bypassed; claiming an existing unbound invitation still requires Gmail or the
matching signed Workspace domain. Explicitly configured operator identities remain
separate from customer identities, and Admin domain/subject checks are unchanged.

Registration creates no documents, verification approval, production grant or
provider capability. Customers can sign in and complete their own onboarding
profile before verification. Private document onboarding remains disabled in the
accepted production configuration; registration does not make it available.
Deployment used qualified application replacements with retained configuration
and keys, not a database migration or direct insertion of a real customer's
membership. Live Google handoff and configuration acceptance passed; a fresh
real customer sign-in remains a user action.

Use an **External** Google OAuth audience for the shared client so external
Studio accounts are eligible. While the consent screen is in Testing, add the
authorized test accounts to its test-user list. An Internal-only audience would
block outside Studio users; an External audience does not bypass the backend's
Admin restrictions.

## Google console and protected configuration

Edit the existing **Web application** OAuth client for the Servinexa consent
screen; keep its client ID and secret when changing callback origins. Use
the **External** audience, with specifically approved test users while in
Testing. Do not select Internal for the shared Studio/Admin client.
Request only `openid email profile`. Register these exact
authorized redirect URIs, without trailing slashes:

```text
https://servinexa.com/studio
https://servinexa.com/admin
```

Use `https://servinexa.com` as the authorized JavaScript origin and
`servinexa.com` as the consent screen's authorized domain. The public website
and Privacy Policy use `https://www.servinexa.com`; portal links on that host
redirect to the apex origin. Repository changes do not update GCP: the account
owner must configure the OAuth client and consent screen to match. Keep the
verified `honestytech.cd` Operator email-domain requirement and explicit subject
allowlist; the website domain does not replace either access-control rule.

Release `20261124T203252Z-meta-review` uses a separate protected Google file
with these apex callbacks and unchanged credentials, session settings and
allowlists. The original protected file is retained. The subsequent
`20261124T213502Z-design-kit` release retains this exact API container and
configuration. Live signed-out desktop/mobile portal checks passed. The owner
also confirmed fresh production Admin sign-in using the existing approved
corporate Workspace account. A different account returned `OPERATOR_REQUIRED`;
this is the backend's Operator permission gate, not a redirect/client mismatch.
No domain/subject restriction was loosened. Studio real-account sign-in remains
unverified; console settings remain owner-managed.
The later approved `20261124T220849Z-whatsapp-diagnostics` API/Admin update
preserves the production-configuration fingerprint, Google files, credentials
and all Operator access rules. Its live checks were signed out, not an additional
real-account authentication claim.

The client ID can be public; the client secret must never enter frontend build
variables, source control, command arguments, chat, logs or release archives.
Provision the following JSON out of band in a new protected file. Placeholder
values below are not usable account assignments or credentials:

```json
{
  "clientId": "REPLACE_WITH_WEB_CLIENT.apps.googleusercontent.com",
  "clientSecret": "REPLACE_WITH_GOOGLE_CLIENT_SECRET",
  "redirects": {
    "customer": "https://servinexa.com/studio",
    "operator": "https://servinexa.com/admin"
  },
  "operatorSubjects": ["REPLACE_WITH_VERIFIED_OPERATOR_SUBJECT"],
  "operatorDomains": ["honestytech.cd"],
  "sessionSeconds": 3600
}
```

Obtain subject assignments through a trusted, reviewed identity-administration
process; never accept an unverified decoded token or user-entered role. Review
existing memberships before allowing Google to claim invitations. An operator
can use existing approved onboarding/member-invitation operations; production
business-verification gates are not bypassed.

The file must be regular, not a symlink, at most 32 KiB and owner-only
(`0400` or `0600`). For the existing Node container, set its host owner to UID
1000, matching `USER node`. Do not modify or rename existing secret files.
The original simulation overlay `compose.gcp.google-auth.yml` mounts only this file, read-only,
at `/run/servinexa/google-auth.json` and selects:

```text
SERVINEXA_AUTH_MODE=google
SERVINEXA_GOOGLE_AUTH_CONFIG=/run/servinexa/google-auth.json
```

Without explicit Google selection the local development fixture is unchanged.
Supplying Google configuration in another authentication mode is rejected.
Invalid Google configuration or missing Google schema fails closed.
Do not set the simulation-provider API fixture to `NODE_ENV=production`; that
composition intentionally rejects it. This fixture restriction is not a ban on
Sandbox apps in the production-hosted Studio.

## Rollout and original migration evidence

Use the [production deployment and rollback guide](../deployment.md) for the
accepted installation. The former development-mode `deploy-gcp.sh` migration,
deployment and rollback commands are superseded and retained in Git history,
not an alternative runbook for today's production stack.

First qualify and retain three uniquely tagged application images, including a
Google-capable rollback set. The original pre-SSO normalization image set did
**not** contain this implementation and is not an authenticated Google rollback.
Verify backups/restoration, host ownership/capacity, current immutable metadata,
operator/customer assignments and callback routing. Keep the existing Basic-auth
perimeter, TLS, Nginx access-log suppression and API rate limits. Check that no
proxy, frontend or monitoring service records callback queries or credentials.

The original approved Google migration ran only `dist/bootstrap/google-provision.js`.
It verified existing deployment ownership/signing-key metadata, adding authentication
transactions/sessions plus separate immutable auth metadata, without running
baseline migrations, restarting PostgreSQL or altering legacy SQL digests.
Startup and readiness verify the separately provisioned auth digest.

The original migration preserved the then-active Compose namespace and existing
database/roles, `servinexa_demo_metadata`, signing keys, credential paths,
shared PostgreSQL, JobAlert/Messaging, `signalstudio-app`, DNS and certificate
renewal. The [OS guide](../deployment.md) records the later namespace cleanup and
the storage/metadata identities that still must not change. No Meta activation
was included.

Acceptance must use explicitly approved Google test identities: customer and
operator sign-in, forbidden roles/tenants, Web Chat, session expiry, logout/reuse,
restart, EN/FR legacy screens and unchanged simulated workflows.

## Rollback

Keep the additive tables; never downgrade/drop authentication or business data.
Use only a retained **Google-capable, qualified** tag and the same protected
configuration, using the current production procedure in the [OS guide](../deployment.md).

Do not bypass Google configuration or image-qualification checks. If no suitable rollback image
exists, keep access closed and obtain an explicit maintenance/recovery decision;
never restore demo-token access as an automatic fallback.

The original SSO release was the first deployed Google-capable release. Previous pre-SSO images and
the pre-release backup were retained, but those images are not an authenticated
rollback target. Recovery must use the qualified Google-capable release and
protected configuration, or remain access-closed pending review.

## Original local verification record

Use the project's Node 26/pnpm toolchain. All Google tokens, keys and credentials
in these checks are synthetic; the PostgreSQL runner provisions its own disposable
cluster and rejects external database URLs:

```bash
pnpm typecheck
pnpm lint
pnpm test
node tests/postgres/run.ts --google
pnpm --dir web test
pnpm test:studio
```

Real operator sign-in was confirmed by the user and a subsequent read-only
check found an active, recently issued session matching the protected operator
subject allowlist and exact `honestytech.cd` domain. No tokens or personal
identity fields were exposed. Customer onboarding/sign-in, live logout/expiry
and the shared OAuth client's External audience remain **NOT TESTED**.

Recorded local results:

| Check                                                                  | Result                                                      |
| ---------------------------------------------------------------------- | ----------------------------------------------------------- |
| Strict backend/workspace and both frontend TypeScript checks; ESLint   | PASS                                                        |
| Backend, contract, equivalence and deployment-wrapper unit tests       | PASS: 251                                                   |
| Legacy frontend unit tests, including Google proof/expiry/logout cases | PASS: 142                                                   |
| Google session and additive-schema PostgreSQL checks                   | PASS: 11; 33 Python reference checks                        |
| Authoring, USSD and membership PostgreSQL regression                   | PASS: 32; 72 Python reference checks                        |
| Desktop/mobile legacy UI and omnichannel browser acceptance            | PASS: 12                                                    |
| Both production frontend builds                                        | PASS                                                        |
| Google Compose overlay with synthetic values and no daemon mutation    | PASS                                                        |
| Real Google operator sign-in in deployed Servinexa                     | PASS: user confirmation and active approved durable session |
| Real customer sign-in and live logout/expiry acceptance                | NOT TESTED                                                  |

## Recorded live release evidence

- A fresh protected live backup restored exactly in an owned PostgreSQL container
  with no network or host ports; the temporary restore container was removed.
- All three imported AMD64 images matched the qualified archive's filesystem
  layers, build timestamps and effective configuration. Docker 29 normalizes
  legacy image metadata from Docker 25, changing image IDs without changing
  those effective bytes; target IDs were recorded separately.
- The guarded migration added only auth transactions, sessions and independent
  immutable auth metadata. All prior table/sequence fingerprints were unchanged.
- The guarded deployment replaced only API, Studio and operator. Their health
  checks, public HTTPS routes and four desktop/mobile Google handoffs passed.
  Google navigation was intercepted before authentication; no account was signed
  into Servinexa by those checks.
- Old demo credentials and directly supplied JWTs were rejected on both portal
  API prefixes and Web Chat. The existing Basic-auth perimeter remains in place.
- The database container/image/volume, shared bridge, JobAlert databases,
  JobAlert/Messaging process IDs, existing credential files and Nginx checksums
  were unchanged. No real provider was activated or business capability executed.
- At that acceptance, `/opt/servinexa/current` pointed to the Google release;
  its current target is owned by the [OS guide](../deployment.md). Sanitized resource,
  imported-image and public acceptance evidence is retained in
  `/home/contact/servinexa/stage-20261109T183623Z-google-sso/`
  (relocated from its original home-level staging directory; evidence unchanged).
- After deployment, the user completed the real Google Admin sign-in. A
  read-only session-count check confirmed an active approved operator session;
  this is distinct from the earlier intercepted handoff checks.
