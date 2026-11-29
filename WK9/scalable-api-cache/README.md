# Week 9 — Distributed Caching and Auto-Scaling

**AD371 — Application Architecture**

## Overview

A scalable REST API built with Node.js, Express, Redis, NGINX, and Docker Compose.

The application demonstrates distributed caching, CPU-based horizontal auto-scaling, load balancing, and automated quality assurance.

## Quick Start

### Requirements

- Node.js 22+
- Docker Desktop with Docker Compose
- npm

Docker Desktop must be running before starting the application.

### 1. Install Dependencies

```bash
npm install
```

### 2. Start the Application

```bash
docker compose up -d --build --scale api=2
```

The application starts with two API replicas, one Redis instance, and an NGINX load balancer.

**API:** http://localhost:8080

**Health Check:** http://localhost:8080/health

### 3. Start the Auto-Scaler

Open a second terminal:

```bash
node autoscaler.js
```

The controller monitors API container CPU utilization and automatically adjusts replicas between 2 and 6.

### 4. Run the Load Test

Open another terminal:

```bash
npx autocannon -c 50 -d 90 http://localhost:8080/api/compute
```

Monitor the autoscaler terminal to observe CPU utilization and replica scaling.

### 5. Run Automated QA

From Git Bash:

```bash
MSYS_NO_PATHCONV=1 docker compose run --rm -T --no-deps \
  -e REDIS_URL=redis://redis:6379 \
  -e API_URL=http://nginx \
  api node - < qa-test.js
```

### 6. Stop the Application

Stop the autoscaler using `Ctrl+C`, then run:

```bash
docker compose down
```

## Architecture

```text
                 Client / Autocannon
                         |
                         v
                NGINX Load Balancer
                    Port 8080
                         |
                         v
                  Express API
                  2–6 Replicas
                         |
                         v
                  Shared Redis
                 60-Second TTL

              Host Auto-Scaler
                         |
               Docker CPU Metrics
                         |
               Replica Management
```

NGINX distributes incoming requests across API replicas. All replicas access the same Redis instance, preventing inconsistent process-local caching.

The host-based auto-scaling controller monitors CPU utilization and adjusts the number of running API containers.

## Technologies

| Technology | Purpose |
|------------|---------|
| Node.js / Express | REST API |
| Redis / ioredis | Distributed caching |
| NGINX | Load balancing |
| Docker Compose | Container orchestration |
| Autocannon | Synthetic load testing |
| JavaScript | API, QA, and scaling logic |

## API Endpoints

| Endpoint | Description |
|----------|-------------|
| `GET /health` | Health status and instance identification |
| `GET /api/data/:id` | Cache-aside data retrieval |
| `GET /api/compute` | CPU-intensive computation for scaling tests |

## Distributed Caching

The API implements the Cache-Aside pattern using an external Redis service.

**Cache Miss:**
1. Check Redis for the requested key.
2. Simulate an expensive operation with a 500ms delay.
3. Store the result in Redis with a 60-second TTL.
4. Return `X-Cache: MISS`.

**Cache Hit:**
1. Retrieve the existing value from Redis.
2. Return the cached response immediately.
3. Include `X-Cache: HIT`.

### Verified Cache Performance

| Metric | Result |
|--------|--------|
| Cache MISS | 518.8ms |
| Cache HIT | 3.3ms |
| Redis TTL | 60 seconds |
| HTTP Status | 200 OK |

The cached request was approximately **157 times faster** than the uncached request in the automated QA run.

## Automatic Horizontal Scaling

The scaling controller uses Docker container CPU metrics to determine when additional API replicas are needed.

### Configuration

| Setting | Value |
|---------|-------|
| Minimum Replicas | 2 |
| Maximum Replicas | 6 |
| Scale-Up Threshold | 50% average CPU |
| Scale-Down Threshold | 15% average CPU |
| Scale-Up Cooldown | 15 seconds |
| Scale-Down Cooldown | 45 seconds |
| Monitoring Interval | 5 seconds |

