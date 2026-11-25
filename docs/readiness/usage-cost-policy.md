# Production billing and usage policy

**Status: independent customer pricing/operator costs and manual billing/reconciliation implemented in local source; production activation and automation remain gated.**

DR Congo is the initial market; the product must expand across Africa and
internationally. The launch offer below is not a worldwide tariff or tax rule.

Existing per-user AI credit accounting remains separate. Tenant conversation/
channel allowances have their own ledger and admission path. Operator expense
reconciliation uses a separate company ledger, not `ai_credit_wallets` behavior.

## Production commercial account

Billing belongs to the customer/workspace, not an author's AI wallet or a
separate verification case per app/channel. Local source has versioned
plans/periods, append-only entitlement and usage records, draft invoice
calculations/adjustments and opt-in Production admission.
`SERVINEXA_BILLING_METERING=managed` meters first durable managed conversations
atomically with their sessions and period counters. Replays, admitted
continuations, Sandbox and author previews do not create another platform charge.
Included allowances, explicit capped opt-in overage and exact cumulative rounding
are enforced before admitting another managed conversation.

`SERVINEXA_COMMERCIAL_ONBOARDING=workspace` enables operator workspace profiles,
immutable offers, exact-version Developer acceptance and auditable activation.
EN/FR customer/operator surfaces use typed APIs; disabled configurations remain
explicitly unavailable, without invented prices or payment forms.
The new manual settlement and operator expense features are not deployed or
activated. Automated collection, legally approved numbering/tax configuration,
automatic carrier receipt ingestion, full renewal/amendment/proration automation
and general remote Runtime usage evidence remain gates.
Operational counters alone are not invoice evidence; provider charging has its
own contractual units and reconciliation requirements.

Money and quantities remain exact strings/BigInt. New plans use the pinned
`ISO4217-SIX-2026-09-17` currency/minor-unit policy, not mutable ICU display defaults;
accepted snapshots remain authoritative during replay, invoicing and adjustment.
`unit_divisor` represents
aggregate rates such as a price per 1,000 conversations; `period_half_up` rounding
uses cumulative period deltas so split invoices do not multiply rounding charges.
No plan, currency, rate, tax or collection is enabled implicitly. Draft invoices
are explicitly not legal tax invoices or payment receipts. Commercial expiry or
suspension denies new admissions without stranding previously admitted work;
independent security, verification and release revocations remain enforced.
Read-only status/admission does not take the finance write lock; publication
admission reuses the guarded database client. Period/invoice accounting uses
scoped queries and additive indexes rather than scanning all-time tenant history.

## Manual settlement and independent operator expenses

Customer `CommercialPlan` versions never derive their prices from operator
tariffs. A financial `service_tier: trial` requires zero subscription and usage
rates, a positive bounded included allowance, no overage, a zero spend cap and
provider fees included in the subscription. This does not implement real-SIM
admission or allowlisting. Trial operator usage can still incur company expenses.

Customer billing APIs add Operator-only issuance, incoming payment evidence,
payment allocations, whole-allocation reversals, credit notes, external refund
evidence and reconciliation. Issuance requires a current assessed snapshot,
rechecks configured invoice approval and freezes the invoice source. The issuer,
legal number, approval, issue date and due date must be supplied explicitly.
The platform does not grant legal approval or invent statutory numbers.
Post-issue corrections use approved credit notes, not edits to the invoice.

Payments must match the invoice payer, currency and minor-unit exponent.
Allocations are transactionally bounded by both the invoice debt and available
receipt funds. Reversals release allocated funds; refunds are bounded to
unallocated, unrefunded funds. Credits after payment expose a credit balance;
credits/refunds do not restore Runtime budgets. These records document external
transactions and never initiate a payment or refund.

The separately stored `servinexa_operator_billing_records` ledger and
`/control/api/billing/operators/:operator/...` APIs are Operator-only. Wholesale
tariffs carry their own agreement, currency, effective window, fixed period fee,
included units and explicitly supplied flat, graduated or all-volume bands.
Periods aggregate attributed receipts across workspaces, applying one period
fee and one exact half-up rounding calculation. No cost is automatically passed
through to customers; no FX rate or margin is inferred.

