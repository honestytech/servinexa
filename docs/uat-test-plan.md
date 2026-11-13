# Servinexa full-system human UAT test plan

**Business testers start with the [12-check quick checklist](uat-quick-checklist.md).**
This 260-case document is a coverage reference, not a single person's assignment.
Use one app and reusable evidence for the short journey. Product QA distributes
the wider browser/template matrix; authentication, integrations, channels,
finance, Runtime recovery and operations cases go to their specialist owners.
Do not ask every tester to repeat the whole system or every language/browser.

## 1. Purpose and release boundary

**Repository-only:** this plan and its execution records belong in the monorepo.
Do not publish them through the public website, copy them into `web/public`, or
add them to public navigation. Testing the website is one part of UAT; it does
not mean hosting the UAT documents there.

Use this plan to validate the entire current system: public pages, customer and
Operator portals, authentication, workspace approval, authoring, contracts,
integrations and credentials, runtime execution and persistence, channels,
commercial/billing controls, customer Runtime placement, and operations.
Optional source features require their own approved UAT composition. No single
running installation is assumed to have every feature enabled.

Use `docs/uat-execution-tracker.md` as the case-by-case tracking template.
For each real run, save a copy at `docs/uat-runs/<run-id>.md`, record the catalogue
commit, and commit result updates and sanitized defect references after each
test batch. Create a separate run record for each build/profile/browser/language
combination being qualified; link related runs in their coverage matrix.
Git history preserves previous results. Never overwrite an earlier failure with
an unexplained Pass: retain the defect and retest build/evidence.

**No human case has been executed by creating these documents.** All tracker
cases start as Not run.

The email-code, Google-button, default Fit view and entry-navigation changes were
introduced in commit `c1b6a84`. A source commit is **not proof of deployment**.
The deployment owner must identify the exact build installed at the UAT URL.
Do not report a missing new feature against an older build as a candidate defect.

**Email sign-in is implemented but not activated in the accepted production
installation.** Real email UAT requires protected Resend configuration, a verified
sender, a reviewed read-only mount and explicit additive-schema/deployment approval.
Without them, test the disabled-feature behavior and mark delivery-dependent cases
**Blocked**, not Passed.

This is a comprehensive catalogue of supported journeys and material negative,
boundary and recovery scenarios. It is not proof of every input combination,
carrier certification, payment settlement, production availability or million-scale
capacity. Future channel roadmap entries are not implemented integrations.

Related references:

- [Studio guide](../web/components/studio-guide.tsx), publicly available at `/docs/menu-studio`.
- [Deployment and feature activation](deployment.md).
- [Google authentication boundaries](readiness/google-sso.md).
- [Runtime persistence and scale boundaries](architecture/enterprise-scale-and-persistence.md).
- [Runtime journal retention](runtime-journal-retention.md).
- [Environments, provider registry and Runtime placement](environments-and-runtime-placement.md).
- [Sandbox HTTPS integrations](sandbox-http-integrations.md).
- [Commercial, metering and invoice policy](readiness/usage-cost-policy.md).
- [Customer-private HTTPS and public Runtime gateway](customer-runtime-gateway.md).
- [Offline allowances](hybrid-offline-allowances.md).
- [Runtime reconciliation and retention](runtime-reconciliation-retention.md).
- [Native USSD](native-ussd-production.md) and [native Twilio WhatsApp](native-whatsapp-production.md).

## 2. Record the test run

Complete this before execution.

| Field                                                           | Value                   |
| --------------------------------------------------------------- | ----------------------- |
| Run ID                                                          | `UAT-YYYYMMDD-INITIALS` |
| Approved UAT base URL                                           |                         |
| Installed release ID and application commit                     |                         |
| Deployment owner confirming that identity                       |                         |
| Environment: isolated UAT / Sandbox / approved production smoke |                         |
| Features included in this acceptance                            |                         |
| Features explicitly deferred, owner and reason                  |                         |
| Tester and business approver                                    |                         |
| Start/end date, time and time zone                              |                         |
| Browser, version, OS and device                                 |                         |
| Interface language and template language                        |                         |
| Evidence location and issue tracker                             |                         |
| Approved external test systems and recipients                   |                         |
| Agreed email-delivery observation window                        |                         |
| Prepared expiry/failure fixtures and owner                      |                         |
| Catalogue commit and related profile/matrix run records         |                         |
| Operator, finance and operations acceptance owners              |                         |

### Results and priorities

- **Passed:** all steps produced the expected result, with evidence.
- **Failed:** the expected result was not met; link a defect.
- **Blocked:** a prerequisite, approved fixture or enabled integration is missing.
- **Not run:** execution has not happened.
- **Not applicable:** the business approver explicitly excluded the feature from
  this release. Record the exclusion; testers must not silently choose this result.

**P0** is release-blocking for an included feature. **P1** is an important acceptance
case; any failure requires an explicit release decision. **P2** covers secondary
usability and presentation behavior.

Priority and execution order are different. A P0 Hybrid or billing case is still
release-blocking **when that feature is included**, but it should not displace
basic account isolation and saved-work checks. Do not run every P0 in catalogue
order or treat a later execution wave as a lower severity.

### Prioritized execution waves

The execution tracker gives every case a queue number, wave and explicit P0/P1/P2
priority. Follow the waves below within the approved profile. Readiness owners can
prepare independent profiles in parallel; testers need not wait for an unrelated
disabled integration to test the safe Google/Sandbox path.

| Wave | Cases | Focus                                                                                                                                | Exit / sequencing rule                                                                                                                                               |
| ---- | ----- | ------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0    | 23    | Confirm target/build, scope, disabled-feature honesty, technical prerequisites and controlled rollout/backup/recovery readiness.     | Confirm R01-R04 before business testing. Operations owners handle their own fixtures; record unavailable gates/claims as Blocked or explicitly deferred, not Passed. |
| 1    | 43    | Google/email access, logout/expiry, workspace isolation, first app access and Operator/customer separation.                          | Resolve applicable access/isolation P0 failures before testing dependent protected features. Blocked email does not prevent independent Google/Sandbox testing.      |
| 2    | 39    | Core Menu Studio, default Fit, navigation, values, save/publish, conflict/recovery and mock simulation.                              | Prove a safe author-create-save-publish-preview journey and durable, isolated state before adding external business effects.                                         |
| 3    | 42    | All twelve starters, remaining canvas/input features, public guide, localization and usability breadth.                              | Complete catalogue breadth on the agreed devices/languages; do not let cosmetic polish delay earlier safety defects.                                                 |
| 4    | 51    | Workspace/release controls, promotion, contracts, credentials, bounded API/phone checks and commercial offer/acceptance preparation. | Pass the relevant transport, secret-scope, consent and admission guards before real test writes. No publication or stored credential implies activation.             |
| 5    | 38    | Managed/native channel delivery, asynchronous expiry/replay/recovery and commercial usage/finance verification.                      | Test each enabled adapter independently. Verify admitted-unit accounting, duplicates, unknown outcomes and callbacks against durable evidence.                       |
| 6    | 15    | Enabled customer Runtime delivery, leases, private/public gateway and reserved offline reconciliation.                               | Require exact signed authority and the approved machine/network/phone/offline fixtures. This is not a default installed capability.                                  |
| 7    | 9     | Operational observations, retention/offboarding, evidence review, cleanup and sign-off.                                              | Resolve or explicitly disposition every included case/defect; Z04 sign-off is last, never before cleanup/reconciliation and required reports.                        |

Within a wave, the queue prefers P0, then P1, then P2 **except where setup,
consent, activation or closeout dependencies require another order**. These
conditional prerequisites override the queue if a different prepared fixture is
used:

| Before                                        | Required setup / earlier evidence                                                                                                                                                                                                    |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Any protected customer flow                   | An eligible Google or email session, authorized workspace/app, and the relevant role/isolation checks. A rendered UI is not authorization.                                                                                           |
| A02 starter-matrix completion                 | Execute T01-T12 individually, then close A02 using those results. Do not repeat all twelve journeys merely to fill the umbrella row.                                                                                                 |
| E03 / E12                                     | E02 creates the email-only account used by E03. Run E11's unlinked-account test before E12 links that account, or use distinct prepared identities.                                                                                  |
| Real API fixtures                             | S06 preflight and K05/K06/K08/K10/S11 configuration, secret-scope and transport checks. Use approved read-only fixtures for K03/K04 until the write-consent check is complete.                                                       |
| S07 real workflow writes                      | S09 must first demonstrate decline/no effect and explicitly approved synthetic execution. S08 follows the baseline success; X11/X12 use known/reconciled effect fixtures, not a blind retry.                                         |
| O08 exact technical release                   | Current workspace approval from O07 or an independently prepared equivalent; where commercial admission is enabled, F02/F03/F05 complete the actual offer/acceptance/activation first. Then O09/O10 test changed release/suspension. |
| X03 / K12 / V05                               | X02 promotion, K11 provider registration and V06 real-phone rejection checks respectively, or their independently prepared equivalents.                                                                                              |
| Channel expiry/retry cases Q                  | First qualify that adapter's V path: V07/V08 for USSD, V09/V10 for native Twilio, or V11/V10 for Meta. Both WhatsApp adapters are not required when only one is in scope.                                                            |
| Managed metering / offline admission          | Actual F05 activation where required; an Operator reference or pending offer is not an entitlement.                                                                                                                                  |
| Restart, interruption and restore experiments | R06 and the same profile's approved backup/recovery evidence and procedures, including OP04-OP06; never borrow authorization from another installation's report.                                                                     |
| H14 / H16                                     | H11's genuine reserved offline evidence before reconciliation; acknowledged eligible terminal evidence before retention. Unknown/quarantined work remains preserved.                                                                 |
| `Z04`                                         | All included waves, required technical reports, defect decisions, sanitized evidence, cleanup and outstanding-effect reconciliation.                                                                                                 |

Use fresh prepared fixtures for revocation, exhausted quotas/slots and uncertain
outcomes; a later case must not accidentally reuse an earlier destroyed/revoked
state. C09 creates its own unsaved type change and exercises Undo/Redo before
saving, not the undo history from an earlier wave.

For business UAT use the [short journey](uat-quick-checklist.md), not the full
queue. The UAT owner supplies readiness evidence and assigns remaining cases by
role/profile, spread across short sessions. Reuse an observation/recording when
it genuinely covers multiple cases; do not repeat it solely for paperwork.
Product QA records a catalogue Pass only when all that case's requirements are
covered. A short smoke does not waive remaining included P0 or specialist cases.

## 3. Safety rules

1. Use synthetic app names, business data and owner-controlled test identities.
   Prefix every app/draft with the Run ID.
2. Do not send messages to customers, place real calls, execute real payments,
   activate subscriptions or change live applications during ordinary UAT.
3. Use simulated responses unless an external **test** system and its side effects
   are explicitly approved. Sandbox HTTP requests can still change that system.
4. Do not disable authorization, edit browser roles, change server clocks, alter
   database rows or expose private services to make a case pass.
