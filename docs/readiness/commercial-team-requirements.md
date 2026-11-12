# Commercial team requirements

**Purpose:** define the repeatable commercial process for every Servinexa
workspace, starting in DR Congo and expanding to other markets. These are
requirements, not approved tariffs, legal advice, production authorization or
a claim that every lifecycle capability is already implemented.

**Product boundary:** Servinexa is neither a CRM nor an ERP. Business discovery, sales
relationships and internal commercial coordination are team responsibilities,
not instructions to build lead records, opportunities, sales pipelines, contact
management, campaigns, forecasts or commissions. The platform supports workspace
commercial configuration, accepted terms, activation and billing/usage evidence.
Its own service billing does not imply general accounting, procurement, inventory,
HR or other ERP modules. External CRM/ERP systems are neither platform dependencies
nor required customer steps; approved integrations do not make Servinexa their replacement.

Use the [commercial and usage policy](usage-cost-policy.md) for pricing
hypotheses and billing semantics, [production activation](production-activation.md)
for verification/release gates, and the [enterprise roadmap](../enterprise-roadmap.md)
for implementation and operational gaps.

## 1. Customer journey

| Stage                 | Commercial team requirement                                                                                                                                   | Evidence / exit condition                                                                                         |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Free Sandbox          | Let customers explore within the published free limits without business documents, payment details or a signed production contract.                           | Workspace created; Sandbox boundaries explained; no paid entitlement implied.                                     |
| Discovery             | Establish the business outcome, workspace owner, target countries, channels, estimated workload, integrations, support needs and Runtime placement.           | Scoped discovery record and responsibilities; no invented provider prices or capacity guarantees.                 |
| Qualification         | Check supported markets, product capabilities and delivery feasibility with the relevant owners.                                                              | Known gaps, dependencies, exclusions and indicative delivery scope recorded.                                      |
| Offer preparation     | Select an approved, versioned pricebook or obtain approval for a negotiated exception. Prepare the complete workspace order.                                  | Exact plan, currency, quantities, terms and approval references.                                                  |
| Internal approval     | Obtain finance approval for pricing, payer, tax/FX and credit terms; legal/compliance review where required; engineering/support confirmation of commitments. | Named approvers and dated decisions; the salesperson is not the sole authority for every exception.               |
| Customer acceptance   | An authorized customer administrator accepts the exact offered version and applicable agreement references.                                                   | Identifiable acceptor, time, offer version and agreement reference; changes require a new version and acceptance. |
| Production readiness  | Coordinate one workspace verification and independent technical/provider/release readiness.                                                                   | Commercial, workspace-verification and technical gates recorded separately.                                       |
| Commercial activation | An authorized commercial operator records the accepted plan/period and activation decision, with any approved payment or credit prerequisite satisfied.       | Auditable entitlement and activation outcome; no implicit payment settlement or channel activation.               |
| Account management    | Track usage, allowances, renewals, billing questions, support and requested changes.                                                                          | Reviewed statements, notices and documented customer decisions.                                                   |
| Cancellation / exit   | Coordinate contractual notice, final reconciliation, export and retention/deletion obligations.                                                               | Closed commercial obligations without abandoning admitted work or erasing required evidence.                      |

These are business milestones, not a promise that every named stage is an
existing application status. A particular customer's missing contract or provider
account blocks that customer's activation, not implementation of the platform.

