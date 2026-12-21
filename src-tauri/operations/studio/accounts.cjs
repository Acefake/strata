const fs = require("node:fs"),
  path = require("node:path"),
  schema = require("./schema.json");
const supported = [
  "tencent",
  "douyin",
  "xiaohongshu",
  "kuaishou",
  "weibo",
  "baijiahao",
  "alipay",
  "bilibili",
  "hupu",
];
function discover(dir, accounts) {
  if (!fs.existsSync(dir)) return [];
  if (fs.realpathSync(dir) !== dir) throw Error("授权目录路径不安全");
  const found = [];
  for (const file of fs.readdirSync(dir, { withFileTypes: true })) {
    const match = /^([a-z-]+)_([-a-zA-Z0-9_]{1,60})\.json$/.exec(file.name);
    if (!file.isFile() || !match || !Object.hasOwn(schema, match[1])) continue;
    const [, platform, id] = match;
    if (!accounts.some((x) => x.platform === platform && x.id === id))
      found.push({ platform, id });
  }
  return found;
}
function selected(dir, accounts, rows) {
  const eligible = discover(dir, accounts);
  if (!Array.isArray(rows) || !rows.length) throw Error("请选择账号");
  const seen = new Set();
  return rows.map(({ platform, id, pageId = "" }) => {
    const key = platform + "/" + id;
    if (
      !eligible.some((x) => x.platform === platform && x.id === id) ||
      seen.has(key)
    )
      throw Error("账号列表已变化，请重新扫描");
    if (
      platform === "facebook-page" &&
      (typeof pageId !== "string" || !/^\d{1,32}$/.test(pageId))
    )
      throw Error("请填写主页数字 ID");
    seen.add(key);
    return {
      platform,
      id,
      pageId: platform === "facebook-page" ? pageId : "",
      remote: "",
      binding: require("crypto").randomUUID(),
    };
  });
}
module.exports = { supported, discover, selected };
