# WK10: Telemetry, Observability Pipelines & Actionable Alerting

A Node.js/Express service instrumented with **structured JSON logs** (pino), **Prometheus RED metrics** (prom-client) and **symptom-based alerts**, running alongside Prometheus and Grafana in Docker Compose.

---

## 1. Technologies

| Layer                      | Technology                                          | Purpose                                                                              |
| -------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Web service                | Node.js 22, Express 4                               | Demo API (`/api/fast`, `/api/slow`, `/api/error`, `/api/users/:id`)                  |
| Structured logging         | pino 9                                              | JSON logs with timestamp, level, route, status code, correlation ID and stack traces |
| Metrics instrumentation    | prom-client 15                                      | RED metrics (counter, latency histogram, in-flight gauge) on `/metrics`              |
| Metrics storage & alerting | Prometheus 2.55                                     | Scrapes `/metrics` every 5s and evaluates `alerts.yml`                               |
| Dashboards                 | Grafana 11.3                                        | Auto-provisioned "Web App - RED Metrics" dashboard                                   |
| Containers                 | Docker, Docker Compose                              | Runs the app, Prometheus and Grafana together                                        |
| Load testing               | Node.js script (`scripts/load.js`), no dependencies | Synthetic traffic and error injection                                                |

---

## 2. How to Run

**Prerequisites:** Docker Desktop (or Docker Engine + Compose v2) and Node.js 18+ (only for the load script).

```bash
# 0. Get the code (from the AD371_APP_ARCH repo)
git clone https://github.com/makayo/AD371_APP_ARCH.git
cd AD371_APP_ARCH/WK10/telemetry-alerting

# 1. Start the app, Prometheus and Grafana
docker compose up -d --build

# 2. Check everything is running
docker compose ps
```

| What                    | URL                                                                            |
| ----------------------- | ------------------------------------------------------------------------------ |
| App                     | http://localhost:3000/api/fast                                                 |
| Metrics                 | http://localhost:3000/metrics                                                  |
| Prometheus targets      | http://localhost:9090/targets                                                  |
| Prometheus alerts       | http://localhost:9090/alerts                                                   |
| Grafana (admin / admin) | http://localhost:3001, then Dashboards > Observability > Web App - RED Metrics |

```bash
# 3. Watch the structured JSON logs
docker compose logs -f app

# 4. Send some normal traffic
curl -i http://localhost:3000/api/fast
curl -i http://localhost:3000/api/slow
curl -i http://localhost:3000/api/error
curl -i -H "X-Request-Id: demo-123" http://localhost:3000/api/fast   # your own correlation ID is echoed back

# 5. Trigger the HighErrorRate alert (about 50% of requests fail; PENDING within ~15s, FIRING after 1m)
node scripts/load.js --target /api/error --rps 20 --duration 150

# 6. (Optional) Trigger the HighLatencyP95 alert (FIRING after ~2-3 min)
node scripts/load.js --target /api/slow --rps 10 --duration 240
```

> **Windows (Git Bash / MSYS2) users:** these shells rewrite arguments that start with `/` into Windows paths, so `/api/error` becomes `C:/Program Files/Git/api/error` and every request fails with `network_error`. Prefix the command with `MSYS_NO_PATHCONV=1`:
>
> ```bash
> MSYS_NO_PATHCONV=1 node scripts/load.js --target /api/error --rps 20 --duration 150
> ```

```bash

# 7. Stop everything
docker compose down          # add -v to also delete Prometheus/Grafana data
```

No Node on the host? Use a shell loop instead of step 5:

```bash
for i in $(seq 1 2000); do curl -s -o /dev/null http://localhost:3000/api/error & sleep 0.05; done
```

**Tip:** `docker compose logs app | grep '"level":"ERROR"'` filters only failures. Use `| jq .` to pretty-print the JSON if you have jq installed.

---

## 3. Observability Topology

