# Strata — Strangler Fig Modernization

AD371 Application Architecture | Week 10 assignment

A simulated retail monolith progressively extracts its orders read domain. Users and orders share a stable gateway origin. This is a local, read-only prototype, not a production migration.

## Dashboard

<p align="center">
  <img src="docs/images/strata-dashboard.png" alt="Strata light blue dashboard showing successful legacy and modern API responses" width="540">
</p>

The dashboard displays routing targets, HTTP status codes, service identifiers, browser-measured latency and JSON payloads. Amber identifies legacy routing, green identifies modern routing, blue indicates request processing, and red indicates failures.

## Architecture

```mermaid
flowchart LR
    UI[Browser] --> G[Gateway :8080]
    G -->|/api/users| L[Legacy monolith]
    G -->|/api/orders default| M[Modern microservice]
    G -. rollback .-> L
    L --> LD[Legacy snapshot]
    M --> MD[Independent orders snapshot]
```

## Migration roadmap

| Phase | Work | Exit criteria |
|---|---|---|
| Assessment | Inventory dependencies, schemas, sessions, baseline p95 and error rates | Contracts and data ownership agreed |
| Strangler proxy | Route all existing paths through one gateway | Contract parity and stable origin |
| Component extraction | Backfill orders into separate database; replicate updates using CDC; validate counts, checksums and lag | Reconciled data and acceptable lag |
| Cutover | Shadow reads, canary traffic, then switch read ownership; retain legacy fallback | Error rate and p95 within agreed SLOs |
| Decommission | Transfer write ownership after draining in-flight changes, reconcile, observe, remove legacy orders only after rollback window | No remaining dependencies and approved recovery plan |

For production, keep one authoritative writer during migration. Use transaction-log CDC with idempotent consumers, checkpointing, reconciliation and lag monitoring. Avoid uncoordinated dual writes. Once writes move, rollback needs reverse replication or a controlled recovery plan; never route writes back blindly. Use a common identity provider and compatible session claims, rather than permanently sharing session tables. The prototype uses matching immutable snapshots and no authentication or writes; CDC and session migration are plans, not implemented features.

## Tool evaluation