Keep the customer's side simple: **one Developer account is enough** to provide
business/billing information, configure customer integrations and accept the
offer. It uses the workspace's existing internal admin authority; there is no
customer role selection or required team setup. Do not require separate buyer,
finance, compliance or release accounts. Internal
Servinexa approvals remain our responsibility, not extra customer accounts or
approval chains. See [simple customer access](../product/personas-and-use-cases.md#simple-customer-access).

## Commercial team use cases

The primary working unit is a customer/workspace, not a particular application
or a single named pilot. Sales/account managers coordinate the journey; finance,
compliance and operations retain their independent approval responsibilities.
These are required business use cases, not a claim that every screen or
automation is available today.

| ID     | Use case                                      | Main actions and expected outcome                                                                                                                                                                                                                      |
| ------ | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| COM-01 | Assess a Sandbox workspace's Production needs | Confirm intended countries, channels, workload and supported capabilities for the existing workspace. Keep business discovery outside the platform; do not create a lead or opportunity record or make Sandbox dependent on KYC/payment.               |
| COM-02 | Prepare a workspace offer                     | Select an approved plan or request an exception; configure currency, period, included usage, explicit overage/cap, support and provider-fee ownership. Produce a complete versioned offer.                                                             |
| COM-03 | Obtain internal approvals                     | Route negotiated pricing, credit, tax/FX and contractual exceptions to their authorized approvers. Record decisions rather than letting sales self-approve every exception.                                                                            |
| COM-04 | Present and track customer acceptance         | Share the exact approved offer; let an authorized customer admin accept or request changes. Preserve accepted versions and require renewed acceptance for changed terms.                                                                               |
| COM-05 | Coordinate workspace onboarding               | Follow the one workspace verification case, missing requirements and responsible owners. Do not duplicate KYC per app or mistake uploaded documents for approval.                                                                                      |
| COM-06 | Coordinate channel/provider readiness         | Track customer-owned provider onboarding, account/asset references and technical handover for each connection. Distinguish declared readiness from verified provider/technical evidence; never collect credentials in commercial notes.                |
| COM-07 | Activate the commercial agreement             | Request or perform authorized, auditable activation of accepted terms for the workspace and period, subject to required prerequisites. A retry must not create another subscription or charge; commercial activation alone does not release a channel. |
| COM-08 | Monitor account usage and spending            | Review authoritative usage, included allowance and cap status; explain platform versus AI/provider charges. Coordinate notices or an agreed plan change without silently enabling paid overage.                                                        |
| COM-09 | Coordinate billing and payment questions      | Follow reviewed invoice and settlement status with finance; handle billing inquiries and escalate disputed/unknown amounts. Draft records do not become legal invoices or payment proof by being viewed or sent.                                       |
| COM-10 | Manage amendments and renewals                | Prepare an approved replacement offer for changes to scope, price, currency, payer or support; obtain acceptance and agree the effective period. Preserve existing accepted financial history.                                                         |
| COM-11 | Hand over the activated workspace             | Explain agreed scope, responsibilities and support/escalation arrangements. Use workspace readiness and usage evidence, not a CRM account-management module; do not promise unqualified SLA, capacity or delivery capabilities.                        |
| COM-12 | Coordinate suspension, cancellation and exit  | Apply the authorized contractual decision with finance/operations; communicate new-admission restrictions, restoration requirements, final reconciliation, export and retention. Preserve admitted work and required evidence.                         |

Typical journey: **Sandbox -> discovery -> approved offer -> customer acceptance
-> commercial activation -> independent production readiness/release -> account
management -> renewal or exit**. Verification and provider preparation can proceed
in parallel; production serving waits for all applicable gates, not just the
commercial milestone.

## 2. Information required before issuing a production offer

Collect only what is needed, through approved private channels. Do not put
customer documents, credentials, bank details or personal contact records in
source control, shared test fixtures or public issue trackers.

| Area                 | Required configuration / decision                                                                                                                                                                                         |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workspace and buyer  | Stable workspace reference; contracting legal entity; legal/billing country and address; relevant registration/tax identifiers; authorized agreement and billing contacts.                                                |
| Selling entity       | Servinexa contracting/invoicing entity and the approved market/jurisdiction policy.                                                                                                                                       |
| Service scope        | Apps/channels included, integrations, managed Runtime or proposed customer-premises Runtime, implementation work, responsibilities and exclusions.                                                                        |
| Commercial plan      | Approved plan/version, effective dates, billing period, subscription, included conversations and operational limits.                                                                                                      |
| Overage              | Explicit opt-in or disabled; disclosed unit/rate, rounding rule, spend cap, acceptance reference and notification/restriction policy.                                                                                     |
| Currency and FX      | Plan/invoice currency, settlement currency where supported, currency precision and any agreed FX source, rate, effective time and rounding. No automatic currency inference from country.                                 |
| Tax                  | Applicable jurisdiction and reviewed treatment; whether amounts include/exclude tax; registration/exemption/reverse-charge evidence where relevant; responsible finance approver. No universal DRC or worldwide tax rate. |
| Payer                | Customer or explicitly contracted sponsor for subscription and usage; sponsor authority/reference when applicable.                                                                                                        |
| Provider fees        | Customer-direct agreement or explicitly included/bundled charges; provider, account owner, agreed cost evidence and reconciliation responsibilities.                                                                      |
| Payment terms        | Payment method, subscription timing, usage billing timing, due date, approved credit limit/terms, late-payment notices and any grace period.                                                                              |
| Support and delivery | Supported hours/languages, support tier, escalation contacts, implementation milestones and only operationally validated service commitments.                                                                             |
| Agreements           | Order/agreement references, service terms, privacy/data-processing obligations, acceptable use, renewal, cancellation, refunds/credits and dispute process.                                                               |
| Data and placement   | Processing/residency requirements, approved subprocessors where applicable, retention/export/deletion terms and customer IT responsibilities.                                                                             |

The existing launch-price examples are hypotheses, not a salesperson's approved
price list. Finance/product must approve a pricebook version before it is offered.
Do not silently reprice an accepted billing period or promise unsupported payment
methods, tax calculations, languages, channels, residency or on-premises delivery.

## 3. Responsibilities and approval boundaries

| Function                   | Owns                                                                                                                      | Must not substitute for                                                                              |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Sales / account manager    | Discovery, offer coordination, customer communication, account follow-up and complete handover.                           | Finance/tax approval, workspace verification, provider authorization or production release.          |
| Commercial approver        | Authorized offer exceptions and commercial activation/suspension decisions within delegated authority.                    | Customer acceptance or technical deployment approval.                                                |
| Finance                    | Approved prices, currencies, FX/tax treatment, payment/credit terms, billing review, reconciliation and adjustments.      | Invented payment receipts, statutory invoice status or automatic provider settlement.                |
| Legal / compliance         | Applicable contracts, privacy requirements, verification policy and market-specific obligations.                          | An unreviewed assumption that an uploaded document proves authenticity or compliance.                |
| Customer administrator     | Workspace membership, exact-offer acceptance, business information and customer-owned integration/provider configuration. | Self-approval of discounts, commercial entitlement, workspace verification or release authorization. |
| Engineering / operations   | Technical feasibility, secured integrations, deployment/readiness evidence, recovery and release authorization.           | Approval to sell unvalidated capacity, SLA or hybrid Runtime functionality.                          |
| Customer success / support | Onboarding handover, agreed support, escalation and renewal/adoption feedback.                                            | Unapproved financial adjustments or promises outside the accepted contract.                          |

These are business responsibilities, not additional portal roles. Keep one
customer Developer account and separate Servinexa Operator access. Operator
actions remain explicitly authorized, scoped and audited; do not turn finance,
sales, compliance or release job titles into separate account types.

## 4. Billing and payment operating rules

- Start with reviewed invoice-first arrangements and an approved payment method;
  no card details are required for free Sandbox. Do not collect card credentials
  inside Studio.
- Record subscription-in-advance and usage-in-arrears timing if agreed. Net 15
  and a seven-day grace period are recommendations awaiting policy approval,
  not universal contractual defaults or claims of automated enforcement.
- Verify first payment or the authorized credit arrangement when the agreement
  requires it. Record the finance decision; a customer declaration or a draft
  invoice does not prove settlement.
- Explain the billable unit before acceptance: a unique admitted production
  conversation, not every turn, internal step, retry or Sandbox preview.
  Provider billing units may differ and must be disclosed separately.
- Explain that workspace subscription/Runtime charges, individual AI credits
  and customer-direct channel-provider fees are separate budgets.
- Never enable paid overage silently. A cap, quota rejection or commercial
  suspension must not strand admitted work; security, verification and release
  revocations remain independent safeguards.
- Review usage and exceptions before invoicing. Provisional/draft platform
  records are not statutory tax invoices, payment receipts or reconciled
  provider invoices.
- Correct financial mistakes with approved, traceable adjustments, not edits
  to accepted plans, historical usage or settled invoice evidence.
- Record renewal, cancellation, refunds, disputes and support commitments
  explicitly. Do not promise automated collection, proration, dunning, refunds
  or offboarding until those capabilities are implemented and qualified.

## 5. Provider and production handover

Customers complete provider-specific onboarding directly with their provider
unless a separate authorized arrangement says otherwise. Commercial staff must
identify the responsible party and required assets; they must not impersonate a
carrier, Meta or another provider's approval authority.

For each connection, hand over the provider/account owner, channel, target market,
required provider references, customer-reported readiness, required technical
checks and actual approval evidence. Credential submission uses the approved
secret-storage mechanism, never the order form, billing notes or a chat transcript.

Workspace verification is reused across apps/channels. Commercial acceptance,
provider readiness, exact-version technical approval and operational deployment
authorization are separate decisions. A configured connection is not necessarily
verified; publishing a flow or activating billing does not activate its provider.
Commercial staff do not need customer SSH credentials or production deployment
access to perform onboarding.

Studio remains hosted by Servinexa on GCP. Customer-premises placement concerns
Runtime only and requires a separately qualified delivery/support arrangement;
customer-owned hardware does not imply free software or managed-GCP execution fees.

## 6. Required team materials and controls

Maintain an approved pricebook/exception matrix, discovery questionnaire,
versioned order template, agreement/acceptance checklist, workspace onboarding
checklist, provider-responsibility checklist, support/escalation matrix and
renewal/exit checklist. Assign an accountable owner to every open handover item.

Retain workspace offers and acceptance references, onboarding readiness,
period dates, billing disputes and overdue decisions. Usage warnings and provider
cost statements must distinguish measured, provisional, reconciled and unknown
amounts; missing data is not zero cost.

The platform must support scoped configuration, immutable accepted versions,
role-checked writes, concurrency/retry protection, audit and tenant isolation.
Customer admins must see only their workspace and must not approve themselves.
Acceptance tests must cover changed-offer rejection, duplicate activation,
cross-workspace access, missing verification, exhausted allowance and existing
session continuation. Automated fixtures prove platform behavior, not real
customer, provider, accounting or legal acceptance.

## Additional controls required around the use cases

The use-case list is not sufficient without the following rules. Define and
qualify these before selling the affected capability; they are not all implemented.

| Control                            | Required decision / evidence                                                                                                                                                                                                                                 |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Offer validity and changes         | Explicit validity window, expiry/withdrawal rules, rejection or change-request handling and protection against accepting an obsolete offer. Never withdraw or edit accepted terms silently.                                                                  |
| Acceptance authority               | Identify who may bind the buyer/sponsor; preserve legally sufficient acceptance/agreement evidence for the applicable jurisdiction. A UI click is not a universal electronic-signature certification.                                                        |
| Delegated commercial authority     | Define discount/exception thresholds, who approves credit or special terms, backup approvers and separation of duties. Default to reviewed exceptions, not unrestricted salesperson authority.                                                               |
| Credit and collections             | Approve credit eligibility, purchase-order requirements where applicable, due-date/notice/grace rules, dispute holds, restoration and write-off authority. Finance-verified settlement is distinct from a customer's payment declaration.                    |
| Effective-date and exit rules      | Specify when upgrades/downgrades, seats/scope changes, renewals and cancellations take effect; disclose any proration, refunds and notice periods. Do not promise immediate changes or automated calculations without implementation evidence.               |
| Market eligibility                 | Establish which selling entities, customer markets, channels, settlement methods and residency arrangements are supported. Route jurisdictional restrictions and exceptions to legal/compliance rather than inferring eligibility from currency or language. |
| Operational ownership and handover | Assign responsible staff and escalation/backup arrangements through the business process. Do not require a CRM ownership, task or activity-tracking module in Servinexa.                                                                                     |
| Workspace commercial evidence      | Show authorized offer/acceptance/readiness status, period dates and usage/billing evidence. Distinguish contracted amounts, provisional charges, invoiced amounts and verified collections; no sales forecasting or pipeline reporting.                      |
| Record lifecycle                   | Apply scoped access, audit and approved retention to workspace offers, agreement references and billing evidence; support lawful correction/export/deletion without erasing required financial evidence.                                                     |

An external CRM may own the business's sales process. Servinexa retains only
the authoritative workspace commercial terms and activation/billing references
needed for its service. CRM, commissions, referral payouts and sales forecasting
are outside this implementation, not deferred requirements.

## Configured commercial qualification boundary

The source `CommercialOnboardingService` now requires a server-injected
`commercialPolicy` for publishing a new offer and granting/reconciling an active
commercial entitlement. Missing configuration fails explicitly with
`COMMERCIAL_POLICY_UNCONFIGURED`. Configuring a draft profile, reading historical
offers, retrying completed operations and suspending an existing agreement do
not require a new qualification. Existing serving/admission paths, free Sandbox
and invoice-first/payment semantics are unchanged.

`ConfiguredCommercialPolicy` checks an approved, expiring, versioned matrix of
exact country/sector/channel/provider/Runtime-placement/processing-region tuples.
There is no worldwide default, wildcard expansion or eligibility inferred from
currency, language or a DRC launch. A tenant-specific qualification must bind the
exact commercial profile and explicit scope to reviewed consent, opt-out,
residency, retention, provider-asset ownership, export and offboarding references.
Missing, expired, unapproved or ambiguous decisions fail closed. Provider-free
scope declares provider `none`; provider-backed scope cannot claim asset
ownership is not applicable.

New immutable offers snapshot the qualification version, scope and requirement
references in `eligibility_approval`. New acceptance and active grants recheck
current approval, including on recovery and after asynchronous workspace
verification immediately before the finance call. The complete activation period
must fit the snapshotted approval window; a short-lived approval cannot authorize
a longer entitlement without later requalification. A changed qualification cannot
silently broaden an accepted offer: prepare and accept a new offer instead.
Legacy offers without qualification evidence require a newly qualified offer
before a new active grant. This does not revoke existing entitlements or block
unrelated capability-free serving.

These are real commercial offer/activation gates, **not** carrier authorization,
application/channel release checks, a per-message consent/opt-out implementation,
residency enforcement, a retention/deletion worker, data-export delivery or a
completed customer exit. Those technical workflows still need their own
implementation/qualification. The trusted configuration must come from actual
authorized business/compliance decisions; no real market, selling entity, sector,
provider or data policy is approved by these source changes. The composition root
must explicitly inject the policy; no request applies configuration or schema
changes to a live database.

The shared protected file adapter and exact injection properties are documented
under [assessed invoice snapshots](usage-cost-policy.md#assessed-invoice-snapshots-local-source-not-issued-invoices).
An explicit unapproved configuration is not an approval and does not prevent
unrelated existing serving.
The [governed market-profile catalog](usage-cost-policy.md#governed-market-profile-catalog)
adds exact workspace/application/environment assignments for multiple independently
reviewed seller/currency/FX/tax/provider/retention profiles. Existing single-policy
configuration remains supported. A new market does not require making one global
seller, provider, currency or tax rule universal; absent approval simply leaves
that scope unavailable.

## 7. Launch checklist

- Approved selling entity, initial market scope, versioned pricebook and exception authority.
- Finance/legal-reviewed currency, tax/FX, invoice, payment and credit policies.
- Agreed contracts, customer acceptance evidence and workspace verification.
- Supported channel/provider ownership and independently verified technical readiness.
- Qualified usage evidence, allowance/cap behavior, billing review and dispute handling.
- Realistic support commitments, escalation ownership and customer handover.
- Explicit release authorization and operational evidence for the features being enabled.

Build and test these controls generically for multiple workspaces. Apply this
checklist to each actual customer/connection before enabling its paid production
service; do not make a named customer's assets a global platform prerequisite.
