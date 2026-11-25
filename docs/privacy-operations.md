# Production privacy operations

These are production controls verified locally, **not deployment approval**.
No new policy, schema, cleanup or provider call is enabled in the accepted
installation by adding this code. Activate only after an explicitly approved
release and the relevant production acceptance checks.

Servinexa's privacy contact is `admin@servinexa.com`. Do not put request emails,
phone numbers, access tokens, conversations or identity documents in source,
operational command arguments, audit reasons or test evidence. Use opaque
case/evidence references and the minimum necessary protected case information.

The public MX records checked on 2026-11-24 route `servinexa.com` mail through
`route1.mx.cloudflare.net`, `route2.mx.cloudflare.net` and
`route3.mx.cloudflare.net`. This identifies Cloudflare as a mail-routing
recipient, not the final forwarded mailbox. Before publication, the business
owner must confirm the destination mailbox provider, access/monitoring and
mailbox/forwarded-copy retention. DNS resolution is not an email-delivery test
and does not establish those facts. No verification email was sent by this work.

## Retention principles

There is no invented universal retention period. The responsible operator
selects and approves category/scope-specific durations or retention criteria.
An approval is an accountable operating decision, not a legal-compliance
certification. Applicable jurisdiction, business instructions, service need,
security and outstanding recovery/dispute obligations must be considered.

Existing Runtime cleanup remains restricted to eligible terminal preview
histories under the explicitly approved
[Runtime retention catalog](runtime-journal-retention.md). It does not erase
WhatsApp/customer messaging history, publications, audit, billing or backups.
Do not extend this cleanup by deleting replay fences or changing baseline
migration bytes. Pending or ambiguous provider writes must not be redispatched
or erased to make a request appear complete.

Account disconnect, credential removal, application offboarding, deletion of
stored personal content and provider-side deletion are distinct operations.
Retained/unsupported categories must be reported honestly to the requester;
an incomplete operation must not receive a full-erasure confirmation.

## Guarded privacy requests

The application service in `apps/api/src/application/privacy.ts` is exposed only
through the offline `apps/api/src/bootstrap/privacy.ts` maintenance CLI. It adds
no anonymous endpoint, customer role or operational worker. The caller's actual
OS UID must match an operator in a root-managed policy; command-supplied operator
names cannot grant authority. The requester/creator and verifying operator must
be different allowlisted OS principals.

`SERVINEXA_PRIVACY_POLICY_FILE` selects an absolute, non-symlink root-owned policy,
mode `0600` or `0640` with an appropriately restricted operator group. It has
exactly `enabled`, `deployment`, `operators`, `retention`, `planSeconds` and
`exportLimit`. Missing configuration or the exact `{"enabled":false}` disables
the tool. An enabled policy contains:

| Field         | Meaning                                                                                                                                     |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `deployment`  | Exact existing deployment identity; do not rename stored identifiers                                                                        |
| `operators`   | 2–32 distinct `{uid, reference}` entries, references being UUIDv4                                                                           |
| `retention`   | Existing explicitly approved Runtime retention catalog, including exact tenant/app/environment assignments, ages, holds and approval expiry |
| `planSeconds` | Explicit 1–3,600 second confirmation lifetime                                                                                               |
| `exportLimit` | Explicit bound of 1–100,000 rows per exported category                                                                                      |

`tests/fixtures/privacy.ts` illustrates the structure with owned synthetic
identities and short ages; its values are not production defaults or approvals.
The installed database/role and deployment identity checks intentionally retain
their existing immutable names. Do not copy fixture credentials or identities
into production.

Schema provisioning is separate from application startup. After a fresh
independently restored backup and explicit approval, provision the existing
Runtime replay-fence schema first, then the additive privacy schema:

```sh
SERVINEXA_PRIVACY_SCHEMA_APPROVED=<existing-deployment-id> \
pnpm --filter @servinexa/api migrate:privacy
```

Use the approved deployment environment; never put credentials in the command.
The command verifies deployment/signing-key/database identity and the additive
migration digest. It does not activate a policy or perform a deletion.

The maintenance CLI accepts exactly one bounded JSON command:

```sh
node apps/api/dist/bootstrap/privacy.js '<command-json>'
```

Command fields are defined by `PrivacyCommand` in
`apps/api/src/application/privacy.ts`:

