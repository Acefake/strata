import { readFileSync } from "node:fs";

const limits = { input: 50, switch: 100, streamPaint: 80, frame: 20 };
function read(path) {
  const rows = JSON.parse(readFileSync(path, "utf8"));
  if (!Array.isArray(rows) || !rows.length) throw Error("Missing samples");
  const { rounds, scenario: mode, seconds: duration } = rows[0];
  if (!Number.isSafeInteger(rounds) || rounds < 1 || rounds > rows.length ||
      !["S0-empty", "S0", "S1", "S1-search", "S2"].includes(mode)) throw Error("Invalid run metadata");
  const smoke = mode.startsWith("S0") ? rounds < 10 : rounds < 5 || duration !== 60;
  console.log(smoke ? "SMOKE ONLY" : "BROWSER REPLAY", rows[0].build, mode, rounds, duration);
  const groups = new Map();
  const counts = Array.from({length: rounds}, () => new Map());
  for (const row of rows) {
    const { build, device, scenario, seconds, metric, unit, run, value, samples } = row;
    if (!build || build !== rows[0].build || !device || device !== rows[0].device ||
        scenario !== mode || duration !== seconds || row.rounds !== rounds || run > rounds ||
        !metric || !unit ||
        !Number.isInteger(seconds) || seconds < 1 || !Number.isInteger(samples) || samples < 1 ||
        !Number.isInteger(run) || run < 1 || !Number.isFinite(value) || value < 0) throw Error("Invalid sample");
    const key = JSON.stringify([device, scenario, seconds, metric, unit]);
    if (!groups.has(key)) groups.set(key, new Map());
    const runs = groups.get(key);
    if (runs.has(run)) throw Error("Duplicate sample " + key);
    runs.set(run, value);
    counts[run - 1].set(metric, row);
  }
  const ticks = duration * 20;
  const expected = { pageReady: 1 };
  if (!mode.startsWith("S0")) Object.assign(expected, {
    lag: ticks, streamBatch: ticks, switch: Math.ceil((ticks - 6) / 24),
    frame: null, streamPaint: null, input: null, rootMutations: 1, elapsed: 1,
    missing: 1, interrupted: 1, inputLost: 1,
  });
  if (mode === "S2") expected.rows = 20;
  for (const run of counts) {
    for (const [metric, count] of Object.entries(expected)) {
      const sample = run.get(metric);
      if (!sample || (count !== null && sample.samples !== count)) throw Error("Incomplete " + metric);
    }
    if (mode.startsWith("S0")) continue;
    const visibleTicks = Math.floor(ticks / 48) * 24 +
      Math.min(ticks % 48, 7) + Math.max(0, ticks % 48 - 31);
    if (run.get("input").samples + run.get("inputLost").value !== Math.ceil(ticks / 12) ||
        run.get("streamPaint").samples + run.get("interrupted").value + run.get("missing").value !==
        visibleTicks * (mode === "S2" ? 8 : 4)) throw Error("Incomplete event samples");
    if (run.get("missing").value || run.get("inputLost").value) process.exitCode = 2;
  }
  for (const runs of groups.values()) if (runs.size !== rounds) throw Error("Missing round");
  return groups;
}
function median(values) {
  const sorted = [...values].sort((a,b) => a - b);
  return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
}
const base = read(process.argv[2]);
const next = read(process.argv[3]);
if (base.size !== next.size) throw Error("Metric set mismatch");
for (const [key, before] of base) {
  const after = next.get(key);
  if (!after || before.size !== after.size || [...before.keys()].some(i => !after.has(i))) {
    throw Error("Incompatible runs " + key);
  }
  const [, scenario, , metric, unit] = JSON.parse(key);
  const a = median(before.values()), b = median(after.values());
  const delta = a ? ((b/a - 1) * 100).toFixed(2) + "%" : b ? "new" : "0%";
  const over = scenario.startsWith("S1") && unit === "ms" && b > limits[metric];
  const regression = b > a * 1.05;
  const worst = Math.max(...after.values());
  console.log(scenario, metric, unit, a.toFixed(2), b.toFixed(2), delta,
    "worst", worst.toFixed(2), over ? "OVER" : "", regression ? "RECHECK" : "",
    "runs", [...after].map(([i,v]) => i + "=" + v.toFixed(2)).join(","));
  if (over || regression) process.exitCode = 2;
}
