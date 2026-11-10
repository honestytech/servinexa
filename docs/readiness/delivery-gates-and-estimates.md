# Servinexa delivery gates and estimate reconciliation

**Status: engineering recommendation and capacity assumptions, not a delivery
commitment or implementation authorization. 2026-11-07.**

## Scope and accounting baseline

The 2026-11-08 [GCP supplement](gcp-governance-and-delivery.md) preserves this
216-348 generic baseline and separately proposes 16-26 cloud integration
person-days. If approved, GCP-inclusive totals are 232-374 base, 290-467.5 with
one 25% contingency (upper budget rounded 468), and a conditional 17-28-week
envelope. These are not replacements for the original story IDs or a second
contingency. Static conversion/additional gateways/regional DR remain separately
scoped. First canonical-contract PR scope is unchanged and unapproved.

Retain the existing M0-M5 plan and S01-S24 / NEW-01-NEW-09 identifiers.
[Story/milestone traceability](milestones-backlog-traceability.md) remains the
itemized estimate. Servinexa's logical product areas do not add four services,
databases or repository migrations. Network, domain registration, application
rebranding and speculative service extraction are outside this MVP estimate.
If approved later, estimate them separately rather than hide them in contingency.

| Work | Base engineering person-days |
|---|---|
| S01-S24, revised; S02 facade retired at zero effort | 133-213 |
| Separately proposed NEW-01-NEW-09 | 83-135 |
| Implementation total | 216-348 |
| M0 planning | 2-4, additional; not implementation effort |

One person-day is nominally eight engineering hours. Base estimates include
implementation, engineering tests and review; not provider fees, legal services,
procurement, domain costs, contractual support operation or waiting for external
approval. Product/security/legal reviewers must be available outside the five
engineering contributors; otherwise re-estimate capacity.

## Effort is not elapsed time

Assume five contributors, five working days/week and 70% effective delivery
capacity: **5 x 5 x 0.70 = 17.5 person-days/week**. The 70% already discounts
routine meetings/coordination; do not subtract it a second time.

| Calculation | Lower | Upper | Interpretation |
|---|---|---|---|
| Base effort / 17.5 | 12.34 weeks | 19.89 weeks | Capacity-only, without contingency or external waits. |
| Base x 1.25 | 270 person-days | 435 person-days | Single 25% engineering contingency. |
| Contingency-inclusive effort | 270 person-days | 435 person-days | Not an additional 25% on the calendar envelope. |
| Inclusive effort / 17.5 | 15.43 weeks | 24.86 weeks | Capacity-equivalent engineering duration. |
| Whole weeks rounded up | 16 weeks | 25 weeks | Arithmetic range under the capacity assumption. |
| Revised planning envelope | 16 weeks | 26 weeks | Whole-week range plus up to one scheduling week for serial handoffs/gates. Not a guaranteed finish window. |

Thus **216-348 base person-days** and **16-26 calendar weeks after M0** are
consistent only when the calendar includes the single 25% contingency and the
stated staffing/overlap assumptions. Neither base-capacity weeks nor 16-26 weeks is an
unconditional enterprise-launch promise. A lower-capacity team, backend specialist
bottleneck, new generic primitives or approved resilience work changes the range.
Capacity division does not prove the dependency critical path fits the envelope.

The proposed 30-day monitored pilot is approximately **4.29 elapsed weeks**.
It is not 30 engineering person-days, not automatically covered by a one-week
buffer, and not automatically an extra four weeks. It can overlap already
estimated low-risk final work only after the pilot safety gate and with staffed
monitoring. To finish inside 16-26 weeks, an authorized pilot must start early
enough for the full observation/recovery evidence before enterprise signoff.
If it starts after engineering completion, add its elapsed duration and signoff
time. A material safety fix may require a new observation period.

## Three distinct delivery outcomes

| Outcome | Scope / dependency | Exit evidence and authorization | Not implied |
|---|---|---|---|
| Technical proof | M1-M3; parallel M4 fixture/prototype work once M2 contracts stabilize. | Useful functional regression; two genuinely distinct configured workflows on one frozen generic engine; typed/locale/auth/async/unknown/replay/recovery/isolation tests through three synthetic channel fixtures. No legacy facade/reader or provider credentials needed. | Production traffic, live three-channel qualification, completed visual authoring or enterprise guarantees. |
| Pilot release | M4 live acceptance plus required M5 authoring and launch-safety work; separate pilot/deployment approval. | Approved selected tenant/service/risk/provider scope; French/English visual and structured authoring; authorized USSD/WhatsApp/Web Chat bindings; minimum production RBAC/identity, retention/legal review, metering/allowance controls, protected deployment, monitoring, backup/rollback and incident ownership demonstrated. Begin explicitly bounded monitored pilot under agreed pilot terms. | Proof alone authorizes deployment, unlimited public launch, contractual enterprise SLO evidence or Network. |
| Enterprise launch | Remaining M5 validation after pilot; joint product, operations, security, legal and commercial gate. | Proposed 30-day measured pilot, incident/restore/recovery exercises, invoice/usage reconciliation, support rota, approved provider terms, retention/compliance evidence and signed achievable SLO/exclusion/remedy terms. Approve any separately costed resilience needed to support the contract. | Single-VM HA, external-provider guarantees, legal compliance without qualified evidence, discovery or agents. |