| `action` | Additional fields                                                           |
| -------- | --------------------------------------------------------------------------- |
| `create` | `requestId`, `evidenceRef`, `scope: {tenantId, applicationId, environment}` |
| `verify` | `requestId`, current `revision`, independent verification `evidenceRef`     |
| `hold`   | `requestId`, current `revision`, boolean `hold`, `evidenceRef`              |
| `plan`   | `requestId`, current `revision`                                             |
| `apply`  | `requestId`, planned `revision`, exact `confirmDigest`                      |
| `show`   | `requestId`                                                                 |
| `export` | None                                                                        |

Request/evidence references must be opaque UUIDv4 values. Keep the actual request,
authority checks and any personal information in separately protected case
handling; do not put those details in CLI arguments or ledger references.
Verification is an accountable operator decision backed by that evidence, not
automatic proof of the caller's relationship to a phone number.

The counted plan and application share the same bounded eligibility checks.
Only aged, completed, uniquely attributable Studio preview journals and their
simulation payloads are currently removable. The application locks the scope,
checks revisions, live approval and holds, then atomically writes permanent replay
fences, deletes supported payloads and appends hash-chained immutable audit.
Applying the same completed plan again returns its existing result without
deleting anything again. A scoped hold also blocks the existing Runtime retention
maintainer. Pending/unknown effects, active leases, unexpired confirmations,
ambiguous attribution, channel bindings or oversized scopes refuse safely.

**This is not WhatsApp/account-wide erasure.** Authored drafts, immutable
publications, audit, billing/usage and replay fences remain. Channel/provider,
identity/verification, connector/test and protected operator-review configuration
are unsupported by this deletion operation. External/provider copies and backup
expiry are separate. A successful operation therefore records **`partial`**, not
“fully erased.” Explain actual removed counts and every relevant retained or
unsupported category to the requester. Do not use a partial preview deletion as
evidence that a connected WhatsApp account's stored personal data was erased.
Those broader categories require a separate qualified procedure before claiming
full support or closing such a request.

Export the current protected ledger before backup recovery:

```sh
umask 077
node apps/api/dist/bootstrap/privacy.js '{"action":"export"}' \
  > /absolute/protected/latest-deletion-ledger.json
```

Keep its exact bytes and SHA-256 outside the older snapshot. Export is bounded
and deterministic, checks the audit chain/current request integrity, and includes
`schemaVersion`, `deployment`, `sequence`, `headDigest`, request decisions,
`replayFenceCount`, `replayFenceDigest` and `exportDigest`. No raw Runtime identity
list or personal message payload is exported. References remain protected
pseudonymous operational data, not a claim of anonymous data.

## Backup expiry

`scripts/privacy-backup-policy.ts` is an explicit offline file operation. It
does not schedule itself, connect to a database, run `pg_dump`/`pg_restore`,
delete provider copies or alter any deployment. Never run it against production
without approval. Keep the directory exclusive to its owner while operating.

The protected JSON policy must be a regular, non-symlink absolute-path file,
owned by the current operator and mode `0600`/`0400`. It contains exactly:

| Field                          | Required value                                                                 |
| ------------------------------ | ------------------------------------------------------------------------------ |
| `version`                      | `1`                                                                            |
| `deployment`                   | The exact existing deployment identifier                                       |
| `directory`                    | Canonical absolute backup directory, current-user owned, no group/other access |
| `retentionSeconds`             | Explicitly approved positive integer age, not a built-in default               |
| `restoreEvidenceMaxAgeSeconds` | Explicit maximum age of independent restore evidence                           |
| `approval`                     | `{reference, approvedBy, approvedAt, expiresAt}`                               |
| `backups`                      | 1–1,024 explicitly inventoried files                                           |

Approval timestamps are epoch seconds; approval must already be effective and
unexpired. References/approver IDs are opaque identifiers, not personal names or
email addresses. Each backup entry has exactly
`{name, sha256, createdAt, legalHold, restoredAt, restoreEvidence}`.
`restoredAt` and `restoreEvidence` are both `null` until an independent isolated
restore has actually succeeded; otherwise provide its epoch timestamp and
protected evidence SHA-256. These supplied facts are attestations, not a claim
that this file utility performed the restore.

