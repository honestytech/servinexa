# Servinexa scenario-based monthly GCP costs

**Status: Proposed modeling assumptions, not a quote or production configuration.
Official pricing snapshot: 2026-11-08. USD, reference region us-central1.**

The [pricing register](gcp-pricing-register.md) separates verified rates from
assumptions. The [VM/Compose workbook](gcp-vm-cost-workbook.json) is the current
baseline; the [Cloud Run workbook](gcp-cost-workbook.json) is a historical
alternative. Both are planning data, not infrastructure configuration.
GCP charges do not include unknown carrier, WhatsApp/BSP, business API, identity,
AI, CI-plan, tax, counsel or staffed operations charges.

## Current VM/Compose baseline

Reuse the existing deployment approach: one modular TypeScript application,
two existing Next.js portals and PostgreSQL on qualified VM capacity. No GKE,
new microservices or mandatory CI/PR workflow. Existing HonestyTech resources
and costs have **not** been verified. One developer operates the platform;
neither modeled tenant counts nor memory checks demonstrate production capacity.

| Scenario | Low | Base | High | Explicit scope |
|---|---|---|---|---|
| Development | $0.00 | $14.02 | $64.28 | Existing local computer; optional 120-hour / always-on synthetic VM alternatives. |
| Pilot | $35.80 | $77.06 | $312.50 | Shared-CPU 4-GiB sensitivity / one 8-GiB VM with self-managed SQL / 16-GiB app VM plus single-zone managed SQL and Standard Support. |
| Commercial | $93.62 | $202.06 | $914.75 | Single 8-GiB / single 16-GiB VM sensitivities / conditional two-zone app VMs, HA SQL, LB/NAT and Enhanced Support. None certifies enterprise readiness. |

Rates, resources, hours and byte volumes are explicit in the VM workbook.
Its conservative credit policy deducts no account-shared credits, commitments,
promotions or Spot discounts. Only the proposed dedicated project's ordinary
50-GiB log allowance is deducted. All scenarios include retained disk/backup
bytes, public IP hours where selected, African transfer, secret versions,
images and telemetry; managed SQL, NAT, load balancing and paid support appear
only in explicitly selected sensitivities. Network logs include **both**
generation and storage. HA compute/storage is doubled once, not twice.

Development needs local reproducibility; a private **synthetic-only** online
demonstration additionally needs isolation, HTTPS/authentication and verified
capacity. A customer pilot requires production identity, secret custody,
independent network egress controls, provider reconciliation, privacy/retention,
backup recovery, monitoring and approved telecom/legal contracts. Enterprise
launch additionally requires measured reliability, support, disaster recovery
and an approved SLO. Low single-VM commercial cases are cost sensitivities,
not enterprise-launch recommendations.

### Private HonestyTech demonstration

With sufficient existing VM/disk/IP capacity, no new compute SKU is required;
illustrative incremental traffic/backups are **$0-5/month**, conditional on actual
billing and usage. If a separate VM is necessary, an illustrative 730-hour
e2-standard-2 +40-GiB balanced disk +IPv4 +20-GiB African transfer
+10-GiB regional backup bytes is **$59.77/month**, before backup operations,
tax, DNS and labor. Neither alternative is approved or verified available.
See the [deployment and rollback proposal](gcp-private-demo-deployment.md).

Recompute VM scenarios offline by multiplying each workbook quantity by its
named rate. Sum resource rows; then add `max(support_minimum, resource_subtotal
x support_fraction)` only for the selected support plan. Internet tiers are
`min(GiB,1024) x $0.15 + max(GiB-1024,0) x $0.13` within modeled limits.
Base pilot compute is `730 x $0.06701142 = $48.9183366`; additional resources
produce the $77.06 total, rather than assuming PostgreSQL/backups are free.

## Historical Cloud Run alternative

**The remainder of this document and its existing calculator describe the
earlier Cloud Run/Cloud Tasks proposal, not the selected VM demonstration or
implemented TypeScript topology.** Keep it as a comparison, not an instruction
to provision resources. Its five-developer assumption and ASGI process sizing
are historical. Cloud Tasks/managed services are not implicitly activated.

## 1. Historical results

