# Customer-authorized Meta Embedded Signup backend

The code is deployed and its additive schemas are qualified in the
[accepted installation](deployment.md#accepted-installation), but Embedded Signup
remains **disabled** pending actual approved Login for Business configuration,
independent app/permission approval facts, a protected app debug token and
confirmed Meta domains/origins and webhook subscriptions. Schema provisioning
is not feature activation, customer consent or Meta approval. The host must
explicitly compose these modules. Saving/editing a connection is not an
onboarding operation. No automatic provider calls run at boot or on reads.

## Composition contract

- `metaOnboardingConfiguration(env)` returns undefined unless explicitly enabled;
  invalid enabled configuration fails closed.
- `MetaOnboardingService<Actor>` takes `metaOnboardingSettings(configuration)`,
  authority, repository, Graph port, `metaOnboardingCryptography` and optional
  epoch-seconds clock. `authority.requireDeveloper(actor, scope, transaction?)`
  must resolve authenticated, current **admin** customer membership (the Developer
  account), active production tenant/application and offboarding restrictions. It must not
  accept operator, viewer/editor or a browser-provided tenant as authority.
- `PostgresMetaOnboardingRepository(pool, executionKey, writer)` owns durable
  one-use claims and encrypted tokens. Before composing it, verify the additive
  schema with `verifyMetaOnboardingSchema`.
- `MetaOnboardingConnectionWriter.commitVerified(client, input)` runs inside the
  repository's final transaction. Use **that client**, never another transaction
  or network calls. Atomically fence asset ownership, persist connection metadata
  and the supplied encrypted credential, and register a **receive-only** durable
  route. The input supplies binding, session ID, assets, encryption AAD scope and
  explicit proof facts. Use `MetaProtection.open<{token:string}>(credentialScope,
encryptedCredential)` only in trusted server-side credential resolution.
  The encrypted envelope also authenticates the verified assets; the repository
  checks them against the durable proof before invoking the writer.
- The concrete host adapter is
  `new PostgresMetaOnboardingWriter(executionKey, clock, registry, revalidateDeveloper)`.
  Its registry port is `{registerRoute(client, MetaWebhookAccount): Promise<void>}`;
  it must use the same configured Meta app and fence both static and managed
  reservations. The required callback
  `revalidateDeveloper(binding, client): Promise<void>` must validate the exact
  current member ID and admin membership in the supplied transaction,
  rejecting operator/editor/viewer roles or tenant
  mismatches. The writer also locks/checks the exact active production app and
  rejects offboarding. All DB statements use the supplied client, without another
  transaction. Connection/credential/event/route insertion and onboarding
  completion either commit together or remain pending local reconciliation.
  Successful transfer clears the temporary onboarding token envelope in that same
  transaction, retaining safe asset proof and onboarding status. A rolled-back
  local transfer retains its envelope for explicitly authorized local retry.
  The cryptographic session ID becomes the connection ID. Stored metadata has
  `provider_approved:false`, `execution_enabled:false`, only `access_token` in
  credential slots and no workspace approval/grant. Graph version is carried in
  authenticated assets, never supplied by the browser.
- Exact request-session authorization is mandatory at the repository boundary:
  `repository.commit(binding, id, now, authorize)` invokes
  `authorize(transaction)` inside the final SQL transaction before the writer.
  `service.complete` supplies a closure calling
  `authority.requireDeveloper(originalActor, scope, transaction)` with the
  **original actor object**, preserving opaque WeakMap session proofs. The host
  must call its identity/session revalidator and lock current membership using
  that client. The writer's binding-only callback checks the exact current member
  ID; it is not a substitute for original-session revalidation. No actor object,
  session token or session secret is added to the persisted binding.
- `ProviderCredentialCipher` is shared with the existing provider writer/reader:
  the existing HKDF key derivation, tenant/app/environment/connection/slot AAD
  and AES-GCM wire format are unchanged. The onboarding envelope is decrypted
  only server-side and resealed into that existing provider credential format.
- This proves a valid expiring `SYSTEM_USER` token for the configured Meta app,
  both management/messaging granular permissions for one identical WABA, the
  phone's membership in that WABA, and successful webhook subscription. It does
  **not** prove legal identity, workspace verification, phone registration,
  provider account review, payment readiness or platform execution approval.
  Never fabricate `provider_approved` or modify workspace/production grants.
- `registerMetaOnboarding(app, {origin, principal, service})` mounts POST start,
  GET `/:id`, POST `/:id/complete`, POST `/:id/cancel` under
  `/control/api/tenants/:tenantId/applications/:applicationId/meta-onboarding`.
  The authenticated principal resolver must enforce the host's session policy.
  Same-origin request metadata and exact Origin are mandatory on writes.
  Do not attach request-body/header/URL tracing to this private scope.

Start requires `{idempotencyKey: <32 lowercase hex>, confirmProviderCalls:true}`.
It returns a random state and public SDK configuration; it makes no provider call.
Complete requires `{state,code,confirmProviderCalls:true}` and must follow an
explicit customer confirmation naming code exchange, verification and webhook
subscription. Reject browser-supplied asset IDs; this version fails closed on
multiple WABAs/phones or paginated results rather than choosing an asset.
Cancel requires `{}` and only cancels unclaimed sessions, not remote permissions.
Completed replays return safe status without another provider call.

State expires after five minutes, and binds tenant, application, actor and the
configuration digest (including credentials and approval reference). Duplicate
start keys conflict, and starts are limited to 20 per application per hour.
Claims commit **before** code exchange and subscription. Unknown outcomes,
including worker death, are never redispatched. Claim states present as
`recovery_required`. A transient local final-transaction failure (including a
revoked request session) remains `ready_to_commit`; an explicitly confirmed
complete request may retry only that local SQL commit after fresh authorization.
Known `ControlRejected` errors retain their status/code after rollback, including
an original-session 403, `META_ONBOARDING_NOT_COMMITTABLE` and
`META_ONBOARDING_ASSET_PROOF_REJECTED`. Only unknown local exceptions become
`META_ONBOARDING_LOCAL_COMMIT_PENDING`.
Permanent ownership, static-account migration and connection-limit conflicts
instead roll back the connection writer to a savepoint and commit
`recovery_required` in the same SQL transaction. They never remain an endless
local-retry offer. Safe conflict codes contain no other customer's identity.

Known Graph authentication/permission denials (HTTP 401/403; error codes 3, 10,
102, 190 and 200–299; missing granted permissions or expired/revoked tokens)
return `META_ONBOARDING_PERMISSION_DENIED`, with durable recovery state and no
retry. All unknown external outcomes remain conservative recovery cases; no
provider response message, trace ID or token is exposed.

After server asset verification, an indexed lookup of existing shared phone
routes gates re-onboarding before subscription. An assigned phone returns
`META_ONBOARDING_REONBOARDING_REQUIRES_REVIEW`; its original connection,
credential and immutable routing ownership remain unchanged. A racing final
reservation becomes terminal recovery rather than overwriting the first owner.
Static reservations additionally remain protected by the registry's explicit
`META_STATIC_ACCOUNT_MIGRATION_REQUIRED` conflict. Reassignment, static migration
and credential rotation are not silently performed by starting signup again.
Resolve these cases through operator investigation and a separately authorized
recovery/migration procedure. No automatic retry, remote cancellation or token
revocation is promised.

Exact active managed receive-only routes may durably accept authenticated,
bounded webhooks while metadata has `provider_approved:false` and
`execution_enabled:false`. Tenant/app/assets/revision/expiry and registry
ownership checks remain mandatory. These events stay in the inbox without
calling the downstream accepted-event hook; they grant no execution authority
and are not automatically replayed on later approval. Static accounts retain
their existing provider-approval requirement.

## Configuration and provisioning

Enable only after actual Meta app/permissions and Login for Business configuration
approval. Supply protected server environment secrets:

```
SERVINEXA_META_ONBOARDING=enabled
SERVINEXA_META_ONBOARDING_APPROVED=<DEPLOY_ID>
SERVINEXA_META_ONBOARDING_APPROVAL_REFERENCE=<actual approval reference>
SERVINEXA_META_ONBOARDING_APP_ID=<actual app ID>
SERVINEXA_META_ONBOARDING_LOGIN_CONFIGURATION_ID=<actual configuration ID>
SERVINEXA_META_ONBOARDING_APP_SECRET=<app secret>
SERVINEXA_META_ONBOARDING_DEBUG_TOKEN=<approved app system-user token>
SERVINEXA_META_ONBOARDING_GRAPH_VERSION=v27.0
SERVINEXA_META_ONBOARDING_GRAPH_ADDRESSES=<approved public IPv4 pins,comma-separated>
SERVINEXA_META_ONBOARDING_STUDIO_ORIGIN=https://<approved Studio domain>
```

Missing enabled prerequisites reject startup. Omitted/disabled mode rejects
stray onboarding approval, login configuration or credentials rather than
silently ignoring them. The separate schema-approval setting is independent.
Graph is exact `https://graph.facebook.com`, public IPv4 only, original-host
verified TLS, no redirects/proxies/localhost, 8-second request and 64KiB response
bounds. Secrets and provider payloads are never returned or logged.

Run the separately built `bootstrap/provision-meta-onboarding.js` only with
`SERVINEXA_META_ONBOARDING_SCHEMA_APPROVED=<DEPLOY_ID>` and normal production
database/identity configuration. It checks existing deployment/provider identity
and applies additive onboarding migrations and their credential-retention
cleanup, recording schema/key digests.
This includes a unique tenant/app index supporting a scoped application foreign
key. Compose with a bounded pool acquisition timeout (for example 3 seconds);
repository transactions enforce 2-second lock and 5-second statement deadlines.
No automatic provisioning is installed.
The current provisioner requires `meta-onboarding-additive-v2`. Its additive
`0002_credential_retention.sql` preserves the immutable v1 migration and
schema/key metadata, records a separate immutable migration digest, and removes
old temporary envelopes for connected or already-offboarded applications.
Apply it to existing onboarding installations even if onboarding is now disabled.
Application offboarding atomically clears remaining scoped onboarding envelopes
with provider credentials before recording local credentials revoked; safe
assets, phases and audit evidence remain. A failed sweep stays pending. Older
installations without any onboarding schema remain supported; an installed but
not yet upgraded onboarding schema fails cleanup closed. The application row
fence prevents a late code exchange from persisting a token after offboarding.
This clears current local credential records, not backups or remote Meta tokens.
Provision the shared Meta webhook schema before enabling onboarding: its
indexed route-ownership table is also required for the pre-subscription
re-onboarding check.

## Official documentation checked 2026-12-16

### Finite Business Integration System User configuration evidence

Finite tokens are a supported **explicit configuration**, not the default and
not an expiry synthesized by Servinexa:

1. Meta's [Embedded Signup implementation, Step 2](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation)
   explicitly says to create a configuration from the
   **“WhatsApp Embedded Signup Configuration With 60 Expiration Token”** template.
2. [Facebook Login for Business, Get started / Create an app](https://developers.facebook.com/documentation/facebook-login/facebook-login-for-business#create-a-configuration)
   says: **“Choose the type of access token you want to request from your business
   clients, User access token or System-user access token, and the token
   expiration.”** The next paragraph explicitly states that selecting
   **System-user access token** yields a **business integration system user
   access token**.
3. That same page's **Comparison / Expiration and refresh** says BISU tokens
   **“Defaults to never expire”** — not that finite expiry is unsupported. Its
   [BISU token management API parameters](https://developers.facebook.com/documentation/facebook-login/facebook-login-for-business#bisu-token-api)
   separately document `set_token_expires_in_60_days`: **“When you generate a new
   token, set to true so that the token expires in 60 days.”** This is additional
   evidence of finite BISU support; this backend does **not** call that
   token-generation API.

The approved expiring configuration must actually be selected and Meta's token
introspection must return its real finite `expires_at`. A valid never-expiring
token (`expires_at:0`) is deliberately outside this implementation's approved
scope: it is rejected as unsupported asset proof, not treated as an expired or
revoked token. No artificial expiry, automatic token conversion, new approval
or broader acceptance is introduced. Documentation establishes that this setup
is supported, not that any particular configured Meta app has been approved.

### Other implementation references

- [Graph error handling](https://developers.facebook.com/docs/graph-api/guides/error-handling/)
  identifies the authentication and permission codes classified above. Its
  general retry guidance does not override this backend's one-use exchanges,
  subscription fencing or prohibition on redispatch after an unknown outcome.

- [Implementation](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation)
  documents v4 (v2/v3 deprecated October 15, 2026), current example Graph v27.0,
  five-minute code lifetime, HTTPS/domain allowlists and actual Login for
  Business configuration. The host UI must use exact trusted Meta message
  origins, not the permissive suffix check in the example, and never log codes.
- [Tech Provider onboarding](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-customers-as-a-tech-provider)
  specifies server-side `GET /oauth/access_token` and
  `POST /<WABA>/subscribed_apps`. Registration/PIN, test messages, calling,
  payment and credit sharing described elsewhere are deliberately excluded.
- [Manage accounts](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/manage-accounts)
  documents `debug_token`, the app ID, granular scope target IDs and the
  system-user Authorization header. Both required scopes and exact matching
  target IDs are checked server-side; sample `USER` tokens are intentionally
  rejected because this implementation requires a customer business integration
  system-user token. Finite token expiry is required; non-expiring configurations
  are not accepted. The customer uses the approved expiring-token configuration.

The host must independently configure and approve app webhook subscriptions,
including `account_update`, and the shared webhook callback. These prerequisites
are deployment/operator facts, not proofs returned by Embedded Signup.
