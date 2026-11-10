# Enterprise SLO and operational readiness proposal

> Historical SLO proposal and pre-TypeScript evidence. The
> [accepted VM deployment](../deployment.md) now exists; Cloud Run/SQL remains a
> proposal, not a selected live topology or an achieved SLO. Python observability
> references below are frozen-reference evidence, not the production backend.

**Status: proposed targets, NOT signed guarantees or measured current performance.**

PO-10 requires contractual launch terms. The repository supplies metrics,
privacy-conscious logs, traces and leased outbox delivery
(`ussd_app/observability.py`, `application/delivery.py`, `infrastructure/store.py`).
These do not prove availability, capacity, incident staffing, recovery or HA.
The checked-in VM recipe illustrates a shared failure domain, not a current
production rollout or the accepted proposed GCP topology.

**GCP supplement (2026-11-08):** [proposed topology](../architecture/gcp-cost-optimized-architecture.md)
and [cost model](gcp-monthly-cost-model.md) replace lean-VM hosting as the target,
not as an implemented deployment. Dedicated HA SQL, measured warm capacity and
funded escalation do not automatically satisfy the targets below. Cloud Tasks
has no strict dispatch-time guarantee; min-0 handler cold starts and the
one-minute dispatch-gap sweeper must be measured against eligible ready-work
objectives. If evidence fails, approve warm private handlers/other reliability
changes and recost, or revise achievable terms **before** contractual launch.
Backup location, recovery region and credential availability during regional
failure require approval; regional HA alone cannot guarantee four-hour disaster
recovery or preserve a 99.9% month after a four-hour outage.

## Measurable proposed targets

Use UTC calendar months, access-controlled tenant reports and agreed endpoint
classes. Define offered load/concurrency/request-size envelope from pilot
measurements before signing; no unlimited traffic commitment.

| Indicator                       | Proposed launch objective                                                                                  | Measurement / separation                                                                                                                                                                                                                          |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Platform availability           | >= 99.9% monthly eligible requests, plus one-minute synthetic probes.                                      | Eligible authenticated/valid operations served without platform-caused errors. DB/internal worker failure counts; expected validation/auth/business decline does not. Report tenant/channel and aggregate, including low-volume synthetic uptime. |
| Non-provider API processing     | p95 <= 250 ms; p99 <= 1 s under agreed load.                                                               | Request ingress to response for declared metadata/control classes, excluding authorized external I/O; slow classes separately specified.                                                                                                          |
| Message ingress persistence/ACK | p95 <= 500 ms; p99 <= 2 s.                                                                                 | Valid message arrival to durable inbox/ACK. Invalid signatures excluded, platform storage failure counted.                                                                                                                                        |
| Deterministic turn execution    | >= 99.9% accepted ready turns reach a committed valid state/output within 2 s.                             | Excludes declared external waits; includes queue/lease failures/retries. Unknown outcomes remain unknown, not business success.                                                                                                                   |
| Ready message processing        | p95 <= 2 s to dispatch-ready state.                                                                        | Durable ready input/output to platform worker dispatch; explicit provider wait/window/template block reported separately, not hidden.                                                                                                             |
| Workflow safety                 | Zero known false-success, cross-tenant exposure or unintended duplicate-effect defects at launch.          | Safety gate, not a mathematical/contractual 100% guarantee; external deduplication remains provider-dependent.                                                                                                                                    |
| Incident response               | P1 acknowledge <= 15 min, mitigation target <= 60 min, staffed 24/7 if sold.                               | Clock from monitoring detection or customer report, whichever earlier; require rota/escalation evidence. P2 acknowledgement <= 1 business hour proposed.                                                                                          |
| Recovery                        | Ordinary platform recovery target <= 60 min; disaster recovery target <= 4 h; backup RPO target <= 15 min. | Restore exercise and backup/WAL design evidence required; unknown external effects reconciled before resuming writes. Not current capabilities.                                                                                                   |

At 99.9%, a 30-day uptime budget is approximately 43.2 minutes; a four-hour
disaster can breach it. Disaster recovery is **not automatically excluded** from
availability or waived by meeting RTO. Proposed Cloud Run/SQL capacity/recovery
must be measured; approve separately costed resilience or renegotiate terms
if evidence cannot support the target. A modular monolith does not prevent HA,
but this planning package authorizes no infrastructure changes.

## Platform versus provider performance

Maintain separate indicators: carrier delivery/timeout, external business
response/operation success, WhatsApp submission/receipt, template/customer-window
restriction and provider downtime. Never promise delivery to a handset or
business operation success based only on platform availability.

Valid provider failure handled as a documented pending/error response may meet
platform handling SLO while missing a separately negotiated end-to-end service
objective. Platform-caused delay in sending, bad credentials caused by platform
rotation, lost inbox work or malformed requests is not excused as provider failure.
USSD HTTP 200 XML-RPC faults must be classified by protocol outcome, not HTTP
status alone. Correctly rejected malformed/auth traffic is excluded from the
eligible denominator but abuse-induced platform outage is not automatically
excluded.

## Contract terms to approve

Proposed exclusions: agreed external carrier/provider performance, customer
misconfiguration/credential revocation, traffic beyond published limits,
customer network/device failure and pre-agreed maintenance windows. Every
exclusion needs timestamps/evidence and must not hide platform-caused outages.
Maintenance treatment, force majeure and regulated liability require counsel.

Measurement disputes use immutable usage/telemetry snapshots, provider references
and incident timeline; missing telemetry is a readiness failure, not a basis to
assume success. Low request volume requires synthetic checks.

Illustrative remedy tiers for commercial/legal review only:
availability below 99.9% but >= 99.0%: 5% service credit;
below 99.0% but >= 95%: 10%; below 95%: 25% of eligible monthly platform service
fee. Cap/claim window, repeat-breach termination and mandatory liabilities need
contract approval. These percentages set no subscription or provider price.
End-to-end business/provider obligations require separate contracts.

## Evidence and launch gate

Required: endpoint/SLO definitions, 30-day monitored development/pilot evidence,
isolated agreed-load tests, channel queue/latency/error metrics, alerting,
24/7 on-call where contracted, restore/lease/crash exercises, capacity limits,
error-budget policy, support contacts and reviewed commercial/legal terms.
Proposed response: stop risky rollout when error budget burns or unknown
invocation backlog exceeds approved thresholds; new features cannot override safety.

A launch without proven recovery/support may proceed only under an explicitly
different approved service tier, not the proposed contractual enterprise SLO.
