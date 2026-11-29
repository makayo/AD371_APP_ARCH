const express = require("express");
const Redis = require("ioredis");

const app = express();
const PORT = process.env.PORT || 3000;
const redis = new Redis(process.env.REDIS_URL || "redis://localhost:6379", {
  maxRetriesPerRequest: 1,
  connectTimeout: 2000,
  retryStrategy: (times) => Math.min(times * 200, 2000),
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

app.get("/health", (req, res) => {
  res.json({
    status: "ok",
    instance: process.env.HOSTNAME || "local",
  });
});

app.get("/api/data/:id", async (req, res) => {
  const id = req.params.id;
  const key = `data:${id}`;

  try {
    const cached = await redis.get(key);

    if (cached !== null) {
      res.set("X-Cache", "HIT");
      return res.json(JSON.parse(cached));
    }

    // Simulate an expensive database operation
    await sleep(500);

    const data = {
      id,
      value: `Computed result for ${id}`,
      instance: process.env.HOSTNAME || "local",
    };

    // Cache result for 60 seconds
    await redis.set(key, JSON.stringify(data), "EX", 60);

    res.set("X-Cache", "MISS");
    return res.json(data);
  } catch (error) {
    console.error("Redis/cache error:", error.message);
    return res.status(503).json({
      error: "Service temporarily unavailable",
    });
  }
});


app.get("/api/compute", (req, res) => {
  const crypto = require("crypto");

  const result = crypto.pbkdf2Sync(
    "scalability-test",
    "cpu-load",
    150000,
    32,
    "sha256"
  );

  res.json({
    status: "completed",
    result: result.toString("hex").slice(0, 16),
    instance: process.env.HOSTNAME || "local"
  });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`API listening on port ${PORT}`);
});
