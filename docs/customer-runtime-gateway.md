# Customer-private HTTPS and public Runtime WebChat

These are explicitly approved, disabled-default customer Runtime features.
They do not activate a production deployment, provider account or business
publication. The managed executor remains public-HTTPS-only.

The public gateway runs **inside the extracted customer Runtime package**.
Its canonical engine, invocation journal, business registrations and secrets stay
on the customer host. Central services govern publication, conversation
admission/billing and actual customer-owned Twilio Verify; they do not execute
the business HTTP request. No Developer/Operator Google session is an end-user
identity or consent proof.

## Exact private-network approval

An optional `network` field in the protected, signed WebChat action policy
authorizes only the listed origins and addresses:

```json
{
  "kind": "servinexa.customer-private-network/1",
  "approvalRef": "replace-with-reviewed-network-approval",
  "approvedBy": "independent-network-owner",
  "approvedAt": 1794492000,
  "expiresAt": 1794578400,
  "endpoints": [
    {
      "origin": "https://business.customer.internal:8443",
      "addresses": ["10.40.0.8"]
    }
  ],
  "certificateDigest": "<sha256-of-exact-private-CA-PEM-bytes>"
}
```

The approval window must fit the outer Runtime pin and be at most 30 days.
There are at most 16 origins and eight addresses per origin. Only RFC1918 IPv4
and canonical IPv6 ULA addresses are eligible. Metadata, loopback, link-local,
CGNAT, multicast and IPv4-translated destinations remain refused. Exact TLS
hostname verification, socket peer/port checks and pinned direct connections
still apply; DNS, redirects, proxy environment settings and customer placement
cannot expand authority.

The local configuration retains the existing `registrations`, `credentials`
and `resultKey` fields. If the approval pins a private CA, additionally provide
`"networkCertificate": "/absolute/protected/customer-ca.pem"`. Its SHA-256 must
match the signed policy. Omit both CA fields for an ordinary trusted public CA.
The registration's connector URL and `egress.origin`/`addresses` must exactly
match the approved endpoint. Never use `local_fixture` for a production target.
Central policy contains approval/digest pins, not local endpoint credentials.

## Signed public-peer policy

Public exposure additionally requires this `gateway` field in the same signed
action policy; changing it requires an independently approved publication/pin:

```json
{
  "kind": "servinexa.public-peer-gateway/1",
  "approvalRef": "replace-with-reviewed-public-channel-approval",
  "approvedBy": "independent-channel-owner",
  "approvedAt": 1794492000,
  "expiresAt": 1794578400,
  "origin": "https://chat.customer.example",
  "peerMode": "anonymous-verified-phone",
  "maxSessions": 64,
  "maxStoredSessions": 1000,
  "maxTombstones": 100000,
  "sessionSeconds": 900,
  "requestsPerMinute": 120,
  "startsPerMinute": 10,
  "maxConcurrent": 4
}
```

All fields are required. The window is at most 30 days and fits the outer pin.
Live peers are bounded at 256, retained installation slots at 100,000, permanent
tombstones at 1,000,000, session lifetime at 86,400 seconds, per-socket-IP requests
at 600/minute, starts at 60/minute and concurrent SDK operations at 16.
`maxSessions <= maxStoredSessions <= maxTombstones` is required. Choose approved
market-specific values rather than treating these ceilings as defaults.

This mode admits anonymous peers who must explicitly confirm and pass a fresh
real phone verification for **each** business action. It is not account login,
resource ownership or a universal authorization rule. Business backend
authorization and exact capability/resource grants remain required. Do not
expose account-specific capabilities merely because a phone can be verified.

## Customer-hosted listener

Prepare a pristine signed/enrolled installation template: no opened WebChat,
checkpoint, actions, usage, billable conversations or offline reservations.
The gateway creates one independent server-selected state file per peer; never
use an already-open conversation as the template.

Store this exact configuration outside the immutable package:

```json
{
  "schemaVersion": 1,
  "deployment": "customer-approved-deployment",
  "origin": "https://chat.customer.example",
  "host": "0.0.0.0",
  "port": 8443,
  "directory": "/srv/customer-runtime/gateway",
  "trustFile": "/srv/customer-runtime/trust.json",
  "templateFile": "/srv/customer-runtime/template.json",
  "policyFile": "/srv/customer-runtime/action-policy.json",
  "machineKeyFile": "/srv/customer-runtime/machine.pem",
  "localConfigurationFile": "/srv/customer-runtime/local.json",
  "tlsKeyFile": "/srv/customer-runtime/https.key",
  "tlsCertificateFile": "/srv/customer-runtime/https.pem",
  "sessionKeyFile": "/srv/customer-runtime/gateway-session.key",
  "locale": "en"
}
```

