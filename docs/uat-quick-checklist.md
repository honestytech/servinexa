# Business UAT: one short journey

**Start here, not with the 260-case catalogue.** Use one synthetic Sandbox app,
one browser and one interface language. No real payment, carrier or customer data.

The UAT owner supplies the installed build/URL, an existing account, sufficient
Sandbox allowance and a working starter. Readiness, security, provider, finance,
backup and load qualification belong to specialist owners, not this checklist.

Copy this page to `docs/uat-runs/<run-id>-business.md` and change the two reference
links below to start with `../`. Record one screen capture
for the journey and reuse its timestamps; do not write twelve separate reports.
Time-box the session to about 30 minutes. Pause/resume if needed; never rush or
mark an unfinished check Passed. Stop at a blocking failure and report it once.

| Run | Build / URL | Tester alias | Browser / language | App / recording reference |
| --- | ----------- | ------------ | ------------------ | ------------------------- |
|     |             |              |                    |                           |

| #   | Check                                                      | Expected                                                                 | Result / recording time |
| --- | ---------------------------------------------------------- | ------------------------------------------------------------------------ | ----------------------- |
| 1   | Sign in with the supplied Google or enabled email account. | Your own workspace opens.                                                | Not run                 |
| 2   | Create one Sandbox app from the supplied starter.          | Your independent starter opens; no documents/payment required.           | Not run                 |
| 3   | Open Menu Studio.                                          | Fit view shows the whole flow by default.                                | Not run                 |
| 4   | Edit one message and Apply step.                           | The intended message changes, not another step.                          | Not run                 |
| 5   | Open the phone simulator and inspect entry.                | No automatic `0` Back / `00` Main menu options on entry.                 | Not run                 |
| 6   | Follow a few choices, then use Back.                       | You return to the screen actually visited.                               | Not run                 |
| 7   | From a later screen choose Main menu.                      | You return to entry with no stale Back shortcut.                         | Not run                 |
| 8   | Enter one invalid answer, then a valid one.                | Safe feedback; the valid answer continues correctly.                     | Not run                 |
| 9   | Save a named draft, leave and reopen it.                   | Your changed message is still there.                                     | Not run                 |
| 10  | Publish the valid Sandbox draft.                           | A saved version appears; Production/providers are not activated.         | Not run                 |
| 11  | Refresh while the login session is still valid.            | You stay signed in to the same authorized workspace; saved work remains. | Not run                 |
| 12  | Sign out, then refresh.                                    | You remain signed out; protected work is unavailable.                    | Not run                 |

**One defect note is enough:** check number, expected versus actual, impact,
recording timestamp and issue reference. No credentials, codes or private data.

The QA owner reuses this evidence against G03/E03, A01, C01/C06, N01-N03/N10,
D01/D03/D05, G07 and G06/E20 as applicable. A short observation is not an
automatic Pass for an entire multi-step catalogue case: expiry, immutable-history
and other unobserved requirements still need their assigned owner's evidence.

The [full plan](uat-test-plan.md) and [full tracker](uat-execution-tracker.md)
remain the coverage reference. Product QA distributes remaining cases across
testers/sessions; technical and gated scenarios go to the relevant specialist.
This short pass alone is not full-system acceptance.