Receipt entry is **manual audited ingestion**, not an automatic gateway/CDR
feed. Each receipt names an existing workspace/application and evidence; an
optional managed customer-usage link must match its workspace, application,
quantity and occurrence time. Duplicate receipt/source references reject.
Ended periods close into immutable snapshots and reject later new usage.
Late discrepancies remain explicit statement/reconciliation evidence.
Statements record operator tax independently of customer tax. Reviews report
`matched`, `open` or `variance_approved`; approval requires the exact signed
subtotal difference, an explicit quantity-discrepancy acknowledgement when
needed, and approval/reason evidence. Approved variance is never labeled a match.
Outgoing payment evidence cannot exceed the operator statement total.

The Operator commercial panel provides structured EN/FR forms for these
workflows and a separate internal operator-ledger selector. Customer billing
shows only workspace-scoped issued documents, receipts, allocations, credits,
refunds and reviews. Invoice/payment balances are refreshed from the server;
historical reconciliation is not presented as current settlement. All writes
revalidate the actor inside the ledger transaction. Immutable document/source,
external receipt and reversal indexes fence duplicate concurrent requests.

`billing/0005_commercial_reconciliation.sql` is an additive, explicitly
provisioned migration; earlier migrations remain unchanged. Existing billing
schema verification requires its matching digest when billing is enabled.
The new source does not apply migrations at startup or change protected
production configuration. `/billing/config` advertises
`manual_settlement_enabled` and `operator_costs_configured`; the existing
`collection_enabled: false` continues to mean no automated collection.
Deployment must provision/verify the approved schema before starting a
billing-enabled build. No live migration, billing activation, payment provider
or production business-data change is included in this implementation.

## Assessed invoice snapshots (local source, not issued invoices)

The existing `/control/api/billing/tenants/:tenant/invoices` operation remains a
plan-currency draft calculation with `tax_calculation: not_performed`. It must not
be presented as a tax-assessed or issued invoice. Do not duplicate its usage
claims, period allowance or cumulative usage-rounding ledger.

The dedicated billing HTTP adapter additionally exposes operator-only
`POST .../invoice-bases` and `POST .../invoice-snapshots`. Existing scoped,
authenticated `GET .../records/invoice_basis` and
`GET .../records/invoice_snapshot` expose their immutable history/details.
The source implementation checks independently configured approval evidence;
it neither grants legal approval nor establishes the truth of an identity or tax
decision. An Operator-entered approval reference or checked acknowledgement is
not sufficient authority.

`BillingService` accepts a server-injected `InvoicePolicy` (sixth constructor
argument, after the existing metering flag). Without it, new bases and new
assessed snapshots fail with `BILLING_POLICY_UNCONFIGURED`; ordinary draft
invoices, existing entitlement admission, historical reads and exact successful
retries remain unchanged. No payment or invoice prerequisite is added to
commercial activation.

`ConfiguredInvoicePolicy` takes an explicitly approved, versioned and expiring
configuration: exact approved seller identity versions, buyer jurisdictions,
supported source/target currencies and exponents, allowed FX sources, and
tenant-scoped assessments of the **exact complete basis**. A claimed decision
reference, arbitrary seller, unsupported currency, changed payer/period/FX/tax,
missing/expired assessment or ambiguous duplicate approval cannot pass.
Even zero tax requires its own approved assessment; no country, including DRC,
implies VAT, exemption or cross-border treatment. The existing pinned currency
precision checks and exact half-up arithmetic still apply.

Approval is checked both before storing a new basis and before each new
snapshot; snapshots additionally retain `policy_approval` with policy version,
assessment reference and approval/expiry times. Legacy snapshots may lack this
field and are never rewritten. Configuration is trusted backend input, not a
customer/Operator HTTP approval endpoint. The composition root must explicitly
inject the policy; no approval configuration, business decision, migration or
live deployment is created automatically.

The protected adapter is `apps/api/src/config/commercial-policy.ts`.
`commercialPolicies(env)` reads only the optional
`SERVINEXA_COMMERCIAL_POLICY_FILE` and returns
`CommercialPolicyConfiguration | undefined`, whose exact optional properties are
`invoicePolicy?: InvoicePolicy` and `commercialPolicy?: CommercialPolicy`.
Absence does not read a default file or enable/disable other serving features.
The parent configuration/composition must explicitly connect those properties:

```ts
const policies = commercialPolicies(env);
// Existing repository, validation and metering parameters are unchanged.
const billing = new BillingService(
  repository,
  clock,
  validateActor,
  isCredential,
  meteringEnabled,
  policies?.invoicePolicy,
);
const onboarding = createCommercialOnboarding({
  ...existingCommercialDependencies,
  ...(policies?.commercialPolicy
    ? { commercialPolicy: policies.commercialPolicy }
    : {}),
});
```

The selected file must have an absolute canonical path, be a regular,
single-link file owned by the process user, have owner-read permission and no
execute/group/other permissions, and contain at most 256 KiB. Symlink files and
symlink path components are refused; reads use a bounded descriptor buffer.
Malformed/unsafe selected files produce only
`Invalid protected commercial policy configuration`, without the selected path,
identity, policy content or underlying exception.

The closed JSON root is exactly
`{"schema_version":1,"invoice":null,"commercial":null}`: each nullable block may
instead contain the complete `ApprovedInvoicePolicy` or
`ApprovedCommercialPolicy` structure exported by
`application/commercial-policy.ts`. No fields are inferred or defaulted.
Duplicate JSON keys, unknown/missing nested fields, unsupported precision and
ambiguous duplicate approval keys are rejected. Limits are 64 sellers,
jurisdictions, currencies and FX sources; 256 assessments and qualifications;
512 market tuples; 100 scope tuples per qualification; and existing bounded
identity/basis/profile fields. Explicit `unapproved`, future or expired decisions
are structurally loadable but cannot approve gated operations. Either `null`
block stays unconfigured. Keep these private files outside source control;
loading them never establishes the validity of the supplied real-world decisions.

### Governed market-profile catalog

The same protected file also accepts a closed version-2 root:

```json
{
  "schema_version": 2,
  "profiles": [],
  "assignments": []
}
```

`CommercialMarketCatalogDocument` in
`apps/api/src/application/commercial-market-catalog.ts` defines the complete
authoring contract. Each immutable profile has `id`, `status`, `approval_ref`,
`approved_at`, `expires_at`, `defaults`, `invoice` and `commercial`. The two
nullable policy blocks retain the existing exact-basis assessment and
exact-profile qualification contracts, not a generic approval bypass.

`defaults` requires an exact seller identity, buyer jurisdiction, currency and
minor-unit exponent, explicit FX and assessed tax objects (the existing
`InvoiceBasis` shapes), payment terms, exact `eligibility` market tuples and a
`retention_profile_ref`. Defaults are reviewed constraints/templates, not
automatic authority: new invoices still require the independent exact
tenant/period/payer/basis assessment; offers still require exact qualification.
For a commercial-only profile, set `invoice`, `defaults.seller`, `defaults.fx`
and `defaults.tax` explicitly to `null` together. This keeps invoicing
unconfigured without inventing finance decisions merely to author a market.
Commercial tax terms still require the exact reviewed offer qualification;
null assessed tax does not imply zero tax, exemption or an assessed invoice.
A different seller, target currency, FX/tax choice, commercial jurisdiction,
provider/region/placement scope or retention reference fails closed. Source
currencies remain separately allowlisted in the invoice policy. No DRC, USD,
provider, rate, exemption or retention duration is supplied by the catalog.
Changing defaults requires a new profile ID and explicitly reviewed assignments;
issued records and accepted offers are never rewritten.

Assignments contain exactly `tenant_id`, `application_id`, `environment` and
`profile_id`. `application_id: null` means workspace scope **only**, not all
applications; environments are exact `sandbox` or `production`. There are no
wildcards, country inference, precedence or fallback. Duplicate assignment keys,
duplicate profile IDs, dangling references and unknown fields reject loading.
An empty catalog is safe but cannot authorize any new gated operation. Limits
are 64 profiles, 512 assignments and the existing 256-KiB whole-file bound.
Missing, ambiguous, unapproved, future or expired selection rejects the relevant
operation without making unrelated serving dependent on a market decision.

`CommercialPolicyConfiguration` additionally exposes
`marketCatalog?: CommercialMarketPolicyCatalog` (implemented by
`CommercialMarketCatalog`). Version 2 automatically returns
`invoicePolicy` and `commercialPolicy` routers for the exact
`{ tenant_id, application_id: null, environment: "production" }` assignment on
every call, so the existing BillingService sixth argument and onboarding
`commercialPolicy` injection work unchanged. App-only assignments cannot grant
workspace billing authority. Profile expiry is rechecked on every policy call,
not merely at process startup; returned approval windows are intersected with
the market profile window and policy provenance includes the selected profile ID.