`host` is one of `127.0.0.1`, `0.0.0.0`, `::1`, `::`; port is 1024–65535.
`locale` is `en` or `fr`; the UI also has explicit language controls.
Optional `brokerCertificateFile` pins a protected broker CA file, not a bypass
of TLS or broker authorization. The listener certificate must cover the exact
approved public hostname/IP. The session key is a stable random 32-byte value
encoded as 64 lowercase hexadecimal characters.

All files are absolute, owner-private regular files, mode 0600. The canonical
state directory is outside the package, owned by the service UID and mode 0700.
Use individual approved mounts and a dedicated writable directory; do not mount
an unrelated secret tree.

```sh
SERVINEXA_GATEWAY_APPROVED=customer-approved-deployment \
  node <extracted-package>/runner.ts gateway /absolute/protected/gateway.json
```

Startup verifies package integrity, pristine signed template, enrolled machine,
business/policy approvals, TLS identity and exact public origin. A single
`gateway.lock` serializes writers. SIGTERM/SIGINT drain work and release the lock.
Do not share one directory across replica writers. For a reverse proxy, preserve
the exact public Host/Origin and customer TLS routing; forwarded IP headers are
never trusted. A proxy sharing one socket IP also shares that IP's rate budget.

## Public UI and API

`GET /` serves the responsive EN/FR confirmation/phone UI. It uses external
self-hosted scripts/styles, DOM text rendering, no-store responses, restrictive
CSP and 44px controls. No browser storage contains machine keys or SDK secrets.

`GET /session` requires same-origin fetch/Origin and issues a random Secure,
HttpOnly, SameSite=Strict `__Host-svxpeer` cookie plus CSRF token. Only HMAC-derived
peer IDs become private filenames. `POST /operation` requires exact Host/Origin,
the cookie and timing-safe CSRF verification; JSON bodies are limited to 8 KiB:

```json
{"sequence":1,"operation":"open","input":{}}
```

Allowed operations are `open`, `input`, `confirm`, `phone`, `execute`, `status`
and `recover`. Input accepts only a selection/value or explicit declined
confirmation. `confirm` accepts only `{"confirmed":true}`; the gateway derives the
exact pending invocation/input digest and then opens the real phone flow.
Phone operations accept `{"value":"<number-or-code>"}`, `null`, `"resend"` or `"0"`.
Execute/status/recover inputs are empty. Reconciliation, maintenance, filesystem
paths, machine identities and signed permissions are never public operations.

The server supplies revision/turn identity and durably journals sequence/digest
before invoking the SDK. Identical accepted retries return the cached public
view, while conflicts are refused. Status/recover can inspect a stranded pending
request without another business send. Unknown outcomes require independent
operator reconciliation, not a browser assertion of success. Deleting a session
is refused during pending/unknown work and never deletes its installation.

Actual phone/OTP operation files are removed after the SDK call; stale matching
operation files are removed on a successfully validated, exclusively locked
restart. SDK state, holds and dispatch evidence are not silently removed.
The first durable canonical admission meters one conversation atomically;
page loads and cookie creation alone do not bill.

## Retention and qualification

Live expiry does not erase audit evidence. When retained installation capacity
is full, new starts fail closed. Use separately root-approved
[`gateway-maintain`](runtime-reconciliation-retention.md) with the gateway
stopped to compact eligible expired terminal installations, retain permanent
local tombstones and reclaim installation slots. Holds, uncertain effects,
pending work and active leases remain protected. Tombstone exhaustion also
requires explicit operational action; there is no unbounded silent deletion.

Retain the exact session key, policy identity, index and canonical states across
restart. Never delete `.next` or lock markers merely to clear an error: first
verify that no writer exists and recover from approved evidence/backups.
For a changed policy identity, drain/expire the old gateway, retain its evidence
and provision a separately approved new directory/template; do not rebind active
conversations or overwrite the old index.

`tests/http/hybrid-gateway.test.ts` exercises owned TLS, separate peers,
origin/CSRF, safe projections, lossless canonical numeric input, replay, restart,
uncertain outcomes and capacity.
The full actual integration is:

```sh
SERVINEXA_HYBRID_GATEWAY_BROWSER=1 node tests/postgres/run.ts --hybrid-business
```

It runs desktop/mobile EN/FR browsers through the extracted CLI listener,
actual API/PostgreSQL and Twilio Verify adapter against owned fake HTTPS,
then executes the canonical action against an owned RFC1918 HTTPS endpoint
with a signed private CA/hostname. It checks the customer-process PID,
one effect and one usage unit per conversation. No live provider is contacted.

Offline reservations are a separate
[capability-free protocol](hybrid-offline-allowances.md), not permission to
execute HTTP without fresh Verify. Production activation, market/legal policies,
customer-network acceptance, MFA/access review and backup/restore remain explicit
operational gates.
