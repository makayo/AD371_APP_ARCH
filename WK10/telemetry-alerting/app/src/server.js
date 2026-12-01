'use strict';

/**
 * WK10 - Telemetry & alerting demo service (AD371_APP_ARCH/WK10/telemetry-alerting)
 *
 * - Structured JSON logs (pino) with timestamp, level, method, path, route,
 *   status_code, duration and a per-request correlationId.
 * - Prometheus RED metrics (prom-client) exposed on GET /metrics:
 *     http_requests_total            counter   {method, route, status_code}
 *     http_request_duration_seconds  histogram {method, route, status_code}
 *     http_requests_in_flight        gauge
 * - Demo endpoints: /api/fast, /api/slow, /api/error, /api/users/:id, /health
 */

const crypto = require('node:crypto');
const express = require('express');
const pino = require('pino');
const client = require('prom-client');

const PORT = Number(process.env.PORT || 3000);
const SERVICE_NAME = process.env.SERVICE_NAME || 'web-app';
const ERROR_PROBABILITY = Number(process.env.ERROR_PROBABILITY ?? 0.5); // share of /api/error calls that fail
const SLOW_DELAY_MS = Number(process.env.SLOW_DELAY_MS ?? 800);

// ---------------------------------------------------------------------------
// Structured logging
// ---------------------------------------------------------------------------
const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
  base: { service: SERVICE_NAME },
  // Emit an ISO-8601 "timestamp" field instead of pino's default epoch "time".
  timestamp: () => `,"timestamp":"${new Date().toISOString()}"`,
  // Emit "level":"ERROR" instead of pino's numeric level (50).
  formatters: { level: (label) => ({ level: label.toUpperCase() }) },
  // Errors are serialized as { type, message, stack }.
  serializers: { err: pino.stdSerializers.err },
});

// ---------------------------------------------------------------------------
// Prometheus metrics
// ---------------------------------------------------------------------------
const register = new client.Registry();
register.setDefaultLabels({ service: SERVICE_NAME });
client.collectDefaultMetrics({ register }); // process CPU, memory, event-loop lag, GC

// Every label below has a small, bounded set of values:
//   method      -> a known HTTP verb or "OTHER"
//   route       -> the Express route TEMPLATE (e.g. /api/users/:id), never the raw URL
//   status_code -> HTTP status code
// No user IDs, emails, raw URLs, correlation IDs or timestamps are used as labels.
const LABEL_NAMES = ['method', 'route', 'status_code'];

const httpRequestsTotal = new client.Counter({
  name: 'http_requests_total',
  help: 'Total HTTP requests, partitioned by method, route template and status code.',
  labelNames: LABEL_NAMES,
  registers: [register],
});

const httpRequestDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request latency in seconds (histogram, so p50/p95/p99 can be computed in PromQL).',
  labelNames: LABEL_NAMES,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 0.75, 1, 2, 5],
  registers: [register],
});

const httpRequestsInFlight = new client.Gauge({
  name: 'http_requests_in_flight',
  help: 'HTTP requests currently being processed.',
  registers: [register],
});

const KNOWN_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
const methodLabel = (method) => (KNOWN_METHODS.has(method) ? method : 'OTHER');

// Use the matched route template, not req.path, so /api/users/1 and /api/users/2
// share one time series. Unmatched paths (404s, scanners) collapse into one value.
const routeLabel = (req) =>
  req.route && req.route.path ? `${req.baseUrl || ''}${req.route.path}` : 'unmatched';

// Only accept a caller-supplied request ID if it looks sane; otherwise generate one.
const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------
const app = express();
app.disable('x-powered-by');