| Scenario | Expected monthly GCP | Low / high configuration cases | Included support |
|---|---|---|---|
| A: local-first development | **$4.95** | **$0.20-$34.08** | Basic; no contractual SLO, no production telecom. |
| B: five-tenant / 10,000-conversation pilot | **$126.35** | **$108.26-$326.60** | Basic plus our incident owner; dedicated single-zone SQL expected, not an enterprise availability guarantee. |
| C: 50-tenant / 100,000-conversation commercial | **$516.31** | **$427.26-$1,212.84** | Dedicated HA SQL and proposed Enhanced Support; own on-call staff charged separately. |

Ranges are configuration/usage sensitivities at the stated conversation volume,
not confidence intervals or hard spending caps. They include neither invented
telecom rates nor an assumed zero-price enterprise contract. Scenario C is
conditional on an approved achievable SLO/recovery target, region/legal review
and measured qualification; this document does not certify enterprise readiness.

### Expected itemization

| Monthly line item | A development | B pilot | C commercial | Cost behavior |
|---|---|---|---|---|
| Cloud Run active/idle CPU, memory and requests | $0.00 | $9.69 | $50.89 | Usage plus warm-capacity floor; free credits shared/account. |
| Cloud SQL compute | $1.26 | $101.18 | $202.36 | A: 120 test hours; B/C: fixed 730-hour capacity. C HA included once. |
| Database SSD | $1.70 | $3.40 | $34.00 | Provisioned storage floor; C HA storage doubled once. |
| Retained SQL backups/PITR storage allowance | $0.40 | $1.60 | $16.00 | Assumed retained billable bytes; validate actual log/storage policy. |
| Cloud Storage, Class A/B operations | $0.00 | $0.50 | $5.26 | Live/noncurrent/soft-deleted bytes and request usage. |
| Cloud Tasks | $0.00 | $0.00 | $0.14 | Create + push attempts + control calls; <32 KiB task envelopes. |
| Cloud Scheduler | $0.00 | $0.00 | $0.00 | Two jobs within shared three-job allowance; handler calls counted in compute. |
| Internet/network | $0.75 | $7.50 | $90.00 | Assumed African outbound traffic; no NA-only free credit. |
| Logging/extended retention | $0.00 | $0.00 | $0.00 | 5/15/40 GiB, below project allowance; not a guarantee of no logging bill. |
| Monitoring, traces and managed Prometheus samples | $0.00 | $0.00 | $3.60 | C: $1.90 trace + $1.20 samples + $0.50 read API. |
| Secret Manager | $0.39 | $1.53 | $10.11 | Retained versions and accesses, not one secret fetch/message. |
| Artifact Registry | $0.45 | $0.95 | $3.95 | Retained billable images; scanning/build service not implicitly enabled. |
| **Resource subtotal** | **$4.95** | **$126.35** | **$416.31** | Independent scenario credits; do not sum as if each gets a fresh account allowance. |
| Proposed GCP technical support | $0.00 | $0.00 | $100.00 | C greater of $100 or 10% modeled charges in this bracket; verify organization-wide charge base. |
| **Total GCP** | **$4.95** | **$126.35** | **$516.31** | Calculated before rounding individual rows; displayed rows may differ by a cent. |
| Carrier / shortcode / telecom contract | **Unknown** | **Unknown** | **Unknown** | No selected verified contract/rate; A has zero production traffic, not assumed free registration. |
| WhatsApp recipient/category/BSP charges | **Unknown** | **Unknown** | **Unknown** | Traffic mix below; rate card, service window, delivered template category and markup require selection. |

Support is modeled once at organization level with Servinexa as the only billed
workload. Other organization spending, discounts/credits and the actual support
contract's charge base can change this allocation. Basic does not provide a
24/7 technical response contract. Enhanced's P1 response target is not a
restoration guarantee or our tenant-support staffing.

## 2. Explicit workload assumptions

730 hours = 2,628,000 seconds, approximately 30.4 days. All expected Cloud Run
roles use request billing, 1 vCPU, one ASGI process; core 1 GiB, private worker
and each frontend 0.5 GiB. Warm core minimums A/B/C are 0/1/3; other roles min 0.
Proposed caps/concurrency appear in the [architecture](../architecture/gcp-cost-optimized-architecture.md).

