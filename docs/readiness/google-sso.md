# Google SSO for the canonical Servinexa backend

**Google SSO foundation deployed in `20261109T183623Z-google-sso`, following explicit application and
additive-authentication-schema approval. Real Google operator sign-in is
confirmed; customer and live logout/expiry acceptance remain pending.**
Both legacy portals select Google; live desktop/mobile checks reached
the native server-transaction/PKCE handoff without authenticating a user.
Only the three application containers were replaced. A new protected Google
configuration and three additive authentication tables were installed; existing
database records, signing keys, credential files, Nginx, DNS and providers were
not changed.

Current release `20261109T212500Z-production-guidance` retains this foundation,
the scoped production composition and isolated first Studio registration.
Studio guidance distinguishes production availability from tenant approval and
hides unsupported local USSD controls in production. The signup and guidance
replacements required no database migration or Google credential change.

## Identity and session boundaries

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
  Both legacy interfaces clear expired sessions, including unsaved work; failed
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
production overlay enables it in the installed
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
profile before verification. Document-byte onboarding is still unavailable and
must not be represented as complete by this change. Deployment used qualified application replacements with retained configuration
and keys, not a database migration or direct insertion of a real customer's
membership. Live Google handoff and configuration acceptance passed; a fresh
real customer sign-in remains a user action.

Use an **External** Google OAuth audience for the shared client so external
Studio accounts are eligible. While the consent screen is in Testing, add the
authorized test accounts to its test-user list. An Internal-only audience would
block outside Studio users; an External audience does not bypass the backend's
Admin restrictions.

## Google console and protected configuration

Create a **Web application** OAuth client for the Servinexa consent screen. Use
Testing with specifically approved test users, or the appropriate restricted
Workspace audience. Request only `openid email profile`. Register these exact
authorized redirect URIs, without trailing slashes:

```text
https://servinexa.honestytech.cd/studio
https://servinexa.honestytech.cd/admin
```

The client ID can be public; the client secret must never enter frontend build
variables, source control, command arguments, chat, logs or release archives.
Provision the following JSON out of band in a new protected file. Placeholder
values below are not usable account assignments or credentials:

```json
{
  "clientId": "REPLACE_WITH_WEB_CLIENT.apps.googleusercontent.com",
  "clientSecret": "REPLACE_WITH_GOOGLE_CLIENT_SECRET",
  "redirects": {
    "customer": "https://servinexa.honestytech.cd/studio",
    "operator": "https://servinexa.honestytech.cd/admin"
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
The optional `compose.gcp.google-auth.yml` mounts only this file, read-only,
at `/run/servinexa/google-auth.json` and selects:

```text
SERVINEXA_AUTH_MODE=google
SERVINEXA_GOOGLE_AUTH_CONFIG=/run/servinexa/google-auth.json
```

Without explicit Google selection the local development fixture is unchanged.
Supplying Google configuration in another authentication mode is rejected.
Invalid Google configuration or missing Google schema fails closed.
Do not set the sandbox API to `NODE_ENV=production`; that remains intentionally
unsupported by its simulation-provider composition.

## Rollout procedure

First qualify and retain three uniquely tagged application images, including a
Google-capable rollback set. The previous normalization image set does **not**
contain this implementation and is not an authenticated Google rollback.
Verify backups/restoration, host ownership/capacity, current immutable metadata,
operator/customer assignments and callback routing. Keep the existing Basic-auth
perimeter, TLS, Nginx access-log suppression and API rate limits. Check that no
proxy, frontend or monitoring service records callback queries or credentials.

Run on the intended existing VM from the reviewed release directory, using the
existing guarded wrapper. Set `NEW` to the qualified image tag and provision the
protected JSON only after approval. This procedure was executed for
`20261109T183623Z-google-sso`; future changes require their own approval:

```bash
ENV_FILE=/opt/servinexa/shared/.env.servinexa-demo
SSO_FILE=/opt/servinexa/shared/google-auth.json
: "${NEW:?Select the qualified, unique Google-capable release tag}"

bash scripts/deploy-gcp.sh migrate --environment development \
  --env-file "$ENV_FILE" --version "$NEW" --services api \
  --google-config "$SSO_FILE" --dry-run

# Separate, explicit additive database approval and verified backup required:
bash scripts/deploy-gcp.sh migrate --environment development \
  --env-file "$ENV_FILE" --version "$NEW" --services api \
  --google-config "$SSO_FILE" --confirm-demo servinexa-demo-honestytech \
  --confirm-migration servinexa-demo-honestytech --backup-confirmed

# Separate application deployment approval required:
bash scripts/deploy-gcp.sh deploy --environment development \
  --env-file "$ENV_FILE" --version "$NEW" --services all --no-build \
  --google-config "$SSO_FILE" --confirm-demo servinexa-demo-honestytech
```

Google migration selection runs only `dist/bootstrap/google-provision.js`.
It verifies existing deployment ownership/signing-key metadata, adds authentication
transactions/sessions plus separate immutable auth metadata, and does not run
baseline migrations, restart PostgreSQL or alter legacy SQL digests.
Startup and readiness verify the separately provisioned auth digest.

Preserve `servinexa-demo-honestytech`, existing containers/volumes/database/roles,
`servinexa_demo_metadata`, signing keys, credential paths, shared PostgreSQL,
JobAlert/Messaging, `signalstudio-app`, DNS and certificate renewal. No Meta
activation is included. Do not mix this work into the old application-only,
no-migration normalization authorization.

Acceptance must use explicitly approved Google test identities: customer and
operator sign-in, forbidden roles/tenants, Web Chat, session expiry, logout/reuse,
restart, EN/FR legacy screens and unchanged simulated workflows.

## Rollback

Keep the additive tables; never downgrade/drop authentication or business data.
Use only a retained **Google-capable, qualified** tag and the same protected
configuration:

```bash
: "${SSO_ROLLBACK:?Select a retained, qualified Google-capable image tag}"
bash scripts/deploy-gcp.sh rollback --environment development \
  --env-file "$ENV_FILE" --version "$SSO_ROLLBACK" --services all --no-build \
  --google-config "$SSO_FILE" --confirm-demo servinexa-demo-honestytech
```

The wrapper rejects an API replacement that omits Google configuration while an
existing Google container remains, and checks for Google support in selected images.
Do not use an older wrapper to bypass these checks. If no suitable rollback image
exists, keep access closed and obtain an explicit maintenance/recovery decision;
never restore demo-token access as an automatic fallback.

This is the first deployed Google-capable release. Previous pre-SSO images and
the pre-release backup were retained, but those images are not an authenticated
rollback target. Recovery must use the qualified Google-capable release and
protected configuration, or remain access-closed pending review.

## Reproducible local verification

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

| Check | Result |
|---|---|
| Strict backend/workspace and both frontend TypeScript checks; ESLint | PASS |
| Backend, contract, equivalence and deployment-wrapper unit tests | PASS: 251 |
| Legacy frontend unit tests, including Google proof/expiry/logout cases | PASS: 142 |
| Google session and additive-schema PostgreSQL checks | PASS: 11; 33 Python reference checks |
| Authoring, USSD and membership PostgreSQL regression | PASS: 32; 72 Python reference checks |
| Desktop/mobile legacy UI and omnichannel browser acceptance | PASS: 12 |
| Both production frontend builds | PASS |
| Google Compose overlay with synthetic values and no daemon mutation | PASS |
| Real Google operator sign-in in deployed Servinexa | PASS: user confirmation and active approved durable session |
| Real customer sign-in and live logout/expiry acceptance | NOT TESTED |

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
- `/opt/servinexa/current` now points to the Google release. Sanitized resource,
  imported-image and public acceptance evidence is retained in
  `/home/contact/servinexa-stage-20261109T183623Z-google-sso/`.
- After deployment, the user completed the real Google Admin sign-in. A
  read-only session-count check confirmed an active approved operator session;
  this is distinct from the earlier intercepted handoff checks.
