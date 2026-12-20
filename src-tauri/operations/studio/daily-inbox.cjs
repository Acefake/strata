const fs = require("node:fs"),
  path = require("node:path");
const { snapshotPatch, source } = require("./daily.cjs");
module.exports = function consume(dir, db, persist) {
  const inbox = path.join(dir, "daily-inbox");
  if (!fs.existsSync(inbox)) return null;
  let changed = false;
  for (const name of fs.readdirSync(inbox).sort()) {
    if (
      !/^(?:\d{4}-\d\d-\d\d-[a-f0-9-]{36}\.json|[a-f0-9-]{36}\.error)$/.test(
        name,
      )
    )
      continue;
    const file = path.join(inbox, name);
    try {
      const { binding, date, captured, result } = JSON.parse(
        fs.readFileSync(file, "utf8"),
      );
      const x = db.accounts.find(
        (a) => a.binding === binding && a.platform === "tencent" && !a.off,
      );
      if (x?.autoSync && !result) {
        x.syncError = "每日同步失败，请检查授权或网络";
        persist();
        changed = true;
      } else if (
        x &&
        result?.remote === x.remote &&
        !db.rows.some(
          (r) =>
            r.binding === binding &&
            r.source === source &&
            r.date === date &&
            r.captured >= captured,
        )
      ) {
        Object.assign(db, snapshotPatch(db, x, result, date, captured));
        if (
          !db.rows.some(
            (r) =>
              r.binding === binding &&
              r.source === source &&
              r.captured > captured,
          )
        ) {
          x.lastSync = new Date(captured).toLocaleString();
          x.syncError = "";
        }
        persist();
        changed = true;
      }
      fs.unlinkSync(file);
    } catch {
      /* Leave incomplete imports available for retry. */
    }
  }
  return changed ? db : null;
};