```
                         ┌──────────────────────────────────────────────┐
  curl / browser /       │  web-app  (Express, :3000)                    │
  scripts/load.js  ────▶ │                                               │
                         │  correlation-ID middleware                    │
                         │    ├─▶ pino ──▶ JSON logs on stdout ─────────┼──▶ docker compose logs
                         │    └─▶ prom-client metrics                    │     (log aggregator: Docker
                         │          http_requests_total                  │      logging driver; could ship
                         │          http_request_duration_seconds        │      to Loki/ELK in production)
                         │          http_requests_in_flight              │
                         │                                               │
                         │  GET /metrics  (metrics exposer)              │
                         └───────────────────┬──────────────────────────┘
                                             │ scrape every 5s
                                             ▼
                         ┌──────────────────────────────────────────────┐
                         │  Prometheus (:9090)                           │
                         │    time-series DB + rule engine (alerts.yml)  │
                         │    HighErrorRate / HighLatencyP95 /           │
                         │    MetricsScrapeFailing                       │
                         │    INACTIVE ─▶ PENDING ─▶ FIRING              │
                         └───────────────────┬──────────────────────────┘
                                             │ PromQL queries
                                             ▼
                         ┌──────────────────────────────────────────────┐
                         │  Grafana (:3001)  "Web App - RED Metrics"     │
                         └──────────────────────────────────────────────┘
```

| Component                                         | File(s)                     |
| ------------------------------------------------- | --------------------------- |
| Web app, logger, metrics middleware               | `app/src/server.js`         |
| Prometheus scrape config                          | `prometheus/prometheus.yml` |
| Alert rules                                       | `prometheus/alerts.yml`     |
| Grafana datasource + dashboard (auto-provisioned) | `grafana/`                  |
| Synthetic load generator                          | `scripts/load.js`           |
| Stack definition                                  | `docker-compose.yml`        |

### Endpoints

| Endpoint             | Behaviour                                                      |
| -------------------- | -------------------------------------------------------------- |
| `GET /api/fast`      | 200 OK immediately                                             |
| `GET /api/slow`      | 200 OK after 800–1000 ms                                       |
| `GET /api/error`     | Returns 500 on about 50% of calls (`ERROR_PROBABILITY`)        |
| `GET /api/users/:id` | Parameterized route, used to show low-cardinality route labels |
| `GET /health`        | Liveness check                                                 |
| `GET /metrics`       | Prometheus exposition format                                   |

---

## 4. Telemetry Design

### Structured logs

Every request produces **one** JSON line (except `/health` and `/metrics`, which are excluded; see the AI audit below):

```json
{
  "level": "ERROR",
  "timestamp": "2026-12-01T18:04:11.532Z",
  "service": "web-app",
  "correlationId": "5f2c1c8e-6a0b-4c57-9d0e-2f7e1b0f9a31",
  "method": "GET",
  "path": "/api/error",
  "route": "/api/error",
  "status_code": 500,
  "duration_ms": 1.84,
  "user_agent": "curl/8.7.1",
  "err": {
    "type": "Error",
    "message": "Simulated failure: downstream inventory service returned an invalid response",
    "stack": "Error: Simulated failure: ...\n    at /usr/src/app/src/server.js:..."
  },
  "msg": "request failed: Simulated failure: downstream inventory service returned an invalid response"
}
```

- `level` is a standard name (`INFO`, `WARN`, `ERROR`) chosen from the status code: 5xx is ERROR, 4xx is WARN.
- `correlationId` is taken from an incoming `X-Request-Id` header if it is valid, otherwise generated with `crypto.randomUUID()`. It is returned in the `X-Request-Id` response header and in JSON response bodies, so a user's error report can be matched to a log line.
- Errors carry `err.type`, `err.message` and the full `err.stack`.
- Only `path` is logged, not the query string, which can contain personal data.

### Metrics (RED method)

| Signal       | Metric                                    | Type                         | Labels                           |
| ------------ | ----------------------------------------- | ---------------------------- | -------------------------------- |
| **R**ate     | `http_requests_total`                     | Counter                      | `method`, `route`, `status_code` |
| **E**rrors   | `http_requests_total{status_code=~"5.."}` | (same counter)               |                                  |
| **D**uration | `http_request_duration_seconds`           | Histogram, buckets 5ms to 5s | `method`, `route`, `status_code` |
| Saturation   | `http_requests_in_flight`                 | Gauge                        | none                             |

**Cardinality rules:**

- `route` is the Express route **template** (`/api/users/:id`), never the raw URL (`/api/users/12345`). Unknown paths collapse into `route="unmatched"`.
- `method` is limited to known HTTP verbs, otherwise `OTHER`.
- Correlation IDs, user IDs, emails and timestamps go in **logs only**, never in metric labels.
- `/metrics` and `/health` are not counted, so Prometheus scrapes and Docker health checks don't inflate the request rate or dilute the error ratio.

Useful PromQL:

```promql
sum by (route) (rate(http_requests_total[1m]))                                    # rate
sum(rate(http_requests_total{status_code=~"5.."}[1m])) / sum(rate(http_requests_total[1m]))   # error ratio
histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket[1m])))          # p95
```

### Alerts (`prometheus/alerts.yml`)

