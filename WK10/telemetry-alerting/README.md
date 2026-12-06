# WK10: Telemetry, Observability Pipelines & Actionable Alerting

A Node.js/Express service with structured JSON logs (pino), Prometheus RED metrics (prom-client) and symptom-based alerts, running with Prometheus and Grafana in Docker Compose.

**Stack:** Node.js 22 / Express 4 · pino 9 · prom-client 15 · Prometheus 2.55 · Grafana 11.3 · Docker Compose

## 1. How to Run

Requires Docker Desktop and Node.js 18+.

```bash
cd AD371_APP_ARCH/WK10/telemetry-alerting
docker compose up -d --build          # app, Prometheus, Grafana
docker compose logs -f app            # structured JSON logs

curl -i http://localhost:3000/api/fast
curl -i http://localhost:3000/api/slow
curl -i http://localhost:3000/api/error

node scripts/load.js --target /api/error --rps 20 --duration 150   # trigger HighErrorRate
node scripts/qa.js                                                 # automated QA checklist (~5 min)

docker compose down
```

> **Git Bash / MSYS2:** prefix `load.js` with `MSYS_NO_PATHCONV=1`, otherwise `/api/error` is rewritten to a Windows path.

| What | URL |
|---|---|
| Metrics | http://localhost:3000/metrics |
| Prometheus targets / alerts | http://localhost:9090/targets · http://localhost:9090/alerts |
| Grafana (admin / admin) | http://localhost:3001 → Dashboards → Observability → Web App - RED Metrics |

## 2. Topology

```
 curl / browser / load.js
            |
            v
 web-app (Express :3000) --> pino JSON logs --> docker compose logs (Loki/ELK in prod)
            |  GET /metrics
            v  scrape every 5s
 Prometheus (:9090)  rules: HighErrorRate, HighLatencyP95, MetricsScrapeFailing
            |  PromQL
            v
 Grafana (:3001)  "Web App - RED Metrics"
```

Endpoints: `/api/fast` (200), `/api/slow` (200 after 800–1000 ms), `/api/error` (500 on ~50% of calls), `/api/users/:id`, `/health`, `/metrics`.

## 3. Telemetry Design

**Logs:** one JSON line per request with `timestamp`, `level`, `correlationId`, `route`, `status_code`, `duration_ms`, and `err.type` / `err.message` / `err.stack` on failures. The correlation ID comes from `X-Request-Id` (or is generated) and is echoed in the response. Query strings are never logged.

**Metrics (RED):** `http_requests_total` (counter), `http_request_duration_seconds` (histogram, 5 ms–5 s), `http_requests_in_flight` (gauge). Labels are only `method`, `route`, `status_code`. `route` is the template (`/api/users/:id`), never the raw URL; unknown paths become `unmatched`. IDs and emails go in logs only.

**Alerts:**

| Alert | Fires when | for |
|---|---|---|
| HighErrorRate | 5xx > 5% of traffic and traffic > 0.2 req/s | 1m |
| HighLatencyP95 | p95 > 500 ms and traffic > 0.2 req/s | 2m |
| MetricsScrapeFailing | `up == 0` | 1m |

No CPU/memory alert: it would wake someone up without users being affected, and if users are affected the latency alert fires anyway.

**Runbook (HighErrorRate):** find the failing route in Grafana → `docker compose logs app | grep '"level":"ERROR"'` → read `err.stack`, follow one request by `correlationId` → roll back or check the dependency.

## 4. AI Disclosure

**Tool:** Claude (Anthropic), via claude.ai. Claude generated the initial scaffolding for all files; I ran, tested, debugged and verified it on Windows (MSYS2, Docker Desktop). Claude later wrote `scripts/qa.js`, which I ran on my stack.

**Prompts:** (1) pasted the assignment page; (2) "rename to week10"; (3) attached my repo README and folder list for the naming convention; (4+) pasted terminal output and screenshots while testing; later asked for a test suite that covers the QA checklist.

**What I had to fix:**

| Issue | Problem | Fix |
|---|---|---|
| Health checks polluting telemetry | Docker `HEALTHCHECK` hit `/health` every 15s; 4 of 5 log lines were health checks and `route="/health"` outnumbered real traffic, diluting the error ratio | Middleware skips `/health` and `/metrics` |
| Load script on Windows | MSYS2 rewrote `/api/error` to `C:/Program Files/Git/api/error`, so every request failed | `MSYS_NO_PATHCONV=1`, documented above |
| Deprecated dependency | `prom-client` is superseded by `@prometheus-io/client` | Works for this assignment; migrate in production |

The AI avoided the classic anti-patterns (unstructured logs, high-cardinality labels, averages, CPU alerts). The real flaws only appeared when I ran it.

## 5. QA Results

**All checks complete.** Sections 1–3 are automated by `scripts/qa.js`: **14/14 PASS** (2026-12-06 02:22 UTC). Section 4 was checked by hand.

**1. Logging**
- [x] `/api/fast` and `/api/slow` produce INFO JSON lines with the required fields
- [x] `/api/error` produces an ERROR line with `err.stack`
- [x] Custom `X-Request-Id` echoed in header, body and log
- [x] All log lines valid JSON; `/health` and `/metrics` not logged

**2. Metrics**
- [x] `/metrics` exposes `# HELP` / `# TYPE` and `http_requests_total`
- [x] Histogram `_bucket` / `_sum` / `_count` present (12 buckets)
- [x] `/api/users/1` and `/api/users/999` both count under `route="/api/users/:id"`
- [x] Route labels bounded; unknown paths → `unmatched`
- [x] Prometheus target `web-app` is UP

**3. Alert lifecycle** (1,158 requests, 50% errors)
- [x] HighErrorRate INACTIVE before load
- [x] PENDING after 3 s
- [x] FIRING after 60 s (the `for: 1m` window)
- [x] INACTIVE 60 s after load stopped

**4. Browser & dashboard**
- [x] DevTools: `/api/fast` → 200, `/api/error` → 500
- [x] Grafana: rate spike, 5xx ratio ~55–60% (above the 5% line), latency data; no "No data" panels
