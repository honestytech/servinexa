# GCP official pricing and operational evidence register

**Research snapshot: 2026-11-08. USD list prices; us-central1 reference unless
stated. Planning, not a purchase quote. Recheck regional SKUs before approval.**

Only directly retrieved official provider tables support rates below.
Search-generated summaries were not accepted where they conflicted with official
tables: the verified E2-medium rate is $0.03350571/hour, not $0.0326, and Premium
Internet traffic to Africa is $0.15/GiB in the first tier, not $0.23.
No billing account, provider account, deployment or customer record was inspected.
Tax, exchange, contracts, CUDs and new-customer promotional credits are excluded.

Hourly storage rates are converted using 730 hours/month and rounded to common
monthly prices in the workbook. Actual calendar-month hours, proration and
invoice-unit rounding differ. GiB = 2^30 bytes; GB = 10^9 bytes. Where a free-tier
page says GB rather than GiB, the workbook conservatively uses decimal bytes.

## Verified rates

| Component / official source | Rate used | Free allowance / important limit |
|---|---|---|
| [Cloud Run](https://cloud.google.com/run/pricing) request billing | Active CPU $0.000024/vCPU-second; memory $0.0000025/GiB-second; requests $0.40/million; idle minimum-instance CPU $0.0000025/vCPU-second, memory unchanged | 180,000 active CPU-seconds and 360,000 GiB-seconds valued as $4.32/$0.90 spending credits; 2 million requests. Aggregated per billing account, not per service/tenant/project. |
| Cloud Run instance billing/jobs, same source | CPU $0.000018/vCPU-second, memory $0.000002/GiB-second | 240,000 CPU / 450,000 GiB-seconds for this billing class; do not combine with request-tier credits for the same work. Jobs have minimum one-minute billing. |
| [Cloud SQL](https://cloud.google.com/sql/pricing), Enterprise general purpose | CPU $0.0413/hour, memory $0.007/GiB-hour; HA CPU $0.0826/hour, memory $0.014/GiB-hour | No standing database free tier assumed. HA prices already include primary/standby, not another multiplication after using HA rates. |
| Cloud SQL storage/backups, same source | SSD $0.000232877/GiB-hour (~$0.17/month); HA SSD $0.000465753 (~$0.34); used backups $0.000109589 (~$0.08) | Backup bytes are retained billable bytes, not just provisioned database size. Stopped instances still retain storage charges. Auto-growth is not a spending cap. |
| Cloud SQL noncritical shared cores, same source | db-f1-micro $0.0105/hour, 0.6 GiB; db-g1-small $0.035/hour, 1.7 GiB | Shared cores and single-zone instances are excluded from current SQL SLA. Not a contractual enterprise availability tier. |
| [Compute Engine E2](https://cloud.google.com/products/compute/pricing/general-purpose) | e2-small $0.016752855/hour; e2-medium $0.03350571/hour (shared CPU, 4 GiB); e2-standard-2 $0.06701142/hour (8 GiB); e2-standard-4 $0.13402284/hour (16 GiB) | Approximately $12.23/$24.46/$48.92/$97.84 at 730 hours before disk, backup, network and operations. Capacity must be measured; no managed SQL SLA inferred. |
| [Persistent disks](https://cloud.google.com/compute/disks-image-pricing) | pd-standard $0.000054795/GiB-hour (~$0.04/month); balanced $0.000136986 (~$0.10); SSD ~$0.17 | Conditional 30 GiB standard-disk free allowance; no such discount assumed for balanced disks in the TCO comparison. Free VM/disk geography/eligibility must be checked. |
| Standard snapshots, same source | Approximately $0.05/GiB-month | Retained and recycle-bin bytes remain billable. Disk size is not a forecast of changed snapshot bytes or an application-consistent backup. |
| [External IPv4](https://cloud.google.com/vpc/network-pricing) | In-use $0.005/hour; unassigned $0.01/hour | Approximately $3.65/$7.30 per 730 hours. Existing IP charges are not newly incremental merely because a demo reuses it. |
| Premium VM Internet transfer, same source | US reference -> Africa $0.15/GiB first 1,024, then $0.13/GiB | Current VM table has a shared first-1-GiB allowance; conservative VM workbook does not deduct it. Standard tier advertises a shared first-200-GiB allowance; eligibility/latency require review and no tier switch is authorized. |
| [Cloud NAT](https://cloud.google.com/nat/pricing) | $0.0014/VM-hour in modeled small fleet, plus IPv4 and $0.045/processed GiB | A NAT alone is not an independent destination allowlist. Optional future topology, not required or activated for the demo. |
| [Load balancing](https://cloud.google.com/vpc/network-pricing) | First-five-rule floor $0.025/hour; $0.008/processed GiB in modeled class | Optional future reliability sensitivity; no new load balancer is proposed for the synthetic VM demo. |
| [Cloud Tasks](https://cloud.google.com/tasks/pricing) | $0.40/million operations after allowance | First 1 million/month. Create/API operations **and every push attempt** count; each 32 KiB payload chunk multiplies billable operations. Network/handler compute additional. |
| [Cloud Scheduler](https://cloud.google.com/scheduler/pricing) | $0.10/job/month (31-day proration) | First three jobs per billing account free; paused jobs count. Targets incur compute/network independently. |
| [Cloud Storage](https://cloud.google.com/storage/pricing) Standard regional flat namespace | $0.000027397/GiB-hour (~$0.02/month); Class A $0.005/1,000; Class B $0.0004/1,000 | Eligible US regions: 5 GB-month, 5,000 A, 50,000 B; aggregated over us-west1/us-central1/us-east1. Includes 100 GB outbound from North America per destination, excluding Australia/China, subject to eligibility. |
| [Premium Internet network](https://cloud.google.com/vpc/network-pricing) and Cloud Run network section | Reference US region -> Africa: $0.15/GiB to 1,024, then $0.13 to 10,240 | Cloud Run explicitly describes its 1 GiB free allowance **within North America**; no free Internet egress credit is used for Africa in this model. Do not confuse interregion VM traffic with Internet traffic. |
| [Firebase classic Hosting](https://firebase.google.com/pricing) | Storage beyond free $0.026/GB; transfer beyond free $0.15/GB | 10 GB storage; 360 MB/day transfer. Daily reset: burst-day excess cannot borrow quiet-day allowance. Not Firebase App Hosting's Cloud Run/build pricing. |
| [Secret Manager](https://cloud.google.com/secret-manager/pricing) | Active version $0.000082192/hour (~$0.06/month); access $0.03/10,000; rotation notification $0.05 | Six active versions, 10,000 accesses and three notifications/account free. Disabled versions remain billable; user-managed replication adds versions/location costs. |
| [Artifact Registry](https://cloud.google.com/artifact-registry/pricing) | $0.000136986/GiB-hour (~$0.10/month) | First 0.5 GiB/account free; same-location transfer free. Retained images, tags/rollbacks and CI download egress can cost. [Registry scanning](https://cloud.google.com/artifact-analysis/pricing) is separately billed if enabled. |
| [Logging](https://cloud.google.com/products/observability/pricing) | Ingestion/storage $0.50/GiB beyond allowance, includes 30 days; additional retention $0.01/GiB-month | First 50 GiB/project/month. `_Required` fixed 400-day retention exempt under its rules; do not equate this with configurable application audit retention. Shortening below 30 days does not avoid ingestion fees. |
| Network logs, same source | $0.25/GiB generation plus $0.25/GiB vended-log storage | Generation is not the whole bill. VM workbook includes both; no network-log collection was enabled. |
| Monitoring, same source | Byte-based custom metrics $0.258/MiB in first paid tier; managed Prometheus $0.06/million samples; monitoring read API $0.50/million returned series beyond allowance | First 150 MiB custom metrics/account; first 1 million returned read series/account. Built-in nonchargeable metrics useful. Prometheus samples have no assumed free credit. |
| Trace/checks, same source | Trace $0.20/million spans; uptime beyond allowance $0.30/1,000 executions; synthetics beyond allowance $1.20/1,000 | 2.5 million trace spans/account; 1 million uptime executions/project; 100 synthetic executions/account. Underlying synthetic compute also costs. |
| [Enhanced Support](https://cloud.google.com/support/enhanced) | Greater of $100/month or 10% first $10,000 monthly cloud charges, then 7%/$10-80k, 5%/$80-250k, 3% above | Not free. Commercial cases budget it for 24/7 critical/high-impact vendor escalation; response target is not a fix/restore guarantee. Billing scope is the organization, not one tenant. |
| [Standard Support](https://cloud.google.com/support/standard) | Greater of $29/month or 3% monthly cloud charges | Business-hours support is not Enhanced's 24/7 escalation. Development/pilot assume Basic; upgrade only against approved support needs. |

**Date-sensitive exclusion:** the observability page lists alerting-policy charges
with an effective date of **2027-09-01**. They are not charged as current November
2026 rates here. Reprice future operations before that date. Promotional
$300/90-day new-customer credits are not recurring monthly free tiers.

## Operational documentation used

| Evidence | Architectural consequence |
|---|---|
| [Cloud Run minimum instances](https://cloud.google.com/run/docs/configuring/min-instances) and [concurrency](https://cloud.google.com/run/docs/configuring/concurrency) | Warm instances are best effort; request CPU allocation does not keep a lifespan worker alive. Measure latency/memory and bound concurrency. |
| [Tasks delivery behavior](https://cloud.google.com/tasks/docs/dual-overview), [limits](https://cloud.google.com/tasks/docs/quotas), [Cloud Run push](https://cloud.google.com/run/docs/triggering/using-tasks) | At-least-once, task retention/deadline limits, private OIDC handler; use SQL journal and outbox reconciliation. Queue acknowledgement is not external exactly-once. |
| [Cloud SQL SLA](https://cloud.google.com/sql/sla) | Current covered Enterprise/Enterprise Plus service requires HA; shared-core/single-zone exclusions and other exclusions apply. No numerical Servinexa SLO inferred from a SKU. |
| [Cloud SQL / Cloud Run connectivity](https://cloud.google.com/sql/docs/postgres/connect-run) | Same-region, managed authenticated connectivity; explicit fleet connection budget. A connector/proxy is not connection pooling. |
| [Cloud SQL PITR](https://cloud.google.com/sql/docs/postgres/backup-recovery/pitr) | Restore creates a new instance; require measured restore, authorized connection switch, recovered journal/replay checks and temporary clone cost. |
| [Next.js static export](https://nextjs.org/docs/app/guides/static-exports) | Rewrites/server-only functionality block a drop-in Firebase static move. Current frontend config must be assessed before approval. |
| [OpenTofu](https://opentofu.org/docs/intro/) | Reviewed plan/apply, protected state and pinned providers; no IaC applied in this task. |

## Not verified / not included as invented prices

Selected DRC carrier/aggregator/shortcode contract; WhatsApp recipient-market,
template category, delivery mix, rate-card effective date and BSP markup;
enterprise identity/SMS/MFA; business API tariffs; AI provider/model/token price;
private GitHub plan/runner minutes; selected regional fixed-IP NAT/LB/WAF/DR topology and account allocation;
staffed on-call and legal/security operations. These are **unknown** pending
selection/authorized commercial review, not zero-cost dependencies.

Backups/PITR bytes, frontend transfer, occupancy, request latency, log volume and
tenant usage are modeling assumptions, not measured production usage. Confirm
the chosen edition's transaction-log retention/storage billing and include any
additional storage in the backup/object rows before a production quote.

Free tiers are shared at the scope each product states. Separate projects are
useful isolation, not a way to manufacture billing-account credits. Existing
unrelated account usage can consume allowances and change all scenarios.
