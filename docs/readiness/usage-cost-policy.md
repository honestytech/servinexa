# Bundled usage allowance and cost policy

**Status: proposed commercial/engineering policy; no tariff or price invented.**

Existing per-user AI credit accounting remains separate. Tenant conversation/
channel allowances and provider invoice reconciliation are new work, not current
`ai_credit_wallets` behavior.

**GCP supplement (2026-11-08):** [official pricing/scenario model](gcp-monthly-cost-model.md)
and [cost governance](gcp-governance-and-delivery.md) itemize infrastructure,
support and unknown provider fees. They set no commercial tariff. Cloud billing
budgets are alerts, not hard caps; tenant quotas/reservations and user AI wallets
remain distinct. Shared resource allocations are disclosed estimates, not
per-tenant GCP invoices, and require monthly actual-provider reconciliation.

## Tenant allowance model

Each approved plan records period/timezone (UTC monthly recommended), effective
version, separate channel allowance vector, warning thresholds, grace/overage
choice, authorized budgets and provider billing owner. Symbolic allowances
`A_USSD`, `A_WHATSAPP`, `A_WEB_CHAT` require tariff/load data and commercial
approval; no numerical allowance or equal-cost conversion is assumed.

| Channel | Platform meter | External cost evidence |
|---|---|---|
| USSD | New/closed sessions and accepted turns, transport failures tracked separately. | Carrier's actual contract billing unit (session/attempt/time or other agreed basis), network/code references and invoice records. |
| WhatsApp | Input/output identities, send attempts/submissions/receipts, template/category/locale/account references where available. | Selected provider's current invoiced units/categories/country and any approved partner fees; do not assume every platform message is chargeable. |
| Web Chat | Accepted unique customer turns and active sessions; system paging/replays distinguished. | Infrastructure/support allocation by approved accounting method, not a fabricated carrier tariff. |

One completed workflow may involve multiple chargeable channel events. Report
business completion separately from channel cost. Do not use a business reference
alone as a billing meter or count every worker retry as a new user turn.

## Metering and attribution

Durable scoped `UsageEvent` keys prevent duplicate platform charges for replay.
Record tenant/environment/binding/provider/period, event type/quantity,
provider correlation, rate-card version/currency and reconciliation state.
Development/preview use excluded or explicitly billed test buckets; never silently
deduct production allowances.

Reserve bounded allowance/budget before cost-incurring work; settle on verified
provider event/contract basis. Unknown provider billing remains provisional.
Multiple actual sends may incur multiple provider charges despite one platform
intent; reconcile rather than promising free retries. Provider fees billed
directly to a tenant are distinguished from platform-paid bundle consumption.
Never serialize secrets/customer message bodies into the billing ledger.

## Warnings, overage and abuse

Proposed warnings at 80%, 95% and 100% per channel and aggregate approved cost
budget. Audited plan resets/upgrades are versioned, not silent ledger edits.
Default overage policy pending approval: no automatic paid overage; restrict
new cost-incurring conversations after allowance/grace exhaustion.

Do not interrupt a committed/pending mutation, compensation recovery or
mandatory security notification merely because allowance was exhausted.
Use a bounded pre-reserved completion/recovery budget. Publish how low balance
affects each channel; a declined quota is not business success or a platform outage
if it follows the signed plan.

Optional paid overage requires explicit tenant agreement, unit/tariff visibility,
spend ceiling and cancellation terms. Abuse controls: rate/concurrency limits,
per-tenant/provider budgets, anomaly alerts, configurable workflow abuse controls,
offboarding/circuit breakers and manual review. Shared provider accounts must
not let one tenant spend another's allowance.

## Invoice reconciliation

Import provider usage/invoices through approved read-only exports/APIs; match
account, timestamp window, event/correlation, billing unit/category, currency and
rate version. Detect missing/duplicate records, free/paid distinctions, late
delivery, tax/FX and provider adjustments. Invoice corrections produce appended
adjustment entries with reason/approver; never rewrite settled history.

Proposed cadence: daily provisional reconciliation, monthly close after agreed
provider lag, dispute case for unmatched amounts. Thresholds and FX/tax policy
are commercial decisions, not supplied prices. Report provisional versus final
charges, bundle remaining and platform-paid versus customer-paid amounts.

Launch blockers: actual carrier/provider tariffs/invoice access, tenant allowance
plans, overage/grace terms, billing ownership, test-account cost treatment,
metering/replay tests and reconciliation/support evidence.