5. Only the deployment owner may prepare short-lived sessions, expired records,
   role fixtures, interruptions and synthetic provider callbacks.
6. Never put passwords, bearer tokens, API keys, one-time codes, real phone numbers
   or private customer payloads in evidence. Redact mailbox addresses and identities
   where appropriate. Capture email sender/subject/time, not its verification code.
7. An unknown payment/API/provider outcome is a **stop-and-reconcile** condition,
   not permission to repeat the operation.
8. Do not run load, flooding, brute-force or million-transaction experiments against
   production. The bounded wrong-code case below uses only its stated attempts.
9. Stop immediately for cross-workspace disclosure, unintended external effects,
   unexpected billing or exposure of credentials. Preserve sanitized evidence.

## 4. Prerequisites and test data

### Feature gates

| Gate         | Required preparation                                                                                                                                         |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Core         | Exact candidate deployed at the approved URL; public pages and isolated Sandbox working.                                                                     |
| Google       | Approved Google callbacks and test accounts; isolated signup enabled if signup is in scope.                                                                  |
| Email        | Protected real delivery configuration, verified sender/domain, approved schema and enabled customer email option.                                            |
| Roles        | Owner-prepared second workspace and, if supported/in scope, read-only and editing accounts.                                                                  |
| API          | Approved public HTTPS test endpoint, bounded credentials, published Sandbox version and known response fixtures.                                             |
| USSD         | Approved carrier/test gateway, synthetic sessions and explicitly authorized test service. The phone simulator alone does not satisfy this gate.              |
| Twilio       | Explicitly enabled native WhatsApp path, owned provider test account and allowlisted test recipient.                                                         |
| Meta         | Explicitly enabled Meta pilot, approved test connection/recipients and provider fixtures. Respect its capability-free/pilot limits.                          |
| Commercial   | Explicitly enabled managed commercial/metering features and synthetic approved records.                                                                      |
| Operator     | Approved internal Google identity, synthetic customer records and independent workspace/release approval evidence.                                           |
| Documents    | Explicitly enabled private historical-document storage and synthetic files. Not a prerequisite for Sandbox authoring or current external workspace approval. |
| Providers    | Explicitly enabled/provisioned provider registry and restricted synthetic credentials. Registry storage is not adapter activation.                           |
| Managed Chat | Owner-prepared authenticated managed Web Chat binding and exact publication/authorization.                                                                   |
| Website Chat | Separately approved anonymous website-chat composition, allowed origin and synthetic peer sessions. Not enabled by public website availability.              |
| Phone        | Owner-controlled real Twilio Verify test configuration and recipient; mock OTP cannot authorize real actions.                                                |
| Invoice      | Explicitly injected approved invoice policy/market profile and exact synthetic assessment evidence. Ordinary draft billing does not satisfy this gate.       |
| Hybrid       | Separately approved signed Runtime package, enrolled test machine, trust/lease and release configuration. No customer installation is assumed qualified.     |
| Gateway      | Hybrid plus independently approved private-network/public-peer policies, protected TLS/credentials and owned test endpoints.                                 |
| Offline      | Separately enabled reserved capability-free offline protocol, actual synthetic commercial reservation and bounded lease.                                     |
| Operations   | Deployment/DB/operations owner, disposable or isolated UAT installation, approved backup/restore and interruption procedures.                                |
| Assisted     | Technician and owned fixture for expiry, concurrency, callback delivery, failure or restart. No live-record manipulation by testers.                         |

Missing gates must be recorded before testing. A successful disabled-feature check
does not pass the enabled feature's functional cases. If email or a channel is part
of the promised release, its blocked cases prevent accepting that feature.

### Accounts and records

Prepare aliases for these identities; keep actual credentials outside this file.

| Alias             | Purpose                                                                                                            |
| ----------------- | ------------------------------------------------------------------------------------------------------------------ |
| Developer A       | Google-bound account owning Workspace A and an accessible test mailbox.                                            |
| Developer B       | Different account owning Workspace B.                                                                              |
| New Email User    | Deliverable, non-Google test mailbox with no existing member or Google binding; not in a reserved Operator domain. |
| Linked Email User | Existing Google customer that will explicitly enable email sign-in.                                                |
| Read-only User    | Owner-prepared viewer fixture, only if included in this release.                                                   |
| Operator          | Approved internal Google identity; never a customer email-code login.                                              |
| Test recipient    | Provider-owned/allowlisted synthetic channel recipient.                                                            |
| Test API          | Isolated endpoint with known success, not-found, denied, timeout and uncertain-outcome fixtures.                   |

Use real deliverable owner-controlled mailboxes for delivery cases. Placeholder
domains and local development fixtures do not demonstrate real email delivery.
Do not create a Google account merely to test New Email User.

### Browser, language and timing coverage

- Record the browsers supported for the release. At minimum, exercise the agreed
  desktop browser and a real supported mobile browser/device.
- Repeat core P0 journeys in English and French. Test EN and FR starter documents
  independently: interface language does not translate authored messages.
- Include public light/dark themes, keyboard-only navigation and 200% browser zoom.
- Email codes expire after ten minutes; reserve at least eleven minutes for E07.
  Observe resend timers without changing the browser/system clock.
- Email budgets are shared/durable. Avoid exhausting the same mailbox or proxy
  budget across cases; schedule separate owned accounts/windows with the owner.
  A shared reverse-proxy IP can make otherwise separate testers share an IP budget.
- For login expiry, the owner can prepare a valid five-minute UAT session lifetime.
  Runtime/WhatsApp expiry fixtures require server-side preparation, not DevTools
  clock changes.

### UAT profiles and capacity preparation

The deployment owner records which isolated profile satisfies each gate. A useful
split is Core/Operator, Email, managed API/commercial, native channel, and
Hybrid/gateway/offline. These may be separate approved installations; do not
enable incompatible adapters or unqualified features together merely to obtain
one URL. Use actual effective configuration, not roadmap documentation, as proof.

Prepare sufficient **UAT-only** app/draft/preview allowances or separate workspaces
for the starter matrix and subsequent cases. Current Sandbox defaults include
three apps per workspace, counting archived apps; twelve starters cannot all be
created in that default workspace. Archiving does not reset the app allowance.
Use a separate deliberately limited workspace for quota-boundary cases. Record
the effective limits and UTC reset times; do not raise live limits or evade rate
limits to finish UAT. Spread email cases across approved windows when shared
mailbox/socket-IP budgets would otherwise interfere.

### Full-system coverage inventory

Assign an owner and run/profile reference to every row in the execution tracker.
An excluded source feature is a documented deferral, not an accepted integration.
If the intended release promises the feature, missing prerequisites are Blocked.

| System area                                                           | Case groups         | Scope/boundary                                                                                                                                                        |
| --------------------------------------------------------------------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public website, guide and localization                                | W, U                | Public content is tested; UAT documents remain repository-only.                                                                                                       |
| Customer/Operator identity, membership and isolation                  | G, E, I, O          | Email is customer-only and optional; current membership is server-enforced.                                                                                           |
| Sandbox apps, all starters, canvas and variables                      | A, T, C, N          | Design, simulation and tab recovery are not real business execution.                                                                                                  |
| Save, immutable publication, promotion and lifecycle                  | D, P, X             | Draft, version, environment, approval and activation are separate.                                                                                                    |
| Contracts, integrations, provider assets and credentials              | S, K                | Test credentials and provider registry do not implicitly activate adapters.                                                                                           |
| Runtime state, effects, replay, concurrency and recovery              | N, S, Q, X          | Technical evidence complements human-observed behavior.                                                                                                               |
| Managed/anonymous Web Chat, phone verification and channel ingress    | V, Q                | Each actual adapter has its own authorization, expiry and delivery contract.                                                                                          |
| Workspace approval and historical private records                     | O, B                | External approval replaces mandatory document onboarding; historical records remain scoped.                                                                           |
| Commercial offers, admission, usage, invoices and reconciliation      | F, P                | Managed metering is not payment settlement or statutory invoice issuance.                                                                                             |
| Runtime package, delivery, private gateway and offline reconciliation | H                   | Optional source protocols require isolated approved fixtures, not a presumed live install.                                                                            |
| Deployment, schema identity, backups, observability and retention     | OP, X               | Operations owners perform controlled actions; no production fault injection.                                                                                          |
| Capacity, parity and non-UI invariants                                | Section 7, OP       | Separate measured/automated evidence; UAT clicks cannot certify millions of transactions.                                                                             |
| Legacy/reference and future capabilities                              | R04, V12, section 7 | Frozen Python is a test oracle, not a fallback. Legacy-only AI/credit UI, unsupported BSPs and roadmap channels must not be presented as canonical live capabilities. |

## 5. Acceptance cases

Each row is a separately recorded case. Use the authenticated role, app and
prepared profile required by that case; sign out when the authentication steps
require it. Use only the Run ID's synthetic records. Follow named setup
dependencies, but do not assume an unrelated earlier case left suitable data.

### R. Readiness and smoke

| ID  | Priority / gate | Human steps                                                                                 | Expected result                                                                                                                    |
| --- | --------------- | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| R01 | P0 / Core       | Ask the owner for the installed release/commit; record it and the URL.                      | The target contains the features under test; source and deployed-release identity are not confused.                                |
| R02 | P0 / Core       | Confirm the environment, test accounts, workspace ownership and data prefix.                | No real customer app, payment account or recipient is needed for ordinary UAT.                                                     |
| R03 | P0 / Core       | Open the site and `/studio` in a fresh private browser context.                             | Public content loads; protected workspace content requires approved sign-in. No production bearer-token input fallback is offered. |
| R04 | P0 / Core       | Compare visible channel, API, Production and email capabilities with the recorded gates.    | Disabled/planned features are described honestly and cannot be mistaken for activated services.                                    |
| R05 | P0 / Email      | Have the owner demonstrate delivery readiness using the approved sender and a test mailbox. | A real provider delivers mail; no console/logged/fixed fixture code is substituted. Otherwise email cases remain Blocked.          |
| R06 | P1 / Assisted   | Obtain the expired-session, failure and callback fixture instructions before their cases.   | The tester knows the intended initial state, expected outcome and safe reset procedure.                                            |

### W. Public website and Studio guide

