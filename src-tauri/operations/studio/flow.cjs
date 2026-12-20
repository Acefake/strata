const { active, snapshot } = require("./boundaries.cjs");
async function batch(jobs, { accounts, journal, record, confirm, send }) {
  if (!Array.isArray(jobs) || !jobs.length || jobs.length > 30)
    throw Error("请选择 1 至 30 项");
  const plan = [],
    seen = new Set(),
    results = [];
  for (const job of jobs) {
    const account = active(accounts(), job);
    if (
      !Object.hasOwn(require("./schema.json"), account.platform) ||
      (account.platform === "tencent" && !account.remote) ||
      (account.platform === "facebook-page" && !job.fields.page)
    )
      throw Error("请核实平台注册、视频号身份或主页名称");
    const item = await snapshot(job, account);
    if (
      seen.has(item.hash) ||
      (journal[item.hash] && !journal[item.hash].retry)
    ) {
      results.push({ id: job.id, state: "重复或结果未知，已拦截" });
      continue;
    }
    seen.add(item.hash);
    plan.push({ ...item, account, job });
  }
  if (!plan.length) return results;
  if (
    !(await confirm(
      plan
        .map(
          (x) =>
            (x.account.remote || x.account.id) +
            " " +
            (x.account.pageId || "") +
            (x.account.platform === "tencent"
              ? ""
              : " 无自动回读，需人工核验，不会自动重发") +
            " · " +
            x.argv.join(" "),
        )
        .join("\n\n"),
    ))
  )
    return "已取消";
  for (const { hash, job, account, argv, full } of plan) {
    const entry = {
      key: job.platform + "/" + job.id,
      binding: account.binding,
      title: job.fields.title,
      time: new Date().toISOString(),
    };
    try {
      const current = active(accounts(), job);
      if (
        current.remote !== account.remote ||
        (await snapshot(job, current)).full !== full
      )
        throw Error();
    } catch {
      if (journal[hash] && !journal[hash].retry) continue;
      record(hash, {
        ...entry,
        state: "文件或身份已变化，未发送",
        retry: true,
      });
      results.push(journal[hash]);
      continue;
    }
    if (journal[hash] && !journal[hash].retry) continue;
    active(accounts(), job);
    record(hash, { ...entry, state: "结果未知，待人工核验" });
    try {
      const { receipt, manual } = await send(account, argv, full);
      if (manual)
        record(hash, { ...entry, state: "已提交，待人工核验，不会自动重发" });
      if (receipt)
        record(hash, {
          ...entry,
          state: "已回读 · " + receipt.state,
          work: receipt.work,
        });
    } catch {}
    results.push(journal[hash]);
  }
  return results;
}
module.exports = { batch };