For app-aware provider/release/operations code, use
`marketCatalog.select(context, now)` with a **server-derived**
`CommercialMarketContext`:

```ts
const selected = config.commercialPolicies?.marketCatalog?.select(
  {
    tenant_id: trustedTenant,
    application_id: storedApplication.id,
    environment: storedApplication.environment,
  },
  clock(),
);
// Resolve selected.defaults.retention_profile_ref through operations retention.
```

The returned `SelectedCommercialMarket` contains `profile_id`, `approval_ref`,
`approved_at`, `expires_at`, a copied exact `context`, copied `defaults` and optional scoped `invoicePolicy` /
`commercialPolicy`. Selected policies reject another tenant and recheck expiry.
Do not inject an application/Sandbox selection into the global workspace
Production services, accept a frontend-supplied scope as authority, or treat
selection as a provider release. Application/provider admission and retention
execution must compare their stored context against this exact selection at
their own boundary. This catalog owns no purge worker or second retention
engine, and a retention reference alone is not evidence that deletion ran.

Native/provider admission should use the canonical
`marketCatalog.assertEligible(context, connection.market_id, requestedScope, now)`
instead of duplicating market approval logic. `requestedScope` is a complete
`CommercialMarketScope` derived from trusted connection/application metadata
(country, sector, channel, provider, Runtime placement and processing region).
It requires the selected profile ID to equal `connection.market_id`, an exact
eligible tuple in that profile's defaults, and an independently approved current
tuple in its commercial matrix. It shares the same matrix assertion as commercial
qualification and returns the intersected profile/policy/market approval window.
No v1-policy or workspace fallback is attempted for a missing app assignment.
This assertion does not bypass ProductionService activation, provider asset/
revision checks, exact version/fingerprint grants or capability authorization.

Local regression coverage exercises protected version-2 file loading, billing
HTTP record/assessment boundaries, real BillingService/onboarding constructor
use, and the composed PostgreSQL offer/acceptance/metered-admission path.
Existing version-1 and browser fixture configuration remains supported.

The existing Operator commercial panel now includes explicit identity/basis
configuration and a separate assessed-snapshot action through the typed billing
client. It requires Operator access and enabled billing configuration; opening
the disclosure loads its independent configuration, even for an older workspace
without commercial onboarding enabled. A closed disclosure makes no billing
configuration or private-record requests.
All identity, currency/exponent, FX and tax decisions are supplied, not guessed
from a profile, country or browser locale; zero tax still requires the unchecked
external-assessment acknowledgement and supplied decision reference. The form
supports one optional supplied tax identifier per party; retained records can
display all identifiers supported by the contract. Draft/basis selectors are
bounded and paginated, with full references in copyable technical details.
Unchanged uncertain retries retain their request ID; snapshot creation is never
triggered by editing or saving a basis.

The shared billing record panel distinguishes original unassessed drafts from
assessed **draft** snapshots. Both Operator and customer read-only views retain
accepted currency/exponent arithmetic exactly, expose reviewed seller/buyer,
tax/FX/rounding and as-of adjustment evidence, and offer the full immutable JSON
under technical disclosure. EN/FR presentation translates labels, not authored
identities, terms, references, ratios or currency codes. Language changes preserve
unsaved configuration. No customer role gains finance writes.

An immutable basis ID versions the seller and payer/buyer identities together
with their external identity-version references, legal names, billing addresses,
jurisdictions and explicitly supplied tax identifiers (an empty list makes no
registration claim). It also pins the billing period, customer/sponsor payer,
external finance approval reference, payment terms, invoice currency/exponent,
FX source/reference/effective time and explicit tax assessment/reference/time.
No current workspace profile or current FX lookup is consulted during replay.
The basis applies to the specified period/payer only and cannot be changed in
place. A changed identity, assessment or FX decision requires a new basis ID.
Identity versions are also retained as tenant-scoped `invoice_identity` records
under their `version_ref`, readable through the same records API. Reusing an
identity version with different identity content fails with
`BILLING_IDENTITY_VERSION_CONFLICT`; a failed basis transaction does not leave
partial identity versions behind. Seller/buyer roles may reference the same
unchanged entity, but do not grant any workspace or provider access.