| Alert                  | Fires when                                                          | `for` | Why it's actionable                                         |
| ---------------------- | ------------------------------------------------------------------- | ----- | ----------------------------------------------------------- |
| `HighErrorRate`        | 5xx is over 5% of traffic over 1m **and** traffic is over 0.2 req/s | 1m    | Users are getting failed requests                           |
| `HighLatencyP95`       | p95 latency is over 500ms over 2m **and** traffic is over 0.2 req/s | 2m    | Users are waiting noticeably longer                         |
| `MetricsScrapeFailing` | `up == 0`                                                           | 1m    | Prometheus can't see the app, so the other alerts are blind |

There is deliberately **no CPU or memory alert.** High CPU that doesn't hurt users isn't worth waking someone up for. If it does hurt users, the latency alert catches it.

---

## 5. Runbooks

### HighErrorRate

1. Open Grafana's "Requests by status code" panel to see which `route` is producing 5xx errors.
2. Find example failures: `docker compose logs app | grep '"level":"ERROR"'`
3. Read `err.stack` in those lines to find the failing code path. Use `correlationId` to follow one request.
4. If a recent deploy caused it, roll back. If a dependency caused it, check that dependency's health.

### HighLatencyP95

1. Check the latency panel: is it p95 only (a few slow requests) or p50 as well (everything is slow)?
2. Check `sum by (route) (rate(http_request_duration_seconds_sum[5m])) / sum by (route) (rate(http_request_duration_seconds_count[5m]))` to find the slow route.
3. Check the in-flight gauge. If it's climbing, the service is saturated, so scale out or shed load.

### MetricsScrapeFailing

1. `docker compose ps`: is the `web-app` container running and healthy?
2. `docker compose logs --tail=100 app`: look for a `FATAL` line or crash loop.
3. `curl http://localhost:3000/metrics` from the host to rule out a networking problem.

---

## 6. AI Disclosure & Prompt Appendix

**AI tool used:** Claude (Anthropic), via claude.ai.

Claude generated the initial scaffolding for every file in this folder: app code, logger and metrics middleware, Dockerfile, Prometheus config and alert rules, Grafana provisioning and dashboard, load script, and this README. I ran, tested, debugged and verified it on my own machine (Windows, MSYS2 UCRT64 shell, Docker Desktop).

### Prompts submitted (in order)

```text
Prompt 1: [Pasted the full Canvas assignment page for "Assignment: Telemetry,
          Observability Pipelines, and Actionable Alerting" with no extra text]

Prompt 2: "rename to week10"

Prompt 3: [Attached my AD371_APP_ARCH root README.md, .gitignore and folder list]
          "name cnvention:"
          -> project restructured to WK10/telemetry-alerting to match WK8/WK9

Prompts 4+: Pasted terminal output and Prometheus screenshots while testing
          (docker compose build output, curl responses, logs, load-script
          output, /alerts page) and asked for help with each next step.
```

### What the AI got right vs. what I had to fix

| Audit check                              | What the AI draft did                                                                                                                         | Problem?                                                                                                                                                                                                                                            | Fix / verification                                                                                                                                                                            |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Structured JSON vs. raw text logs        | Used pino with ISO `timestamp`, uppercase `level`, `correlationId`, `route`, `status_code`, `duration_ms`; errors serialized with `err.stack` | No                                                                                                                                                                                                                                                  | Verified in `docker compose logs app`: every line was valid JSON, and the 500 produced one `ERROR` line with the full stack trace                                                             |
| High-cardinality metric labels           | Labels limited to `method`, `route` (Express route template, e.g. `/api/users/:id`), `status_code`; unknown paths collapse into `unmatched`   | No                                                                                                                                                                                                                                                  | Verified in `/metrics`: only bounded label values such as `route="/api/error"`; no IDs or raw URLs                                                                                            |
| Histogram vs. average for latency        | `http_request_duration_seconds` Histogram with explicit buckets from 5ms to 5s                                                                | No                                                                                                                                                                                                                                                  | See `httpRequestDuration` in `server.js`                                                                                                                                                      |
| Symptom-based vs. noise-based alerts     | Error-rate and p95-latency alerts with a minimum-traffic guard and `for` durations; no CPU alert                                              | No                                                                                                                                                                                                                                                  | Verified live: `HighErrorRate` went Inactive → Pending → Firing → Inactive                                                                                                                    |
| **Health checks polluting telemetry**    | The Dockerfile `HEALTHCHECK` hits `/health` every 15s, and the middleware logged and counted every check                                      | **Yes.** In my first test, 4 of the last 5 log lines were health checks, and `/metrics` showed `route="/health"` with more requests than real traffic. That buries real requests in the logs, inflates the request rate and dilutes the error ratio | Excluded `/health` from logging and metrics in `server.js` (`if (req.path === '/metrics' \|\| req.path === '/health') return next();`). Re-tested: health checks no longer appear in the logs |
| **Load script broken on Windows shells** | `scripts/load.js --target /api/error`                                                                                                         | **Yes.** MSYS2/Git Bash rewrote `/api/error` to `C:/Program Files/Git/api/error`, so all requests failed with `network_error` and no alert could fire                                                                                               | Ran with `MSYS_NO_PATHCONV=1` and documented it in the Run Guide                                                                                                                              |
| **Deprecated dependency**                | Chose `prom-client@15.1.3`                                                                                                                    | **Partly.** `npm install` warned that `prom-client` has been replaced by `@prometheus-io/client`                                                                                                                                                    | Works correctly for this assignment, so left as is. A production service should migrate                                                                                                       |

