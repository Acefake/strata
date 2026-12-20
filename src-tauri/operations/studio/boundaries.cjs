const fs = require("node:fs"),
  path = require("node:path"),
  crypto = require("node:crypto");
function root(cwd) {
  const fail = () => {
    throw Error("SAU 配置根目录与所选安装不一致，已阻止访问");
  };
  if (fs.realpathSync(cwd) !== cwd) fail();
  for (const name of ["sau_console/config.py", "conf.py", "sau_open.py"]) {
    const f = path.join(cwd, name);
    if (fs.realpathSync(f) !== f) fail();
    const source = fs.readFileSync(f, "utf8");
    const values = source.match(/^BASE_DIR\s*=.*$/gm) || [];
    if (values.length !== 1) fail();
    const rhs = values[0].split("=").slice(1).join("=").trim();
    const expected =
      name !== "sau_console/config.py"
        ? "Path(__file__).parent.resolve()"
        : "Path(__file__).resolve().parents[1]";
    if (
      rhs !== expected &&
      rhs !== 'Path("' + cwd + '")' &&
      rhs !== "Path('" + cwd + "')"
    )
      fail();
    if (
      name === "sau_console/config.py" &&
      !/^COOKIES_DIR = BASE_DIR \/ "cookies"$/m.test(source)
    )
      fail();
  }
  for (const d of ["cookies", "logs"]) {
    const f = path.join(cwd, d);
    if (fs.existsSync(f) && fs.realpathSync(f) !== f) fail();
  }
}
function active(list, d) {
  const x = list.find((x) => x.id === d.id && x.platform === d.platform);
  if (!x || x.off || !x.binding || x.binding !== d.binding)
    throw Error("关联已失效、停用或身份已改变");
  return x;
}
async function snapshot(job, a) {
  const argv = require("./core.cjs").args(job);
  const hashes = [],
    media = [];
  for (const name of [
    "file",
    "images",
    "content-file",
    "notef",
    "thumbnail",
    "thumbnail-landscape",
    "thumbnail-portrait",
    "cover",
  ]) {
    if (!job.fields[name]) continue;
    for (const file of job.fields[name].split("\n")) {
      if (!path.isAbsolute(file) || !fs.statSync(file).isFile())
        throw Error("请选择完整文件路径");
      const digest = crypto.createHash("sha256");
      for await (const chunk of fs.createReadStream(file)) digest.update(chunk);
      const value = digest.digest("hex");
      hashes.push([name, value]);
      if (["file", "images", "content-file", "notef"].includes(name))
        media.push([name, value]);
    }
  }
  if (!media.length && !job.fields.note)
    throw Error("需绑定平台 ID 并选择文件");
  const hash = crypto
    .createHash("sha256")
    .update(
      JSON.stringify([
        a.platform,
        a.remote || a.id,
        a.pageId,
        job.action,
        job.fields.title,
        job.fields.note,
        media,
      ]),
    )
    .digest("hex");
  return { hash, argv, full: JSON.stringify(hashes) };
}
module.exports = { root, active, snapshot };

function inspiration(params, a) {
  const { keyword = "", limit = 20 } = params;
  if (
    typeof keyword !== "string" ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 50
  )
    throw Error("关键词或数量无效");
  return {
    platform: a.platform,
    account: a.id,
    limit,
    ...(keyword.trim() ? { keyword } : {}),
  };
}
module.exports.inspiration = inspiration;
