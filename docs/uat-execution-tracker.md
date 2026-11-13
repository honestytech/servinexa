# Servinexa full-system UAT execution tracker

**Repository-only template. No human tests have been run.**

**Business testers use `docs/uat-quick-checklist.md`, not this 260-row register.**
The QA owner maintains this consolidated coverage tracker and assigns only the
relevant cases to each specialist/tester. Reuse the short run's evidence; do not
make the business tester duplicate it here or repeat all browser/language variants.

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
   Follow the prioritized queue and the plan's conditional setup dependencies.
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

### Prioritized queue

Every case retains its catalogue priority; T01-T12 inherit A02's P0 / Core.
Queue order is risk- and dependency-based, not a change to release criteria.
Later-wave P0 cases still block acceptance of their included feature.

| Wave | Cases | Execution focus                                                                 |
| ---- | ----- | ------------------------------------------------------------------------------- |
| 0    | 23    | Target/readiness, disabled gates, approved operations and recovery preparation. |
| 1    | 43    | Sign-in, logout/expiry, isolation, first app and Operator boundaries.           |
| 2    | 39    | Core authoring, navigation, saving/publication, recovery and mock preview.      |
| 3    | 42    | Starter/canvas breadth, public guide, localization and usability.               |
| 4    | 51    | Workspace/release controls, contracts/secrets/API safety and commercial setup.  |
| 5    | 38    | Channel/async behavior, metering and finance verification.                      |
| 6    | 15    | Signed customer Runtime, gateway and offline reconciliation.                    |
| 7    | 9     | Operational closeout, retention, evidence, cleanup and final sign-off.          |

Start with eligible cases in waves 0-2. Mark an included unavailable feature
Blocked and continue independent safe branches; do not silently exclude it or
force its activation. Within waves, prerequisites can place a P1 ahead of a P0.
Use the plan's dependency table and each case's prepared fixture instructions.
Operations faults require that particular profile's approved recovery procedure.
Never infer permission to execute a real API/provider effect from its queue rank.

Default results: **260 Not run; 0 Passed; 0 Failed; 0 Blocked; 0 Not applicable**.
These are template totals only. Recalculate actual-run totals after each batch;
their sum must equal 260. Additional variant observations belong in related run
records, not silently counted as new catalogue cases.

The final column contains the timestamp, synthetic record reference, expected
versus actual observation, sanitized evidence and issue/retest references.
Tester aliases may inherit from run metadata unless overridden here.