Only direct `.dump` files with simple basenames are eligible. Each must be
current-user owned, owner-only, regular, non-symlink, singly linked and match its
approved SHA-256. Unlisted files are never discovered/deleted. Policy changes,
modified/replaced files, expired approval or an expired/mismatched plan refuse
the operation.

Expiry preserves every held file. It removes an old file only when another
**newer retained** backup has sufficiently recent independent restore evidence.
It never expires the only verified replacement. If approvals/evidence lapse,
cleanup stops rather than pretending the retention target was met.

After populating real protected paths, plan without changing files:

```sh
umask 077
node scripts/privacy-backup-policy.ts \
  --policy /absolute/protected/privacy-backups.json \
  --operation plan > /absolute/protected/backup-expiry-plan.json
```

Inspect the exact filenames/hashes, holds and retained replacement. To apply,
pass that plan's exact `digest` using `--confirm`, within five minutes and before
approval expiry:

```sh
node scripts/privacy-backup-policy.ts \
  --policy /absolute/protected/privacy-backups.json \
  --operation apply \
  --plan /absolute/protected/backup-expiry-plan.json \
  --confirm <reviewed-plan-digest>
```

The tool rechecks the inventory before unlinking, including approval and
replacement-evidence validity immediately before each removal. File expiry is
not a multi-file filesystem transaction: on an I/O failure, inspect/reconcile
the named inventory and record actual results before preparing a new plan.
Do not turn failure into a claim that every copy was erased. Unlinking is
logical filesystem removal, not a guarantee of forensic media erasure.

## Restoring a backup without resurrecting deleted data

Keep the latest protected deletion-ledger export and its independently recorded
SHA-256 **outside the snapshot being restored**. Do not recover the authoritative
ledger from the same older database backup and assume it is current.

Before any restored environment accepts traffic or starts operational workers:

1. Keep the restored database/application isolated and providers disabled.
2. Verify backup identity/hash and perform the actual restore separately.
3. Compare the latest external deletion evidence with the restored state.
   Reapply supported verified deletions, preserve holds and unresolved fences,
   and manually reconcile any unsupported category. Do not silently drop cases.
4. An authorized operator records a protected reconciliation attestation bound
   to this backup and the current external ledger; unresolved cases must be zero
   before this guard can accept that attestation.
5. Run the guard, then complete independent deployment/readiness acceptance.
   Its output alone never starts services or authorizes external traffic.

The attestation JSON has exactly
`{version, deployment, backupSha256, deletionLedgerSha256, completedAt,
completedBy, reference, result, unresolved}`. Use version `1`, the existing
deployment, actual SHA-256 values, an opaque operator/reference, the actual
completion epoch, `result: "reconciled"` and `unresolved: 0`. Submit within five
minutes. Never attest completion while there is an unresolved deletion/hold.

```sh
node scripts/privacy-backup-policy.ts \
  --policy /absolute/protected/privacy-backups.json \
  --operation check-restore \
  --backup <inventoried-backup.dump> \
  --ledger /absolute/protected/latest-deletion-ledger.json \
  --current-ledger-sha256 <independently-recorded-current-ledger-digest> \
  --reconciliation /absolute/protected/restore-reconciliation.json
```

This verifies exact hash/identity/freshness bindings and accepts an operator's
attestation. It **does not independently certify database erasure**, prove the
provided ledger is the newest external copy, or scrub an old backup. Preserve
the external ledger and independently validate actual reconciliation.
Reconciliation of supported deletion decisions does not change a request's
`partial` status or certify that its unsupported categories were erased.
Cloud snapshots, copied exports and provider backups require their own
inventories, policies and evidence; the file utility makes no claims about them.

## Local verification

```sh
pnpm build
pnpm exec vitest run tests/http/privacy.test.ts tests/http/privacy-backups.test.ts
node tests/postgres/run.ts --privacy
```

Owned synthetic files prove actual expiry, dry-run no-op, hold/replacement
preservation, stale evidence/approval refusal, changed-file rejection,
path/symlink/hard-link refusal, restore hash/reconciliation binding and fixed
secret-free CLI failures. Owned PostgreSQL tests prove actual scoped removal,
independent verification, holds, pending/unknown refusal, rollback, idempotency,
tenant isolation and permanent replay protection. They also take and restore an
actual owned `pg_dump` snapshot, show that older state has different deletion
evidence, and reapply verified decisions before attesting reconciliation.
These checks do not prove the live schema, policies or backup schedule are enabled.