| Assumption | A development | B pilot | C commercial |
|---|---|---|---|
| Users/tenants | Small team, assumed five developers; 500 synthetic conversations, no production tenants | Five business tenants, 10,000 conversations | 50 tenants, 100,000 conversations |
| Conversation channel mix | Synthetic/local fixtures only | USSD 40%, WhatsApp 40%, Web Chat 20% | Same proportions; not a provider-demand forecast |
| Meaningful user turns | Eight in synthetic tests where needed | Eight inbound user turns and eight semantic replies/conversation | Eight inbound and eight replies/conversation |
| Average rounded API duration | Small test budget shown in workbook | Interactive 0.2s, receipts/polls 0.1s, control API 0.2s | Same assumed durations, not measured carrier p99 |
| Async handler duration | Test-only | 0.5s including I/O; bounded sweeper 0.1s | Same expected averages; high case triples instance occupancy |
| Peak/concurrency assumption | Max one core and one worker | Peak ~10 interactive events/s; core concurrency 16, worker 8 | Peak ~50/s; core concurrency 16 and measured three warm instances; DB budget checked |
| Async tasks | 2,000 creates/2,200 attempts +500 control calls | Two business jobs +one timer +3.2 WhatsApp outbound jobs per conversation =6.2 unique tasks | Same task pattern |
| Task retry rate | 10% synthetic | 10% extra delivery attempts | 10%; higher retries change both Tasks and handler cost |
| Queue payload | References/synthetic data, <32 KiB | Scoped SQL IDs and bounded metadata, <32 KiB | Same; media/business payloads live outside Tasks |
| Status polling | Test budget | Four bounded polls per Web Chat user turn | Same; idle tabs pause/back off, not unlimited polling during 24-hour waits |
| Reconciliation | Test windows only | One sweeper/minute =43,800 HTTP calls/month | Same initial scheduler period; size/rate bounded by due indexed work |
| Control API requests | Included in 30,000 core test requests | 10,000/month | 100,000/month |
| Frontend requests | 10,000 test/static requests | 40,000 total: 10,000 API proxy calls +30,000 pages/assets | 400,000: 100,000 proxy +300,000 pages/assets |
| Frontend occupancy | 1,000 serialized seconds | 10,000 proxy x0.2s +30,000 assets x0.1s =5,000s | 50,000s; proxy wait is counted in both frontend and backend billing |
| Startup/shutdown allowance | 1,000 extra vCPU-seconds | 3,000 | 15,000; includes modeled startup boost/cold starts, not an observed count |
| AI execution | No authoring/inference calls in baseline | Optional authoring disabled for this cost case | Same; no ordinary-navigation LLM calls |

Portal proxy calls appear in frontend **and** backend compute; channel ingress/
callbacks hit the core directly, and the proposed Web Chat API is a checked
browser-origin adapter. Requests to a business API are outbound I/O within
handler duration, not an additional incoming Cloud Run request unless it calls
back. One counted receipt per WhatsApp outgoing message is an assumption:
additional provider sent/delivered/read callbacks raise the count.

### Derivation of production traffic

| Request/work category | B | C |
|---|---|---|
| User events: conversations x8 | 80,000 | 800,000 |
| WhatsApp receipts: conversations x40% x8 | 32,000 | 320,000 |
| Web status polls: conversations x20% x8 x4 | 64,000 | 640,000 |
| Control API calls | 10,000 | 100,000 |
| **Core requests** | **186,000** | **1,860,000** |
| Created tasks: conversations x(2 +1 +40% x8) | 62,000 | 620,000 |
| Push attempts: created tasks x1.1 | 68,200 | 682,000 |
| Sweeper HTTP calls | 43,800 | 43,800 |
| **Worker requests** | **112,000** | **725,800** |
| Frontend requests | 40,000 | 400,000 |
| **All Cloud Run requests** | **338,000** | **2,985,800** |
| **Tasks billable operations**: creates +attempts +5,000/50,000 control calls | **135,200** | **1,352,000** |

Durations are already rounded to at least 100ms. The expected model conservatively
sums **serialized** instance occupancy, not CPU instructions or just interpreter
time. Concurrent requests can share an instance interval, reducing real active
charges. The low C case uses 50% aggregate occupancy through measured overlap,
not an impossible 50ms billed request. Expected warm core capacity is assumed to
absorb core traffic; overflow/warm tails or larger memory require recosting.
Long-lived streaming/WebSocket request occupancy is **not** included.