FX is an exact positive integer ratio of **invoice-currency major units per
plan-currency major unit**, never a floating-point rate. Same-currency FX must
be explicitly `1/1`. New invoice currencies use the pinned ISO policy; the
accepted source plan's exponent and an accepted basis's exponent remain
authoritative for their respective amounts, including older accepted plans.
`invoice_subtotal_then_tax_half_up` converts the source draft's subtotal plus
its as-of signed plan-currency adjustment balance, rounds once to invoice minor
units, then calculates and half-up rounds the explicit tax ratio on that
converted subtotal. The bounded nonnegative subtotal, tax and total remain
exact integer strings. Original usage lines/rates stay in source currency;
they are embedded unchanged, not mislabelled as converted per-line amounts.

The supported tax calculation is deliberately narrow: one externally assessed,
tax-exclusive, invoice-wide ratio on the complete adjusted subtotal. A zero
ratio still requires `status: assessed`, a treatment description and decision
reference. Missing/pending assessment fails closed; the service supplies no
VAT rate, exemption, reverse-charge decision, registration or jurisdictional
rule. Mixed taxable lines, tax-inclusive pricing, compound/withholding taxes
and other arrangements require a separately qualified calculation boundary,
not an invented generic tax result.

A snapshot embeds the exact original draft record, full approved basis record
(including operator/time provenance), as-of adjustment balance and calculated
invoice-currency totals. Later profiles, basis versions, rates or appended
adjustments cannot rewrite it; an explicitly requested new snapshot ID can
capture later reviewed state. Existing adjustments remain plan-currency draft
corrections, not legal credit notes, converted adjustments or payment events.
These records remain `status: draft`, `legal_number: null` and
`collection: not_enabled`; they do not issue statutory numbers, collect money,
settle balances, schedule payment or authorize Production.

Schema qualification requires the **new additive**
`billing/0004_invoice_snapshots.sql`, registered and source-hash checked by
the existing explicit billing provisioner. Accepted migrations are unchanged.
Startup verification refuses a missing or mismatched fourth migration; no
request applies DDL. Existing isolated fixture bootstraps that manually list
billing migrations must include this migration and its digest before calling
`verifyBillingSchema`. Deployment/provisioning still requires separate approval.
Frontend presentation and finance operations must distinguish unassessed drafts
from assessed draft snapshots; statutory issuance, qualified seller/customer/tax
approval, actual FX policy/source approval and payment integration remain
external operational/lifecycle gates.

## Onboarding-to-renewal model

Recommended commercial structure: one workspace subscription with included
usage and explicitly approved, capped overage. Keep AI credits and provider
charges separate. These are product rules being implemented, not approved prices.

| Stage                  | Required behavior                                                                                                                                                              |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Sandbox signup         | No business documents, payment method or production invoice; enforce shared free-resource limits                                                                               |
| Production preparation | Record the workspace approval and external verification reference; agree billing entity, plan version, currency, tax treatment, payment terms and Runtime placement            |
| Commercial activation  | Authorized agreement/entitlement plus independent technical/release approval; a card is not required for an agreed invoice-first contract                                      |
| Runtime admission      | Check locally available entitlement and reserve allowance before admitting new billable conversations; no synchronous payment-provider calls                                   |
| Runtime accounting     | Record one durable event per unique admitted production conversation; retries, internal steps, Sandbox and author previews do not create new platform charges                  |
| Period close           | Show subscription, included/extra usage, hosting/licence and agreed provider pass-through separately; review provisional amounts, taxes and adjustments before final invoicing |
| Renewal or overdue     | Apply agreed renewal, warning, grace and new-admission restrictions; preserve already admitted work, recovery and agreed export/read access                                    |

Use an explicit plan metric such as `production.conversation.started`, pinned to
the agreed channel/binding and billing period. A conversation is admitted only
when its initial durable state is accepted; a rejected request is not a billable
conversation. Provider sessions/messages may use different contractual units.
Keep operational turn/step/latency metrics, but do not silently turn them into
extra invoice lines. A new cross-channel conversation is a separate unit only
under disclosed plan semantics; a replay is never a new unit.

