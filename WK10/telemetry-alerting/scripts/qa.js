#!/usr/bin/env node
/*
 * WK10 QA suite: automated checks for the README "QA Test Summary".
 * No dependencies (Node 18+ built-in fetch). Run with the stack up:
 *
 *   docker compose up -d --build
 *   node scripts/qa.js                 # full run, about 4-6 min (includes the alert test)
 *   node scripts/qa.js --skip-alert    # fast run, about 15 s
 *
 * Options / env:
 *   --app=URL         default http://localhost:3000   (env APP_URL)
 *   --prom=URL        default http://localhost:9090   (env PROM_URL)
 *   --skip-alert      skip section 3 (synthetic incident)
 *   LOGS_CMD          command that prints the app's logs
 *                     default: docker compose logs --no-color --no-log-prefix app
 *
 * Exit code 0 = all PASS, 1 = at least one FAIL.
 * Manual-only items (DevTools Network tab, Grafana panels) are listed at the end.
 */
'use strict';
const { execSync } = require('child_process');
const crypto = require('crypto');
const path = require('path');

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const [k, v] = a.replace(/^--/, '').split('=');
  return [k, v === undefined ? true : v];
}));
const APP = (args.app || process.env.APP_URL || 'http://localhost:3000').replace(/\/$/, '');
const PROM = (args.prom || process.env.PROM_URL || 'http://localhost:9090').replace(/\/$/, '');
const SKIP_ALERT = Boolean(args['skip-alert']);
const PROJECT_DIR = path.join(__dirname, '..');
const STARTED = new Date(Date.now() - 2000).toISOString();
const LOGS_CMD = process.env.LOGS_CMD ||
  `docker compose logs --no-color --no-log-prefix --since ${STARTED} app`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
let section = '';

function record(name, ok, detail) {
  results.push({ section, name, ok, detail });
  const tag = ok ? '\x1b[32mPASS\x1b[0m' : '\x1b[31mFAIL\x1b[0m';
  console.log(`  ${tag}  ${name}${detail ? `\n          ${detail}` : ''}`);
}
async function check(name, fn) {
  try {
    const detail = await fn();
    record(name, true, detail);
  } catch (e) {
    record(name, false, e.message);
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
function heading(t) { section = t; console.log(`\n${t}`); }

async function get(url, headers = {}) {
  const res = await fetch(url, { headers });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, headers: res.headers, text, json };
}

// ------------------------------------------------------------------ logs
function readLogLines() {
  const out = execSync(LOGS_CMD, { cwd: PROJECT_DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  return out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
}
function parseLogs() {
  const lines = readLogLines();
  const parsed = [];
  const bad = [];
  for (const l of lines) {
    try { parsed.push(JSON.parse(l)); } catch { bad.push(l); }
  }
  return { lines, parsed, bad };
}
async function findLog(correlationId, tries = 8) {
  for (let i = 0; i < tries; i++) {
    const hit = parseLogs().parsed.find((e) => e.correlationId === correlationId);
    if (hit) return hit;
    await sleep(500);
  }
  throw new Error(`no log line with correlationId=${correlationId} (logs: ${LOGS_CMD})`);
}
const lvl = (e) => String(e.level).toUpperCase();
function requireFields(e, fields) {
  const missing = fields.filter((f) => e[f] === undefined);
  assert(missing.length === 0, `log line missing: ${missing.join(', ')}`);
}

// ------------------------------------------------------------------ metrics
function parseMetrics(text) {
  // returns [{name, labels:{}, value}]
  const series = [];
  for (const line of text.split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^([a-zA-Z_:][\w:]*)(\{(.*)\})?\s+(\S+)/);
    if (!m) continue;
    const labels = {};
    if (m[3]) for (const p of m[3].matchAll(/(\w+)="((?:[^"\\]|\\.)*)"/g)) labels[p[1]] = p[2];
    series.push({ name: m[1], labels, value: Number(m[4]) });
  }
  return series;
}
const sumWhere = (series, name, pred) =>
  series.filter((s) => s.name === name && pred(s.labels)).reduce((a, s) => a + s.value, 0);

// ------------------------------------------------------------------ prometheus
async function promAlertState(name) {
  const r = await get(`${PROM}/api/v1/alerts`);
  assert(r.json && r.json.status === 'success', `Prometheus /api/v1/alerts returned ${r.status}`);
  const a = r.json.data.alerts.filter((x) => x.labels.alertname === name);
  if (a.some((x) => x.state === 'firing')) return 'firing';
  if (a.some((x) => x.state === 'pending')) return 'pending';
  return 'inactive';
}
async function waitForState(name, want, timeoutMs) {
  const t0 = Date.now();
  let state;
  while (Date.now() - t0 < timeoutMs) {
    state = await promAlertState(name);
    if (want.includes(state)) return { state, secs: Math.round((Date.now() - t0) / 1000) };
    await sleep(3000);
  }
  throw new Error(`${name} still "${state}" after ${timeoutMs / 1000}s (wanted ${want.join(' or ')})`);
}
function startLoad(route, rps) {
  let sent = 0, errors = 0, stop = false;
  const timer = setInterval(() => {
    if (stop) return;
    for (let i = 0; i < Math.max(1, Math.round(rps / 10)); i++) {
      sent++;
      fetch(APP + route).then((r) => { if (r.status >= 500) errors++; return r.arrayBuffer(); }).catch(() => {});
    }
  }, 100);
  return { stop() { stop = true; clearInterval(timer); return { sent, errors }; } };
}

// ================================================================== run
(async () => {
  console.log(`WK10 QA suite\n  app:  ${APP}\n  prom: ${PROM}\n  logs: ${LOGS_CMD}`);

  // Preflight: fail fast with a useful message
  try { await get(`${APP}/health`); } catch {
    console.error(`\nCannot reach ${APP}. Start the stack first: docker compose up -d --build`);
    process.exit(1);
  }

  // ---------------------------------------------------------------- 1
  heading('1. Structured logging & context');
  const REQUIRED = ['timestamp', 'level', 'route', 'status_code', 'correlationId'];

  await check('/api/fast produces an INFO JSON line with timestamp, level, route, status_code, correlationId', async () => {
    const id = crypto.randomUUID();
    const r = await get(`${APP}/api/fast`, { 'X-Request-Id': id });
    assert(r.status === 200, `expected 200, got ${r.status}`);
    const e = await findLog(id);
    requireFields(e, REQUIRED);
    assert(lvl(e) === 'INFO', `expected level INFO, got ${e.level}`);
    assert(e.route === '/api/fast' && Number(e.status_code) === 200, `route/status_code = ${e.route}/${e.status_code}`);
    return `correlationId ${id}`;
  });

  await check('/api/slow produces an INFO JSON line', async () => {
    const id = crypto.randomUUID();
    const t0 = Date.now();
    const r = await get(`${APP}/api/slow`, { 'X-Request-Id': id });
    const ms = Date.now() - t0;
    assert(r.status === 200, `expected 200, got ${r.status}`);
    const e = await findLog(id);
    requireFields(e, REQUIRED);
    assert(lvl(e) === 'INFO', `expected level INFO, got ${e.level}`);
    assert(e.route === '/api/slow', `route = ${e.route}`);
    return `took ${ms} ms, duration_ms=${e.duration_ms}`;
  });

  await check('/api/error produces an ERROR JSON line with err.stack', async () => {
    // /api/error fails on ~50% of calls: retry until a 500 comes back
    let id, r;
    for (let i = 0; i < 40; i++) {
      id = crypto.randomUUID();
      r = await get(`${APP}/api/error`, { 'X-Request-Id': id });
      if (r.status === 500) break;
    }
    assert(r.status === 500, 'no 500 from /api/error in 40 tries');
    const e = await findLog(id);
    requireFields(e, REQUIRED);
    assert(lvl(e) === 'ERROR', `expected level ERROR, got ${e.level}`);
    assert(e.err && e.err.type && e.err.message && e.err.stack, 'err.type / err.message / err.stack missing');
    return `${e.err.type}: ${e.err.message}`;
  });

  await check('Custom X-Request-Id is echoed in the response and appears in the log', async () => {
    const id = crypto.randomUUID();
    const r = await get(`${APP}/api/fast`, { 'X-Request-Id': id });
    const echoed = r.headers.get('x-request-id');
    assert(echoed === id, `response header X-Request-Id = ${echoed}, expected ${id}`);
    if (r.json && r.json.correlationId !== undefined) {
      assert(r.json.correlationId === id, `body correlationId = ${r.json.correlationId}`);
    }
    await findLog(id);
    return `header, ${r.json && r.json.correlationId ? 'body, ' : ''}and log all = ${id}`;
  });

  await check('Every log line is valid JSON; /health and /metrics are not logged', async () => {
    await get(`${APP}/health`);
    await get(`${APP}/metrics`);
    await sleep(1000);
    const { lines, parsed, bad } = parseLogs();
    assert(lines.length > 0, 'no log lines captured');
    assert(bad.length === 0, bad.length && `${bad.length} non-JSON line(s), e.g. ${bad[0].slice(0, 120)}`);
    const noisy = parsed.filter((e) => ['/health', '/metrics'].includes(e.path) || ['/health', '/metrics'].includes(e.route));
    assert(noisy.length === 0, `${noisy.length} log line(s) for /health or /metrics`);
    return `${lines.length} lines checked`;
  });

  // ---------------------------------------------------------------- 2
  heading('2. Metrics exposure & scrape health');
  let metricsText = '';

  await check('/metrics shows # HELP / # TYPE lines and the http_requests_total counter', async () => {
    const r = await get(`${APP}/metrics`);
    metricsText = r.text;
    assert(r.status === 200, `expected 200, got ${r.status}`);
    assert(/^# HELP http_requests_total /m.test(r.text), '# HELP http_requests_total missing');
    assert(/^# TYPE http_requests_total counter/m.test(r.text), '# TYPE http_requests_total counter missing');
    assert(/^http_requests_total\{/m.test(r.text), 'no http_requests_total series');
  });

  await check('Histogram _bucket / _sum / _count series present', async () => {
    const s = parseMetrics(metricsText);
    assert(/^# TYPE http_request_duration_seconds histogram/m.test(metricsText), '# TYPE ... histogram missing');
    const b = s.filter((x) => x.name === 'http_request_duration_seconds_bucket');
    assert(b.length > 0, 'no _bucket series');
    assert(b.some((x) => x.labels.le === '+Inf'), 'no le="+Inf" bucket');
    assert(s.some((x) => x.name === 'http_request_duration_seconds_sum'), 'no _sum series');
    assert(s.some((x) => x.name === 'http_request_duration_seconds_count'), 'no _count series');
    const les = new Set(b.map((x) => x.labels.le));
    return `${les.size} buckets (le=${[...les].join(', ')})`;
  });

  await check('/api/users/1 and /api/users/999 both increment the single route="/api/users/:id" series', async () => {
    const isUsers = (l) => l.route === '/api/users/:id';
    const before = sumWhere(parseMetrics((await get(`${APP}/metrics`)).text), 'http_requests_total', isUsers);
    await get(`${APP}/api/users/1`);
    await get(`${APP}/api/users/999`);
    const s = parseMetrics((await get(`${APP}/metrics`)).text);
    const after = sumWhere(s, 'http_requests_total', isUsers);
    assert(after - before === 2, `route="/api/users/:id" went ${before} -> ${after}, expected +2`);
    const leaked = s.filter((x) => x.labels.route && /^\/api\/users\/\d+/.test(x.labels.route));
    assert(leaked.length === 0, `raw IDs leaked into labels: ${leaked[0] && leaked[0].labels.route}`);
    return `${before} -> ${after}`;
  });

  await check('No high-cardinality labels: routes bounded, no /health or /metrics series', async () => {
    await get(`${APP}/no/such/path/${crypto.randomUUID()}`);
    const s = parseMetrics((await get(`${APP}/metrics`)).text);
    const routes = new Set(s.filter((x) => x.labels.route).map((x) => x.labels.route));
    const allowed = /^(\/api\/fast|\/api\/slow|\/api\/error|\/api\/users\/:id|unmatched)$/;
    const bad = [...routes].filter((r) => !allowed.test(r));
    assert(bad.length === 0, `unexpected route label values: ${bad.join(', ')}`);
    assert(routes.has('unmatched'), 'unknown path did not collapse into route="unmatched"');
    const forbidden = ['correlationId', 'correlation_id', 'user_id', 'userId', 'request_id', 'email', 'path', 'url'];
    const labelNames = new Set(s.flatMap((x) => Object.keys(x.labels)));
    const hits = forbidden.filter((f) => labelNames.has(f));
    assert(hits.length === 0, `forbidden label names: ${hits.join(', ')}`);
    return `routes: ${[...routes].join(', ')}`;
  });

  await check('Prometheus /targets shows the web app as UP', async () => {
    const r = await get(`${PROM}/api/v1/targets`);
    assert(r.json && r.json.status === 'success', `Prometheus /api/v1/targets returned ${r.status}`);
    const t = r.json.data.activeTargets.filter((x) => /:3000\/metrics/.test(x.scrapeUrl));
    assert(t.length > 0, `no target scraping :3000/metrics (found: ${r.json.data.activeTargets.map((x) => x.scrapeUrl).join(', ')})`);
    const down = t.filter((x) => x.health !== 'up');
    assert(down.length === 0, `target ${down[0] && down[0].scrapeUrl} is ${down[0] && down[0].health}: ${down[0] && down[0].lastError}`);
    return t.map((x) => `job=${x.labels.job} ${x.scrapeUrl} up`).join('; ');
  });

  // ---------------------------------------------------------------- 3
  heading('3. Alert trigger & synthetic incident');
  if (SKIP_ALERT) {
    console.log('  SKIP  (--skip-alert)');
  } else {
    const A = 'HighErrorRate';
    let load;

    await check(`${A} is INACTIVE before load`, async () => {
      let st = await promAlertState(A);
      if (st !== 'inactive') {
        console.log(`          ${A} is ${st} from an earlier run; waiting up to 4 min for it to clear...`);
        st = (await waitForState(A, ['inactive'], 240000)).state;
      }
      assert(st === 'inactive', `state ${st}`);
    });

    await check(`${A} moves to PENDING after error load starts`, async () => {
      load = startLoad('/api/error', 20);
      const { state, secs } = await waitForState(A, ['pending', 'firing'], 90000);
      return `${state} after ${secs}s`;
    });

    await check(`${A} moves to FIRING after the 1m "for" window`, async () => {
      const { secs } = await waitForState(A, ['firing'], 150000);
      return `firing after a further ${secs}s`;
    });

    if (load) {
      const { sent, errors } = load.stop();
      console.log(`          load stopped: ${sent} requests, ${errors} x 5xx (${sent ? Math.round((100 * errors) / sent) : 0}%)`);
    }

    await check(`${A} returns to INACTIVE after load stops`, async () => {
      const { secs } = await waitForState(A, ['inactive'], 300000);
      return `inactive after ${secs}s`;
    });
  }

  // ---------------------------------------------------------------- summary
  const failed = results.filter((r) => !r.ok);
  console.log('\n4. Browser console & dashboard health (manual)');
  console.log('  TODO  DevTools Network tab: 200 for /api/fast, 500 for failing /api/error');
  console.log('  TODO  Grafana panels show the error-rate and latency spikes with no "No data" or query errors');
  console.log(`\n${results.length - failed.length}/${results.length} automated checks passed.`);
  if (failed.length) {
    console.log('Failed:');
    for (const f of failed) console.log(`  - [${f.section}] ${f.name}: ${f.detail}`);
  }
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