- [Docker Compose networking](https://docs.docker.com/compose/how-tos/networking/): packages independent processes and supplies service-name discovery. Only the gateway port is published. Docker does not extract business logic or migrate application data automatically.
- [AWS DMS ongoing replication](https://docs.aws.amazon.com/dms/latest/userguide/CHAP_Task.CDC.html): supports full-load/CDC migration for supported database engines and configurations. Validate source permissions, target schema compatibility, replication lag and consistency. DMS does not perform domain decomposition or guarantee zero downtime. See [DMS best practices](https://docs.aws.amazon.com/dms/latest/userguide/CHAP_BestPractices.html).

## Run locally

### Prerequisites

- Docker Desktop running with Docker Compose
- Python 3 (for integration tests; no third-party libraries required)
- Git (for repository management)

From the `AD371_APP_ARCH` repository root:

```bash
cd WK11/strangler-modernization
docker compose up --build -d
docker compose ps
```

Open [Strata](http://127.0.0.1:8080/). Only the loopback gateway port is published; backend containers use internal DNS. If port 8080 is occupied, change the host-side port in `compose.yaml` and use that port throughout.

## How to use the application

| Control | Purpose |
|---|---|
| Probe both routes | Request both API endpoints concurrently |
| Route orders to legacy | Route orders back to the legacy monolith (amber when selected) |
| Cut over to modern | Route orders to the modern microservice (green when selected) |
| Probe users | Request `/api/users` |
| Probe orders | Request `/api/orders` through its current routing target |

1. Click **Probe both routes**. Both endpoints should return HTTP 200 when all services are running.
2. Click **Route orders to legacy**. Confirm that orders return HTTP 200 with source `legacy` and schema version 1.
3. Click **Cut over to modern**. Confirm that orders return HTTP 200 with source `modern` and schema version 2.
4. Observe the selected button, routing topology, response latency and JSON payload.

The public orders URL and core payload remain unchanged. The switch applies to subsequent requests without restarting the gateway. Manual rollback is supported for this read-only snapshot demo; no automatic fallback masks failures.

### Verify gateway routing in the terminal

```bash
curl -i http://127.0.0.1:8080/api/users
curl -i http://127.0.0.1:8080/api/orders
```

With orders routed to modern, expect HTTP 200 and `X-Served-By: legacy` / `modern`, respectively.

## Fault isolation and recovery

Ensure orders target modern, then stop the legacy container:

```bash
docker compose stop legacy
docker compose ps -a
curl -i http://127.0.0.1:8080/api/users
curl -i http://127.0.0.1:8080/api/orders
```

Click **Probe both routes** in the dashboard. Users should return HTTP 502 and orders should still return HTTP 200.

Restore the legacy container:

```bash
docker compose start legacy
curl -i http://127.0.0.1:8080/api/users
curl -i http://127.0.0.1:8080/api/orders
```

Retry if startup is still in progress. The gateway bounds upstream socket operations to two seconds; DNS resolution is environment-dependent.

### Verified Docker results — December 11, 2026 (Pacific time)

| Endpoint | Normal | Legacy stopped | Legacy restored |
|---|---|---|---|
| `/api/users` | 200 | 502 | 200 |
| `/api/orders` | 200 | 200 | 200 |

The modern orders service remained operational during the observed legacy shutdown, and the users service recovered after restart.

## Automated integration tests

From the `strangler-modernization` directory:

```bash
python -m unittest test_integration -v
```

Tests launch independent local processes using ephemeral ports and do not require Docker.

Latest recorded run after the UI update (December 11, 2026, Pacific time):

```text
Ran 6 tests in 16.845s

OK
```

**6/6 integration tests passed.**

| Test | Result |
|---|---|
| Transparent routing | PASS |
| Cutover and rollback preserve API contract | PASS |
| Legacy failure isolation | PASS |
| Modern failure and manual rollback | PASS |
| Invalid routes | PASS |
| Dashboard HTTP availability | PASS |

See [earlier test results](docs/test-results.txt) for the original integration run.

## QA checklist

| Check | Result |
|---|---|
| Docker Compose build and startup | PASS |
| Legacy and modern routing through gateway | PASS |
| Cutover and rollback | PASS (automated integration test) |
| Legacy shutdown, graceful 502 and modern 200 | PASS (Docker and integration test) |
| Legacy recovery | PASS (Docker) |
| Modern failure and manual rollback | PASS (integration test) |
| Invalid route and target | PASS (integration test) |
| Dashboard HTTP availability | PASS |
| Light blue dashboard and response cards | PASS (browser screenshot) |
| Initial dashboard and probe both routes | PASS (browser screenshots) |
| Browser rollback to legacy and amber selected state | PASS (browser screenshot) |
| Browser modern routing after rollback | PASS (modern target and schema version 2 shown in fault isolation screenshot) |
| Mobile viewport (393×852) | PASS (visible topology and controls stack vertically; full-page scrolling not verified) |
| Desktop 1920×1080 | Pending exact viewport verification |
| Browser fault isolation | PASS (users 502; orders 200) |
| DevTools Network: single origin and status codes | Pending |
| DevTools Console: runtime health | Pending |

For browser QA, open DevTools (F12), inspect the Network tab while probing both routes, check the Console for runtime errors, and use device emulation (Ctrl+Shift+M) to verify the mobile layout. Intentional HTTP 502 responses during the failure test are expected and are not unhandled JavaScript exceptions.

Sequential successful cutovers demonstrate prototype routing behavior, not production zero-downtime under concurrent load. No performance SLA has been benchmarked.

## Browser QA evidence — December 11, 2026 (Pacific time)

### 1. Initial dashboard

The gateway reports the modern orders routing target. Both response cards show **Not tested**, before any probes are issued.

<p align="center">
  <img src="docs/images/strata-initial.png" alt="Initial Strata dashboard before probing" width="540">
</p>

### 2. Transparent routing — PASS

Both endpoints return HTTP 200 through the gateway. Users are served by legacy (schema version 1) and orders by modern (schema version 2). The modern routing button is green.

<p align="center">
  <img src="docs/images/strata-modern-routing.png" alt="Successful legacy users and modern orders responses" width="540">
</p>

### 3. Manual rollback — PASS

After selecting **Route orders to legacy**, both endpoints return HTTP 200 from legacy. Orders retain the `/api/orders` path and order ID 101, with schema version 1. The selected routing button is amber.

<p align="center">
  <img src="docs/images/strata-legacy-rollback.png" alt="Successful rollback to legacy orders" width="540">
</p>

### 4. Docker legacy shutdown — PASS

The terminal confirms that the legacy container was stopped.

<p align="center">
  <img src="docs/images/strata-legacy-stopped.png" alt="Docker Compose stops the legacy container" width="606">
</p>

### 5. Browser fault isolation — PASS

With the modern orders target selected, the users endpoint returns HTTP 502 with a structured gateway error while orders return HTTP 200 from the modern service (schema version 2). The observed browser latency was approximately 4,018 ms for the failed legacy request and 31.5 ms for orders. These individual measurements do not establish a performance SLA.

<p align="center">
  <img src="docs/images/strata-fault-isolation.png" alt="Legacy users return 502 while modern orders return 200" width="540">
</p>

### 6. Mobile responsive layout — verified visible section

Device emulation at 393 × 852 shows the topology and routing controls stacked vertically within the viewport. The screenshot does not show the lower response cards or establish full-page overflow behavior.

<p align="center">
  <img src="docs/images/strata-mobile.png" alt="Strata mobile viewport with stacked topology and controls" width="516">
</p>

The screenshots document browser rendering, successful routing, rollback, modern routing after rollback, fault isolation and the visible mobile layout. Full-page mobile inspection, exact desktop viewport verification and DevTools Console and Network checks remain pending.

## Rebuild and stop

After changing the application:

```bash
docker compose up --build -d
```

Refresh the browser with Ctrl+F5. To stop and remove the project containers and network:

```bash
docker compose down
```

## AI disclosure and audit

ChatGPT generated this prototype from the assignment supplied in chat. See [prompt and audit](docs/AI_PROMPT_LOG.md). Local Docker and integration QA results are documented above. The light blue theme and interactive button feedback were refined during development with ChatGPT assistance. The student must independently verify the migration audit and document any actual corrections; no student-authored migration correction is claimed here.

## Submission

Live URL: N/A — local Docker Compose topology. GitHub and video URLs must be supplied after publishing and recording. See [walkthrough](docs/VIDEO_SCRIPT.md).
