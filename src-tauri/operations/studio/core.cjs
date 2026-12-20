const schema = {
  ...require("./schema.json"),
  tiktok: {
    "upload-video": {
      file: [true],
      title: [true],
      tags: [false],
      schedule: [false],
    },
  },
};
function args({ platform, id, action, fields }) {
  const spec = schema[platform]?.[action];
  if (
    !Object.hasOwn(schema, platform) ||
    !spec ||
    !action.startsWith("upload-") ||
    !/^[-a-zA-Z0-9_]{1,60}$/.test(id)
  )
    throw Error("无效账号或操作");
  const out = [platform, action, "--account", id];
  if (
    fields.schedule &&
    (fields.draft ||
      !(Date.parse(fields.schedule.replace(" ", "T")) > Date.now()))
  )
    throw Error("排期必须在未来且不能保存为草稿");
  for (const [key, [required, flag, choices]] of Object.entries(spec)) {
    const v = fields[key];
    if (!v) {
      if (required) throw Error("缺少 " + key);
      continue;
    }
    if (flag) {
      if (v !== true) throw Error(key);
      out.push("--" + key);
      continue;
    }
    if (
      typeof v !== "string" ||
      !v.trim() ||
      v.startsWith("-") ||
      (choices && !choices.map(String).includes(v))
    )
      throw Error("参数无效 " + key);
    const values = key === "images" ? v.split("\n") : [v];
    if (values.some((x) => !x.trim() || x.startsWith("-"))) throw Error(key);
    out.push("--" + key, ...values);
  }
  if (platform === "tiktok") return ["实验性预演，不会提交", ...out];
  return out;
}
const metrics = "播放 阅读 点赞 评论 分享 收藏 粉丝".split(" ");
function ingest(old, rows, accounts) {
  const map = new Map();
  for (const original of [...old, ...rows]) {
    const a = accounts.find(
      (y) => y.id === original.id && y.platform === original.platform,
    );
    if (
      !a ||
      (a.off && !old.includes(original)) ||
      (original.binding && original.binding !== a.binding) ||
      (original.remote && original.remote !== a.remote) ||
      original.external ||
      original.owner === "external"
    )
      throw Error("记录无归属或属于外部样本");
    const x = {
      ...original,
      binding: a.binding,
      remote: a.remote || undefined,
    };
    if (
      !accounts.some((a) => a.platform === x.platform && a.id === x.id) ||
      !/^\d{4}-\d\d-\d\d$/.test(x.date) ||
      !["后台累计", "作品累计", "当日新增"].includes(x.scope) ||
      typeof x.source !== "string" ||
      !x.source.trim() ||
      (x.work != null && typeof x.work !== "string") ||
      !Number.isFinite(Date.parse(x.date)) ||
      new Date(x.date).toISOString().slice(0, 10) !== x.date ||
      (x.scope === "作品累计" && !x.work)
    )
      throw Error("请核对账号、日期、范围、来源和作品 ID");
    for (const k of metrics)
      if (x[k] != null && !Number.isSafeInteger(x[k]))
        throw Error(k + " 必须是整数");
    const signature = JSON.stringify([
      x.platform,
      x.id,
      x.date,
      x.scope,
      x.source,
      x.work || "",
    ]);
    map.set(signature, { ...map.get(signature), ...x });
  }
  return [...map.values()].sort((a, b) => a.date.localeCompare(b.date));
}
function trend(rows, key, start, end, weekly = false) {
  const groups = new Map();
  for (const x of rows) {
    const name = JSON.stringify([x.platform, x.id, x.scope, x.source, x.work]);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(x);
  }
  return [...groups].map(([name, data]) => {
    const samples = data.filter((x) => x.date >= start && x.date <= end),
      last = samples.at(-1)?.[key],
      base = data.find(
        (x) => Date.parse(x.date) === Date.parse(start) - 86400000,
      )?.[key];
    const length = Date.parse(end) - Date.parse(start) + 86400000;
    const previous = data
      .filter(
        (x) =>
          x.date < start && Date.parse(x.date) >= Date.parse(start) - length,
      )
      .at(-1)?.[key];
    const points = weekly
      ? [
          ...new Map(
            samples.map((x) => [
              Math.floor((Date.parse(x.date) / 86400000 + 3) / 7),
              x,
            ]),
          ).values(),
        ]
      : samples;
    return {
      previous,
      name: JSON.parse(name).filter(Boolean).join(" · "),
      points,
      last,
      delta:
        samples.at(-1)?.date === end &&
        last != null &&
        base != null &&
        data[0].scope !== "当日新增"
          ? last - base
          : null,
    };
  });
}
module.exports = { args, ingest, trend, metrics, rank, totals };
function rank(rows, metric = "点赞") {
  if (!metrics.includes(metric) || !Array.isArray(rows))
    throw Error("样本格式错误");
  const unique = new Map();
  for (const x of rows) {
    if (
      !Object.hasOwn(schema, x.platform) ||
      !["author", "work", "title", "source"].every(
        (k) => typeof x[k] === "string" && x[k].trim(),
      ) ||
      (x[metric] != null && !Number.isSafeInteger(x[metric]))
    )
      throw Error("需平台、作者 ID、作品 ID、标题和来源");
    unique.set(JSON.stringify([x.platform, x.author, x.work, x.source]), x);
  }
  const groups = new Map();
  for (const x of unique.values()) {
    const id = JSON.stringify([x.platform, x.author, x.source]);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(x);
  }
  return [...groups.values()].map((items) => {
    const known = items
      .filter((x) => x[metric] != null)
      .sort((a, b) => b[metric] - a[metric]);
    const { platform, author, source } = items[0];
    return {
      platform,
      author,
      source,
      metric,
      samples: items.length,
      missing: items.length - known.length,
      top: known.slice(0, 10).map((x) => ({
        title: x.title,
        work: x.work,
        value: x[metric],
        date: x.date,
        transcript: x.transcript,
      })),
    };
  });
}
function totals(rows, metric, end) {
  const groups = new Map();
  for (const x of rows) {
    if (x.scope !== "后台累计" || x.date !== end || x.work || x[metric] == null)
      continue;
    const k = JSON.stringify([x.platform, x.source, x.date]);
    if (!groups.has(k)) groups.set(k, new Map());
    groups.get(k).set(x.remote || x.binding || x.id, x[metric]);
  }
  return [...groups].map(([k, g]) => ({
    name: JSON.parse(k).join(" · "),
    count: g.size,
    value: [...g.values()].reduce((a, b) => a + b, 0),
  }));
}
