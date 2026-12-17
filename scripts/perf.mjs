import { chromium } from "playwright-core";
import { DatabaseSync } from "node:sqlite";
import { access, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { cpus, platform } from "node:os";
import { fixture, historyMessage } from "../src/perf/fixtures.ts";
import { installReplay, replay } from "../src/perf/replay.ts";
import { p95 } from "../src/perf/marks.ts";
import { checkWorkspace } from "./check-workspace.mjs";
import { checkResend } from "./check-resend.mjs";

const [build, output, folder, scenario = "S1", rounds = "5", duration = "60"] = process.argv.slice(2);
const checkingResend = build === "--check-resend";
const checkingWorkspace = build === "--check-workspace";
const dist = (checkingResend || checkingWorkspace ? output : folder) || "dist";
if (!build || !output || !["S0-empty","S0","S1","S1-search","S2"].includes(scenario)
    || ![rounds, duration].every(x => Number.isSafeInteger(+x) && +x > 0)) {
  throw Error("npm run perf -- build output.json [dist] [S0-empty|S0|S1|S1-search|S2] [rounds] [seconds]");
}
const db = new DatabaseSync(":memory:");
db.exec("CREATE TABLE messages(id INTEGER PRIMARY KEY, body TEXT)");
if (scenario === "S2") {
  const insert = db.prepare("INSERT INTO messages VALUES (?,?)");
  db.exec("BEGIN");
  for (let i = 0; i < 100000; i++) insert.run(i, JSON.stringify(historyMessage(i)));
  db.exec("COMMIT");
}
const history = db.prepare("SELECT body FROM messages WHERE id < ? ORDER BY id DESC LIMIT 50");
const rows = [];
const browser = await chromium.launch({ channel: process.env.PERF_BROWSER || "chrome" });
try {
  const device = [platform(), cpus()[0].model, browser.version(), "headless-1440x900"].join("/");
  for (let run = 0; run <= +rounds; run++) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", e => { errors.push(e); console.error(e.message.slice(0, 160)); });
    await page.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== "https://bench.invalid") return route.abort();
      const path = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
      if (!/^[\w./-]+$/.test(path) || path.includes("..")) return route.abort();
      const file = join(dist, path);
      try { await access(file); } catch { return route.abort(); }
      return route.fulfill({ path: file });
    });
    await page.exposeFunction("historyPage", before =>
      history.all(before).reverse().map(row => JSON.parse(row.body)));
    await page.addInitScript(installReplay, fixture(scenario));
    await page.goto("https://bench.invalid/");
    await page.waitForSelector(scenario.startsWith("S0") ? "#app > *" : "#group-chat-input", { timeout: 8000 });
    if (checkingResend || checkingWorkspace) {
      if (checkingResend) await checkResend(page);
      else await checkWorkspace(page);
      if (errors.length) throw errors[0];
      break;
    }
    const samples = await page.evaluate(replay, { scenario, ticks: Number(duration) * 20 });
    if (errors.length) throw errors[0];
    if (!scenario.startsWith("S0") && !samples.streamPaint?.length) throw Error("Missing stream paints");
    for (const [metric, values] of Object.entries(samples)) {
      if (run) rows.push({ build, device, scenario, run, metric, value: p95(values),
        unit: ["rows","rootMutations","missing","interrupted","inputLost"].includes(metric) ? "count" : "ms",
        seconds: +duration, rounds: +rounds, samples: values.length });
    }
    console.log(scenario, run, Object.fromEntries(Object.entries(samples).map(([k,v]) => [k, +p95(v).toFixed(2)])));
    await context.close();
  }
  if (!checkingResend && !checkingWorkspace) await writeFile(output, JSON.stringify(rows, null, 2), { flag: "wx" });
} finally {
  await browser.close();
  db.close();
}