## 3. Data, retention, transfer and telemetry

| Expected assumption | A | B | C |
|---|---|---|---|
| SQL | Local first; optional f1-micro only 120 running test hours | Dedicated 2 vCPU/8 GiB, single zone | Dedicated 2 vCPU/8 GiB, HA |
| SQL provisioned SSD | 10 GiB retained all month for test fixture snapshot | 20 GiB | 100 GiB |
| Retained billable backups/PITR allowance | 5 GiB | 20 GiB | 200 GiB |
| State/journal retention proposal | Disposable synthetic fixtures | Completed state 7 days; invocation evidence normally 30 days after authoritative closure; unknown cases/holds retained | Same defaults; evidence up to 90 days only under approved provider/legal policy; raw content not retained by default |
| Logical journal sizing allowance | Synthetic only | ~32 KiB/conversation +~2x index/metadata overhead | Conservative 90-day evidence-capacity allowance: 100k x3 months x32 KiB x2 ~=18.3 GiB before WAL/headroom, not a blanket 90-day completed-state retention policy |
| Backup/recovery planning | Fixtures reproducible; no SLO | Proposed daily backup, seven-day PITR if selected/approved; restore drill | Same initial PITR window, proposed 30-day daily-backup retention; signed RPO/RTO governs final design |
| Billable average GCS bytes | 2 GiB | 25 GiB | 200 GiB, including retained versions/soft-deleted objects |
| GCS operations A/B | 2,000/10,000 | 20,000/100,000 | 200,000/1,000,000 |
| Cloud Run Internet egress | 5 GiB | 50 GiB | 600 GiB |
| Transfer interpretation | Test downloads | Conservative pages/assets/authorized files and API-response usage | Larger authorized media/export/asset usage, not inferred solely from 100k conversations |
| GCS Internet egress | Zero direct downloads | Zero in this case | Zero; same-region reads, authorized files sent through modeled Cloud Run traffic |
| Logs / custom metric writes | 5 GiB /20 MiB | 15 GiB /50 MiB | 40 GiB /100 MiB; bounded low-cardinality attributes |
| Trace spans / Prometheus samples | 100k /0 | 2 million /0 | 12 million /20 million |
| Monitoring returned read series | 100k | 500k | 2 million |
| Uptime checks | <1 million executions/project | Same | Same; no synthetic monitors assumed |
| Active secret versions / accesses | 12 /20k | 30 /40k | 150 /500k; version caching with revocation policy |
| Artifact bytes retained | 5 GiB | 10 GiB | 40 GiB, not unlimited tagged revisions |

Storage/transfer assumptions are independent of conversations because businesses
can attach different files and export different volumes. B/C transfer budgets
correspond approximately to 1.28/1.54 MiB per frontend request including file/
asset transfers, plus small API payloads. They are deliberately conservative
usage assumptions, **not a charge for reserving bandwidth**. Measure compressed
assets, cache hit rates and actual media before contracting bundled allowances.
If files use direct signed GCS downloads, move those bytes out of Cloud Run's
network/occupancy rows and apply GCS's own destination/free-tier rules; do not
double bill the same response.

No interregion database/service transfer, load balancer, Cloud NAT, VPC connector,
Redis, Pub/Sub, Cloud Build, GPU or registry scanning is enabled in the modeled
baseline. GitHub Actions builds are outside the GCP subtotal and account-plan
cost is unknown. Temporary PITR clones, disaster restores, migration jobs and
exceptional incidents incur additional short-lived compute/storage; the monthly
baseline is not a worst-case disaster bill. Backups/PITR storage quantities are
assumed **billable retained bytes**, not guarantees about compression or free
transaction logs; validate chosen edition/storage policy and recost actual bytes.

## 4. Why the ranges differ

All fields are explicit in the workbook; all commercial cases retain HA.