| ID  | Priority / gate | Human steps                                                                                                                 | Expected result                                                                                                                    |
| --- | --------------- | --------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| W01 | P0 / Core       | Open `/`; follow its primary Studio and signup/login links.                                                                 | Homepage is readable, visually complete and routes to the intended pages.                                                          |
| W02 | P0 / Core       | Open `/use-cases`, `/platform`, `/channels`, `/pricing`, `/faq`, `/credits` and `/docs/menu-studio` directly; refresh each. | Each route loads independently without a missing page or authentication requirement.                                               |
| W03 | P1 / Core       | Navigate to Use cases from the shared menu and back home.                                                                   | Use cases has its own page, and navigation/current-page indication is coherent.                                                    |
| W04 | P0 / Core       | Read channel cards and availability/qualification notes.                                                                    | Current, planned and candidate channels are distinguishable; an icon does not imply live integration.                              |
| W05 | P1 / Core       | Open the guide's header menu on desktop and mobile; follow a site link and return.                                          | The guide has the same usable site navigation as the other public pages.                                                           |
| W06 | P1 / Core       | Slowly scroll the guide through several chapters; then select a chapter in its contents.                                    | The current chapter is highlighted; selecting a chapter lands at a readable heading below the header.                              |
| W07 | P1 / Core       | Inspect every guide screenshot, including the entry canvas and phone preview.                                               | Images load, are readable and correspond to the current UI. Entry has no automatic Back/Main menu shortcuts.                       |
| W08 | P1 / Core       | Copy a code sample; paste into a plain-text editor. Download the example OpenAPI contract and open it.                      | Copy feedback is clear, the pasted code matches, and the download is readable JSON, not an error page.                             |
| W09 | P0 / Core       | Switch EN/FR on each public page and the guide; navigate between pages.                                                     | Navigation, headings, statuses and guide instructions use the selected language without untranslated identifiers or broken layout. |
| W10 | P1 / Core       | Switch public light/dark themes; inspect code, tables, links and screenshots.                                               | Text and controls remain readable; theme changes do not hide content.                                                              |
| W11 | P2 / Core       | Inspect the phone-demo caption, footer and Credits link.                                                                    | The demo does not imply real calls/payments; attribution is available discreetly, not presented as a main call to action.          |
| W12 | P1 / Core       | On mobile, open/close navigation, read a wide example table and scroll to the footer.                                       | Controls remain reachable; any intended table scrolling works without making the whole page overflow horizontally.                 |

### G. Google and general sign-in

| ID  | Priority / gate      | Human steps                                                                                                             | Expected result                                                                                                                                                                                   |
| --- | -------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G01 | P0 / Google          | Open Login and Signup in EN/FR; inspect and keyboard-focus the Google button.                                           | Official multicolor Google mark, readable localized label and visible focus are present; no missing logo or generic monochrome login icon.                                                        |
| G02 | P0 / Google          | Use an owner-approved new Google test identity to sign up.                                                              | Exactly one isolated Sandbox workspace is created when signup is enabled; no existing customer workspace is claimed.                                                                              |
| G03 | P0 / Google          | Sign out, then sign in again as Developer A.                                                                            | The same workspace, apps and saved drafts return; no duplicate workspace is created.                                                                                                              |
| G04 | P1 / Google          | Start Google sign-in and cancel/deny at Google. Return to Servinexa.                                                    | No workspace is exposed; a safe retry/error path is available.                                                                                                                                    |
| G05 | P1 / Assisted        | Use an owner-prepared unavailable/expired Google callback fixture.                                                      | Sign-in fails closed; no static token or alternate-role fallback grants access.                                                                                                                   |
| G06 | P0 / Google          | Sign in, choose Sign out, then try a protected action/back navigation.                                                  | That Servinexa session cannot make fresh protected requests. Signing out of Servinexa need not sign out of Google or independently authenticated tabs.                                            |
| G07 | P0 / Google or Email | Sign in and refresh before session expiry; repeat after prepared expiry or revocation.                                  | A valid server-checked session restores the same authorized workspace without another login. Expired/revoked sessions require authentication. No bearer is stored in localStorage/sessionStorage. |
| G08 | P0 / Assisted        | Sign in with the prepared short session, wait for expiry, then attempt a fresh protected action.                        | Access requires sign-in again; expired authorization does not continue working.                                                                                                                   |
| G09 | P0 / Google + Roles  | Attempt internal Operator access with a customer account; attempt customer login with the configured Operator identity. | Customer and Operator boundaries remain separate; no role is granted merely by an email domain or UI state.                                                                                       |
| G10 | P1 / Assisted        | Exercise the approved invitation/subject-binding fixture, including an unrelated identity with a matching email.        | Existing-tenant access requires the actual eligible binding; email similarity alone does not grant membership.                                                                                    |

### E. Customer email-code sign-in

Except E01, these require the Email gate. Use the genuine mailbox, not a code
obtained from logs. Do not capture the code in evidence.

| ID  | Priority / gate       | Human steps                                                                                                                              | Expected result                                                                                                                                                                          |
| --- | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| E01 | P0 / Core             | Open Login/Signup on an explicitly email-disabled installation.                                                                          | Continue with email is not advertised as usable; Google remains available when configured.                                                                                               |
| E02 | P0 / Email            | On Signup, choose Continue with email; enter New Email User; receive and enter the code.                                                 | A Google account is not required. One isolated Sandbox workspace is created when signup is enabled.                                                                                      |
| E03 | P0 / Email            | Sign out, then log in with the same verified email account and a fresh code.                                                             | The same workspace/apps return; no duplicate member or workspace appears.                                                                                                                |
| E04 | P1 / Email + Assisted | Use an owner-prepared valid eight-digit code starting with zero, or a genuine delivered code that does.                                  | All eight digits, including leading zeroes, are accepted. Six/seven digits cannot be submitted as a complete code.                                                                       |
| E05 | P0 / Email            | Request a code and enter one incorrect eight-digit value. Then use the delivered code while valid.                                       | The wrong value grants no access and shows a safe error; the valid value can still succeed before exhaustion/expiry.                                                                     |
| E06 | P0 / Email            | For one fresh challenge, submit exactly five incorrect codes; then try its correct code. Stop after this case.                           | The challenge is exhausted and cannot authenticate; the UI offers a controlled recovery path. Do not turn this into a brute-force test.                                                  |
| E07 | P0 / Email            | Request a code, wait more than ten minutes, then try it.                                                                                 | The code is expired, access is denied and a new code can be requested subject to the budget.                                                                                             |
| E08 | P0 / Email            | Request a code; observe the resend countdown. After it permits resend, request another and try the older code before the newer one.      | Early resend is prevented; the previous challenge/code is invalidated and the newest valid code succeeds. No old code is required to resend.                                             |
| E09 | P1 / Email            | On the code screen choose Change email; enter a different owned address and request a new code.                                          | The address can be corrected; the displayed recipient and verification challenge correspond to the new request.                                                                          |
| E10 | P1 / Email            | Try empty, malformed and over-limit email input; correct it.                                                                             | Invalid input cannot start a successful verification flow; correction is straightforward and the page does not break.                                                                    |
| E11 | P0 / Email            | As a Google-bound customer without email linking, try email login/signup using that account's address.                                   | There is no silent link, existing-tenant grant or duplicate workspace. Generic responses do not disclose account eligibility; the user can return to Google and explicitly enable email. |
| E12 | P0 / Email + Google   | Sign in with Google; open Email sign-in; verify the account's stored email. Sign out and sign in by email.                               | The method is added to the same member/workspace. Existing apps and permissions remain unchanged, and Google sign-in still works.                                                        |
| E13 | P0 / Email + Google   | While signed in as A, try enabling email using B's mailbox or another address not stored on A.                                           | Linking is rejected; no other account/workspace is attached and the stored email is not changed.                                                                                         |
| E14 | P0 / Email + Assisted | Use the owner-prepared reserved Operator-domain and managed-Workspace-policy fixtures for signup, login and linking.                     | Email cannot bypass Operator/domain policy. Reserved-domain customers use Google; email never authorizes Operator access.                                                                |
| E15 | P0 / Email + Assisted | Have the owner make only the UAT mail adapter unavailable/rejected; request a code, then restore it.                                     | Delivery failure is not presented as a successful send; no access is granted and a later permitted request can recover.                                                                  |
| E16 | P1 / Email            | Request codes with EN and FR interfaces; inspect the actual sender, subject and delivery time.                                           | Mail comes from the approved verified sender, uses the selected language and arrives within the agreed observation window.                                                               |
| E17 | P1 / Email            | Double-click submission or press Enter repeatedly; optionally use an approved slow connection.                                           | Busy state is clear; there is no duplicate workspace, unexpected multi-send or uncontrolled retry loop.                                                                                  |
| E18 | P1 / Email            | In two signed-out tabs, request codes for the same mailbox after respecting resend limits. Attempt the older challenge, then the newest. | Only the latest eligible challenge can succeed. Do not mistake this for proof of concurrent redemption of one challenge.                                                                 |
| E19 | P1 / Email            | Compare request screens for an eligible owned account and an approved unknown test address.                                              | Neither response body claims whether an account exists. This is not a test of equal timing; synchronous delivery has documented timing differences.                                      |
| E20 | P0 / Email + Assisted | Complete email login; test sign-out and prepared session expiry, then sign in again.                                                     | Protected access is revoked/expired correctly; reauthentication retains the same workspace and does not restore tokens from browser storage.                                             |

Atomic single-use, simultaneous redemption, code hashing and exact server-side
attempt/rate limits also need the technical companion evidence in section 7.
Entering an old code against a different challenge does not prove atomic replay
protection.

### I. Workspace isolation and permissions

| ID  | Priority / gate       | Human steps                                                                                                   | Expected result                                                                                                                                              |
| --- | --------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| I01 | P0 / Roles            | Create clearly different apps in Workspace A and B; sign in separately to each.                               | Each catalogue and workspace shows only its authorized records.                                                                                              |
| I02 | P0 / Roles + Assisted | As B, use an owner-provided valid deep link or approved read-only access probe for A's app/draft.             | The server denies access; no name, draft, variables, credentials or runtime output is disclosed. A guessed/nonexistent URL alone is not sufficient evidence. |
| I03 | P0 / Roles            | Open the same app with the approved read-only fixture; attempt edit, save and publication.                    | Allowed inspection works; unauthorized writes are unavailable or rejected by the server, not just hidden cosmetically.                                       |
| I04 | P0 / Roles            | Leave applied unsaved work in A's tab, expire/sign out as directed, then sign in as B.                        | A's recovery document is not restored or exposed to B.                                                                                                       |
| I05 | P0 / Assisted         | Have the owner revoke/change only the test member's permission while a session is open; make a fresh request. | Current server-side membership/role is enforced; a previously rendered button does not retain authority.                                                     |

### A. Apps and starter templates

| ID  | Priority / gate | Human steps                                                                                 | Expected result                                                                                           |
| --- | --------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| A01 | P0 / Core       | In Sandbox choose Create app; enter the Run ID name; choose Experience template and create. | One owned draft app is created, and its starter opens through Open workspace and Menu Studio.             |
| A02 | P0 / Core       | Execute every row of the starter matrix below.                                              | Every listed language/starter produces an editable independent draft with the intended messages and flow. |
| A03 | P0 / Core       | Switch apps and available environments, then return to the original app.                    | App/environment identity is clear; work and records do not bleed into another scope.                      |
| A04 | P0 / Core       | Save a named draft, leave the workspace and reopen the same app/draft.                      | The intended saved revision and authored values are restored.                                             |
| A05 | P1 / Core       | Edit permitted app metadata using the app settings; reload its catalogue entry.             | Saved metadata belongs to the correct app; unsuccessful changes are not reported as saved.                |
| A06 | P0 / Core       | Create two apps from one template; edit the first.                                          | Neither the second app nor the template catalogue changes.                                                |
| A07 | P1 / Assisted   | Use an owner-prepared multi-page catalogue; change pages and open an app.                   | Pagination/counts are coherent and selection opens the intended app without cross-workspace results.      |

