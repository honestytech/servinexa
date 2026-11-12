# Reserved offline capability-free conversations

Disabled by default. This is a separate signed reservation protocol, not a
conversion of `/1` telemetry, `/2` settlement or online HTTP WebChat.

The supported source is an actual managed-approved, capability-free hybrid
WebChat package. Central reserves units against the actual immutable commercial
plan/period under the existing billing transaction lock. Managed admission counts
actual usage **plus reserved units** for included allowance, overage rounding and
spend-cap checks. Reservations are not billed conversations. Exact root-signed
grants pin publication/definition, business approval, enrollment, machine,
release/runtime digest, commercial entitlement/period/pricing and market profile.
Current Production workspace/Operator/lifecycle/market approvals are checked
before issue. Execution cannot extend the current enrolled offline lease.

## Protected configuration and operations

`SERVINEXA_HYBRID_OFFLINE` accepts `disabled` (default) or
`reserved-capability-free-web-chat`. Enabled mode requires
`SERVINEXA_HYBRID_OFFLINE_APPROVED="$DEPLOY_ID"` and an absolute protected
`SERVINEXA_HYBRID_OFFLINE_CONFIG_FILE` (owner-private, no symlinks, at most64KiB):

```json
{
  "schemaVersion": 1,
  "deployment": "<DEPLOY_ID>",
  "pins": [{
    "authority": "<complete existing HybridConversationAuthority object>",
    "marketProfileId": "<actual approved profile>",
    "maxUnits": 16,
    "maxOfflineSeconds": 60,
    "maxReservedSpendMinor": "0",
    "reconcileUntil": 2000000000
  }]
}
```

The authority is an object, not the illustrative string. Exact actual ledger and
business digests are required. Limits are per reservation (1–256 units,
1–3600seconds); the actual period allowance/spend cap additionally bounds all
reservations and managed starts together. Reconciliation cutoff must be at least
the authority expiry and at most90days later. Existing approved hybrid delivery,
collector pins, enforced commercial entitlement/metering and market catalog are
required; no machine enrollment alone supplies business/billing authority.

Explicit optional provisioning:

```sh
SERVINEXA_HYBRID_OFFLINE_SCHEMA_APPROVED="$DEPLOY_ID" \
  node apps/api/dist/bootstrap/provision-hybrid-offline.js
```

Requires existing deployment/key metadata, billing schema, dedicated
`servinexa_demo` role/database and immutable-record function. It adds reservation,
receipt, conflict and acknowledgement tables plus an optional reserved-unit
counter. Startup verifies the migration digest; no startup DDL or activation.

Authenticated exact collector routes:

- `POST /control/api/hybrid/offline/reserve`:
  `{reference,id,units}`; returns `servinexa.hybrid-offline-reservation/1`
  root envelope. Reusing the id with changed scope/quantity/policy conflicts.
- `POST /control/api/hybrid/offline/reconcile`: machine-signed
  `servinexa.hybrid-offline-export/1`; returns root-signed
  `servinexa.hybrid-offline-ack/1`, exact export/reservation digests and accepted/
  quarantined slot arrays. Duplicate exports return their original durable ack.

Extracted Node26 Runtime commands (state/config/key files stay owner-private):

```sh
node "$pkg/runner.ts" offline-reserve "$trust" "$state" "$grant" "$machine"
node "$pkg/runner.ts" start-offline "$trust" "$state" "$grant" "$machine"
node "$pkg/runner.ts" step "$trust" "$state" "$event" "$machine"
node "$pkg/runner.ts" offline-export "$trust" "$state" "$grant" "$machine"
node "$pkg/runner.ts" offline-ack "$trust" "$state" "$export" "$ack"
```

Each start durably consumes a slot before canonical initialization. The slot has
one deterministic conversation identity. Its queued receipt is machine-signed
at that durable claim, including the exact reservation digest, before export.
A crash after claim can burn a slot;
it never grants a replacement. Acks remove only exactly accepted queued receipts,
never reset consumed slots; quarantined evidence remains pending.
Exports batch at most128 receipts and at most64KiB. Repeat export/reconcile/ack
until the queue is empty; acceptance never drops an unexported receipt.
The bounded local ledger holds at most32 reservations and256 receipts per
reservation. Capacity refuses new authority consumption; it does not erase
consumed identities to make space.

## Freshness, forks and period finalization

Offline revocation cannot be observed instantly. Authority ends at the earliest
approved reservation, publication, enrollment, release, market or current offline
lease expiry. Host clock/key custody and owner-private state are trusted software
assumptions, **not hardware anti-fork attestation**. Clones can replay the same
conversation identity, but cannot obtain additional distinct signed slot
identities. Changed receipts for one slot quarantine the reservation without
rebilling; immutable evidence remains for independent operator investigation.

Unreported slots are never automatically released, including after expiry.
Unresolved reservations fence invoice finalization. Valid late receipts can
therefore post exactly once to their original ended period without rewriting a
closed invoice; the immutable receipt records its late-period status. A source
whose period is already invoiced is refused at reservation time. Unexpected
closed-period receipts, missed cutoffs and forks create immutable correction
evidence and retain the hold. They do **not** invent an automatic monetary debit,
credit or reopen an invoice. Independently approved financial adjustments use
the existing BillingService operator adjustment workflow; automatic linked
closed-invoice adjustments and safe release of lost/unused slots remain separate
engineering/policy work.

**Offline HTTP is unsupported and refused**, including genuinely root-signed
grants for phone-authorized publications. No cached online permission is widened.
Fresh real customer-owned Verify remains required per confirmed HTTP action.
Delegated offline phone/HTTP authority, private networking, gateway activation,
legal invoicing/payment settlement and hardware attestation are not supplied by
this feature.

Owned proof: `node tests/postgres/run.ts --hybrid-business` and
`node --test tests/hybrid/offline.test.ts`.