| Case | Main changes from expected |
|---|---|
| A-low | Local DB only; 1 GiB images, six secret versions, 1 GiB African outbound; still $0.20, not guaranteed free cloud. |
| A-high | Shared g1-small retained/running 730h, 10 GiB backups, 20 GiB images/transfer, slower tests; no contractual production use. |
| B-low | Same dedicated SQL but 10 GiB SSD/backups, min 0 core, 20 GiB transfer, fewer versions/images. Valid only if measured cold starts satisfy pilot carrier budget. |
| B-high | HA, three warm cores, 50 GiB SSD/100 GiB backups, 3x occupancy, 200 GiB outbound, 60 GiB logs and paid custom telemetry. |
| C-low | HA with 50 GiB SSD/100 GiB backups, three warm cores, 50% active overlap, 300 GiB transfer, smaller artifacts/secrets, minimal telemetry. |
| C-high | HA 4 vCPU/16 GiB, six warm cores, 3x occupancy, 250 GiB SSD/500 GiB backups, 1,500 GiB outbound, 200 GiB logs plus 100 GiB-month extra retention and 500 MiB metrics; Enhanced percentage exceeds its minimum. |

The low C case is not a shared-core shortcut. A required cross-region replica,
provider static-IP gateway or additional private operator service changes the
topology and is not disguised as contingency in these ranges.

### Top three expected drivers and optimization tradeoffs

| Scenario | Top drivers | Recommended optimization / tradeoff |
|---|---|---|
| A | Test SQL compute+SSD+backups $3.36; network $0.75; artifacts $0.45 | Prefer local PostgreSQL, approved preview TTL cleanup, small cached downloads. Avoid a permanent shared DB if fixtures suffice; never expose a developer's local DB publicly. |
| B | SQL $106.18; Cloud Run $9.69; network $7.50 | Right-size dedicated SQL after measurements, reduce unnecessary versions/transfer, keep one warm USSD core only if needed. Single zone saves money but is not covered SQL HA availability. |
| C | SQL $252.36; Enhanced Support $100; network $90 | Co-locate services, optimize media/static caching, bound retained backup/objects and negotiate usage after measurements. Dropping HA or escalation to save fixed cost requires an explicit SLO/support change, not a silent optimization. |

Cloud Run is the fourth C driver (~$50.89); no GPU inference or always-on queue
worker is needed for normal conversation turns. No-traffic enterprise cost still
has DB/storage, warm instances and support floors.

## 5. Free-tier use, limits and sensitivity

| Allowance | Expected A / B / C | Exceeded? |
|---|---|---|
| Cloud Run CPU spending credit $4.32 | Gross $0.24 /$8.28 /$35.49 | B/C exceed because warm idle CPU also has a floor. Spending credits avoid incorrectly giving each idle second an active-second allowance. |
| Cloud Run memory credit $0.90 | Gross $0.02 /$6.63 /$20.22 | B/C exceed; warm memory is billed even without requests. |
| 2 million Cloud Run requests | 50k /338k /2,985,800 | C pays for 985,800 requests (~$0.3943). |
| 1 million Tasks operations | 4,700 /135,200 /1,352,000 | C exceeds by 352k (~$0.1408); handlers still cost separately. |
| Three Scheduler jobs | 2 /2 /2 | None if allowance remains available; running targets still billed. |
| GCS 5 GB, 5k A /50k B | 2 GiB +2k/10k; 25 GiB +20k/100k; 200 GiB +200k/1m | B/C exceed storage/operations; use decimal 5 GB (~4.6566 GiB) conservatively. |
| Logs 50 GiB/project | 5 /15 /40 GiB | Expected none; B/C high cases exceed. |
| Custom metrics 150 MiB/account | 20 /50 /100 MiB | None expected; high cases exceed. Managed Prometheus sample charges are separate. |
| Trace 2.5 million spans | 0.1m /2m /12m | C pays 9.5m spans (~$1.90). |
| Six secret versions /10k accesses | 12/20k; 30/40k; 150/500k | All exceed at least one dimension. |
| Artifact Registry 0.5 GiB | 5 /10 /40 GiB | All exceed. |
| Cloud SQL standing free tier | None assumed | All retained cloud databases cost money. |

Credits in each case assume no unrelated consumption at the applicable account/
project scope. The calculator can set **all** modeled credits to zero to show
this sensitivity; separate A/B/C projects do not each obtain fresh account
credits. New-customer trials and CUDs are not used.