#### Starter matrix: run each row, not just one example

For each row, create a new prefixed app, inspect all branches, edit one message,
save/reload, and simulate success, cancellation/exit and an invalid input. A
not-connected/mock result must never be reported as a real business completion.
T01-T12 each inherit **P0 / Core** from A02; the execution tracker lists that
priority explicitly for every starter.

| ID  | Starter                  | Language | Additional check                                                                                      |
| --- | ------------------------ | -------- | ----------------------------------------------------------------------------------------------------- |
| T01 | Job alerts               | EN       | Currency and selected domain/period stay consistent.                                                  |
| T02 | Job alerts               | FR       | French messages and the same currency/navigation behavior.                                            |
| T03 | Customer support request | EN       | Required answers reach the review/result without claiming an unconnected ticket was created.          |
| T04 | Customer support request | FR       | French prompts, answers, review and cancellation.                                                     |
| T05 | Appointment request      | EN       | Review the chosen appointment details; do not claim a real booking without an established API result. |
| T06 | Appointment request      | FR       | French review and safe cancellation.                                                                  |
| T07 | Order status lookup      | EN       | The lookup follows its configured result/failure path; a mock result is identifiable.                 |
| T08 | Order status lookup      | FR       | French success, not-found/failure and return paths.                                                   |
| T09 | Offers and subscriptions | EN       | Activation and deactivation are separate; item, period, amount and currency are reviewed correctly.   |
| T10 | Offers and subscriptions | FR       | The same paths and values use the French starter's authored messages.                                 |
| T11 | Utility bill payment     | EN       | Bill/amount review and cancellation are safe; selecting payment is not proof of payment.              |
| T12 | Utility bill payment     | FR       | French review, failure and exit paths without false payment confirmation.                             |

### C. Canvas and existing-node editing

| ID  | Priority / gate | Human steps                                                                                                         | Expected result                                                                                                           |
| --- | --------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| C01 | P0 / Core       | Enter Menu Studio from an app without first touching view controls; repeat after leaving/reopening it.              | Fit view is selected by default and frames the whole flow; it does not initially focus only the selected entry/routes.    |
| C02 | P0 / Core       | Select another step while Fit view is active; explicitly choose Focus selected routes; select a different step.     | Fit view does not unexpectedly follow selection. Route focus follows selection only after it is explicitly enabled.       |
| C03 | P0 / Core       | Manually pan/zoom, edit a message and Apply step.                                                                   | Editing preserves manual framing; the UI does not silently re-enable route focus.                                         |
| C04 | P1 / Core       | Drag nodes with Snap to grid off, then on; inspect their alignment and simulate the flow.                           | Free placement works when off; movement snaps to the logical grid when on. Routes/business behavior do not change.        |
| C05 | P1 / Core       | Add Menu, Collect, Decision, API action and End nodes where prerequisites permit; connect/configure each.           | Node names/icons and type-specific controls are correct. API actions require an appropriate capability.                   |
| C06 | P0 / Core       | Open Edit step, change its display name and message, Apply step, then reopen it.                                    | Applied text appears correctly; design labels and customer messages remain distinct.                                      |
| C07 | P0 / Core       | Change an existing node's type, inspect the warning and confirm; configure the new type's required outgoing routes. | Type changes only after confirmation; obsolete type-specific settings are removed and the new type can be edited.         |
| C08 | P0 / Core       | Choose a new type, then Keep current type/cancel the change.                                                        | The original type and its settings remain intact.                                                                         |
| C09 | P0 / Core       | Confirm a type change; use Undo canvas change and Redo canvas change **before saving**.                             | The original and replacement configurations are restored correctly. Do not expect Undo history to survive Save or reload. |
| C10 | P0 / Core       | Convert a connected node; compare incoming routes, name, compatible message and canvas position before/after.       | Compatible shared data and incoming connections are preserved; new outgoing routes require deliberate review.             |
| C11 | P0 / Core       | Try changing the type of the shared Goodbye target.                                                                 | The safeguard requires a suitable replacement shared Goodbye step; no invalid shared target is silently left behind.      |
| C12 | P0 / Core       | Try selecting API action without an available capability; then repeat with an approved capability fixture.          | Missing prerequisites produce a clear restriction; configured actions expose the appropriate mappings.                    |
| C13 | P1 / Core       | Add, edit and remove a choice/connection; include a disabled/not-connected choice.                                  | Visual connections and simulated routing agree; disabled choices do not become working routes.                            |
| C14 | P0 / Core       | Set another valid step as entry and reopen Studio.                                                                  | The entry marker and runtime start move to that step; moving a card alone does not change entry.                          |
| C15 | P1 / Core       | Copy/duplicate and remove only a synthetic node; inspect resulting routes and Undo where offered.                   | Changes affect the intended nodes; names/connections are reviewable and unrelated nodes are not damaged.                  |
| C16 | P2 / Core       | Use search, zoom controls, Fit view, Reset layout and available minimap/fullscreen controls.                        | Controls are named/reachable and operate predictably; Reset layout does not rewrite the business flow.                    |

### N. Navigation, variables and input boundaries

| ID  | Priority / gate | Human steps                                                                                                                         | Expected result                                                                                                                                                                   |
| --- | --------------- | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| N01 | P0 / Core       | Inspect the entry card, its navigation settings and the simulator's first screen.                                                   | Automatic Back (`0`) and Main menu (`00`) are absent and cannot self-navigate. A configured Exit/Goodbye remains available. Intentionally authored business choices are separate. |
| N02 | P0 / Core       | Visit three interactive screens; choose Back on each return.                                                                        | Back follows the actually visited interactive-screen history, not an arbitrary incoming graph edge.                                                                               |
| N03 | P0 / Core       | From a later screen choose Main menu; inspect the entry screen and continue.                                                        | Runtime returns to entry and clears navigation history; no automatic Back/Main menu appears there.                                                                                |
| N04 | P0 / Core       | Choose the configured Exit/Goodbye from entry and from a later screen.                                                              | The intended terminal screen is shown and the session ends cleanly. Do not assume every template uses the same exit key.                                                          |
| N05 | P1 / Core       | Override Back/Main menu/Goodbye on a non-entry interactive step; simulate; restore shared settings.                                 | Per-step settings override shared defaults, including explicit false; restoring shared settings restores the applicable shortcuts.                                                |
| N06 | P1 / Core       | Inspect Decision, API action and End nodes and their outcomes.                                                                      | Interactive-only navigation is not displayed on automatic/terminal nodes as if they were menus.                                                                                   |
| N07 | P1 / Core       | Use a prepared entry Collect step accepting numeric zero; enter `0`. On a later Collect step, compare Back enabled versus disabled. | Entry zero can be a valid answer. Later zero navigates Back when reserved/enabled; disabling Back permits a valid zero answer under the field's schema.                           |
| N08 | P0 / Core       | In separate simulations select CDF and USD; follow the same shared menus.                                                           | Each session retains its own currency and displays the matching configured prices/amounts.                                                                                        |
| N09 | P0 / Core       | Select an item and period; go Back, change the selection and reach review again.                                                    | Review shows the actual current item, period, currency and amount; stale selections are not presented as confirmed.                                                               |
| N10 | P0 / Core       | Send an unavailable choice and an invalid typed answer. Then enter a valid one.                                                     | Invalid input does not advance/corrupt state; a clear recovery response permits the valid continuation.                                                                           |
| N11 | P1 / Core       | Enter accented text and permitted boundary-length/type values; try one value beyond the declared limits.                            | Supported text is preserved; invalid/over-limit values are rejected clearly rather than causing a crash or silent misleading truncation.                                          |
| N12 | P0 / Core       | Run two different synthetic conversations with different selections.                                                                | Current node, values and history remain independent; one person's Back or currency change does not affect the other.                                                              |

### D. Saving, publication, conflicts and recovery

| ID  | Priority / gate       | Human steps                                                                                                     | Expected result                                                                                                                                      |
| --- | --------------------- | --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| D01 | P0 / Core             | Apply a message/route change, save with a unique Draft title, leave and reload that saved draft.                | The server-saved revision contains the intended change, not merely an unsaved canvas rendering.                                                      |
| D02 | P0 / Core             | Introduce an invalid/disconnected required route and attempt validation/publication; repair it.                 | Validation explains the defect and publication is blocked until repaired. Draft-saving rules must not be confused with publication validity.         |
| D03 | P0 / Core             | Publish a valid Sandbox draft; edit afterward and inspect Versions / Audit.                                     | The published version is immutable; later edits require a draft/new publication. Sandbox publication does not activate Production.                   |
| D04 | P0 / Core + Assisted  | Open the same draft revision in two independently signed-in tabs. Save A, then try saving stale changes from B. | Stale writes do not silently overwrite A; conflict/reload behavior is clear and the winning revision is preserved.                                   |
| D05 | P0 / Core             | Save a draft, refresh while signed in and open it; repeat after expiry and reauthentication.                    | A valid login survives refresh, saved work persists, and expiry still requires authentication. Browser Web Storage does not hold bearer credentials. |
| D06 | P0 / Assisted         | Apply unsaved working changes; expire the session; sign in again as the same author in the same tab.            | Eligible working changes recover only after the same workspace/app is authorized again. Recovery is not a permanent server save.                     |
| D07 | P1 / Assisted         | Type text in an editor without Apply step; expire/reload using the approved fixture.                            | Unapplied modal text is not promised as recovered; previously applied/saved work is not misrepresented.                                              |
| D08 | P0 / Roles + Assisted | Prepare A's recovery document, then authenticate B in that tab.                                                 | A's work is not restored to another author/workspace.                                                                                                |
| D09 | P1 / Core             | Apply unsaved changes; explicitly sign out or confirm discarding them; sign in again.                           | Explicit sign-out/discard clears the recovery copy as documented.                                                                                    |
| D10 | P1 / Assisted         | Use an approved browser profile with recovery storage unavailable; edit and save normally.                      | A recovery warning is visible, but authorized editing and permanent Save draft remain usable.                                                        |

### S. Phone simulation and authorized API testing

| ID  | Priority / gate     | Human steps                                                                                                         | Expected result                                                                                                                       |
| --- | ------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| S01 | P0 / Core           | Open Simulator on desktop/mobile and close it using its controls/keyboard.                                          | A compact, usable dialog opens without losing the canvas or selected app; focus returns sensibly.                                     |
| S02 | P1 / Core           | Use the phone keypad, Backspace, text input and Send; try a rapid repeated Send.                                    | Input editing is predictable; one intended answer does not produce uncontrolled duplicate transitions.                                |
| S03 | P0 / Core           | Simulate the intended success path, invalid input, Back, Main menu, cancellation and exit.                          | Messages and routes match the design; the entry shortcut fix is consistent between canvas and runtime.                                |
| S04 | P0 / Core           | Run an unconnected payment/subscription/booking starter to its result.                                              | Simulated/not-connected behavior is honest; no real charge, activation or booking is claimed or performed.                            |
| S05 | P1 / Core           | Use the guide's supported example contract and configure the corresponding isolated integration where available.    | Contract operations, inputs, outputs and errors can be reviewed; copying a sample does not expose protected credentials.              |
| S06 | P0 / API            | Save approved test credentials in the integration form; choose its published Sandbox version; run preflight.        | Credentials are not put into menu messages/defaults; missing credentials, mismatched contract or failed preflight prevents execution. |
| S07 | P0 / API            | Execute a known success response and a two-action flow using the first result as the next input.                    | Actual validated outputs populate the declared variables; the second action uses the correct preceding result.                        |
| S08 | P0 / API + Assisted | Run approved not-found, denied, malformed-result, timeout and unavailable fixtures separately.                      | Each failure reaches a safe understandable path; no fabricated success, stale output or unrelated data appears.                       |
| S09 | P0 / API            | Reach a write action and decline its explicit confirmation; repeat and confirm only the approved synthetic action.  | Decline causes no external write; the approved action runs only after the required confirmation.                                      |
| S10 | P0 / API + Assisted | Use the approved uncertain-outcome fixture, then inspect/reconcile its reference with the owner.                    | The result is not falsely marked successful/failed and is not blindly dispatched again merely to clear the error.                     |
| S11 | P0 / API + Assisted | Use owner-provided disallowed localhost/private-network and unsupported-contract examples in the public HTTPS path. | Preflight/admission rejects them before unauthorized execution; testers do not expose private services or weaken restrictions.        |

### Q. Asynchronous channels, expiry, callbacks and restart

These are **assisted, human-observed cases**, not a requirement for testers to forge
webhooks. Use only the adapter enabled for this UAT target.

Important current-source distinctions:

- A short USSD lifetime is not the lifetime for an asynchronous conversation.
- Generic non-web channel sessions currently have a seven-day absolute lifetime
  from creation; it is not a universally configurable business waiting-period policy.
- WhatsApp's outbound reply window is separate from the stored conversation.
  The generic path uses its configured resume-template path after 24 hours;
  the Meta pilot blocks an out-of-window queued send rather than silently
  implementing that same template fallback.
- The native Twilio wrapper can start a new conversation after expiry/completion
  when safe. If the previous work is prepared/pending, it requires recovery instead.
  Do not assume the Meta pilot automatically rotates an expired conversation.
- Expiry is not deletion, cancellation of an external effect or proof that a
  previously queued payment can safely be retried.

| ID  | Priority / gate                | Human steps                                                                                                       | Expected result                                                                                                                                                                  |
| --- | ------------------------------ | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q01 | P0 / Twilio or Meta + Assisted | Send an approved inbound message, pause, then send another within the prepared valid conversation lifetime.       | The persisted conversation resumes its correct step/values without requiring an open browser or HTTP connection.                                                                 |
| Q02 | P0 / Twilio or Meta + Assisted | Have the technician redeliver the **same provider message ID and payload**; inspect provider/journal evidence.    | The input is not applied twice and no duplicate business operation/outbound effect is created. A normal second distinct message is not a duplicate test.                         |
| Q03 | P0 / Twilio or Meta + Assisted | Deliver the prepared stale/out-of-order and conflicting-ID events, then a valid next event.                       | Events are rejected/deferred safely according to the adapter; committed state is not rewound or overwritten by stale input.                                                      |
| Q04 | P0 / Twilio or Meta + Assisted | Use an expired, nonpending conversation and deliver a fresh valid inbound event.                                  | Native Twilio rotates safely where supported; generic/Meta expired paths reject/block rather than silently reviving expired work. Record the actual configured adapter behavior. |
| Q05 | P0 / Twilio or API + Assisted  | Expire a conversation with a prepared/pending/unknown external operation; deliver a continuation.                 | Recovery/reconciliation is required. No duplicate payment, automatic success or destructive cleanup occurs.                                                                      |
| Q06 | P0 / Twilio or Meta + Assisted | Use an owner-prepared outbound item outside the 24-hour reply window.                                             | Only that adapter's approved behavior occurs: configured resume-template path where supported, or safe blocking in the Meta pilot. No unauthorized free-form send is attempted.  |
| Q07 | P0 / Twilio or Meta + Assisted | Deliver matching accepted/sent/delivered/read callbacks, repeat one and send a stale/conflicting callback.        | Status correlates with the correct outbound operation; stale events do not corrupt another message or falsely confirm a business effect.                                         |
| Q08 | P0 / Meta + Assisted           | Use the approved opted-out recipient fixture and attempt a new processing/send path.                              | Opt-out/recipient authorization is respected; the system does not continue messaging merely because an old session exists.                                                       |
| Q09 | P0 / Twilio or Meta + Assisted | Have the owner change/revoke the test binding/publication authority, then deliver a continuation.                 | Current authorization/publication rules fence the operation; an old cached session is not permanent permission.                                                                  |
| Q10 | P0 / Twilio or Meta + Assisted | Restart only the owned UAT worker/API between acknowledged messages and resume.                                   | Committed state/receipts survive; pending durable work is recovered within its supported contract without duplicate effects.                                                     |
| Q11 | P0 / Twilio or Meta + Assisted | Send simultaneous prepared events for one recipient and independent events for two recipients/workspaces.         | One conversation remains ordered; unrelated authorized conversations do not share state, recipients or outbound payloads.                                                        |
| Q12 | P0 / Twilio or Meta + Assisted | Inject provider failure or an ambiguous send result; restart/retry only through the supported recovery procedure. | Known retryable processing is bounded; an unknown external send is not blindly redispatched. Sanitized durable evidence remains available.                                       |
| Q13 | P0 / USSD + Assisted           | With a configured short test lifetime, start a synthetic USSD session, wait beyond it and continue.               | The expired session cannot advance; a fresh allowed session starts independently. Simulation alone is not carrier acceptance.                                                    |
| Q14 | P1 / Assisted                  | Inspect the expiry/retention evidence for the prepared conversation and its operation receipts.                   | Expiry enforcement and storage cleanup are distinguished. Channel-linked/uncertain evidence is not assumed to be automatically purged.                                           |

### P. Production boundaries, commercial behavior and integration availability

| ID  | Priority / gate            | Human steps                                                                                                                        | Expected result                                                                                                            |
| --- | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| P01 | P0 / Core                  | Publish a Sandbox version, then inspect Production/channel availability.                                                           | Sandbox publication neither activates a carrier/channel nor grants Production permission.                                  |
| P02 | P0 / Roles + Assisted      | Try promotion/publication with an unauthorized fixture; then inspect an explicitly approved synthetic Production path if in scope. | Customer authentication alone does not bypass operator, publication or commercial approval.                                |
| P03 | P0 / Core                  | Choose a payment method in an ordinary starter simulation; inspect any displayed result and usage explanation.                     | Selection is not presented as a real debit, settled invoice, activated subscription or production transaction.             |
| P04 | P0 / Commercial            | Compare the synthetic accepted offer, currency, quantities and displayed amounts with the approved test records.                   | Values match exactly; a commercial reference/draft invoice is not misrepresented as legal settlement or provider approval. |
| P05 | P1 / Core                  | Open an unconfigured USSD/provider usage area and inspect its labels.                                                              | Unconfigured/unavailable is not reported as measured zero traffic or successful provider activation.                       |
| P06 | P0 / Commercial + Assisted | Replay an owner-prepared first-session/metering event and inspect the resulting usage records.                                     | The same admitted unit is not charged twice; denied admission is not represented as a successful billable conversation.    |
| P07 | P0 / Assisted              | Have the owner suspend/offboard only the synthetic approved app while a test session exists.                                       | Subsequent work respects the lifecycle restriction; no real app or unrelated workspace is affected.                        |

### U. Accessibility, mobile and recoverable errors

| ID  | Priority / gate                 | Human steps                                                                                                             | Expected result                                                                                                                                                |
| --- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| U01 | P0 / Core                       | Using only Tab, Shift+Tab, Enter and Escape, sign in, create/open an app and open/close a step editor.                  | Essential controls are reachable, visibly focused and operable without a mouse.                                                                                |
| U02 | P1 / Core                       | Open/close dialogs, confirmations, menus and the simulator; inspect focus after closing.                                | Focus is not lost behind overlays; modal actions are clearly named and escape/close behavior is safe.                                                          |
| U03 | P1 / Core + Email when included | With the supported screen reader, inspect input labels, validation errors, delivery/code instructions and busy states.  | Controls have meaningful names and status/error changes are understandable without relying on color or icons alone.                                            |
| U04 | P0 / Core                       | On a real supported mobile viewport, use the public menu, app header, canvas controls, node editor and phone dialog.    | No essential action is clipped off-screen or requires whole-page horizontal scrolling to reach it.                                                             |
| U05 | P1 / Core                       | Set browser zoom to 200% and repeat a basic edit/save and guide navigation.                                             | Content remains usable; labels and actions are not lost or overlapped. A canvas can still require intentional pan/zoom.                                        |
| U06 | P1 / Core                       | Inspect light/dark public pages, code samples, tables, disabled controls and the Google button.                         | Text/status/focus are visually distinguishable; supplement human review with the accessibility report rather than claiming visual review alone certifies WCAG. |
| U07 | P1 / Assisted                   | Use an approved slow/offline network profile during a nonfinancial action; restore connectivity and retry deliberately. | Busy/error/retry feedback is understandable; the UI does not claim an unsaved action succeeded or repeatedly submit uncontrolled requests.                     |
| U08 | P2 / Core                       | Use long app names, French labels and harmless accented text in permitted fields.                                       | Text wraps/truncates accessibly without hiding critical actions or changing the authored value unexpectedly.                                                   |

### Z. Closeout and evidence

| ID  | Priority / gate | Human steps                                                                                                                           | Expected result                                                                                                                         |
| --- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Z01 | P1 / Core       | Record all Run ID app/draft/version/conversation references and remaining test records.                                               | Evidence can be correlated with the exact target and test run without exposing secrets.                                                 |
| Z02 | P0 / Core       | Review screenshots, videos, email captures and defects before sharing.                                                                | Codes, credentials, private payloads and unnecessary personal identifiers are removed/redacted.                                         |
| Z03 | P1 / Core       | Sign out; delete only disposable Run ID drafts/apps where the approved UI/process permits it; ask the owner to retire other fixtures. | Cleanup affects only authorized synthetic records. Do not purge financial/audit/reconciliation evidence or run broad database deletion. |
| Z04 | P0 / Core       | Complete the result log, defect review, deferred-feature list and sign-off below.                                                     | No Blocked/Not run case is counted as Passed, and accepted scope/remaining limitations are explicit.                                    |

### O. Operator console and workspace approval

| ID  | Priority / gate              | Human steps                                                                                                                     | Expected result                                                                                                                                     |
| --- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| O01 | P0 / Operator                | Open `/admin`, authenticate with the approved Operator Google identity, refresh and sign out.                                   | Only authorized internal identities reach the console; expiry/logout requires fresh authentication. Customer email login is not an Operator method. |
| O02 | P0 / Operator                | Browse the prepared customer list, paginate, open A, then B, and refresh.                                                       | The intended case, members, approvals and billing load; A's previous details never remain attributed to B.                                          |
| O03 | P0 / Operator                | Open an unapproved synthetic workspace and inspect Sandbox and Production eligibility.                                          | Sandbox does not require business documents; Production shows its missing independent gates.                                                        |
| O04 | P0 / Operator                | Record external workspace approval with a valid non-secret reference, reason and future expiry; refresh both portals.           | The auditable decision is visible to the correct workspace. It does not activate billing, publish a version or release a channel.                   |
| O05 | P0 / Operator                | Try missing/invalid reference, missing reason, past expiry and a stale prepared approval revision.                              | Invalid/stale decisions cannot silently replace the accepted approval. No reference is fetched as an arbitrary URL.                                 |
| O06 | P0 / Operator + Assisted     | Revoke/expire only the test workspace approval; attempt a new promotion or governed Production action.                          | Current approval is enforced; old browser state and earlier approval do not authorize new work.                                                     |
| O07 | P0 / Operator                | Approve the test workspace once; inspect two apps/channels under that workspace.                                                | Workspace verification is reused rather than creating duplicate mandatory KYC cases; each technical release remains independent.                    |
| O08 | P0 / Operator + Managed Chat | Select an exact synthetic binding/version and record the independently approved technical release with evidence and expiry.     | Only that authorized publication is released; workspace/commercial approval is not inferred from the release.                                       |
| O09 | P0 / Operator + Assisted     | Publish a different version or change the prepared binding after O08; inspect eligibility and try an unauthorized continuation. | The prior exact-publication grant is not automatically transferred to another version/binding.                                                      |
| O10 | P0 / Operator + Managed Chat | Suspend the synthetic technical release, then attempt new and existing conversation work.                                       | Release suspension fences both according to its policy; it is not confused with commercial expiry's admitted-continuation policy.                   |
| O11 | P0 / Operator + Roles        | Have a customer attempt owner-provided Operator approval/commercial mutation probes.                                            | Server authorization rejects the customer; hiding the console link is not the only control.                                                         |
| O12 | P1 / Operator                | Switch EN/FR, use keyboard/mobile, cancel a confirmation and simulate a safe status-fetch failure.                              | Actions are understandable and scoped, cancellation changes nothing, and failure is not displayed as approval.                                      |

### B. Customer readiness and historical private documents

| ID  | Priority / gate                   | Human steps                                                                                                                        | Expected result                                                                                                  |
| --- | --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| B01 | P0 / Core                         | As a new Developer, create, save, publish and mock-preview a Sandbox app without completing a business profile or uploading files. | Document-free Sandbox authoring works within its quotas.                                                         |
| B02 | P0 / Operator                     | Inspect the customer readiness view before/after external approval and its revocation.                                             | Actual current decision/reference/expiry is shown; historical profile/document status does not override it.      |
| B03 | P0 / Operator                     | Inspect historical verification details for the synthetic legacy customer.                                                         | Records are labeled historical, not external provider approval or mandatory new Production KYC.                  |
| B04 | P0 / Core                         | Open private-document features on a documents-disabled target.                                                                     | Upload/download is unavailable explicitly; no public-storage fallback or misleading empty-success state appears. |
| B05 | P0 / Documents + Assisted         | Use the supported owner-prepared historical document fixture; download its harmless synthetic file with the permitted identity.    | Correct bytes/name are delivered only to the scoped authorized requester; the file is not publicly browsable.    |
| B06 | P0 / Documents + Roles + Assisted | Request A's known historical file as B and while signed out using an approved probe.                                               | Neither document bytes nor private metadata are disclosed.                                                       |
| B07 | P1 / Documents + Assisted         | Exercise the supported size/type validation and missing/expired document-link fixtures.                                            | Rejection/recovery is clear; failure is not reported as a successful upload/download or current approval.        |
| B08 | P0 / Assisted                     | Inspect readiness with a historical document expired but current external approval valid, then the reverse.                        | The current external approval policy, not a historical file alone, determines workspace eligibility.             |

### K. Contracts, integrations, provider registry and secrets

| ID  | Priority / gate           | Human steps                                                                                                                                      | Expected result                                                                                                                                                |
| --- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| K01 | P0 / Core                 | Import the supported OpenAPI example; inspect operations, required inputs, output mappings and validation messages.                              | The supported contract is represented accurately; unsupported constructs are rejected explicitly rather than silently changing meaning.                        |
| K02 | P0 / Core                 | Try malformed JSON, duplicate/conflicting operations and an owner-prepared unsupported schema; correct the contract.                             | Import fails safely without replacing unrelated saved work, and correction permits the supported contract.                                                     |
| K03 | P0 / API                  | Configure a test operation with supported path/query/body inputs and declared output mappings; run a known fixture.                              | The test endpoint receives exactly the declared synthetic values; outputs drive the intended branch.                                                           |
| K04 | P0 / API                  | Supply missing required input, a wrong scalar type, missing output and an invalid result in separate fixtures.                                   | Validation fails safely; absent/invalid results are not replaced with stale or invented business values.                                                       |
| K05 | P0 / API                  | Save a connection and test credential; inspect the endpoint's request counter before explicitly testing.                                         | Merely saving configuration/credentials makes no external API request.                                                                                         |
| K06 | P0 / API + Assisted       | Save restricted test credentials, reload their form and inspect the sanitized server-read report.                                                | Credentials are write-only/scoped, not returned in plaintext, embedded in authored definitions or exposed through logs/evidence.                               |
| K07 | P0 / API                  | Replace/revoke only the synthetic connection's credentials and retest deliberately.                                                              | New execution uses only the authorized current credentials; revoked credentials cannot start new work. In-flight unknown effects still require reconciliation. |
| K08 | P0 / API + Roles          | Use the known foreign-app/integration credential reference through an owner-prepared probe; compare Sandbox and Production.                      | Tenant/app/environment boundaries are enforced; credentials are not copied or resolved across scopes.                                                          |
| K09 | P0 / API                  | Change the contract/integration after publishing and attempt the prior test preflight.                                                           | Exact capability/configuration mismatch requires deliberate review/publication; old consent does not approve changed actions.                                  |
| K10 | P0 / API + Assisted       | Use approved self-service admission fixtures for private/reserved DNS results, redirects and changed saved pins.                                 | Public HTTPS restrictions remain enforced; DNS/redirects cannot silently expand dispatch authority.                                                            |
| K11 | P0 / Providers            | Create scoped test configurations for each advertised provider type, with assets, non-secret agreement reference and attestation expiry; reload. | Correct app/environment/provider records persist; registration reports execution disabled and makes no implicit provider test/send.                            |
| K12 | P0 / Providers + Assisted | Rotate/revoke test provider slots and submit a stale revision; inspect sanitized audit history.                                                  | Only current scoped revisions succeed; ciphertext/credentials never appear in audit or response payloads.                                                      |
| K13 | P0 / Providers + Assisted | Use expired/mismatched provider attestation/assets in the prepared native readiness fixture.                                                     | Stored credentials do not override expired approval, wrong assets or missing adapter release authority.                                                        |
| K14 | P1 / Core                 | Open integrations/provider settings with each corresponding feature disabled.                                                                    | Unavailability is explicit; saving an unsupported connector is not presented as live execution.                                                                |

### V. Managed Web Chat, public chat, phone verification and native ingress

| ID  | Priority / gate                | Human steps                                                                                                                                    | Expected result                                                                                                                                           |
| --- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V01 | P0 / Managed Chat              | Open the owner-provided authenticated Web Chat launch path; complete the approved capability-free flow.                                        | The binding resolves the intended immutable publication and authorized conversation; no external capability is silently enabled.                          |
| V02 | P0 / Managed Chat + Roles      | Attempt the known foreign binding/conversation via approved probes; open two allowed conversations.                                            | Admission and state are scoped correctly; another workspace's conversation cannot be read or continued.                                                   |
| V03 | P0 / Website Chat              | Start/resume a synthetic anonymous website-chat session from its approved origin; use a different peer/browser.                                | Anonymous access is limited to this separately approved composition; peers do not share session state or gain Developer access.                           |
| V04 | P0 / Website Chat + Assisted   | Use wrong-origin, missing session proof and owner-prepared expired website-session requests.                                                   | Requests fail closed; an expired session cannot resume merely because its journal row remains stored.                                                     |
| V05 | P0 / API + Phone               | In the explicitly selected real Sandbox Web Chat path, reach an action, decline consent, then repeat with consent and real phone verification. | Decline sends no action; only the required fresh genuine verification authorizes the exact permitted action. Ordinary phone simulation remains mock-only. |
| V06 | P0 / Phone + Assisted          | Try invalid/expired/replayed verification and a mock OTP against the prepared real-action flow.                                                | None authorizes the real action; a prior verification is not universal consent or account/resource ownership.                                             |
| V07 | P0 / USSD                      | Start an approved carrier/test session, exercise valid/invalid input, Back, Main menu and exit.                                                | Actual ingress/reply formatting, binding and continuation are correct; no browser simulation is substituted for carrier evidence.                         |
| V08 | P0 / USSD + Assisted           | Replay the same authenticated carrier request; use wrong authentication, shortcode/binding and stale request fixtures.                         | No duplicate transition/effect; untrusted or misrouted ingress is rejected before business execution.                                                     |
| V09 | P0 / Twilio                    | Exercise approved signed native Twilio inbound messages and replies using the allowlisted recipient.                                           | Correct authenticated BSP route/publication is used; only qualified actions and recipients are reachable.                                                 |
| V10 | P0 / Twilio or Meta + Assisted | Submit technician-provided invalid signature, wrong account/number and conflicting delivery fixtures.                                          | Rejection does not reveal/modify another conversation or send to an unintended recipient.                                                                 |
| V11 | P0 / Meta                      | Exercise its actual approved pilot inbound/outbound journey, including durable worker processing.                                              | The documented capability-free/pilot boundary is retained; generic HTTPS testing does not qualify Meta business actions.                                  |
| V12 | P0 / Core                      | Inspect disabled/unsupported BSPs, roadmap channels and any legacy-only AI/credit controls on the canonical target.                            | They are not represented as available live capabilities. Do not start the frozen Python service or accept a legacy UI as a production fallback.           |

### F. Commercial onboarding, metering and finance

