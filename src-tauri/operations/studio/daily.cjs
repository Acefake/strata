// A daily snapshot belongs to a single binding, remote identity and local date.
const { ingest } = require("./core.cjs");
const source = "视频号后台 · 本机日界";
function localDay(d = new Date()) {
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}
function snapshotPatch(db, x, result, date, captured = Date.now()) {
  if (
    !x.remote ||
    result.remote !== x.remote ||
    x.platform !== "tencent" ||
    !db.accounts.some(
      (a) => a.binding === x.binding && a.remote === x.remote && !a.off,
    )
  )
    throw Error("身份不符");
  const common = {
    platform: x.platform,
    id: x.id,
    binding: x.binding,
    date,
    source,
    captured,
  };
  const works = new Map(db.works.map((w) => [w.uid, w]));
  const rows = [
    {
      ...common,
      scope: "后台累计",
      粉丝: result.fans ?? null,
      publishedCount: result.items.filter((w) => w.state === "已发表").length,
    },
  ];
  const reports = result.reports || [];
  // Older ranges may be padded with zeros, including before the first
  // verifiable day. Do not treat a long unverified prefix as activity.
  const firstActivity = reports
    .filter((r) => r.fans !== 0 || r.views !== 0)
    .map((r) => r.date)
    .sort()[0];
  const floor = new Date(Date.parse(date) - 365 * 86400000)
    .toISOString()
    .slice(0, 10);
  for (const r of reports) {
    if (r.date < floor && (!firstActivity || r.date < firstActivity)) continue;
    rows.push({
      ...common,
      date: r.date,
      scope: "当日新增",
      official: true,
      粉丝: r.fans,
      播放: r.views,
    });
  }
  const newer = db.rows.some(
    (r) =>
      r.binding === x.binding &&
      r.source === source &&
      (r.date > date || r.captured > captured),
  );
  for (const w of result.items) {
    if (!w.work) throw Error("缺少作品 ID");
    const uid = JSON.stringify([x.platform + "/" + x.id, w.work]);
    if (!newer)
      works.set(uid, {
        ...common,
        uid,
        work: w.work,
        state: w.state,
        metrics: w.metrics,
        date: w.date,
        cover: w.cover || works.get(uid)?.cover,
        action: "upload-video",
        fields: { title: w.title, schedule: w.schedule },
      });
    if (w.state === "已发表")
      rows.push({
        ...common,
        scope: "作品累计",
        work: w.work,
        publishedAt: w.stamp,
        ...w.metrics,
      });
  }
  const keep = db.rows.filter(
    (r) =>
      !(
        r.source === source &&
        r.binding === x.binding &&
        r.date === date &&
        !r.official
      ),
  );
  return { works: [...works.values()], rows: ingest(keep, rows, db.accounts) };
}

function dailyChanges(days, start, end) {
  const reports = days.filter((d) => d.daily?.official);
  if (reports.length) {
    const index = new Map(reports.map((d) => [d.date, d.daily]));
    const first = Math.max(Date.parse(start), Date.parse(reports[0].date));
    const last = Math.min(Date.parse(end), Date.parse(reports.at(-1).date));
    const points = [];
    for (let t = first; t <= last; t += 86400000) {
      const date = new Date(t).toISOString().slice(0, 10),
        r = index.get(date);
      points.push({ date, fans: r?.粉丝 ?? null, reads: r?.播放 ?? null });
    }
    return points;
  }
  const index = new Map(days.map((d) => [d.date, d]));
  const points = [];
  const day = 86400000;
  const last = Math.min(Date.parse(end), Date.parse(days.at(-1)?.date));
  for (
    let t = Math.max(Date.parse(start), Date.parse(days[0]?.date) - 6 * day);
    t <= last;
    t += day
  ) {
    const date = new Date(t).toISOString().slice(0, 10);
    const a = index.get(new Date(t - day).toISOString().slice(0, 10)),
      b = index.get(date);
    let fans = null,
      reads = null;
    if (b) {
      fans = b.daily?.粉丝 ?? null;
      reads = b.daily?.阅读 ?? null;
      if (a) {
        if (fans == null && a.account.粉丝 != null && b.account.粉丝 != null)
          fans = b.account.粉丝 - a.account.粉丝;
        if (reads == null && a.account.阅读 != null && b.account.阅读 != null)
          reads = b.account.阅读 - a.account.阅读;
        if (
          reads == null &&
          (a.posts.size || a.account.publishedCount === 0) &&
          (b.posts.size || b.account.publishedCount === 0)
        ) {
          let sum = 0,
            valid = true;
          for (const id of a.posts.keys()) if (!b.posts.has(id)) valid = false;
          for (const [id, r] of b.posts) {
            const prev = a.posts.get(id);
            const fresh =
              !prev &&
              r.publishedAt &&
              (a.account.captured
                ? r.publishedAt * 1000 > a.account.captured
                : localDay(new Date(r.publishedAt * 1000)) === date);
            if (r.阅读 == null || (!fresh && prev?.阅读 == null)) {
              valid = false;
              break;
            }
            sum += r.阅读 - (fresh ? 0 : prev.阅读);
          }
          if (valid) reads = sum;
        }
      }
    }
    points.push({ date, fans, reads });
  }
  return points;
}
function lastReport(db, x) {
  return (
    db.rows
      .filter(
        (r) => r.binding === x.binding && r.source === source && r.official,
      )
      .at(-1)?.date || ""
  );
}
module.exports = { lastReport, snapshotPatch, localDay, dailyChanges, source };
