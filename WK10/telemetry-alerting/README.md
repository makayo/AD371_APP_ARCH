# WK10: Telemetry, Observability Pipelines & Actionable Alerting

A Node.js/Express service instrumented with **structured JSON logs** (pino), **Prometheus RED metrics** (prom-client) and **symptom-based alerts**, running alongside Prometheus and Grafana in Docker Compose.

---

## 1. Observability Topology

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

| Component | File(s) |
|---|---|
| Web app, logger, metrics middleware | `app/src/server.js` |
| Prometheus scrape config | `prometheus/prometheus.yml` |
| Alert rules | `prometheus/alerts.yml` |
| Grafana datasource + dashboard (auto-provisioned) | `grafana/` |
| Synthetic load generator | `scripts/load.js` |
| Stack definition | `docker-compose.yml` |

### Endpoints

| Endpoint | Behaviour |
|---|---|
| `GET /api/fast` | 200 OK immediately |
| `GET /api/slow` | 200 OK after 800–1000 ms |
| `GET /api/error` | Returns 500 on about 50% of calls (`ERROR_PROBABILITY`) |
| `GET /api/users/:id` | Parameterized route, used to show low-cardinality route labels |
| `GET /health` | Liveness check |
| `GET /metrics` | Prometheus exposition format |

---

## 2. Prerequisites & Run Guide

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

| What | URL |
|---|---|
| App | http://localhost:3000/api/fast |
| Metrics | http://localhost:3000/metrics |
| Prometheus targets | http://localhost:9090/targets |
| Prometheus alerts | http://localhost:9090/alerts |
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

# 7. Stop everything
docker compose down          # add -v to also delete Prometheus/Grafana data
```

No Node on the host? Use a shell loop instead of step 5:

```bash
for i in $(seq 1 2000); do curl -s -o /dev/null http://localhost:3000/api/error & sleep 0.05; done
```

**Tip:** `docker compose logs app | grep '"level":"ERROR"'` filters only failures. Use `| jq .` to pretty-print the JSON if you have jq installed.

---

## 3. Telemetry Design

### Structured logs

Every request produces **one** JSON line:

```json
{"level":"ERROR","timestamp":"2026-12-01T18:04:11.532Z","service":"web-app","correlationId":"5f2c1c8e-6a0b-4c57-9d0e-2f7e1b0f9a31","method":"GET","path":"/api/error","route":"/api/error","status_code":500,"duration_ms":1.84,"user_agent":"curl/8.7.1","err":{"type":"Error","message":"Simulated failure: downstream inventory service returned an invalid response","stack":"Error: Simulated failure: ...\n    at /usr/src/app/src/server.js:..."},"msg":"request failed: Simulated failure: downstream inventory service returned an invalid response"}
```

- `level` is a standard name (`INFO`, `WARN`, `ERROR`) chosen from the status code: 5xx is ERROR, 4xx is WARN.
- `correlationId` is taken from an incoming `X-Request-Id` header if it is valid, otherwise generated with `crypto.randomUUID()`. It is returned in the `X-Request-Id` response header and in JSON response bodies, so a user's error report can be matched to a log line.
- Errors carry `err.type`, `err.message` and the full `err.stack`.
- Only `path` is logged, not the query string, which can contain personal data.

### Metrics (RED method)

| Signal | Metric | Type | Labels |
|---|---|---|---|
| **R**ate | `http_requests_total` | Counter | `method`, `route`, `status_code` |
| **E**rrors | `http_requests_total{status_code=~"5.."}` | (same counter) | |
| **D**uration | `http_request_duration_seconds` | Histogram, buckets 5ms to 5s | `method`, `route`, `status_code` |
| Saturation | `http_requests_in_flight` | Gauge | none |

**Cardinality rules:**
- `route` is the Express route **template** (`/api/users/:id`), never the raw URL (`/api/users/12345`). Unknown paths collapse into `route="unmatched"`.
- `method` is limited to known HTTP verbs, otherwise `OTHER`.
- Correlation IDs, user IDs, emails and timestamps go in **logs only**, never in metric labels.
- `/metrics` itself is not counted, so Prometheus' own scrapes don't dilute the error ratio.

Useful PromQL:

```promql
sum by (route) (rate(http_requests_total[1m]))                                    # rate
sum(rate(http_requests_total{status_code=~"5.."}[1m])) / sum(rate(http_requests_total[1m]))   # error ratio
histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket[1m])))          # p95
```

### Alerts (`prometheus/alerts.yml`)

| Alert | Fires when | `for` | Why it's actionable |
|---|---|---|---|
| `HighErrorRate` | 5xx is over 5% of traffic over 1m **and** traffic is over 0.2 req/s | 1m | Users are getting failed requests |
| `HighLatencyP95` | p95 latency is over 500ms over 2m **and** traffic is over 0.2 req/s | 2m | Users are waiting noticeably longer |
| `MetricsScrapeFailing` | `up == 0` | 1m | Prometheus can't see the app, so the other alerts are blind |

There is deliberately **no CPU or memory alert.** High CPU that doesn't hurt users isn't worth waking someone up for. If it does hurt users, the latency alert catches it.

---

## 4. Runbooks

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

## 5. AI Disclosure & Prompt Appendix

**AI tool(s) used:** <!-- e.g. Claude (Anthropic), ChatGPT -->

### Exact prompts submitted

<!-- Paste every prompt you sent, word for word, in order. -->

```text
Prompt 1:

Prompt 2:
```

### What the AI got right vs. what I had to fix

<!--
Fill this in from YOUR OWN review of the AI's first draft. Use the Step 2
audit checklist below. For each flaw, say what the AI generated, why it's a
problem, and what you changed (with file/line).
-->

| Audit check | What the AI draft did | Problem? | My fix |
|---|---|---|---|
| Structured JSON vs. raw text logs | | | |
| High-cardinality metric labels | | | |
| Histogram vs. average for latency | | | |
| Symptom-based vs. noise-based alerts | | | |
| Other (e.g. stack traces, correlation ID, /metrics self-scrape) | | | |

### How the final code meets the audit checklist

| Check | Where it's handled |
|---|---|
| All logs are valid JSON key/value objects; no string concatenation | `server.js`: pino logger and the request middleware |
| Route labels use templates; no IDs, emails or raw URLs | `routeLabel()` and `methodLabel()` in `server.js` |
| Latency uses a Histogram with explicit buckets | `httpRequestDuration` in `server.js` |
| Alerts are based on user-facing symptoms, with traffic guards and `for` durations | `prometheus/alerts.yml` |

---

## 6. QA Test Summary

<!-- Tick each box only after you've actually seen it work, and note what you observed. -->

**1. Structured logging & context**
- [ ] `/api/fast` and `/api/slow` produce `INFO` JSON lines with `timestamp`, `level`, `route`, `status_code`, `correlationId`
- [ ] `/api/error` produces an `ERROR` JSON line with `err.stack`
- [ ] A custom `X-Request-Id` header is echoed in the response and appears in the log
- Observed:

**2. Metrics exposure & scrape health**
- [ ] `/metrics` shows `# HELP` / `# TYPE` lines, the counter, and the histogram `_bucket` / `_sum` / `_count` series
- [ ] `/api/users/1` and `/api/users/999` both increment the single `route="/api/users/:id"` series
- [ ] Prometheus `/targets` shows `web-app` as **UP**
- Observed:

**3. Alert trigger & synthetic incident**
- [ ] `HighErrorRate` is INACTIVE before load
- [ ] Moves to **PENDING** after `scripts/load.js --target /api/error` starts
- [ ] Moves to **FIRING** after the 1m `for` window
- [ ] Returns to INACTIVE after load stops
- Observed (timestamps):

**4. Browser console & dashboard health**
- [ ] DevTools Network tab shows 200 for `/api/fast` and 500 for failing `/api/error` calls
- [ ] Grafana panels show the error-rate and latency spikes with no "No data" or query errors
- Observed:
