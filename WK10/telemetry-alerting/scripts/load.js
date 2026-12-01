#!/usr/bin/env node
'use strict';

/**
 * Synthetic traffic generator (no dependencies; Node 18+).
 *
 * Examples:
 *   node scripts/load.js --target /api/error --rps 20 --duration 150   # trigger HighErrorRate
 *   node scripts/load.js --target /api/slow  --rps 10 --duration 240   # trigger HighLatencyP95
 *   node scripts/load.js --target /api/fast,/api/slow --rps 5 --duration 60
 *
 * Options:
 *   --url       Base URL (default http://localhost:3000)
 *   --target    Path or comma-separated paths, used round-robin (default /api/error)
 *   --rps       Requests per second (default 20)
 *   --duration  Seconds to run (default 150)
 */

const { parseArgs } = require('node:util');

const { values } = parseArgs({
  options: {
    url: { type: 'string', default: 'http://localhost:3000' },
    target: { type: 'string', default: '/api/error' },
    rps: { type: 'string', default: '20' },
    duration: { type: 'string', default: '150' },
  },
});

const baseUrl = values.url.replace(/\/$/, '');
const targets = values.target.split(',').map((t) => t.trim()).filter(Boolean);
const rps = Math.max(1, Number(values.rps));
const durationSec = Math.max(1, Number(values.duration));

const counts = {};
let sent = 0;
let inFlight = 0;
const bump = (key) => { counts[key] = (counts[key] || 0) + 1; };

async function fire(path) {
  inFlight++;
  try {
    const res = await fetch(baseUrl + path, { signal: AbortSignal.timeout(5000) });
    await res.arrayBuffer(); // drain body
    bump(String(res.status));
  } catch (err) {
    bump(err.name === 'TimeoutError' ? 'timeout' : 'network_error');
  } finally {
    inFlight--;
  }
}

const summary = () => Object.entries(counts).map(([k, v]) => `${k}=${v}`).join(' ') || '(none yet)';

console.log(`Sending ${rps} req/s to ${targets.join(', ')} on ${baseUrl} for ${durationSec}s (Ctrl+C to stop)`);
const startedAt = Date.now();

const ticker = setInterval(() => {
  fire(targets[sent % targets.length]);
  sent++;
}, 1000 / rps);

const progress = setInterval(() => {
  const elapsed = Math.round((Date.now() - startedAt) / 1000);
  console.log(`[${elapsed}s] sent=${sent} in_flight=${inFlight} ${summary()}`);
}, 5000);

function finish() {
  clearInterval(ticker);
  clearInterval(progress);
  const wait = setInterval(() => {
    if (inFlight === 0) {
      clearInterval(wait);
      console.log(`Done. sent=${sent} ${summary()}`);
    }
  }, 100);
}

setTimeout(finish, durationSec * 1000);
process.on('SIGINT', () => { finish(); setTimeout(() => process.exit(0), 6000).unref(); });