| ID  | Priority / gate                | Human steps                                                                                                                                  | Expected result                                                                                                                                        |
| --- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| F01 | P0 / Core                      | Open billing/commercial views on a target where those features are disabled.                                                                 | Explicit unavailability; no invented tariff, zero-usage claim, payment form or implicit activation.                                                    |
| F02 | P0 / Commercial + Operator     | Save the prepared synthetic workspace commercial profile and create an approved immutable offer.                                             | Correct workspace/market/currency/terms and version are visible; unapproved market assumptions are not inserted.                                       |
| F03 | P0 / Commercial                | As the Developer, review and accept the exact offer; repeat its same successful acceptance.                                                  | Consent binds the exact immutable offer/version; replay does not duplicate acceptance or create a different subscription.                              |
| F04 | P0 / Commercial + Assisted     | Change the prepared offer/version and try stale acceptance; test missing/expired qualification.                                              | Changed/unsupported terms need a valid independent qualification and new acceptance; stale consent is rejected.                                        |
| F05 | P0 / Commercial + Operator     | Activate the fully qualified synthetic account; inspect its history in both portals.                                                         | Actual acceptance and independent policy checks are enforced; Operator input alone does not establish legal/market approval.                           |
| F06 | P0 / Commercial + Managed Chat | Start one admitted conversation, continue it, replay its start, then start a distinct conversation.                                          | Only the intended first durable conversations consume managed units; continuations/replays do not create duplicate platform charges.                   |
| F07 | P0 / Commercial + Assisted     | Compare author previews, Sandbox real API tests, denied starts and managed Production admissions.                                            | Each uses its own documented budget; Sandbox/author preview is not a managed Production conversation charge or AI-wallet debit.                        |
| F08 | P0 / Commercial + Assisted     | Use a prepared near-limit period: consume included units and try the next start with overage disabled.                                       | Admission stops at the actual allowance; denied work is not represented as admitted business execution.                                                |
| F09 | P0 / Commercial + Assisted     | Repeat with explicitly opted-in capped overage and a prepared near-spend-cap period.                                                         | Only approved overage is admitted; exact cumulative price/rounding and cap checks apply before admission.                                              |
| F10 | P0 / Commercial + Assisted     | Expire/suspend only commercial entitlement after one conversation was admitted; try a new start and a permitted continuation.                | New admission is refused without automatically stranding admitted work; independent security/workspace/release revocations still fence it.             |
| F11 | P0 / Commercial + Assisted     | Start two concurrent conversations against one remaining unit; inspect the durable ledger with the owner.                                    | Concurrent admission cannot overspend the remaining allowance; no double debit or cross-tenant ledger entry.                                           |
| F12 | P0 / Commercial                | Inspect synthetic draft invoice quantities, exact decimal/currency precision, rounding and adjustments using approved expected calculations. | Exact amounts reconcile to eligible usage; no floating-point drift, invented tax or claim that a draft is a statutory invoice/receipt.                 |
| F13 | P0 / Commercial + Assisted     | Repeat the same invoice/adjustment request, then use a conflicting idempotency reference.                                                    | Successful retry is stable; conflicting reuse cannot add duplicate claims, round again or rewrite immutable records.                                   |
| F14 | P0 / Commercial                | Inspect assessed-invoice controls without injected Invoice policy.                                                                           | Assessed operations are explicitly unavailable/refused while ordinary draft/history functions retain their documented behavior.                        |
| F15 | P0 / Invoice + Operator        | Create the exact approved synthetic basis/snapshot; reload immutable history and compare seller, buyer, period, FX, tax and policy evidence. | Only the independently assessed complete basis is accepted. A snapshot is not automatic statutory issuance or payment settlement.                      |
| F16 | P0 / Invoice + Assisted        | Change one approved basis dimension, use expired/missing assessment, and try unapproved zero tax/currency precision.                         | Each unsupported basis fails closed; no country, checkbox or Operator reference silently supplies tax/FX authority.                                    |
| F17 | P0 / Commercial + Roles        | Compare customer visibility and attempt known foreign finance-record reads and Operator-only mutations via approved probes.                  | Only authorized scoped history is readable; customer roles cannot alter Operator finance policy/records.                                               |
| F18 | P1 / Commercial + Assisted     | Reconcile displayed usage to sanitized durable evidence and note outstanding provider/payment/renewal work.                                  | Operational counters are not treated as provider invoices or settlement; unsupported renewal/proration/payment automation remains explicitly deferred. |

### H. Customer Runtime, signed delivery, private gateway and offline work

These are optional source capabilities, not a claim that a customer installation
or public gateway is currently deployed. The technical owner prepares exact signed
fixtures and performs CLI operations while the human records observable outcomes.

| ID  | Priority / gate         | Human steps                                                                                                                                               | Expected result                                                                                                                                                |
| --- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| H01 | P0 / Core               | Inspect placement choice with hybrid delivery disabled.                                                                                                   | Managed placement remains usable; customer placement is not presented as a qualified downloadable live installation.                                           |
| H02 | P0 / Hybrid             | Inspect/extract the approved Runtime-only package and its manifest; run the documented supported local flow.                                              | Package integrity verifies; it contains the bounded Runtime, not central Studio/Admin, provider secrets or production DB migrations.                           |
| H03 | P0 / Hybrid + Assisted  | Admit a signed release on the enrolled test machine; repeat exact delivery/sync, then try wrong machine/publication/digest and tampered package fixtures. | Exact supported retry is durable; foreign, changed or invalid authority is refused without executing it.                                                       |
| H04 | P0 / Hybrid + Assisted  | Renew a permitted signed lease, then use expired/revoked/out-of-scope lease fixtures.                                                                     | Fresh authority is required within its signed bounds; enrollment alone is not business execution approval.                                                     |
| H05 | P0 / Hybrid             | Author/promote the test definition centrally and inspect the customer-hosted runtime data boundary.                                                       | Studio stays hosted centrally; local business payloads/provider credentials are not implicitly transferred into authoring or delivery metadata.                |
| H06 | P0 / Hybrid + Assisted  | Restart the owned customer Runtime with its existing protected state and resume; attempt a second writer using the prepared fixture.                      | Supported checkpoints/receipts survive and concurrent writers cannot silently corrupt the same state directory.                                                |
| H07 | P0 / Gateway            | Run the exact approved customer-private HTTPS action against the owned internal test endpoint.                                                            | Only pinned approved origin/address/CA/resource grants are used; local placement does not grant arbitrary private-network access.                              |
| H08 | P0 / Gateway + Assisted | Use changed/expired network policy, wrong TLS identity, disallowed address and redirect fixtures.                                                         | Access fails closed; DNS, proxy settings and redirects do not expand private-network authority.                                                                |
| H09 | P0 / Gateway            | Start two public peer sessions on the approved origin; complete consent and fresh real phone verification for each approved business action.              | Peers remain isolated; Google/Operator login and phone possession are not substitutes for exact business authorization.                                        |
| H10 | P0 / Gateway + Assisted | Use wrong-origin/CSRF/session proof, expired policy, capacity and duplicate-writer fixtures; restart the owned gateway.                                   | Unsafe requests/startup are refused; supported state resumes without mixing peers or losing permanent replay protection.                                       |
| H11 | P0 / Offline            | Reserve the approved capability-free units centrally, disconnect only the owned test Runtime and start within the signed allowance/lease.                 | Reservation reduces available admission capacity but is not itself billed usage; offline execution remains within its exact signed scope.                      |
| H12 | P0 / Offline + Assisted | Exhaust units, expire the lease and attempt a capability-bearing or unreserved start.                                                                     | No extra unit or unauthorized external action is admitted; restarting does not replenish consumed slots.                                                       |
| H13 | P0 / Offline + Assisted | Interrupt after a durable slot claim, restart and inspect consumption before continuing.                                                                  | The slot may remain consumed; a crash never grants a replacement or duplicates a conversation identity.                                                        |
| H14 | P0 / Offline            | Reconnect, export receipts, reconcile, apply the exact acknowledgement and repeat the same batch.                                                         | Accepted receipts reconcile once; exact retries return stable evidence without duplicate managed usage or discarded unmatched receipts.                        |
| H15 | P0 / Offline + Assisted | Submit prepared conflicting/forked/late or unacknowledged receipt fixtures and fill a bounded local queue.                                                | Conflicts are quarantined; capacity stops new authority consumption instead of erasing evidence. Software assumptions are not called hardware anti-fork proof. |
| H16 | P0 / Hybrid + Assisted  | Follow the documented supported reconciliation/retention procedure for terminal versus unresolved customer Runtime evidence.                              | Only explicitly eligible acknowledged records are retired; pending/unknown/conflicting evidence and permanent replay fences are preserved.                     |

### X. Environment lifecycle, runtime contracts and quotas

| ID  | Priority / gate      | Human steps                                                                                                                                          | Expected result                                                                                                                                                                        |
| --- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| X01 | P0 / Core            | Inspect a newly created app and the prepared legacy app without environment metadata.                                                                | New app defaults to Sandbox; legacy classification remains Production, without silently granting approval.                                                                             |
| X02 | P0 / Core + Operator | As the Developer in the approved test workspace, promote an immutable Sandbox version; inspect the separate Production app/draft and its provenance. | Definition/capabilities/canvas are copied with source provenance; credentials, mock results, integrations, bindings, sessions and approvals are not copied.                            |
| X03 | P0 / Core + Operator | As that Developer, repeat the identical promotion, then promote a later source version with existing Production work present.                        | Same-source retry returns the existing draft; later versions create new drafts in the same counterpart without overwriting existing work.                                              |
| X04 | P0 / Core            | Rename an app and inspect its environment; compare mock previews of Sandbox and a permitted Production draft.                                        | Rename cannot change immutable environment; preview remains mock-only and does not invoke Production.                                                                                  |
| X05 | P0 / Core            | Delete only a disposable saved draft after publishing; inspect publication/audit history.                                                            | Draft deletion does not delete/unpublish the immutable published version.                                                                                                              |
| X06 | P0 / Assisted        | Archive the synthetic app and attempt a fresh preview/API start; use supported credential offboarding if prepared.                                   | Archived scope cannot begin new execution; unrelated apps, immutable audit/history and uncertain effects remain intact.                                                                |
| X07 | P0 / Assisted        | In the limited fixture reach app/draft/metadata quotas and retry from another member after restart/archive.                                          | Workspace-wide durable limits are enforced; members/restarts/archive do not reset them. Supported cleanup remains possible.                                                            |
| X08 | P0 / Assisted        | Reach prepared preview start/minute budgets; inspect UI/reset times and retry after the legitimate UTC/reset boundary.                               | No unauthorized start; clear quota feedback preserves working input. Read-only inspection and Production scope use their documented policy.                                            |
| X09 | P0 / Assisted        | Replay one exact turn, then reuse its ID with a changed input/revision; inspect durable state with the owner.                                        | Exact replay does not reapply a transition; conflicting reuse/stale revision cannot overwrite state. Do not require verbatim historical response if the contract returns current view. |
| X10 | P0 / Assisted        | Submit concurrent prepared turns for one conversation and distinct turns for separate conversations.                                                 | One conversation remains coherent/serialized; state and values are isolated across unrelated conversations.                                                                            |
| X11 | P0 / API + Assisted  | After a confirmed test action, navigate Back/Main menu and inspect external endpoint records.                                                        | Navigation does not undo a completed external effect or silently execute it again. Values/history follow the documented runtime contract.                                              |
| X12 | P0 / Assisted        | Observe timeout/restart between prepared invocation stages and inspect its claim/result/confirmation evidence.                                       | Recovery follows the durable effect state, not the browser's last screen; pending/unknown outcomes are not assumed failed.                                                             |