Pilot safety work is not deferred until enterprise launch just because its story
has final M5 acceptance. Production personal data requires the relevant legal/
privacy review before pilot entry. Existing customer/operator controls remain.
Absent WhatsApp entitlement means the three-channel pilot/MVP remains blocked;
a reduced-channel pilot needs an explicit scope exception and must not be called
the full three-channel MVP.

### Phase accounting without new stories or double counting

For budget orientation, assign each existing estimate once by primary acceptance:

| Primary accounting outcome | Existing work assigned | Base person-days |
|---|---|---|
| Technical proof | M1 + M2 + M3 | 104-167 |
| Pilot-enabling release | M4 + M5 excluding S24 and NEW-06 | 97-153 |
| Enterprise evidence | S24 + NEW-06 | 15-28 |
| Total | Revised original work; no new milestone/story IDs | 216-348 |

These are accounting buckets, **not three sequential staffing blocks** or new
task-level estimates. S23 CI work begins in M1; M4 fixtures overlap M3; S24
runbooks/rollback preparations precede pilot entry; NEW-06 instrumentation and
staffing preparation begin before/during the pilot. Those early portions remain
charged once to their original stories. Refine task-level allocations after
approval rather than claiming all 15-28 enterprise person-days happen after the
pilot. Final SLO signoff cannot be a prerequisite for drafting its own runbooks.

## Critical path and external dependencies

M0 approval/approved Git workflow -> functional harness -> canonical schema, capability
and pinned release contracts -> generic authorization/state/invocation recovery
-> configuration-only proof -> live channel and production-safety qualification
-> monitored pilot/recovery/invoice evidence -> enterprise contractual signoff.
Network is not on this path.

| External dependency | Start / owner | Release effect |
|---|---|---|
| Approved Git remote, review policy and CI access | M0; engineering owner | Actual first PR/merge blocked until identified and approved. No repository initialization performed. |
| WhatsApp ownership, App Review/partner grants, templates and offboarding | M0 planning; integration/commercial owner | Live WhatsApp blocked until actual entitlements and policies are verified. No bounded approval duration assumed. |
| Carrier contracts, encoding/deadlines and certification resources | M0 planning; telecom/integration owner | USSD live activation requires measured selected-provider compatibility; no old-engine fallback. |
| Business API test authorization, callback allowlists and identity contracts | M0 planning; integration + tenant owner | Fixtures allow technical proof; real pilot requires provider permissions and safe reconciliation. A stable staging exception may be necessary. |
| DRC legal/data-transfer review and tenant terms | M0; qualified local counsel/product | Pilot personal-data scope and enterprise contracts gated by actual evidence; no legal-duration estimate invented. |
| Support staffing, recovery capability and commercial terms | Plan M0; operations/security/commercial | Pilot needs incident ownership; enterprise needs measured achievable contractual targets and staffed support. New infrastructure needs separate approval/estimate. |
| Provider invoice cycle / observed incident and recovery evidence | During pilot; operations/finance | May extend signoff beyond 30 days even if engineering is finished. |

External waits are **not** priced into person-days or guaranteed covered by
engineering contingency. Begin authorized preparation in parallel, track actual
owner/status/date, and reforecast as evidence arrives. Do not add overlapping
waits mechanically; only delays extending the critical path extend completion.
No provider production access is assumed.

Illustrative mid-range sequence: M1 weeks 1-2, M2 weeks 3-6, M3 proof around week
13-14, with channel fixtures and M5 safety/authoring proceeding from stable contracts.
Pilot entry around weeks 19-20 allows a full 30-day observation and later signoff
around weeks 24-26 if approvals, evidence and remaining work are ready. This
example does not establish the optimistic 16-week case or a promised launch date.

## Decisions still required

Approve the generic primitive/proof scope, team/capacity and contingency baseline;
accept/revise recorded ADR proposals; identify Git/review prerequisites; approve
the exact [canonical-contract first PR](canonical-first-pr-proposal.md) independently.
Later authorize pilot traffic/deployment and enterprise contracts separately.
Servinexa naming alignment does not supply any of these implementation approvals.
