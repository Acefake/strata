// launchd writes a private inbox. Only the operations service writes the live workspace.
const fs = require("node:fs"),
  path = require("node:path");
const { localDay } = require("./daily.cjs");
const { local } = require("./services.cjs");
const dir = path.join(
  require("os").homedir(),
  "Library/Application Support/yybox",
);
const inbox = path.join(dir, "daily-inbox");
const read = () =>
  JSON.parse(fs.readFileSync(path.join(dir, "workspace.json"), "utf8"));
function write(target, value) {
  const tmp = target + "." + process.pid + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 });
  fs.renameSync(tmp, target);
}
async function run() {
  fs.mkdirSync(inbox, { recursive: true, mode: 0o700 });
  const force = process.argv.includes("--now");
  for (const x of read().accounts) {
    if (
      x.platform !== "tencent" ||
      !x.remote ||
      x.off ||
      !x.autoSync ||
      !/^[a-f0-9-]{36}$/.test(x.binding)
    )
      continue;
    const now = new Date(),
      date = localDay(now);
    const stamp = path.join(inbox, x.binding + ".stamp");
    const last = fs.existsSync(stamp)
      ? JSON.parse(fs.readFileSync(stamp, "utf8"))
      : null;
    const evening = now.getHours() * 60 + now.getMinutes() >= 1430;
    if (!force && last?.date === date && (last.evening || !evening)) continue;
    if (
      !force &&
      !evening &&
      last &&
      last.date ===
        localDay(
          new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1),
        ) &&
      last.evening
    )
      continue;
    const failure = path.join(inbox, x.binding + ".error");
    try {
      const result = await local(
        "sau",
        "backend.py",
        [
          "tencent",
          x.id,
          "sync",
          x.remote,
          path.join(dir, "covers"),
          require("./daily.cjs").lastReport(read(), x),
        ],
        null,
      );
      if (
        result.remote !== x.remote ||
        !read().accounts.some(
          (a) =>
            a.binding === x.binding &&
            a.remote === x.remote &&
            a.autoSync &&
            !a.off,
        )
      )
        continue;
      const captured = Date.now(),
        day = localDay(new Date(captured));
      write(path.join(inbox, day + "-" + x.binding + ".json"), {
        binding: x.binding,
        date: day,
        captured,
        result,
      });
      // Keep the works but retry the report on the next scheduled run.
      if (!result.reports?.length) {
        process.exitCode = 1;
        continue;
      }
      write(stamp, { date: day, evening: day === date && evening });
      fs.rmSync(failure, { force: true });
    } catch {
      write(failure, { binding: x.binding, captured: Date.now() });
      process.exitCode = 1;
    }
  }
}
run().catch(() => {
  process.exitCode = 1;
});