Managed GCP pricing may include an agreed hosting component. On-premises pricing
uses the Studio/workspace subscription plus explicitly agreed Runtime licensing,
installation and support; do not charge managed-GCP execution hosting for work
that runs on customer hardware. Keep bounded work/session/concurrency limits
even where the commercial unit is a conversation.

Offline customer Runtimes need enrolled identities and signed, sequence-checked
aggregate usage with deduplication and acknowledged delivery. Never treat missing
telemetry as zero usage, transfer raw conversations for billing, or invent an
on-premises usage total. A fixed licence/support arrangement is an option until
usage evidence and offline terms are qualified.

The optional [central hybrid collector](../environments-and-runtime-placement.md#optional-central-nonbillable-telemetry-collector)
now durably deduplicates signed `servinexa.hybrid-usage/1` exports and returns
root-signed acknowledgements consumable by the packaged Runtime. It is
disabled by default, requires protected deployment/scope/enrollment/machine-key,
release, collector-identity and approval-window pins, and stores immutable
telemetry receipts **outside the billing ledger**. These exports remain
`nonbillable-telemetry`: no exact approved remote business/channel authority,
market commercial policy, contractual remote meter, period/rate allocation or
invoice settlement is established by this path. Missing exports are not zero
usage, and signed receipts do not prove remote completeness or authorize
customer/end-user operations.

An independently approved [managed hybrid conversation settlement](../environments-and-runtime-placement.md#optional-managed-hybrid-conversation-settlement)
path now supports only explicit packaged starts of genuinely approved,
capability-free hybrid Web Chat publications. `/2` requires a root-signed exact
protected commercial authority, current actual Production/market/publication/
enrollment checks and immutable entitlement/period/plan digest pins. Source events,
central `BillingUsage`, period counters and signed receipts share one PostgreSQL
commit; concurrent/restarted replay does not rebill and allowance/overage refusal
rolls back the full export. Only signed accepted events leave its distinct
packaged queue. `/1` is never converted. This is not human/channel authentication,
business-action authority, hardware attestation, complete remote reconciliation,
statutory invoicing or payment settlement. Offline starts do not reserve central
allowance; unaccepted/expired exports remain pending, not automatically repriced.

## Draft launch offer

These are recommended starting hypotheses, **not approved or activated tariffs**.
Validate hosting, support, workload limits and pilot demand before selling them.

| Offer                    | Proposed subscription                | Included production conversations                  |
| ------------------------ | ------------------------------------ | -------------------------------------------------- |
| Sandbox                  | Free within enforced resource limits | None; mock preview only                            |
| Starter, managed GCP     | USD 99/month                         | 10,000/month                                       |
| Growth, managed GCP      | USD 299/month                        | 50,000/month                                       |
| Enterprise / on-premises | Customer-specific quote              | Agreed capacity, licence/support and rollout scope |

Proposed optional overage: USD 10/1,000 additional Starter conversations or
USD 5/1,000 Growth conversations, only with explicit acceptance and a spending
ceiling. Define inactivity/session duration and workload/fair-use bounds before
offering a conversation allowance. Provider charges, AI credits, custom
integrations and professional services are excluded unless the order says otherwise.

Use a USD commercial pricebook; support compliant CDF invoicing/settlement where
appropriate. Record invoice currency, agreed FX source/rate/effective time and
rounding; never invent a conversion or silently change an issued invoice.
Finance must approve invoice-currency and foreign-exchange treatment.

Recommended terms: monthly subscription in advance; approved usage overage in
arrears; bank transfer first. Verified enterprise accounts may receive Net 15
terms, with a proposed seven-day grace period before restricting new admissions.
First-period payment or an explicitly approved credit arrangement precedes
commercial activation. Mobile-money/card collection requires a separately approved
payment integration. Annual discounts, refunds and early termination need agreed
terms; no automatic debit is authorized.

DRC's standard TVA rate is 16% according to
[PwC's DRC tax summary](https://taxsummaries.pwc.com/democratic-republic-of-the-congo/corporate/other-taxes).
That does not establish applicability to Servinexa or every customer: confirm
supplier registration/location, customer jurisdiction, exemptions, reverse charge
and invoicing obligations with qualified tax advice. Show applicable tax separately;
do not hardcode a universal 16% charge or assume zero tax across borders.

## Multi-market expansion

Version pricebooks by selling entity, market and ISO currency; preserve the
accepted plan/rate snapshot for an existing billing period. Use exact decimal
arithmetic, currency-specific minor units and explicit rounding/FX rules.
Regional offers must not silently reprice an existing customer.

Separate billing/legal country, preferred language, display/settlement currency,
Runtime location and tax residence. A `.cd` domain, USD invoice or GCP region
does not determine the customer's tax treatment or processing obligations.
Configure jurisdictional KYC/evidence and qualified tax decisions independently.

Payment methods are scoped provider adapters, not country-specific branches in
the Runtime. New regions require supported settlement/refund capabilities,
provider terms, tax/invoice review, residency/subprocessor assessment and
localization/support evidence. English/French are the initial UI languages,
not a claim that all African or worldwide languages/providers are supported.
Keep the same generic engine and tenant boundaries across regional rollouts.

Before commercial launch, approve:

- A versioned order/plan: currency, billing period, platform fee, included usage,
  seats/apps/Runtime limits, support tier, effective dates and signed terms.
- Managed-GCP hosting versus on-premises licensing, installation, upgrades and
  support responsibilities. Customer-owned hardware does not imply free software.
- Who pays each channel provider. Customer-paid provider charges stay outside
  the Servinexa invoice; bundled/pass-through charges require explicit agreement,
  actual tariffs and reconciliation. Do not silently assume either model.
- Payment terms/methods, invoice numbering, applicable tax treatment, refunds,
  credits, disputes, renewal, cancellation and finance approval. Obtain qualified
  accounting/legal review; no tax rate or payment provider is selected here.
- Spending caps, warning/grace policy and the exact effect of overdue accounts.
  Never silently enable paid overage, automatic collection or a new tariff.

An invoice-first pilot can use agreed commercial terms and reviewed invoices
before automated payment collection. Do not collect card credentials in Studio;
any future online collection should use an approved hosted payment provider.

The proposed admission rule is workspace verification **and** active commercial
entitlement **and** valid technical/release authorization. The current source
gate is explicitly opt-in; enabling it is not deployment authorization.
Payment-provider calls must not sit in
the synchronous USSD/Runtime path; an on-premises Runtime needs scoped, bounded
entitlement freshness/offline policy. Billing failure must not discard admitted
work, unresolved effects or recovery evidence.

Lifecycle acceptance must cover plan changes/proration, expired trials,
duplicate/out-of-order payment callbacks, overdue/grace recovery, cancellation,
export and read-only access under agreed retention terms. Keep financial
adjustments append-only, scoped and auditable; finance permissions are separate
from ordinary authoring and document review.

**GCP supplement (2026-11-08):** [official pricing/scenario model](gcp-monthly-cost-model.md)
and [cost governance](gcp-governance-and-delivery.md) itemize infrastructure,
support and unknown provider fees. They set no commercial tariff. Cloud billing
budgets are alerts, not hard caps; tenant quotas/reservations and user AI wallets
remain distinct. Shared resource allocations are disclosed estimates, not
per-tenant GCP invoices, and require monthly actual-provider reconciliation.

## Tenant allowance model

Each approved plan records its period (UTC monthly recommended), version,
workspace-wide included production conversations, explicit overage/cap and billing
owner. Warning/grace and per-channel operational budgets require their own
implementation/approval. They do not silently become extra platform billing
units. Provider contracts may define different units; never assume equal-cost
conversion between USSD sessions, WhatsApp messages and Web Chat turns.

| Channel  | Operational/provider attribution, not extra platform charges                                                              | External cost evidence                                                                                                                           |
| -------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| USSD     | New/closed sessions and accepted turns, transport failures tracked separately.                                            | Carrier's actual contract billing unit (session/attempt/time or other agreed basis), network/code references and invoice records.                |
| WhatsApp | Input/output identities, send attempts/submissions/receipts, template/category/locale/account references where available. | Selected provider's current invoiced units/categories/country and any approved partner fees; do not assume every platform message is chargeable. |
| Web Chat | Accepted unique customer turns and active sessions; system paging/replays distinguished.                                  | Infrastructure/support allocation by approved accounting method, not a fabricated carrier tariff.                                                |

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
metering/replay tests and reconciliation/support evidence. Customer-paid provider
invoices are not a prerequisite to price the platform alone; they are required
where provider costs are included or reconciled by Servinexa. No paid launch
should rely on provisional operational counters as final invoice evidence.
