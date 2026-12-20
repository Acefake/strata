const { metrics, rank } = require("./core.cjs");
function describe(title, source, items) {
  const stats = {};
  for (const metric of metrics.filter((k) => k !== "粉丝")) {
    const values = items
      .filter((w) => Number.isSafeInteger(w[metric]))
      .sort((a, b) => b[metric] - a[metric]);
    if (!values.length) continue;
    const total = values.reduce((s, w) => s + w[metric], 0);
    stats[metric] = {
      有数据的作品: values.length,
      合计: total,
      篇均: Math.round((total / values.length) * 10) / 10,
      最高: values[0][metric],
      代表作: values[0].title,
    };
  }
  const primary = Object.keys(stats)[0];
  const ordered = primary
    ? items
        .filter((x) => Number.isFinite(x[primary]))
        .sort((a, b) => b[primary] - a[primary])
    : items;
  return {
    title,
    来源: source,
    作品数: items.length,
    指标: primary ? stats : "暂无互动数据",
    [primary ? primary + "排行 · 前十" : "作品样本"]: ordered
      .slice(0, 10)
      .map((w) => ({
        title: w.title,
        ...Object.fromEntries(
          Object.keys(stats)
            .filter((k) => Number.isFinite(w[k]))
            .map((k) => [k, w[k]]),
        ),
      })),
  };
}
function accountReport(account, label, works, rows) {
  const belongs = (x) =>
    x.platform === account.platform &&
    x.id === account.id &&
    x.binding === account.binding;
  const active = works.filter((w) => belongs(w) && w.state === "已发表");
  const groups = new Map();
  const titles = new Map(active.map((w) => [w.work, w.fields.title]));
  const samples = rows.filter(belongs);
  for (const row of samples) {
    if (!groups.has(row.source)) groups.set(row.source, new Map());
    const group = groups.get(row.source);
    const id = row.scope === "作品累计" ? row.work : row.scope;
    if (!group.has(id) || row.date >= group.get(id).date) group.set(id, row);
  }
  const reports = [];
  if (active.length)
    reports.push(
      describe(
        label,
        "已发表作品 · 当前记录",
        active.map((w) => ({
          ...w.metrics,
          title: w.fields.title || w.work || "未命名作品",
        })),
      ),
    );
  for (const [source, group] of groups) {
    const list = [...group.values()].filter(
      (x) => x.scope === "作品累计" && (x.importId || !active.length),
    );
    if (list.length)
      reports.push(
        describe(
          label,
          source + " · 每项最新记录",
          list.map((x) => ({
            ...x,
            title: titles.get(x.work) || x.title || x.work,
          })),
        ),
      );
    for (const scope of ["后台累计", "当日新增"]) {
      const x = group.get(scope);
      if (x)
        reports.push({
          title: label,
          来源: source,
          日期: x.date,
          范围: scope,
          ...Object.fromEntries(
            metrics.filter((k) => Number.isFinite(x[k])).map((k) => [k, x[k]]),
          ),
        });
    }
  }
  if (!reports.length)
    throw Error("该账号暂无数据，请先同步作品或导入授权样本");
  return reports;
}
function sampleReport(platform, text) {
  let items;
  try {
    items = JSON.parse(text);
  } catch {
    throw Error("请粘贴有效的 JSON 样本数组");
  }
  if (!Array.isArray(items)) throw Error("请使用样本数组");
  const groups = new Map();
  for (const x of items) {
    if (x?.platform !== platform) continue;
    for (const metric of metrics)
      if (x[metric] != null && !Number.isSafeInteger(x[metric]))
        throw Error(metric + " 需要整数");
    rank([x]);
    const key = JSON.stringify([x.author, x.source]);
    if (!groups.has(key)) groups.set(key, new Map());
    const current = groups.get(key).get(x.work);
    if (!current || (x.date || "") >= (current.date || ""))
      groups.get(key).set(x.work, x);
  }
  if (!groups.size) throw Error("未找到所选平台的样本，请检查 platform 字段");
  return [...groups.values()].map((group) => {
    const list = [...group.values()];
    return describe(list[0].author, platform + " · " + list[0].source, list);
  });
}
// Earlier account reports shared kind 5 with external author reports.
function isExternalReport(report) {
  if (report.kind && report.kind !== 5) return false;
  try {
    const rows = JSON.parse(report.result);
    return (
      !Array.isArray(rows) ||
      !rows.some(
        (row) =>
          row?.来源 === "已发表作品 · 当前记录" ||
          String(row?.来源).endsWith(" · 每项最新记录") ||
          ["后台累计", "当日新增"].includes(row?.范围),
      )
    );
  } catch {
    return true;
  }
}
module.exports = { sampleReport, accountReport, isExternalReport };
