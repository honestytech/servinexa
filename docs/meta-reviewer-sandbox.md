# Dedicated Meta App Review sandbox

This is a disabled-by-default, reviewer-only password portal, not a customer
Studio workspace, Google identity, general Operator account or provider
activation. Local qualification does not establish deployment, delivery, Meta
approval, one-year host availability or one-year provider-token validity.

## Boundaries

- External page: `https://servinexa.com/admin/meta-review`. The existing Admin
  root layout supplies theme/accessibility/language providers only; this page
  does not mount the Operator dashboard or restore Google authentication.
- Sibling API: `/control/api/meta-review`, proxied by Admin at
  `/admin/servinexa-api/control/api/meta-review`. It is registered outside the
  Google-authenticated control-plane plugin.
- Login needs the separately issued reviewer username/password, not Google,
  owner OTP or a customer account. The synthetic read-only record exists only in
  the review grant tables; it never contributes customer/Studio rows or totals.
- Sessions use only `__Host-servinexa-meta-review-session`, Secure, HttpOnly,
  SameSite Strict, Path `/`, one-hour lifetime. No bearer token is returned in
  JSON or stored in browser storage. The `mr1_` token namespace is rejected by
  the unchanged Google identity parser. Reviewer requests reject Authorization,
  normal cookies, workspace parameters and cross-origin fetch metadata.
- Every mutation requires exact `Origin: https://servinexa.com`, same-origin
  fetch metadata and JSON. Read requests require same-origin fetch metadata.
  Responses are no-store; logging/error bodies never contain credentials or
  provider payloads.
- DB-clock expiry and account/session binding are checked on reads and inside
  confirmation/claim transactions. Locks follow account → session → existing
  sender singleton; expiry is checked again after acquiring the singleton and
  immediately before committing the claim.
  Revocation waits for already held grant locks. Revocation after a claim commits
  cannot cancel its already fenced in-flight external attempt.
- Operator and reviewer share the existing one-use fence, five-second prepare
  spacing, 60-second send cooldown, ten attempts per UTC day and unknown-outcome
  blockade. There is no second quota, reset migration or unknown auto-retry.
  Challenges bind both principal and full effective sender configuration.
  Google Operator actor IDs use `operator.<32 hex>`; reviewer keys use
  `meta-review:<UUID>` and cannot collide.
- The existing sender, fixed recipient/token/pins/TLS/bounds and Operator
  configuration remain unchanged. Reviewer template body parameters are
  explicitly replaced from a separate protected configuration, never inherited
  from possibly personal Operator samples or accepted from the browser.
  A shared last outcome may originate from an Operator; configuration-mismatched
  non-unknown outcomes remain hidden as before. Acceptance is not delivery.
  Preparing with a different Operator/reviewer configuration replaces the other
  challenge and clears its non-unknown outcome; unknown outcomes remain protected.
- No Facebook Login, profile-field reads, Embedded Signup, template editing,
  inbound handling or customer WhatsApp activation is introduced. Template
  creation remains in WhatsApp Manager, not this portal.

## Protected activation configuration

Default: `SERVINEXA_META_REVIEW=disabled`. Supplying a configuration while disabled
fails closed. Enabling requires the existing protected WhatsApp review sender:

```text
SERVINEXA_META_REVIEW=password_sandbox
SERVINEXA_META_REVIEW_CONFIG_FILE=/run/secrets/servinexa-meta-review.json
```

Required owner-only regular file, no symlink, ≤16 KiB, owned by the API process,
without group/other permissions:

```json
{
  "purpose": "meta-app-review-password-sandbox",
  "origin": "https://servinexa.com",
  "syntheticDataConfirmed": true,
  "templateBodyParameters": [
    "Synthetic Customer",
    "ORDER-SYNTHETIC-001",
    "December 1, 2026"
  ]
}
```