| Case ID | Queue | Wave | Priority | Result  | Tester / owner | Observation / evidence / defect / retest |
| ------- | ----- | ---- | -------- | ------- | -------------- | ---------------------------------------- |
| R01     | 001   | 0    | P0       | Not run |                |                                          |
| R02     | 002   | 0    | P0       | Not run |                |                                          |
| R03     | 003   | 0    | P0       | Not run |                |                                          |
| R04     | 004   | 0    | P0       | Not run |                |                                          |
| R05     | 005   | 0    | P0       | Not run |                |                                          |
| W04     | 006   | 0    | P0       | Not run |                |                                          |
| E01     | 007   | 0    | P0       | Not run |                |                                          |
| B04     | 008   | 0    | P0       | Not run |                |                                          |
| V12     | 009   | 0    | P0       | Not run |                |                                          |
| F01     | 010   | 0    | P0       | Not run |                |                                          |
| H01     | 011   | 0    | P0       | Not run |                |                                          |
| OP01    | 012   | 0    | P0       | Not run |                |                                          |
| OP09    | 013   | 0    | P0       | Not run |                |                                          |
| OP12    | 014   | 0    | P0       | Not run |                |                                          |
| R06     | 015   | 0    | P1       | Not run |                |                                          |
| OP03    | 016   | 0    | P0       | Not run |                |                                          |
| OP04    | 017   | 0    | P0       | Not run |                |                                          |
| OP02    | 018   | 0    | P0       | Not run |                |                                          |
| OP05    | 019   | 0    | P0       | Not run |                |                                          |
| OP06    | 020   | 0    | P0       | Not run |                |                                          |
| P05     | 021   | 0    | P1       | Not run |                |                                          |
| K14     | 022   | 0    | P1       | Not run |                |                                          |
| OP13    | 023   | 0    | P1       | Not run |                |                                          |
| W01     | 024   | 1    | P0       | Not run |                |                                          |
| W02     | 025   | 1    | P0       | Not run |                |                                          |
| G01     | 026   | 1    | P0       | Not run |                |                                          |
| G02     | 027   | 1    | P0       | Not run |                |                                          |
| G03     | 028   | 1    | P0       | Not run |                |                                          |
| G06     | 029   | 1    | P0       | Not run |                |                                          |
| G07     | 030   | 1    | P0       | Not run |                |                                          |
| G08     | 031   | 1    | P0       | Not run |                |                                          |
| G09     | 032   | 1    | P0       | Not run |                |                                          |
| E02     | 033   | 1    | P0       | Not run |                |                                          |
| E03     | 034   | 1    | P0       | Not run |                |                                          |
| E05     | 035   | 1    | P0       | Not run |                |                                          |
| E06     | 036   | 1    | P0       | Not run |                |                                          |
| E07     | 037   | 1    | P0       | Not run |                |                                          |
| E08     | 038   | 1    | P0       | Not run |                |                                          |
| E11     | 039   | 1    | P0       | Not run |                |                                          |
| E12     | 040   | 1    | P0       | Not run |                |                                          |
| E13     | 041   | 1    | P0       | Not run |                |                                          |
| E14     | 042   | 1    | P0       | Not run |                |                                          |
| E15     | 043   | 1    | P0       | Not run |                |                                          |
| E20     | 044   | 1    | P0       | Not run |                |                                          |
| I01     | 045   | 1    | P0       | Not run |                |                                          |
| I02     | 046   | 1    | P0       | Not run |                |                                          |
| I03     | 047   | 1    | P0       | Not run |                |                                          |
| I04     | 048   | 1    | P0       | Not run |                |                                          |
| I05     | 049   | 1    | P0       | Not run |                |                                          |
| A01     | 050   | 1    | P0       | Not run |                |                                          |
| A03     | 051   | 1    | P0       | Not run |                |                                          |
| A04     | 052   | 1    | P0       | Not run |                |                                          |
| O01     | 053   | 1    | P0       | Not run |                |                                          |
| O02     | 054   | 1    | P0       | Not run |                |                                          |
| O11     | 055   | 1    | P0       | Not run |                |                                          |
| B06     | 056   | 1    | P0       | Not run |                |                                          |
| G04     | 057   | 1    | P1       | Not run |                |                                          |
| G05     | 058   | 1    | P1       | Not run |                |                                          |
| G10     | 059   | 1    | P1       | Not run |                |                                          |
| E04     | 060   | 1    | P1       | Not run |                |                                          |
| E09     | 061   | 1    | P1       | Not run |                |                                          |
| E10     | 062   | 1    | P1       | Not run |                |                                          |
| E16     | 063   | 1    | P1       | Not run |                |                                          |
| E17     | 064   | 1    | P1       | Not run |                |                                          |
| E18     | 065   | 1    | P1       | Not run |                |                                          |
| E19     | 066   | 1    | P1       | Not run |                |                                          |
| C01     | 067   | 2    | P0       | Not run |                |                                          |
| C02     | 068   | 2    | P0       | Not run |                |                                          |
| C03     | 069   | 2    | P0       | Not run |                |                                          |
| C06     | 070   | 2    | P0       | Not run |                |                                          |
| C07     | 071   | 2    | P0       | Not run |                |                                          |
| C08     | 072   | 2    | P0       | Not run |                |                                          |
| C14     | 073   | 2    | P0       | Not run |                |                                          |
| N01     | 074   | 2    | P0       | Not run |                |                                          |
| N02     | 075   | 2    | P0       | Not run |                |                                          |
| N03     | 076   | 2    | P0       | Not run |                |                                          |
| N04     | 077   | 2    | P0       | Not run |                |                                          |
| N08     | 078   | 2    | P0       | Not run |                |                                          |
| N09     | 079   | 2    | P0       | Not run |                |                                          |
| N10     | 080   | 2    | P0       | Not run |                |                                          |
| N12     | 081   | 2    | P0       | Not run |                |                                          |
| D01     | 082   | 2    | P0       | Not run |                |                                          |
| D02     | 083   | 2    | P0       | Not run |                |                                          |
| D03     | 084   | 2    | P0       | Not run |                |                                          |
| D04     | 085   | 2    | P0       | Not run |                |                                          |
| D05     | 086   | 2    | P0       | Not run |                |                                          |
| D06     | 087   | 2    | P0       | Not run |                |                                          |
| D08     | 088   | 2    | P0       | Not run |                |                                          |
| S01     | 089   | 2    | P0       | Not run |                |                                          |
| S03     | 090   | 2    | P0       | Not run |                |                                          |
| S04     | 091   | 2    | P0       | Not run |                |                                          |
| U01     | 092   | 2    | P0       | Not run |                |                                          |
| U04     | 093   | 2    | P0       | Not run |                |                                          |
| B01     | 094   | 2    | P0       | Not run |                |                                          |
| X01     | 095   | 2    | P0       | Not run |                |                                          |
| X04     | 096   | 2    | P0       | Not run |                |                                          |
| X05     | 097   | 2    | P0       | Not run |                |                                          |
| X09     | 098   | 2    | P0       | Not run |                |                                          |
| X10     | 099   | 2    | P0       | Not run |                |                                          |
| D07     | 100   | 2    | P1       | Not run |                |                                          |
| D09     | 101   | 2    | P1       | Not run |                |                                          |
| D10     | 102   | 2    | P1       | Not run |                |                                          |
| S02     | 103   | 2    | P1       | Not run |                |                                          |
| U02     | 104   | 2    | P1       | Not run |                |                                          |
| U03     | 105   | 2    | P1       | Not run |                |                                          |
| W09     | 106   | 3    | P0       | Not run |                |                                          |
| A06     | 107   | 3    | P0       | Not run |                |                                          |
| T01     | 108   | 3    | P0       | Not run |                |                                          |
| T02     | 109   | 3    | P0       | Not run |                |                                          |
| T03     | 110   | 3    | P0       | Not run |                |                                          |
| T04     | 111   | 3    | P0       | Not run |                |                                          |
| T05     | 112   | 3    | P0       | Not run |                |                                          |
| T06     | 113   | 3    | P0       | Not run |                |                                          |
| T07     | 114   | 3    | P0       | Not run |                |                                          |
| T08     | 115   | 3    | P0       | Not run |                |                                          |
| T09     | 116   | 3    | P0       | Not run |                |                                          |
| T10     | 117   | 3    | P0       | Not run |                |                                          |
| T11     | 118   | 3    | P0       | Not run |                |                                          |
| T12     | 119   | 3    | P0       | Not run |                |                                          |
| A02     | 120   | 3    | P0       | Not run |                |                                          |
| C09     | 121   | 3    | P0       | Not run |                |                                          |
| C10     | 122   | 3    | P0       | Not run |                |                                          |
| C11     | 123   | 3    | P0       | Not run |                |                                          |
| C12     | 124   | 3    | P0       | Not run |                |                                          |
| W03     | 125   | 3    | P1       | Not run |                |                                          |
| W05     | 126   | 3    | P1       | Not run |                |                                          |
| W06     | 127   | 3    | P1       | Not run |                |                                          |
| W07     | 128   | 3    | P1       | Not run |                |                                          |
| W08     | 129   | 3    | P1       | Not run |                |                                          |
| W10     | 130   | 3    | P1       | Not run |                |                                          |
| W12     | 131   | 3    | P1       | Not run |                |                                          |
| A05     | 132   | 3    | P1       | Not run |                |                                          |
| A07     | 133   | 3    | P1       | Not run |                |                                          |
| C04     | 134   | 3    | P1       | Not run |                |                                          |
| C05     | 135   | 3    | P1       | Not run |                |                                          |
| C13     | 136   | 3    | P1       | Not run |                |                                          |
| C15     | 137   | 3    | P1       | Not run |                |                                          |
| N05     | 138   | 3    | P1       | Not run |                |                                          |
| N06     | 139   | 3    | P1       | Not run |                |                                          |
| N07     | 140   | 3    | P1       | Not run |                |                                          |
| N11     | 141   | 3    | P1       | Not run |                |                                          |
| U05     | 142   | 3    | P1       | Not run |                |                                          |
| U06     | 143   | 3    | P1       | Not run |                |                                          |
| U07     | 144   | 3    | P1       | Not run |                |                                          |
| W11     | 145   | 3    | P2       | Not run |                |                                          |
| C16     | 146   | 3    | P2       | Not run |                |                                          |
| U08     | 147   | 3    | P2       | Not run |                |                                          |
| S06     | 148   | 4    | P0       | Not run |                |                                          |
| S11     | 149   | 4    | P0       | Not run |                |                                          |
| P01     | 150   | 4    | P0       | Not run |                |                                          |
| P02     | 151   | 4    | P0       | Not run |                |                                          |
| P03     | 152   | 4    | P0       | Not run |                |                                          |
| P07     | 153   | 4    | P0       | Not run |                |                                          |
| O03     | 154   | 4    | P0       | Not run |                |                                          |
| O04     | 155   | 4    | P0       | Not run |                |                                          |
| O05     | 156   | 4    | P0       | Not run |                |                                          |
| O06     | 157   | 4    | P0       | Not run |                |                                          |
| O07     | 158   | 4    | P0       | Not run |                |                                          |
| B02     | 159   | 4    | P0       | Not run |                |                                          |
| B03     | 160   | 4    | P0       | Not run |                |                                          |
| B05     | 161   | 4    | P0       | Not run |                |                                          |
| B08     | 162   | 4    | P0       | Not run |                |                                          |
| K01     | 163   | 4    | P0       | Not run |                |                                          |
| K02     | 164   | 4    | P0       | Not run |                |                                          |
| K05     | 165   | 4    | P0       | Not run |                |                                          |
| K06     | 166   | 4    | P0       | Not run |                |                                          |
| K07     | 167   | 4    | P0       | Not run |                |                                          |
| K08     | 168   | 4    | P0       | Not run |                |                                          |
| K09     | 169   | 4    | P0       | Not run |                |                                          |
| K10     | 170   | 4    | P0       | Not run |                |                                          |
| S09     | 171   | 4    | P0       | Not run |                |                                          |
| S07     | 172   | 4    | P0       | Not run |                |                                          |
| S08     | 173   | 4    | P0       | Not run |                |                                          |
| S10     | 174   | 4    | P0       | Not run |                |                                          |
| K03     | 175   | 4    | P0       | Not run |                |                                          |
| K04     | 176   | 4    | P0       | Not run |                |                                          |
| K11     | 177   | 4    | P0       | Not run |                |                                          |
| K12     | 178   | 4    | P0       | Not run |                |                                          |
| K13     | 179   | 4    | P0       | Not run |                |                                          |
| V06     | 180   | 4    | P0       | Not run |                |                                          |
| V05     | 181   | 4    | P0       | Not run |                |                                          |
| F02     | 182   | 4    | P0       | Not run |                |                                          |
| F03     | 183   | 4    | P0       | Not run |                |                                          |
| F04     | 184   | 4    | P0       | Not run |                |                                          |
| F05     | 185   | 4    | P0       | Not run |                |                                          |
| O08     | 186   | 4    | P0       | Not run |                |                                          |
| O09     | 187   | 4    | P0       | Not run |                |                                          |
| O10     | 188   | 4    | P0       | Not run |                |                                          |
| X02     | 189   | 4    | P0       | Not run |                |                                          |
| X03     | 190   | 4    | P0       | Not run |                |                                          |
| X06     | 191   | 4    | P0       | Not run |                |                                          |
| X07     | 192   | 4    | P0       | Not run |                |                                          |
| X08     | 193   | 4    | P0       | Not run |                |                                          |
| X11     | 194   | 4    | P0       | Not run |                |                                          |
| X12     | 195   | 4    | P0       | Not run |                |                                          |
| S05     | 196   | 4    | P1       | Not run |                |                                          |
| O12     | 197   | 4    | P1       | Not run |                |                                          |
| B07     | 198   | 4    | P1       | Not run |                |                                          |
| V01     | 199   | 5    | P0       | Not run |                |                                          |
| V02     | 200   | 5    | P0       | Not run |                |                                          |
| V03     | 201   | 5    | P0       | Not run |                |                                          |
| V04     | 202   | 5    | P0       | Not run |                |                                          |
| V07     | 203   | 5    | P0       | Not run |                |                                          |
| V08     | 204   | 5    | P0       | Not run |                |                                          |
| V10     | 205   | 5    | P0       | Not run |                |                                          |
| V09     | 206   | 5    | P0       | Not run |                |                                          |
| V11     | 207   | 5    | P0       | Not run |                |                                          |
| P04     | 208   | 5    | P0       | Not run |                |                                          |
| P06     | 209   | 5    | P0       | Not run |                |                                          |
| F06     | 210   | 5    | P0       | Not run |                |                                          |
| F07     | 211   | 5    | P0       | Not run |                |                                          |
| F08     | 212   | 5    | P0       | Not run |                |                                          |
| F09     | 213   | 5    | P0       | Not run |                |                                          |
| F10     | 214   | 5    | P0       | Not run |                |                                          |
| F11     | 215   | 5    | P0       | Not run |                |                                          |
| F12     | 216   | 5    | P0       | Not run |                |                                          |
| F13     | 217   | 5    | P0       | Not run |                |                                          |
| F14     | 218   | 5    | P0       | Not run |                |                                          |
| F15     | 219   | 5    | P0       | Not run |                |                                          |
| F16     | 220   | 5    | P0       | Not run |                |                                          |
| F17     | 221   | 5    | P0       | Not run |                |                                          |
| Q01     | 222   | 5    | P0       | Not run |                |                                          |
| Q02     | 223   | 5    | P0       | Not run |                |                                          |
| Q03     | 224   | 5    | P0       | Not run |                |                                          |
| Q04     | 225   | 5    | P0       | Not run |                |                                          |
| Q05     | 226   | 5    | P0       | Not run |                |                                          |
| Q06     | 227   | 5    | P0       | Not run |                |                                          |
| Q07     | 228   | 5    | P0       | Not run |                |                                          |
| Q08     | 229   | 5    | P0       | Not run |                |                                          |
| Q09     | 230   | 5    | P0       | Not run |                |                                          |
| Q10     | 231   | 5    | P0       | Not run |                |                                          |
| Q11     | 232   | 5    | P0       | Not run |                |                                          |
| Q12     | 233   | 5    | P0       | Not run |                |                                          |
| Q13     | 234   | 5    | P0       | Not run |                |                                          |
| F18     | 235   | 5    | P1       | Not run |                |                                          |
| Q14     | 236   | 5    | P1       | Not run |                |                                          |
| H02     | 237   | 6    | P0       | Not run |                |                                          |
| H03     | 238   | 6    | P0       | Not run |                |                                          |
| H04     | 239   | 6    | P0       | Not run |                |                                          |
| H05     | 240   | 6    | P0       | Not run |                |                                          |
| H06     | 241   | 6    | P0       | Not run |                |                                          |
| H07     | 242   | 6    | P0       | Not run |                |                                          |
| H08     | 243   | 6    | P0       | Not run |                |                                          |
| H10     | 244   | 6    | P0       | Not run |                |                                          |
| H09     | 245   | 6    | P0       | Not run |                |                                          |
| H11     | 246   | 6    | P0       | Not run |                |                                          |
| H12     | 247   | 6    | P0       | Not run |                |                                          |
| H13     | 248   | 6    | P0       | Not run |                |                                          |
| H14     | 249   | 6    | P0       | Not run |                |                                          |
| H15     | 250   | 6    | P0       | Not run |                |                                          |
| H16     | 251   | 6    | P0       | Not run |                |                                          |
| OP07    | 252   | 7    | P0       | Not run |                |                                          |
| OP10    | 253   | 7    | P0       | Not run |                |                                          |
| OP11    | 254   | 7    | P0       | Not run |                |                                          |
| OP14    | 255   | 7    | P0       | Not run |                |                                          |
| OP08    | 256   | 7    | P1       | Not run |                |                                          |
| Z01     | 257   | 7    | P1       | Not run |                |                                          |
| Z02     | 258   | 7    | P0       | Not run |                |                                          |
| Z03     | 259   | 7    | P1       | Not run |                |                                          |
| Z04     | 260   | 7    | P0       | Not run |                |                                          |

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
