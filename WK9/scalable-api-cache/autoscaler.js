const { execFileSync } = require("child_process");

const MIN = 2;
const MAX = 6;
const TARGET_CPU = 50;
const SCALE_DOWN_CPU = 15;
const CHECK_INTERVAL = 5000;
const SCALE_UP_COOLDOWN = 15000;
const SCALE_DOWN_COOLDOWN = 45000;

let lastScale = Date.now();
let lowCpuSince = null;
let busy = false;

function docker(args) {
  return execFileSync("docker", args, {
    encoding: "utf8",
    timeout: 30000
  }).trim();
}

function getReplicas() {
  const output = docker(["compose", "ps", "--format", "json"]);
  if (!output) return [];

  const rows = output.startsWith("[")
    ? JSON.parse(output)
    : output.split("\n").map(line => JSON.parse(line));

  return rows.filter(
    row => row.Service === "api" && row.State === "running"
  );
}

function getAverageCPU(replicas) {
  const names = replicas.map(replica => replica.Name);
  if (!names.length) return null;

  const output = docker([
    "stats",
    "--no-stream",
    "--format",
    "{{.Name}}|{{.CPUPerc}}",
    ...names
  ]);

  const values = output.split("\n").map(line => {
    const parts = line.split("|");
    return Number.parseFloat(parts[1]);
  });

  if (
    values.length !== names.length ||
    values.some(value => !Number.isFinite(value))
  ) {
    return null;
  }

  return values.reduce((a, b) => a + b, 0) / values.length;
}

function scale(count) {
  console.log(`Scaling API to ${count} replicas`);

  execFileSync("docker", [
    "compose",
    "up",
    "-d",
    "--no-build",
    "--scale",
    `api=${count}`
  ], {
    stdio: "inherit",
    timeout: 120000
  });

  lastScale = Date.now();
  lowCpuSince = null;
}

function check() {
  if (busy) return;
  busy = true;

  try {
    const replicas = getReplicas();
    const count = replicas.length;
    const cpu = getAverageCPU(replicas);

    if (cpu === null) {
      console.log("CPU metrics unavailable");
      return;
    }

    console.log(
      `[${new Date().toLocaleTimeString()}] ` +
      `Replicas: ${count} | Average CPU: ${cpu.toFixed(1)}%`
    );

    const elapsed = Date.now() - lastScale;

    if (cpu >= TARGET_CPU) {
      lowCpuSince = null;

      if (count < MAX && elapsed >= SCALE_UP_COOLDOWN) {
        scale(count + 1);
      }
    } else if (cpu < SCALE_DOWN_CPU) {
      if (lowCpuSince === null) {
        lowCpuSince = Date.now();
      }

      if (
        count > MIN &&
        elapsed >= SCALE_DOWN_COOLDOWN &&
        Date.now() - lowCpuSince >= SCALE_DOWN_COOLDOWN
      ) {
        scale(count - 1);
      }
    } else {
      lowCpuSince = null;
    }
  } catch (error) {
    console.error("Autoscaler error:", error.message);
  } finally {
    busy = false;
  }
}

console.log("CPU Auto-Scaler Started");
console.log(`Target: ${TARGET_CPU}% | Replicas: ${MIN}-${MAX}`);
console.log("Press Ctrl+C to stop monitoring.");

check();
setInterval(check, CHECK_INTERVAL);