The example deliberately uses the documented synthetic three-body-parameter
sample, not personal Operator values. The owner must verify that this list fits
the configured approved template/language. An explicit empty list means no body
parameters, never inheritance. Lists are limited to ten well-formed nonblank
strings, each ≤1,024 characters, and existing sender validation/bounds still
apply. The server cannot establish that arbitrary owner-provided text is
synthetic merely from the confirmation flag.

Deployment needs a **new** read-only protected JSON mount and the two new
environment variables on the API service, plus the built Admin page. Preserve
the existing WhatsApp review configuration mount, rolled token, signing keys,
Google operator allowlist, database identity/storage and all unrelated services.
This guide does not authorize deployment or a real call.

## Explicit schema / account / revocation CLI

The packaged API contains:

```text
node dist/bootstrap/provision-meta-review.js --schema
node dist/bootstrap/provision-meta-review.js --account --issued-at YYYY-MM-DDTHH:mm:ss.000Z --output /owner-only-directory/reviewer.json
node dist/bootstrap/provision-meta-review.js --revoke <account-UUID>
```

All operations require protected production configuration and
`SERVINEXA_META_REVIEW_PROVISION_APPROVED=<verified deployment name>`. This is not
just an environment-string comparison: the existing deployment schema/key
marker is independently verified first. Schema/account/revoke hard-require
`current_database()` and `current_user` to both equal `servinexa_demo`.

Schema provisioning alone creates exactly three independent tables (account,
hashed sessions, bounded login throttle). An immutable version/digest marker is
stored in the throttle table; its reserved row is excluded from cleanup.
Bootstrap verifies the marker, schema shape, immutable trigger and single-active
grant index only when enabled. Existing WhatsApp migration bytes/digest are
untouched.

Account provisioning is explicitly separate and must not run as a deployment
side effect. It generates a cryptographic account/synthetic-scope UUID, random
username and high-entropy password, and stores only scrypt salt/hash. A partial
unique index plus advisory lock prevents multiple active grants or overwrite.
`--issued-at` is only a canonical UTC sanity check within five minutes of the
DB clock. Actual expiry is **DB clock + 365 days**, not caller-supplied future time.

Output must be a canonical absolute path outside the module's source/workspace
root (independent of the caller's working directory), in an owner-only
directory; symlink paths, an existing output file and in-source output are
refused. The exclusive 0600 file and containing directory are fsynced before
commit. A failure before attempting COMMIT removes only the file created by that
invocation. If the COMMIT response is lost, the protected file is retained even
if a subsequent ROLLBACK succeeds: that does not prove that the grant was not
committed. No username, password or token is printed. Reconcile using the file's
`account_id` against the private database before using or explicitly removing it.
If the grant exists, retain the credentials or explicitly revoke it; never
automatically overwrite or reissue after an ambiguous commit.

Successful logout deletes only that review session. Grant revocation disables
the account and removes its sessions, preserving all shared send history,
quotas and unknown fences. Revocation is idempotent for an existing grant.
Neither account revocation nor the current privacy CLI automatically erases the
review account records, and reviewer login grants no privacy-maintenance
OS-operator authority.

Login uses a separate bounded persistent throttle for known accounts (≤1,024 username buckets,
global pacing, temporary exponential delays capped at 60 seconds), at most four
concurrent process-local scrypt operations, equal-cost dummy hashing for unknown
usernames, at most five active sessions/account and bounded expiry cleanup.
Unknown usernames never create persistent throttle rows or alter the global gate.

## Exact English reviewer labels

`Dedicated reviewer login` → `Reviewer username` / `Reviewer password` →
`Sign in to review sandbox` → `Send test message` → `Confirm and send once`.
Logout: `Sign out of review sandbox`. The same flow is localized into French
through the persisted shared language selector. Login/password and all local
review state clear on logout. Failed server logout is explicitly reported.

Local tests use synthetic credentials and mock all sends, and owned isolated
PostgreSQL only. Browser fixtures accept only loopback URLs and block external
requests. Production credentials, fresh-browser access instructions, approved
deployment and any real-send acceptance are separate owner/parent steps.