Cooldown periods prevent frequent scaling changes during temporary CPU fluctuations.

### Verified Scaling Behavior

During load testing, the system automatically increased its replica count:

```text
2 → 3 → 4 → 5 → 6
```

After the load ended and CPU utilization decreased, the controller gradually returned to the baseline:

```text
6 → 5 → 4 → 3 → 2
```

Maximum observed average CPU utilization was 98.5%.

## Load Testing

Autocannon generated synthetic traffic against the CPU-intensive `/api/compute` endpoint.

### Test Configuration

- Duration: 90 seconds
- Concurrent connections: 50
- Target: `http://localhost:8080/api/compute`

### Results

| Metric | Result |
|--------|--------|
| Total Requests | Approximately 3,000 |
| Average Throughput | 31.3 requests/sec |
| Average Latency | 1,594.82ms |
| Median Latency | 1,000ms |
| Maximum Latency | 5,446ms |
| Data Transferred | 873 kB |
| Maximum Observed CPU | 98.5% |

The test successfully triggered automatic scale-up to six replicas.

## Quality Assurance

The automated QA suite validates API availability, caching, Redis expiration, load balancing, and CPU computation.

### Automated Test Results

| Test | Result |
|------|--------|
| API Health Check | PASS |
| Cache MISS | PASS |
| Cache HIT | PASS |
| Redis TTL | PASS |
| NGINX Load Balancing | PASS |
| CPU Compute Endpoint | PASS |

**Result: 6/6 automated QA checks passed.**

Additional manual testing verified:

- Automatic scale-up under CPU load
- Maximum replica enforcement
- Scale-down cooldown behavior
- Automatic return to minimum replicas

## AI-Assisted Development and Audit

ChatGPT assisted with the initial architecture, implementation, configuration, and testing workflow.

### Identified Issues and Corrections

**1. Insufficient CPU Load**

The initial API used a 500ms asynchronous delay to simulate an expensive database operation. This did not generate enough CPU utilization for CPU-based scaling.

**Correction:** Added a CPU-intensive `/api/compute` endpoint using Node.js cryptographic computation.

**2. Distributed Cache Consistency**

Reviewed the implementation for process-local caching, which would create inconsistent cached data between replicas.

**Verification:** Confirmed that all API replicas use the external Redis cache.

**3. Auto-Scaling Stability**

Reviewed the controller for CPU thresholds, replica limits, and stabilization periods.

**Verification:** Confirmed automatic scale-up to six replicas and gradual scale-down to two.

**4. Windows Git Bash Compatibility**

The initial QA execution encountered Docker bind-mount and path-conversion problems.

**Correction:** Executed the QA script inside the Docker network using standard input.

See [AI_PROMPT_LOG.md](AI_PROMPT_LOG.md) for the complete prompt, audit findings, and corrections.

## Limitations

This project demonstrates distributed caching and automatic scaling in a local development environment.

- The auto-scaling controller runs on the host machine.
- Redis is a shared dependency without automated high-availability failover.
- Scaling decisions use average API container CPU utilization.
- Load testing uses synthetic CPU-intensive requests rather than production traffic.
- The implementation does not include multi-host orchestration or production monitoring.

## Conclusion

This project demonstrates how distributed caching and horizontal auto-scaling work together to improve application scalability.

Redis reduces repeated computation and response latency, while NGINX distributes traffic across API replicas. The auto-scaling controller increases compute capacity during high demand and reduces replicas when demand subsides.

The completed testing verified cache acceleration, shared Redis access, automatic replica scaling, stabilization behavior, and recovery to baseline capacity.

## Redis Cache Inspection

Inspect Redis keys:

```bash
docker compose exec redis redis-cli --scan --pattern 'data:*'
```

Check the remaining TTL:

```bash
docker compose exec redis redis-cli TTL data:lb-test
```

A positive number indicates seconds remaining. A result of -2 means the key does not exist.

Generate a fresh cached key:

```bash
curl -i http://localhost:8080/api/data/inspection
docker compose exec redis redis-cli TTL data:inspection
```