// Correlation ID + request logging + RED metrics, in one middleware.
app.use((req, res, next) => {
  const incoming = req.get('x-request-id');
  const correlationId =
    incoming && REQUEST_ID_PATTERN.test(incoming) ? incoming : crypto.randomUUID();

  req.correlationId = correlationId;
  req.log = logger.child({ correlationId });
  res.set('X-Request-Id', correlationId);

  // Don't instrument Prometheus' own scrape requests (every 5s) - they would
  // dominate the request-rate graph and dilute the error-rate ratio.
  if (req.path === '/metrics' || req.path === '/health') return next();
  const start = process.hrtime.bigint();
  httpRequestsInFlight.inc();

  let recorded = false;
  const record = () => {
    if (recorded) return;
    recorded = true;
    httpRequestsInFlight.dec();

    const durationSeconds = Number(process.hrtime.bigint() - start) / 1e9;
    // A connection closed before the response finished is recorded as 499.
    const statusCode = res.writableFinished ? res.statusCode : 499;
    const labels = {
      method: methodLabel(req.method),
      route: routeLabel(req),
      status_code: String(statusCode),
    };

    httpRequestsTotal.inc(labels);
    httpRequestDuration.observe(labels, durationSeconds);

    const err = res.locals.err;
    const level = statusCode >= 500 ? 'error' : statusCode >= 400 ? 'warn' : 'info';
    req.log[level](
      {
        method: req.method,
        path: req.path, // path only: query strings can carry PII
        route: labels.route,
        status_code: statusCode,
        duration_ms: Math.round(durationSeconds * 100000) / 100,
        user_agent: req.get('user-agent'),
        ...(err && { err }), // full stack trace on failures
      },
      err ? `request failed: ${err.message}` : 'request completed',
    );
  };

  res.on('finish', record);
  res.on('close', record);
  next();
});

app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

app.get('/api/fast', (req, res) => {
  res.json({ endpoint: 'fast', status: 'ok', correlationId: req.correlationId });
});

app.get('/api/slow', async (req, res) => {
  const delayMs = SLOW_DELAY_MS + Math.floor(Math.random() * 200); // 800-1000ms by default
  await sleep(delayMs);
  res.json({ endpoint: 'slow', status: 'ok', delay_ms: delayMs, correlationId: req.correlationId });
});

app.get('/api/error', (req, res, next) => {
  if (Math.random() < ERROR_PROBABILITY) {
    return next(new Error('Simulated failure: downstream inventory service returned an invalid response'));
  }
  res.json({ endpoint: 'error', status: 'ok', note: 'this request got lucky', correlationId: req.correlationId });
});

// Parameterized route: shows that the metric label stays "/api/users/:id"
// no matter how many different IDs are requested.
app.get('/api/users/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'id must be a positive integer', correlationId: req.correlationId });
  }
  res.json({ id, name: `Demo User ${id}`, correlationId: req.correlationId });
});

app.get('/metrics', async (req, res, next) => {
  try {
    res.set('Content-Type', register.contentType);
    res.end(await register.metrics());
  } catch (err) {
    next(err);
  }
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({ error: 'Not Found', correlationId: req.correlationId });
});

// Error handler: hand the error to the request logger (which writes ONE
// ERROR-level JSON line with the stack trace) and return a safe response.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  res.locals.err = err;
  const status = Number.isInteger(err.status) && err.status >= 400 ? err.status : 500;
  res.status(status).json({ error: 'Internal Server Error', correlationId: req.correlationId });
});

// ---------------------------------------------------------------------------
// Startup / shutdown
// ---------------------------------------------------------------------------
function start() {
  const server = app.listen(PORT, () => {
    logger.info({ port: PORT, error_probability: ERROR_PROBABILITY, slow_delay_ms: SLOW_DELAY_MS }, 'server started');
  });

  const shutdown = (signal) => {
    logger.info({ signal }, 'shutting down');
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  process.on('unhandledRejection', (reason) => {
    logger.error({ err: reason instanceof Error ? reason : new Error(String(reason)) }, 'unhandled promise rejection');
  });
  process.on('uncaughtException', (err) => {
    logger.fatal({ err }, 'uncaught exception - exiting');
    process.exit(1);
  });
}

if (require.main === module) start();

module.exports = { app, register };