Optional **classic Firebase Hosting**, after approved static conversion: an
assumed 2 GB artifact is within the shared 10 GB allowance. At uniform 50 GB
monthly transfer over 30 days, daily free transfer totals 10.8 GB and excess
cost is `(50 -10.8) x$0.15 =$5.88`. At 600 GB uniform transfer the same arithmetic
is $88.38. Actual charge is `sum(max(0, daily_GB -0.36)) x0.15`; a burstier month
costs more. Those figures use decimal GB, not the Cloud Run GiB inputs, and are
**alternative frontend traffic costs**, not an additional charge on the same
bytes. Private media/core API traffic and auth/proxy work remain elsewhere.
Conversion may save compute/cache transfer, but is not automatically a large
bill reduction and requires engineering/security approval.

## 6. PostgreSQL hosting TCO comparison

Verified E2 prices are shared CPU exposure, not two guaranteed dedicated cores.
The examples below are reference alternatives, not approved production tiers.
Assume 730 hours, 20 GiB balanced disk for the VM, 20 GiB retained backup, no
public VM IPv4/NAT charge, same-region app traffic and a priced labor assumption
of **$50/hour**. That rate and hours are assumptions, not a hiring quote.

| Option | Reference infrastructure/month | Estimated operator effort/month | Reliability and decision |
|---|---|---|---|
| Local PostgreSQL | No incremental GCP database charge; device/time costs separate | Existing developer effort | Best for A; not a remotely reachable shared production DB. |
| Self-managed PostgreSQL on e2-medium | ~$24.46 VM +$2 balanced disk +~$0.40 GCS backup +operations, before connectivity extras | 4-8h => $200-$400 assumed, plus incidents/initial setup | ~$227-$427+ TCO; backups/PITR, patches, failover, monitoring and security ours. No managed SQL HA. Can be sensible only with genuine spare operator capacity/noncritical tolerance. |
| Cloud SQL f1-micro test | $7.67 compute +$1.70 10 GiB SSD +$0.40 backups ~= $9.77 | 0.5-1h => $25-$50 assumed | Cheap noncritical tests, not production SLA. Test connection/memory limits and cleanup. |
| Cloud SQL g1-small test | $25.55 +$1.70 SSD +$0.80 backup ~= $28.05 | Same illustrative effort | Shared-core/non-HA exclusions remain; not an enterprise tier despite managed operations. |
| Dedicated SQL 2 vCPU/8 GiB, single zone | $101.18 +$3.40 SSD +$1.60 backup ~= $106.18 | 0.5-2h => $25-$100 assumed | Real pilot compromise if no contractual HA; no covered single-zone SQL availability guarantee. |
| Same dedicated SQL, HA commercial | $202.36 +$34 100 GiB HA SSD +$16 backup ~= $252.36 | 1-3h => $50-$150 assumed, own rota/incident effort additional | Recommended when approved commercial reliability needs HA. SLA terms/credits are not application guarantees. |

Retention defaults/bounds follow [the compliance policy proposal](compliance-review-checklist.md);
storage sizing and retained billable backup bytes are cost allowances, not
permission to retain every payload for 90 days. The SSD/backup quantities and
calculated scenario totals are unchanged by this clarification.

The self-managed backup estimate is gross regional Standard object storage;
do not apply another full free allowance if the application already used it.
An external IP, NAT, extra backup VM, regional replica, downtime or a dedicated
operator makes the VM more expensive. Managed SQL does not eliminate query,
schema, retention, restore and application-recovery operations. Compare equal
reliability, not a free single-zone VM against HA SQL.

## 7. Cloud Tasks versus PostgreSQL and Redis-compatible workers

| Option | Fixed / operation costs at reference prices | Reliability/recovery and scaling | TCO recommendation |
|---|---|---|---|
| Cloud Tasks + request-billed Cloud Run | No queue/idle-worker floor; B operations $0, C ~$0.14 plus handler/sweeper compute already counted | At-least-once push and retries; private authenticated endpoint. SQL outbox closes commit/create crash gap; journal survives queue deletion; duplicates and unknown remote effects need application handling. | Lowest initial **total** cost with durable delivery and scale-to-zero. Scheduler targets add requests; no perpetual poller. |
| PostgreSQL queue + always-on Cloud Run worker | 1 vCPU/0.5 GiB instance-billed worker: gross ~$49.93/month, ~$44.71 with that class's unused credits; DB capacity/connections extra | Atomic SQL enqueue; existing/PgQueuer consumer uses leases or `SKIP LOCKED`. `LISTEN/NOTIFY` needs a running consumer; restart/recovery/tenant fairness remain ours. | Useful if already paying for an always-on VM/worker, but not inherently free because SQL exists. Do not stack full request and instance-class credits casually. |
| PostgreSQL scheduled drain / Cloud Run Job | Low fixed queue fee; job each minute has 1-minute minimum runtime billing, unlike a short HTTP sweeper | Can scale down between bounded drains; adds wake latency/overlap/capacity controls. HTTP bounded reconciler is often cheaper for tiny scans. | Accept for looser delivery latency after proof; do not make USSD blocking execution wait for the drain. |
| Celery + self-managed Valkey | Illustrative extra e2-small broker ~$12.23 +disk/backup, and always-on worker ~$49.93 gross plus operations; HA broker/monitoring more | Separate broker persistence/HA, consumer CPU, retries, serializer safety and durable reconciliation. Can scale consumers but broker remains fixed. | No justified savings here. Redis-compatible is not a license or reliability guarantee; defer. |

Always-on worker calculation: `730 x3600 x(1 x0.000018 +0.5 x0.000002)
=$49.932`; instance-class credit value is $4.32 CPU +$0.90 RAM when available.
A scheduler job every minute that runs for one billable minute approximately
recreates that floor. A short authenticated HTTP sweeper uses request duration
instead. High sustained work can reverse this choice; use observed billable
instance time, DB load and support labor before changing architecture.

## 8. Provider and AI costs: explicitly outside GCP totals

| Cost | Usage known from assumption | Missing rate inputs / treatment |
|---|---|---|
| USSD telecom | B 4,000 /C 40,000 conversations; 32,000/320,000 turns | Carrier/aggregator model, shortcode rental/setup, session/turn billing, currency/tax and contract. **Unknown**, no live rate/account access. |
| WhatsApp | B 4,000 /C 40,000 conversations; 32,000/320,000 inbound and semantic outbound messages | Recipients/markets, service-window eligibility, template category, delivered messages, current rate card and BSP fees. **Unknown**; conversations alone cannot determine the invoice. |
| Business APIs | Two queued jobs/conversation plus configured bounded inline actions | Provider usage/callback/SLA contracts; **unknown** tariff. Retry/idempotency can affect billing. |
| Identity/MFA/SMS | Tenant principals/members by approved assurance flow | Selected IdP MAU/enterprise federation, country SMS and verification charges; **unknown**. |
| Optional AI authoring | Baseline zero calls. Example alternative: 500 reviewed proposals x4k input/1k output =2m input/0.5m output tokens | Model/rates not selected/verified; charge `2m xinput_rate +0.5m xoutput_rate`, plus retries/cache policy and request occupancy. **Unknown until selection**. |
| CI and operations | Existing GitHub Actions; staffed on-call/legal/security | Account plan, runner minutes/artifacts, labor, audit/penetration testing and contracts; **unknown**, not presumed included in OSS licenses or GCP support. |

Total cash forecast is **GCP + verified selected provider charges + staffing/
support/tax obligations**. Unknown charges prevent a defensible all-in total;
they must be resolved before setting commercial bundled usage/overages.

## 9. Reproducible offline calculator

Run from the repository root with its existing Python, or paste this standalone
calculation into an approved local analysis environment. It reads only the
planning workbook and prints costs; it does not contact GCP, modify files,
install dependencies or provision resources.