### OP. Operations, deployment, backup, monitoring and retention

| ID   | Priority / gate            | Human steps                                                                                                                                               | Expected result                                                                                                                                                                                       |
| ---- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OP01 | P0 / Operations            | Check the isolated target's liveness/readiness, frontend/API routes and installed release identity using the deployment runbook.                          | Correct approved services/build respond; readiness includes required durable feature prerequisites, not merely a running process.                                                                     |
| OP02 | P0 / Operations            | Follow the owned candidate rollout and approved rollback procedure; verify app/save/runtime smoke afterward.                                              | Release identity and routing are correct; rollback/backups and stable database/key identities are preserved.                                                                                          |
| OP03 | P0 / Operations + Assisted | Boot a disposable candidate with prepared missing/wrong schema metadata, invalid selected config and mismatched deployment/key digest.                    | Startup/readiness fails closed without automatic DDL, key replacement, secret disclosure or mutation of another database.                                                                             |
| OP04 | P0 / Operations            | Back up the owned UAT database and required protected configuration/key custody through the approved procedure; restore into an isolated recovery target. | Saved drafts/publications, approvals, durable conversations and credential readability recover together; secret values never enter evidence/source control.                                           |
| OP05 | P0 / Operations + Assisted | Resume an admitted conversation and replay an acknowledged turn/effect after the restore fixture.                                                         | Durable state and deduplication agree. Any restore point that cannot safely establish an external outcome remains fenced for reconciliation.                                                          |
| OP06 | P0 / Operations + Assisted | Perform approved graceful API/worker shutdown and a separate controlled interruption while synthetic work is pending.                                     | Supported draining/recovery preserves committed work and does not blindly repeat unknown provider effects.                                                                                            |
| OP07 | P0 / Operations            | Inspect sanitized API/worker errors, correlation references, usage and alert views for one known success and failure.                                     | An operator can identify the correct tenant/app/conversation/event safely; logs do not reveal credentials, OTPs or private payloads.                                                                  |
| OP08 | P1 / Operations + Assisted | Exercise approved DB/provider unavailability and restore service; observe monitoring and user feedback.                                                   | Health/failure signals are actionable; no false success, uncontrolled retry storm or cross-workspace leakage.                                                                                         |
| OP09 | P0 / Operations            | Check disk headroom, backup retention, bounded pools/queues and effective runtime limits against the deployment runbook.                                  | Capacity floors and supported bounds are met before acceptance; no broad pruning of live data, backups or rollback releases.                                                                          |
| OP10 | P0 / Operations + Assisted | Run the supported retention preview with eligible terminal evidence, a hold, an unresolved operation and channel-linked records.                          | Eligibility/holds are explicit; unsupported channel histories and pending/unknown effects are preserved, not treated as expired garbage.                                                              |
| OP11 | P0 / Operations + Assisted | Run only the explicitly approved fixture cleanup and retry with an exhausted replay-fence capacity fixture.                                               | Cleanup is bounded/auditable and preserves permanent supported replay fences; capacity exhaustion stops cleanup instead of dropping protection.                                                       |
| OP12 | P0 / Operations            | Review the separate representative load/soak/failover report with operations and business owners.                                                         | Stated peak throughput/concurrency, duration, latency/error limits, recovery objectives and measured results agree; absent evidence blocks a promised scale/HA claim. Human UAT is not that evidence. |
| OP13 | P1 / Operations            | Review time synchronization, TLS/certificate expiry, protected-file permissions and approved renewal/recovery ownership.                                  | Expiry/signatures use reliable time and valid trust; no insecure TLS bypass or credential/identity regeneration is accepted as maintenance.                                                           |
| OP14 | P0 / Operations            | Retire only approved synthetic accounts/connections/recipients and document remaining evidence/holds.                                                     | Offboarding respects lifecycle, credential revocation and reconciliation; audit/financial/provider evidence is not broadly deleted.                                                                   |

## 6. Human execution tracking and defect template

The [execution tracker](uat-execution-tracker.md) contains one initial Not run
row for **every case ID**, including each T01-T12 starter. Copy it for an actual
run, fill the coverage inventory, and update the applicable rows. Record excluded
cases as Not applicable only with the business approver's decision; leave no
silent omissions. Use related run records for browser/language/profile repetitions.

Record the synthetic app/version/conversation reference and time with the evidence.
Link defects to repository issues or the approved tracker using non-secret links.
Retain a failed result's original observation and append its retest build/result.
Commit run updates after each test batch so ownership, blockers and retests are
visible in monorepo history. The following format is also suitable for added
variant observations:

| Case ID | Browser/device | UI/template language | Result  | Expected vs actual / issue | Sanitized evidence | Tester / time |
| ------- | -------------- | -------------------- | ------- | -------------------------- | ------------------ | ------------- |
|         |                |                      | Not run |                            |                    |               |
|         |                |                      | Not run |                            |                    |               |
|         |                |                      | Not run |                            |                    |               |

For a defect, record:

```text
Defect ID:
Title:
Case ID:
Installed release/commit:
Environment and URL:
Browser/OS/device:
Language:
Synthetic workspace/app/draft/version reference:
Preconditions and exact steps:
Expected result:
Actual result:
Impact and frequency:
Sanitized evidence:
External effect or billing uncertainty?:
Workaround, if any:
Owner:
Retest release and result:
```

Impact guidance:

- **Critical:** cross-workspace access, credential exposure, unintended external
  effect/charge, duplicate payment or destructive data loss. Stop the affected run.
- **High:** a core included journey cannot complete, authorization/expiry fails,
  or applied/saved data is corrupted.
- **Medium:** a safe workaround exists but a material feature is incorrect.
- **Low:** secondary presentation/copy issue without functional or safety impact.

Do not lower severity because the tester can bypass the issue with database edits
or privileged credentials.

## 7. Technical companion evidence required for sign-off

Humans can observe these assisted cases, but ordinary UI clicking cannot prove
their implementation invariants. Obtain a dated report from the technical owner
for the **exact candidate**:

| Area                    | Required evidence                                                                                                                                                                                                  |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Authentication          | Wrong/expired code rejection, atomic single use, concurrent redemption, resend invalidation, bounded attempts/rates, session revocation and unchanged Google/Operator policy.                                      |
| Authorization           | Server-side tenant/member checks, permission revocation and rejection of forged/foreign scope; not merely hidden UI controls.                                                                                      |
| Persistence             | Concurrent same-conversation ordering, revision-conflict rejection, duplicate-turn detection and restart/reconstruction using the same owned database.                                                             |
| External effects        | Durable claim/outbound evidence, provider correlation, confirmation enforcement and conservative treatment of unknown outcomes.                                                                                    |
| Delivery                | Real approved email/provider delivery acceptance where included; mocked tests alone are insufficient.                                                                                                              |
| Contracts and transport | Import/validation/encoding and output-mapping tests; scoped credential encryption; pinned transport/SSRF refusal; no dispatch on configuration save.                                                               |
| Commercial/finance      | Atomic admission and reservation concurrency, exact BigInt/currency precision/cumulative rounding, immutable ledger/idempotency and independent exact-policy checks. No assumed payment settlement.                |
| Hybrid and gateway      | Package/signature/lease admission, local state integrity, peer isolation, fresh action verification, exact private-network pins, replay/conflict quarantine and supported offline acknowledgement semantics.       |
| Deployment/recovery     | Approved schema/configuration guards, owned resource cleanup, tested restore/rollback, secret/key custody and measured RPO/RTO.                                                                                    |
| Reference compatibility | Canonical contracts/runtime and retained Python equivalence evidence where applicable; Python is not installed as a runtime fallback. Unsupported roadmap/legacy-only capabilities remain outside live acceptance. |
| Accessibility           | Automated findings plus the keyboard, screen-reader, mobile and zoom observations above.                                                                                                                           |
| Retention               | Explicit supported scope/policy, legal holds, replay protection and safe refusal to delete pending/unknown or unsupported channel histories.                                                                       |
| Capacity                | Separate representative load/soak/failover qualification, including throughput, latency, errors, database pressure and recovery evidence. Human UAT is not million-scale certification.                            |

Use owned isolated fixtures. Never turn this checklist into permission to test
production load, bypass approval or send to unapproved recipients.

The owner may attach the candidate's existing CI/owned-fixture reports, using the
repository's documented `pnpm verify`, `pnpm build:frontends`, `pnpm test:control`,
`pnpm test:postgres`, `pnpm test:channels`, `pnpm test:studio`, `pnpm test:hybrid`
and separately approved `pnpm test:scale` selectors as appropriate. Record the
actual commands, commit, configuration, result and report location; listing a
command is not evidence that it passed or that a real provider was qualified.

## 8. Acceptance and sign-off

A release/feature can be accepted only when:

1. The installed build and all included feature gates are recorded.
2. Every applicable P0 case has passed on the agreed coverage matrix.
3. No Critical/High defect remains open for included scope.
4. P1 failures, remaining lower-severity defects and limitations have an explicit
   business-owner decision and owner/date; nothing is silently waived.
5. Blocked or Not run cases are resolved, or their entire feature is explicitly
   deferred. Email delivery cannot be accepted by passing E01 alone.
6. Technical companion evidence is available for the relevant invariants.
7. Side effects, uncertain outcomes and test-data cleanup have been reviewed.
8. Production activation, carrier/provider approval and load qualification remain
   separate decisions; UAT sign-off does not implicitly grant them.
9. Every system-inventory row has a named owner and linked result/evidence or an
   explicit approved deferral. Do not label the entire system accepted while
   required Operator, runtime, finance, channel, hybrid or operations scope remains
   Blocked/Not run. Acceptance may span multiple approved test profiles.

| Sign-off field                                                     | Value |
| ------------------------------------------------------------------ | ----- |
| Run ID / installed release                                         |       |
| Included features                                                  |       |
| Passed / Failed / Blocked / Not run / Not applicable totals        |       |
| Outstanding defects and accepted limitations                       |       |
| Deferred features, owner and target date                           |       |
| Business UAT decision: accept / conditional acceptance / reject    |       |
| Business approver / date                                           |       |
| Technical evidence reviewer / date                                 |       |
| Deployment/provider activation decision and separate authorization |       |

**Completion statement:** “We validated the recorded build, environments,
languages/devices and included features against the cases above. Our result does
not claim untested channel activation, real payment settlement, unrestricted
retention or production-scale capacity.”
