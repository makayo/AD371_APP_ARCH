# Video walkthrough (6:30)

Keep webcam and screen visible. Keep this script off the recording. Run Compose first and open README, dashboard, terminal and DevTools.

## 0:00 – Modernization Roadmap & AI Strategy Audit
SHOW README architecture and roadmap. POINT at gateway, legacy and modern services.
SAY: Hi, I'm Mark. Strata models an incremental modernization of a retail monolith. Users stay in the legacy service while orders move behind the same gateway. We avoid a big-bang rewrite and preserve client URLs. In production, separate databases need backfill, CDC and reconciliation. This prototype uses independent read-only snapshots.
SHOW actual AI audit and your verified correction. Explain original behavior, change and evidence; do not invent a finding.

## 1:30 – Strangler Fig Prototype: Ingress Gateway Routing Demo
SHOW dashboard. CLICK Probe both routes. POINT to HTTP 200, source and latency on each card. CLICK Route orders to legacy, then Cut over to modern.
SAY: Both endpoints use port 8080. Orders changes its backend without changing the public API path. Users remains on legacy. The core order payload is stable.

## 3:15 – QA Testing: Fault Isolation & Monolith Failure Simulation
SHOW terminal. RUN `python -m unittest test_integration -v`. POINT to actual results. SHOW DevTools Network and probe both; point to origin and status. RUN `docker compose stop legacy`. Probe both. POINT to users 502 and orders 200. RUN `docker compose start legacy`; probe again. Toggle mobile view and inspect Console. Only claim observed results.
SAY: Stopping legacy isolates the failure. The modern orders service remains reachable; the gateway returns a clear error for the unavailable legacy route.

## 5:15 – Migration Governance & Takeaways
SHOW README roadmap and final dashboard.
SAY: Incremental modernization allows business features to continue shipping while individual domains are extracted. A gateway protects the client contract, and separate data ownership reduces coupling. Production cutover still requires data reconciliation, session continuity, performance testing and a rollback plan. This demonstration validates routing and failure isolation, not a production availability SLA. Thank you for watching.
