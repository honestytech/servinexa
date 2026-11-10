# Tenant retention and DRC-first compliance review

**Status: proposed controls and legal questions; no legal compliance declared.**

Qualified DRC counsel and relevant provider/regulator review are required.
Existing onboarding/document checks are useful trust controls, not proof of
privacy compliance, data authenticity, telecom authorization or legal KYC.
The platform is domain-agnostic and geographically configurable; DRC is the first
review market. Data sensitivity is assessed per configured service, not a required
appointment sector.

## Proposed retention defaults and bounds

Numbers are **engineering policy proposals**, not statutory minimums/maxima.
Tenant choices must satisfy operation/replay/hold dependencies and counsel.

| Data category | Proposed default | Configurable bounds / constraint |
|---|---|---|
| Raw conversation content | Do not retain by default; opt-in 7 days if necessary. | 0-30 days; sensitive content minimized, explicit purpose/access; essential state separate. |
| Completed conversation state | 7 days. | 1-30 days after terminal state; pending invocation references retained separately. |
| Inbox/dedup/invocation evidence | 30 days after authoritative closure. | 8-90 days minimum subject to max provider retry + workflow/confirmation + reconciliation/restore replay horizon. Unknown/open cases cannot auto-expire. |
| Business-operation/customer metadata | 180 days after completion/closure if necessary. | 30-730 days subject to service/legal requirements; no vertical-specific record scope assumed. |
| Security/publication/privileged audit | 365 days. | 90-2555 days, purpose/PII-minimized; legal hold overrides normal deletion. |
| Usage/invoice/reconciliation ledger | 365 days after financial close. | 365-2555 days, legal/accounting review required. |
| Diagnostic logs | 30 days, aligned with the GCP governance/cost baseline. | 1-30 days subject to approved minimization; shorter retention does not refund ingestion; no bodies/secrets/subscriber identifiers. |
| Backups | 14 days rolling as the generic proposal; commercial cost planning assumes 30-day daily backups. | 7-35 days proposed; actual pilot/commercial choice, PITR window and billable bytes need approval/restore evidence; no automatic waiver of tombstones or regulatory exceptions. |
| Verification documents | Preserve existing configured policy until reviewed. | Existing `DOCUMENT_RETENTION_DAYS` bounds and private storage remain; do not silently replace with chat retention. |

If provider or legal horizons exceed a proposed maximum, block unsafe configuration
and obtain an explicit exception rather than delete evidence or invent a legal
rule. Pseudonymous hashes/business references can remain personal data; minimization
is not automatic anonymization. Holds need case, scope, authority, owner, expiry/
review and audit; not indefinite tenant-admin discretion.

## Deletion workflow and tests

Validate tenant policy against dependencies, apply effective version and audit.
Verified deletion requests create scoped tasks: remove raw/content/state and
provider copies where supported, minimize/anonymize records that must remain,
retain only justified evidence, document legal exceptions and notify requester.
Proposed active-store completion <= 7 days; backup expiry <= 35 days unless a
lawful hold/approved retention exception applies.

Tombstones must be re-applied before restored data is served or workers resume;
prevent resending completed/unknown operations after restore. Backups are not edited
in place but expire under policy. Provider erasure limits must be disclosed and
tracked; deleting local messages does not delete external business records.
Audit access/deletion decisions and privileged hold releases.

Test tenant selection, boundary dates, unresolved outcomes, holds/expiry,
idempotency/replay horizons, restored backup suppression, provider deletion
failure and proof that one tenant's policy cannot affect another.

## DRC qualified-review checklist

| Topic | Question requiring evidence/local review | Evidence/owner |
|---|---|---|
| Applicable law/regulators | Which provisions of the DRC digital/privacy framework (including the Code du numerique), implementing instruments and sector rules apply today? Which authorities and filings apply? | Current official text and qualified DRC legal opinion; no article-specific claim here. |
| Controller/processor roles | Is tenant, platform, carrier, business system or messaging provider controller/processor for each data flow? | Data map, contracts, responsibilities and subprocessor list. |
| Lawful basis/notices | What lawful bases, consent/withdrawal and French/English notices apply to each configured service, messages, analytics and linking? | Counsel-approved notices and consent/audit evidence. |
| Sensitive business data | Does a configured service/payload reveal health, religious or other sensitive information? Are minor/vulnerable-person flows permitted? | Per-service sector classification; separate heightened review or exclusion. |
| Residency/cross-border transfers | Where are database, backups, GCS documents, Meta/provider systems, support and AI processed? What transfer safeguards/authorization/localization requirements apply? | Actual hosting/subprocessor regions and legal assessment; do not assume current GCP deployment satisfies residency. |
| Telecom obligations | What shortcode assignment, carrier contract, licensed service obligations, messaging consent and consumer protection requirements apply? | Carrier/regulator/provider contract verification. |
| Rights/deletion/retention | What access/correction/erasure/objection, retention, accounting and legal-hold rules apply? | Tenant policy plus legal minimums/maximums and response procedures. |
| Security/incidents | What breach notice thresholds/timelines, authority/customer communications and responsible roles are required? | Counsel-approved incident plan and exercise; engineering SLO is not statutory notice compliance. |
| WhatsApp/account terms | Are business identity, opt-in/templates/offboarding and configured service-sector uses allowed under current policies? | Approved account/partner agreements and selected provider evidence. |
| Business authentication/linking | What identity proof, customer authorization, OTP/contact and consent handling is permissible? | Business auth contract, risk model, privacy review. |
| AI and verification documents | What restrictions apply to AI/subprocessor transfer and identity/verification evidence? | Preserve no-credentials/no-private-documents-to-AI boundary; processor contracts. |
| Commercial/SLO remedies | Are bundled allowance/overage, complaint/refund, enterprise exclusion/credit and termination clauses enforceable? | Qualified commercial/legal review; actual tariff/invoice terms. |

## Approval artifact and launch gate

Record reviewer/date, applicable jurisdiction/version, data-flow inventory,
subprocessors/regions, required filings/permits, signed contracts, open exceptions
and accountable owners. Unresolved residency/sector/telecom/identity obligations
block production activation. A checklist or upload validation is not legal
certification; no new production document/credential is handled in this task.
