# WK9 — AI Prompt Log

## AI Tool
ChatGPT

## Prompt 01 — Initial Architecture and Implementation

Act as a senior cloud infrastructure and scalability architect.

Build a high-performance web application with an external
distributed caching layer and automated horizontal scaling.

Requirements:

1. Web Application
   - Node.js and Express.
   - GET /api/data/:id endpoint.
   - Simulate an expensive operation with a 500ms delay.
   - Implement the Cache-Aside pattern.
   - Return X-Cache: HIT or X-Cache: MISS.
   - Set a 60-second Redis TTL.

2. Distributed Cache
   - External Redis service.
   - Shared cache across all application replicas.
   - No process-local caching.

3. Dynamic Auto-Scaling (Option B)
   - Docker Compose orchestration.
   - NGINX load balancing with dynamic backend discovery.
   - Automated CPU-based scaling controller.
   - Minimum 2 replicas and maximum 6 replicas.
   - CPU scaling threshold of 50%.
   - Scale-down stabilization window to prevent flapping.

4. Load Testing
   - Autocannon synthetic traffic generation.
   - Sufficient CPU-intensive workload to trigger scaling.

5. Quality Assurance
   - Verify cache hit and miss latency.
   - Verify Redis TTL and cross-replica cache consistency.
   - Verify automated scale-up and scale-down.
   - Verify health checks, HTTP responses, and container logs.

6. Deliverables
   - Application source code.
   - Docker and NGINX configuration.
   - Automated scaling controller.
   - Load-testing and QA scripts.
   - README and documented code reviews.

Keep the implementation within the assignment requirements.
Review each component before testing and acceptance.

## AI Output and Audit

Implementation decisions, review findings, corrections,
and verification results will be recorded during development.

## AI Architecture Audit and Corrections

### Finding 1 — CPU Load Generation

The initial API simulated an expensive database query using
a 500ms delay. This was suitable for demonstrating cache
performance but did not generate meaningful CPU utilization.

Correction:
Added a CPU-intensive /api/compute endpoint using Node.js
crypto.pbkdf2Sync() to generate measurable CPU demand.

Verification:
Autocannon generated approximately 3,000 requests over
90 seconds with 50 concurrent connections.

The autoscaler detected CPU utilization above 50% and
automatically scaled from 2 to 6 API replicas.

### Finding 2 — Distributed Cache Consistency

Reviewed the application for process-local caching.

Result:
The application uses a shared external Redis service.
No process-local cache was implemented.

Verified:
- X-Cache MISS: 518.8ms
- X-Cache HIT: 3.3ms
- Redis TTL: 60 seconds
- Load balancing: 2 distinct API instances

### Finding 3 — Auto-Scaling Stabilization

Reviewed the scaling controller for replica limits,
CPU thresholds, and cooldown behavior.

Configuration:
- Minimum replicas: 2
- Maximum replicas: 6
- Scale-up threshold: 50% average CPU
- Scale-down threshold: 15% average CPU
- Scale-up cooldown: 15 seconds
- Scale-down cooldown: 45 seconds

Verification:
The application automatically scaled from 2 to 6
replicas under load and returned to 2 replicas
after CPU utilization decreased.

### Finding 4 — QA Execution Compatibility

The original QA execution encountered Windows Git Bash
path-conversion and Docker bind-mount issues.

Correction:
Executed the QA script inside the Docker network
using standard input, avoiding problematic file mounts.

Result:
All six automated QA checks passed.

## Final Review

The implementation meets the core caching and scaling
requirements demonstrated during testing.

The AI-generated architecture required review and
correction before the scaling behavior could be
successfully validated.