```python
import json
from pathlib import Path

model = json.loads(Path("docs/readiness/gcp-cost-workbook.json").read_text())


def calculate(case, use_free=True):
    rates = model["rates"]
    free = model["free"] if use_free else {key: 0 for key in model["free"]}
    work = model["workloads"][case["workload"]]
    seconds = model["hours_per_month"] * 3600
    active = {
        role: value * case["active_seconds_multiplier"]
        for role, value in work["serial_active_seconds"].items()
    }
    startup = case["startup_cpu_seconds"]
    warm = case["warm_core_instances"] * seconds
    cpu = (
        max(0, warm - active["core"]) * rates["run_idle_cpu_second"]
        + (sum(active.values()) + startup) * rates["run_active_cpu_second"]
    )
    memory = (
        max(warm, active["core"])
        + 0.5 * (active["worker"] + active["frontend"] + startup)
    ) * rates["run_gib_second"]
    requests = sum(work["requests"].values())
    parts = {
        "compute": max(0, cpu - free["run_cpu_usd"])
        + max(0, memory - free["run_memory_usd"])
        + max(0, requests - free["run_requests"])
        / 1_000_000 * rates["run_million_requests"]
    }
    sql = case["sql"]
    factor = 2 if sql["ha"] else 1
    if sql["kind"] == "dedicated":
        database = (
            sql["cpu"] * rates["sql_cpu_hour"]
            + sql["memory_gib"] * rates["sql_gib_hour"]
        ) * sql["hours"] * factor
    elif sql["kind"] == "none":
        database = 0
    else:
        key = "sql_f1_micro_hour" if sql["kind"] == "f1-micro" else "sql_g1_small_hour"
        database = sql["hours"] * rates[key]
    parts["db_compute"] = database
    parts["db_storage"] = sql["ssd_gib"] * rates["sql_ssd_gib_month"] * factor
    parts["backups"] = sql["backup_gib"] * rates["sql_backup_gib_month"]
    parts["storage"] = (
        max(0, case["storage_gib"] - free["gcs_storage_bytes"] / 2**30)
        * rates["gcs_standard_gib_month"]
        + max(0, case["class_a"] - free["gcs_class_a"])
        / 1000 * rates["gcs_class_a_1000"]
        + max(0, case["class_b"] - free["gcs_class_b"])
        / 1000 * rates["gcs_class_b_1000"]
    )
    operations = (
        work["tasks_created"] + work["task_delivery_attempts"]
        + work["task_control_operations"]
    )
    parts["queues"] = (
        max(0, operations - free["tasks_operations"])
        / 1_000_000 * rates["tasks_million_operations"]
    )
    parts["scheduler"] = (
        max(0, work["scheduler_jobs"] - free["scheduler_jobs"])
        * rates["scheduler_job_month"]
    )
    egress = case["internet_gib"]
    parts["network"] = (
        min(egress, 1024) * rates["internet_africa_first_1024_gib"]
        + max(0, egress - 1024) * rates["internet_africa_next_9216_gib"]
    )
    parts["logging"] = (
        max(0, case["logs_gib"] - free["logs_gib"]) * rates["logs_gib"]
        + case["extended_logs_gib_month"] * rates["logs_extended_gib_month"]
    )
    parts["monitoring"] = (
        max(0, case["metrics_mib"] - free["custom_metrics_mib"])
        * rates["custom_metrics_mib"]
        + case["prometheus_samples"] / 1_000_000
        * rates["prometheus_million_samples"]
        + max(0, case["trace_spans"] - free["trace_spans"]) / 1_000_000
        * rates["trace_million_spans"]
        + max(0, case["monitoring_read_series"] - free["monitoring_read_series"])
        / 1_000_000 * rates["monitoring_million_read_series"]
    )
    parts["secrets"] = (
        max(0, case["secret_versions"] - free["secret_versions"])
        * rates["secret_version_month"]
        + max(0, case["secret_accesses"] - free["secret_accesses"])
        / 10_000 * rates["secret_10000_accesses"]
    )
    parts["artifacts"] = (
        max(0, case["artifact_gib"] - free["artifact_gib"])
        * rates["artifact_gib_month"]
    )
    subtotal = sum(parts.values())
    parts["support"] = (
        max(rates["enhanced_support_minimum"],
            subtotal * rates["enhanced_support_first_10000_fraction"])
        if work["support_plan"] == "enhanced" else 0
    )
    return parts


for case in model["cases"]:
    parts = calculate(case)
    print(case["name"], f"${sum(parts.values()):.2f}",
          "no modeled free credits:",
          f"${sum(calculate(case, use_free=False).values()):.2f}")
```

The calculator's network tiers cover the modeled maximum (<10,240 GiB), custom
metric usage stays within the first paid tier, and support stays below $10k
resource charges. Extend the verified rate brackets before scaling beyond those
ranges; never reuse the formulas as unlimited production billing logic.
