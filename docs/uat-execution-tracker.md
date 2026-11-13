# Servinexa full-system UAT execution tracker

**Repository-only template. No human tests have been run.**

The scenario catalogue is `docs/uat-test-plan.md`. It defines the steps, expected
results, priorities, prerequisites, safety rules and acceptance criteria for the
260 cases below. Do not copy this tracker into the public website.

## Run and version control

1. Copy this template to `docs/uat-runs/<run-id>.md` for each actual
   build/profile/browser/language run. Keep this template unexecuted.
2. Record the catalogue commit and installed application/release independently.
   Related runs together cover the required full-system matrix; one profile is
   not assumed to enable every optional feature.
3. Assign coverage owners, confirm gates, and link blockers before execution.
   Use aliases and synthetic references, never credentials or private payloads.
4. Update each result with time, observation, sanitized evidence and issue/retest
   reference. Commit after each batch. Preserve original failures and their
   retest history rather than silently replacing them.
5. Reconcile all 260 rows with the coverage matrix and sign-off. Out-of-profile
   rows require an approved exclusion and another qualifying run if the feature
   is included in the release.

| Run field                                             | Value                      |
| ----------------------------------------------------- | -------------------------- |
| Run ID                                                | Unassigned - template only |
| Catalogue commit                                      |                            |
| Installed release / application commit                |                            |
| Approved isolated target URL / deployment owner       |                            |
| Profile and effective enabled gates                   |                            |
| Browser / version / OS / device                       |                            |
| UI language / authored-template language              |                            |
| Tester alias / business approver                      |                            |
| Start / end time and time zone                        |                            |
| Synthetic data prefix / workspace references          |                            |
| Approved external test systems / recipients reference |                            |
| Effective quotas / reset windows                      |                            |
| Protected sanitized evidence location                 |                            |
| Related matrix run records                            |                            |

Use exactly **Not run**, **Passed**, **Failed**, **Blocked** or **Not applicable**.
Not applicable requires an explicit scope decision, not an unavailable fixture.
For an included feature, a missing gate is Blocked. Never count either state as
Passed. A case passes only after all its steps meet the catalogue expectation.

## Full-system ownership and coverage

Every included area needs an owner and actual run/evidence. For a deferred area,
record the approver, reason, target and impact on the release claim.

| Area                                              | Case groups        | Owner alias | Run / profile / evidence or approved deferral |
| ------------------------------------------------- | ------------------ | ----------- | --------------------------------------------- |
| Readiness and release identity                    | R                  |             |                                               |
| Public website, guide and localization            | W, U               |             |                                               |
| Customer and Operator authentication              | G, E, I, O         |             |                                               |
| Apps and twelve language-specific starters        | A, T               |             |                                               |
| Canvas, inputs, navigation and variables          | C, N               |             |                                               |
| Drafts, publication, recovery and promotion       | D, P, X            |             |                                               |
| Contracts, integrations and encrypted credentials | S, K               |             |                                               |
| Runtime state, concurrency and external effects   | N, S, Q, X         |             |                                               |
| Workspace approval and historical private records | O, B               |             |                                               |
| Managed and anonymous chat / phone verification   | V                  |             |                                               |
| Native USSD                                       | V, Q               |             |                                               |
| Native Twilio WhatsApp                            | V, Q               |             |                                               |
| Meta pilot                                        | V, Q               |             |                                               |
| Offers, commercial admission and usage            | F, P               |             |                                               |
| Draft and assessed invoice evidence               | F                  |             |                                               |
| Customer Runtime / signed delivery and leases     | H                  |             |                                               |
| Private/public gateway and reserved offline work  | H                  |             |                                               |
| Deployments, backups, observability and retention | OP, X              |             |                                               |
| Capacity, parity and technical companion reports  | Plan section 7, OP |             |                                               |
| Cleanup, defects and sign-off                     | Z                  |             |                                               |

## Readiness blockers and scope decisions

These are preparation facts, not executed-case results. Confirm their current
state for the chosen UAT target; do not assume the accepted live installation
contains the later source candidate.

| ID     | State | Blocker / decision                                                                                                                                                                                                                                             | Owner / resolution evidence |
| ------ | ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| BLK-01 | Open  | No installed UAT target/profile/build or human execution has been recorded yet.                                                                                                                                                                                |                             |
| BLK-02 | Open  | Email is not activated in the accepted production configuration. Delivery cases need an approved UAT sender/configuration, schema and deployment.                                                                                                              |                             |
| BLK-03 | Open  | Native providers, invoice policy, customer Runtime/gateway/offline and operations fixtures need explicit scope and independent preparation/approval. Source availability is not deployment evidence.                                                           |                             |
| BLK-04 | Open  | Candidate `c1b6a84` CI run `43337552187` failed PostgreSQL/reference-parity and desktop/mobile Studio jobs. Canonical TypeScript passed. The technical owner must resolve or classify failures and attach exact-candidate evidence before affected acceptance. |                             |