**Takeaway:** the AI avoided the classic telemetry anti-patterns the assignment warns about (unstructured logs, high-cardinality labels, averages, CPU alerts). The real flaws only showed up when I ran it: health-check noise in the telemetry, a shell portability bug, and an outdated dependency. Running and inspecting the output was necessary to find them.

### How the final code meets the audit checklist

| Check                                                                             | Where it's handled                                               |
| --------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| All logs are valid JSON key/value objects; no string concatenation                | `server.js`: pino logger and the request middleware              |
| Route labels use templates; no IDs, emails or raw URLs                            | `routeLabel()` and `methodLabel()` in `server.js`                |
| Latency uses a Histogram with explicit buckets                                    | `httpRequestDuration` in `server.js`                             |
| Alerts are based on user-facing symptoms, with traffic guards and `for` durations | `prometheus/alerts.yml`                                          |
| Health checks and scrapes don't pollute telemetry                                 | Request middleware in `server.js` skips `/health` and `/metrics` |

---

## 7. QA Test Summary

Tested on 2026-12-01 (times in UTC).

**1. Structured logging & context**

- [x] `/api/fast` produces an `INFO` JSON line with `timestamp`, `level`, `route`, `status_code`, `correlationId`
- [ ] `/api/slow` produces an `INFO` JSON line (not yet tested)
- [x] `/api/error` produces an `ERROR` JSON line with `err.stack`
- [ ] A custom `X-Request-Id` header is echoed in the response and appears in the log (not yet tested)
- Observed: `GET /api/fast` returned 200 with `X-Request-Id: c6e8f851-…`, and the same `correlationId` appeared in the log line. `GET /api/error` returned 500 with `correlationId 8ec2ad63-…` and an `ERROR` line with `err.type`, `err.message` and the full `err.stack` (pointing to `server.js:165`).

**2. Metrics exposure & scrape health**

- [x] `/metrics` shows `# HELP` / `# TYPE` lines and the `http_requests_total` counter
- [ ] Histogram `_bucket` / `_sum` / `_count` series checked (not yet tested)
- [ ] `/api/users/1` and `/api/users/999` both increment the single `route="/api/users/:id"` series (not yet tested)
- [ ] Prometheus `/targets` shows `web-app` as **UP** (not yet checked on the page; scraping is working, since alert data arrived)
- Observed: `http_requests_total{method="GET",route="/api/error",status_code="500",service="web-app"} 1`. All label values were bounded. Prometheus logged "Completed loading of configuration file" and "Starting rule manager" with no errors.

**3. Alert trigger & synthetic incident**

- [x] `HighErrorRate` is INACTIVE before load
- [x] Moves to **PENDING** after `scripts/load.js --target /api/error` starts
- [x] Moves to **FIRING** after the 1m `for` window
- [x] Returns to INACTIVE after load stops
- Observed: Load run of 2,406 requests at 20 req/s to `/api/error`; 1,173 returned 500 (~49%). `HighErrorRate` went PENDING at 18:43:05 (error ratio 0.48), then FIRING one minute later (0.50). It returned to INACTIVE within about 2 minutes after the load stopped. An earlier run also reached FIRING (active since 18:40:25, ratio 0.52).

**4. Browser console & dashboard health**

- [ ] DevTools Network tab shows 200 for `/api/fast` and 500 for failing `/api/error` calls (not yet tested)
- [ ] Grafana panels show the error-rate and latency spikes with no "No data" or query errors (not yet tested)
- Observed:
