const Redis = require("ioredis");
const assert = require("node:assert/strict");

const redis = new Redis(
  process.env.REDIS_URL || "redis://localhost:6379"
);

const base = process.env.API_URL || "http://localhost:8080";

async function run() {
  const id = `qa-${Date.now()}`;
  const key = `data:${id}`;

  try {
    const health = await fetch(`${base}/health`);
    assert.equal(health.status, 200);
    console.log("PASS: API health check");

    const startMiss = performance.now();
    const miss = await fetch(`${base}/api/data/${id}`);
    const missMs = performance.now() - startMiss;

    assert.equal(miss.status, 200);
    assert.equal(miss.headers.get("x-cache"), "MISS");
    console.log(`PASS: Cache MISS (${missMs.toFixed(1)} ms)`);

    const startHit = performance.now();
    const hit = await fetch(`${base}/api/data/${id}`);
    const hitMs = performance.now() - startHit;

    assert.equal(hit.status, 200);
    assert.equal(hit.headers.get("x-cache"), "HIT");
    assert.ok(hitMs < missMs);
    console.log(`PASS: Cache HIT (${hitMs.toFixed(1)} ms)`);

    const ttl = await redis.ttl(key);
    assert.ok(ttl > 0 && ttl <= 60);
    console.log(`PASS: Redis TTL (${ttl}s remaining)`);

    const instances = new Set();

    for (let i = 0; i < 20; i++) {
      const response = await fetch(`${base}/health`);
      assert.equal(response.status, 200);

      const body = await response.json();
      instances.add(body.instance);
    }

    assert.ok(instances.size >= 2);
    console.log(`PASS: Load balancing (${instances.size} instances)`);

    const compute = await fetch(`${base}/api/compute`);
    assert.equal(compute.status, 200);
    console.log("PASS: CPU compute endpoint");

    console.log("\nALL AUTOMATED QA TESTS PASSED");
  } finally {
    await redis.quit();
  }
}

run().catch(error => {
  console.error("QA FAILED:", error.message);
  process.exitCode = 1;
});