CI reference: <https://github.com/honestytech/servinexa/actions/runs/43337552187>.
The failures were stale entry-navigation and mobile zoom expectations. The source
revision introducing this catalogue corrects both; the focused owned PostgreSQL
suite (56 tests), Python reference suite (33 tests), and desktop/mobile editing
regressions (2 cases) passed locally. These are technical checks, not human UAT
results. Keep BLK-04 open until the installed candidate's complete CI evidence is
attached. Recheck this historical observation for each actual run; a newer commit
or a local focused pass is not proof of a green full CI run.

## Case results

Default results: **260 Not run; 0 Passed; 0 Failed; 0 Blocked; 0 Not applicable**.
These are template totals only. Recalculate actual-run totals after each batch;
their sum must equal 260. Additional variant observations belong in related run
records, not silently counted as new catalogue cases.

The final column contains the timestamp, synthetic record reference, expected
versus actual observation, sanitized evidence and issue/retest references.
Tester aliases may inherit from run metadata unless overridden here.

| Case ID | Result  | Tester / owner | Observation / evidence / defect / retest |
| ------- | ------- | -------------- | ---------------------------------------- |
| R01     | Not run |                |                                          |
| R02     | Not run |                |                                          |
| R03     | Not run |                |                                          |
| R04     | Not run |                |                                          |
| R05     | Not run |                |                                          |
| R06     | Not run |                |                                          |
| W01     | Not run |                |                                          |
| W02     | Not run |                |                                          |
| W03     | Not run |                |                                          |
| W04     | Not run |                |                                          |
| W05     | Not run |                |                                          |
| W06     | Not run |                |                                          |
| W07     | Not run |                |                                          |
| W08     | Not run |                |                                          |
| W09     | Not run |                |                                          |
| W10     | Not run |                |                                          |
| W11     | Not run |                |                                          |
| W12     | Not run |                |                                          |
| G01     | Not run |                |                                          |
| G02     | Not run |                |                                          |
| G03     | Not run |                |                                          |
| G04     | Not run |                |                                          |
| G05     | Not run |                |                                          |
| G06     | Not run |                |                                          |
| G07     | Not run |                |                                          |
| G08     | Not run |                |                                          |
| G09     | Not run |                |                                          |
| G10     | Not run |                |                                          |
| E01     | Not run |                |                                          |
| E02     | Not run |                |                                          |
| E03     | Not run |                |                                          |
| E04     | Not run |                |                                          |
| E05     | Not run |                |                                          |
| E06     | Not run |                |                                          |
| E07     | Not run |                |                                          |
| E08     | Not run |                |                                          |
| E09     | Not run |                |                                          |
| E10     | Not run |                |                                          |
| E11     | Not run |                |                                          |
| E12     | Not run |                |                                          |
| E13     | Not run |                |                                          |
| E14     | Not run |                |                                          |
| E15     | Not run |                |                                          |
| E16     | Not run |                |                                          |
| E17     | Not run |                |                                          |
| E18     | Not run |                |                                          |
| E19     | Not run |                |                                          |
| E20     | Not run |                |                                          |
| I01     | Not run |                |                                          |
| I02     | Not run |                |                                          |
| I03     | Not run |                |                                          |
| I04     | Not run |                |                                          |
| I05     | Not run |                |                                          |
| A01     | Not run |                |                                          |
| A02     | Not run |                |                                          |
| A03     | Not run |                |                                          |
| A04     | Not run |                |                                          |
| A05     | Not run |                |                                          |
| A06     | Not run |                |                                          |
| A07     | Not run |                |                                          |
| T01     | Not run |                |                                          |
| T02     | Not run |                |                                          |
| T03     | Not run |                |                                          |
| T04     | Not run |                |                                          |
| T05     | Not run |                |                                          |
| T06     | Not run |                |                                          |
| T07     | Not run |                |                                          |
| T08     | Not run |                |                                          |
| T09     | Not run |                |                                          |
| T10     | Not run |                |                                          |
| T11     | Not run |                |                                          |
| T12     | Not run |                |                                          |
| C01     | Not run |                |                                          |
| C02     | Not run |                |                                          |
| C03     | Not run |                |                                          |
| C04     | Not run |                |                                          |
| C05     | Not run |                |                                          |
| C06     | Not run |                |                                          |
| C07     | Not run |                |                                          |
| C08     | Not run |                |                                          |
| C09     | Not run |                |                                          |
| C10     | Not run |                |                                          |
| C11     | Not run |                |                                          |
| C12     | Not run |                |                                          |
| C13     | Not run |                |                                          |
| C14     | Not run |                |                                          |
| C15     | Not run |                |                                          |
| C16     | Not run |                |                                          |
| N01     | Not run |                |                                          |
| N02     | Not run |                |                                          |
| N03     | Not run |                |                                          |
| N04     | Not run |                |                                          |
| N05     | Not run |                |                                          |
| N06     | Not run |                |                                          |
| N07     | Not run |                |                                          |
| N08     | Not run |                |                                          |
| N09     | Not run |                |                                          |
| N10     | Not run |                |                                          |
| N11     | Not run |                |                                          |
| N12     | Not run |                |                                          |
| D01     | Not run |                |                                          |
| D02     | Not run |                |                                          |
| D03     | Not run |                |                                          |
| D04     | Not run |                |                                          |
| D05     | Not run |                |                                          |
| D06     | Not run |                |                                          |
| D07     | Not run |                |                                          |
| D08     | Not run |                |                                          |
| D09     | Not run |                |                                          |
| D10     | Not run |                |                                          |
| S01     | Not run |                |                                          |
| S02     | Not run |                |                                          |
| S03     | Not run |                |                                          |
| S04     | Not run |                |                                          |
| S05     | Not run |                |                                          |
| S06     | Not run |                |                                          |
| S07     | Not run |                |                                          |
| S08     | Not run |                |                                          |
| S09     | Not run |                |                                          |
| S10     | Not run |                |                                          |
| S11     | Not run |                |                                          |
| Q01     | Not run |                |                                          |
| Q02     | Not run |                |                                          |
| Q03     | Not run |                |                                          |
| Q04     | Not run |                |                                          |
| Q05     | Not run |                |                                          |
| Q06     | Not run |                |                                          |
| Q07     | Not run |                |                                          |
| Q08     | Not run |                |                                          |
| Q09     | Not run |                |                                          |
| Q10     | Not run |                |                                          |
| Q11     | Not run |                |                                          |
| Q12     | Not run |                |                                          |
| Q13     | Not run |                |                                          |
| Q14     | Not run |                |                                          |
| P01     | Not run |                |                                          |
| P02     | Not run |                |                                          |
| P03     | Not run |                |                                          |
| P04     | Not run |                |                                          |
| P05     | Not run |                |                                          |
| P06     | Not run |                |                                          |
| P07     | Not run |                |                                          |
| U01     | Not run |                |                                          |
| U02     | Not run |                |                                          |
| U03     | Not run |                |                                          |
| U04     | Not run |                |                                          |
| U05     | Not run |                |                                          |
| U06     | Not run |                |                                          |
| U07     | Not run |                |                                          |
| U08     | Not run |                |                                          |
| Z01     | Not run |                |                                          |
| Z02     | Not run |                |                                          |
| Z03     | Not run |                |                                          |
| Z04     | Not run |                |                                          |
| O01     | Not run |                |                                          |
| O02     | Not run |                |                                          |
| O03     | Not run |                |                                          |
| O04     | Not run |                |                                          |
| O05     | Not run |                |                                          |
| O06     | Not run |                |                                          |
| O07     | Not run |                |                                          |
| O08     | Not run |                |                                          |
| O09     | Not run |                |                                          |
| O10     | Not run |                |                                          |
| O11     | Not run |                |                                          |
| O12     | Not run |                |                                          |
| B01     | Not run |                |                                          |
| B02     | Not run |                |                                          |
| B03     | Not run |                |                                          |
| B04     | Not run |                |                                          |
| B05     | Not run |                |                                          |
| B06     | Not run |                |                                          |
| B07     | Not run |                |                                          |
| B08     | Not run |                |                                          |
| K01     | Not run |                |                                          |
| K02     | Not run |                |                                          |
| K03     | Not run |                |                                          |
| K04     | Not run |                |                                          |
| K05     | Not run |                |                                          |
| K06     | Not run |                |                                          |
| K07     | Not run |                |                                          |
| K08     | Not run |                |                                          |
| K09     | Not run |                |                                          |
| K10     | Not run |                |                                          |
| K11     | Not run |                |                                          |
| K12     | Not run |                |                                          |
| K13     | Not run |                |                                          |
| K14     | Not run |                |                                          |
| V01     | Not run |                |                                          |
| V02     | Not run |                |                                          |
| V03     | Not run |                |                                          |
| V04     | Not run |                |                                          |
| V05     | Not run |                |                                          |
| V06     | Not run |                |                                          |
| V07     | Not run |                |                                          |
| V08     | Not run |                |                                          |
| V09     | Not run |                |                                          |
| V10     | Not run |                |                                          |
| V11     | Not run |                |                                          |
| V12     | Not run |                |                                          |
| F01     | Not run |                |                                          |
| F02     | Not run |                |                                          |
| F03     | Not run |                |                                          |
| F04     | Not run |                |                                          |
| F05     | Not run |                |                                          |
| F06     | Not run |                |                                          |
| F07     | Not run |                |                                          |
| F08     | Not run |                |                                          |
| F09     | Not run |                |                                          |
| F10     | Not run |                |                                          |
| F11     | Not run |                |                                          |
| F12     | Not run |                |                                          |
| F13     | Not run |                |                                          |
| F14     | Not run |                |                                          |
| F15     | Not run |                |                                          |
| F16     | Not run |                |                                          |
| F17     | Not run |                |                                          |
| F18     | Not run |                |                                          |
| H01     | Not run |                |                                          |
| H02     | Not run |                |                                          |
| H03     | Not run |                |                                          |
| H04     | Not run |                |                                          |
| H05     | Not run |                |                                          |
| H06     | Not run |                |                                          |
| H07     | Not run |                |                                          |
| H08     | Not run |                |                                          |
| H09     | Not run |                |                                          |
| H10     | Not run |                |                                          |
| H11     | Not run |                |                                          |
| H12     | Not run |                |                                          |
| H13     | Not run |                |                                          |
| H14     | Not run |                |                                          |
| H15     | Not run |                |                                          |
| H16     | Not run |                |                                          |
| X01     | Not run |                |                                          |
| X02     | Not run |                |                                          |
| X03     | Not run |                |                                          |
| X04     | Not run |                |                                          |
| X05     | Not run |                |                                          |
| X06     | Not run |                |                                          |
| X07     | Not run |                |                                          |
| X08     | Not run |                |                                          |
| X09     | Not run |                |                                          |
| X10     | Not run |                |                                          |
| X11     | Not run |                |                                          |
| X12     | Not run |                |                                          |
| OP01    | Not run |                |                                          |
| OP02    | Not run |                |                                          |
| OP03    | Not run |                |                                          |
| OP04    | Not run |                |                                          |
| OP05    | Not run |                |                                          |
| OP06    | Not run |                |                                          |
| OP07    | Not run |                |                                          |
| OP08    | Not run |                |                                          |
| OP09    | Not run |                |                                          |
| OP10    | Not run |                |                                          |
| OP11    | Not run |                |                                          |
| OP12    | Not run |                |                                          |
| OP13    | Not run |                |                                          |
| OP14    | Not run |                |                                          |

## Defects and retests

Use the full defect template in the plan for reproduction details. This register
indexes open issues and preserves their disposition across retests.

| Issue | Case / original failing run | Impact | Owner | State / decision | Retest build / run / evidence |
| ----- | --------------------------- | ------ | ----- | ---------------- | ----------------------------- |
|       |                             |        |       |                  |                               |

## Technical companion reports

| Area                                                        | Candidate commit / report reference | Technical owner | Result / limitations |
| ----------------------------------------------------------- | ----------------------------------- | --------------- | -------------------- |
| Authentication and server-side authorization                |                                     |                 |                      |
| Contract mapping, pinned transport and credential custody   |                                     |                 |                      |
| Runtime durability, concurrency, replay and unknown effects |                                     |                 |                      |
| Actual approved email/channel/phone delivery                |                                     |                 |                      |
| Commercial ledger, exact finance policy and metering        |                                     |                 |                      |
| Hybrid package, gateway, offline receipt reconciliation     |                                     |                 |                      |
| Accessibility and reference compatibility                   |                                     |                 |                      |
| Backup/restore, rollout/rollback and retention              |                                     |                 |                      |
| Representative capacity, soak/failover and RPO/RTO          |                                     |                 |                      |

## Sign-off

| Field                                                        | Decision / evidence |
| ------------------------------------------------------------ | ------------------- |
| Applicable case totals by result, summing to 260             |                     |
| Required related run matrix complete                         |                     |
| Included features / approved deferrals                       |                     |
| Unresolved P0 / Critical / High issues                       |                     |
| P1 exceptions and lower-severity decisions / owners / dates  |                     |
| Unknown external outcomes / reconciliation status            |                     |
| Test-data cleanup and retained evidence/holds                |                     |
| Business decision: accept / conditional acceptance / reject  |                     |
| Business approver / date                                     |                     |
| Technical evidence reviewer / date                           |                     |
| Separate deployment/provider authorization reference, if any |                     |

Signing this record does not authorize deployment, provider activation, payments
or production load, and does not qualify excluded/blocked features.
