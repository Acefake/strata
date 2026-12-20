const { spawn } = require("child_process"),
  path = require("path"),
  crypto = require("crypto");
const roots = { sau: "social-auto-upload", parser: "video-parser" };
const children = new Map();
function timeoutFor(script, args) {
  return script === "backend.py" && args[2] === "open" ? null : 900000;
}
function run(s, file, argv = []) {
  if (!Object.hasOwn(roots, s)) throw Error("服务无效");
  const cwd = path.join(
    process.env.YYBOX_ROOT || path.join(require("os").homedir(), "tools"),
    roots[s],
  );
  if (s === "sau") require("./boundaries.cjs").root(cwd);
  if (
    file === "sau_keepalive.py" ||
    argv[0]?.includes("from sau_console.qr_login import")
  ) {
    const source = require("fs").readFileSync(
      path.join(cwd, "sau_keepalive.py"),
      "utf8",
    );
    if (
      !source.includes('BASE_DIR = Path("' + cwd + '")') &&
      !source.includes("BASE_DIR = Path(__file__).resolve().parent")
    )
      throw Error("保活根目录不一致");
  }
  const python =
    s === "sau"
      ? path.join(
          cwd,
          file === "sau_mcp.py" ? ".venv-mcp/bin/python" : ".venv/bin/python",
        )
      : process.env.YYBOX_PYTHON || "python3";
  const child = spawn(python, ["-B", file, ...argv], {
    cwd,
    stdio: ["pipe", "pipe", "pipe"],
    env: {
      ...process.env,
      PYTHONPATH: "",
      PYTHONNOUSERSITE: "1",
      SAU_MCP_TOKEN: crypto.randomBytes(32).toString("hex"),
    },
  });
  let tail = "";
  child.stderr.on("data", (b) => (tail = (tail + b.toString()).slice(-2048)));
  child.reason = () =>
    /ModuleNotFoundError|ImportError|No such file/i.test(tail)
      ? "缺少依赖或文件"
      : /PermissionError|auth|登录|授权/i.test(tail)
        ? "授权失效或访问被拒"
        : /ValueError|argument|usage:/i.test(tail)
          ? "参数或身份校验失败"
          : /timeout/i.test(tail)
            ? "请求超时"
            : "后台异常，检查安装和网络";
  child.stdin.on("error", () => {});
  return child;
}
async function rpc(s, name, params = {}) {
  if (name === "停止") {
    children.get(s)?.kill();
    children.delete(s);
    return "已停止";
  }
  if (!children.has(s)) {
    const child = run(s, s === "sau" ? "sau_mcp.py" : "mcp_server.py");
    children.set(s, child);
    const pending = new Map();
    function close() {
      if (children.get(s) === child) children.delete(s);
      for (const [, done] of pending) done(null);
    }
    child.on("error", close).on("exit", close);
    require("readline")
      .createInterface({ input: child.stdout })
      .on("line", (line) => {
        try {
          const r = JSON.parse(line);
          pending.get(r.id)?.(r);
        } catch {}
      });
    let seq = 0;
    child.call = (method, params) =>
      new Promise((resolve, reject) => {
        const id = ++seq,
          t = setTimeout(() => {
            child.kill();
            close();
          }, 180000);
        pending.set(id, (r) => {
          clearTimeout(t);
          pending.delete(id);
          r?.result
            ? resolve(r.result)
            : reject(Error("服务退出、超时或协议错误 · " + child.reason()));
        });
        child.stdin.write(
          JSON.stringify({ jsonrpc: "2.0", method, params, id }) + "\n",
        );
      });
    child.ready = child
      .call("initialize", {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "yybox", version: "1.0" },
      })
      .then((info) => {
        if (
          info.serverInfo?.name !== (s === "sau" ? "sau" : "video-parser-mcp")
        ) {
          child.kill();
          throw Error("服务身份不符");
        }
        return child.stdin.write(
          '{"jsonrpc":"2.0","method":"notifications/initialized"}\n',
        );
      });
  }
  const child = children.get(s);
  await child.ready;
  if (name === "启动")
    return (await child.call("tools/list", {})).tools.map((t) => t.name);
  const allowed =
    s === "sau"
      ? [
          "list_accounts",
          "list_works",
          "list_drafts",
          "list_scheduled",
          "list_inspirations",
          "check_account",
        ]
      : [
          "parse_video",
          "list_parsed_videos",
          "get_video_detail",
          "search_douyin_authors",
          "fetch_douyin_author",
          "list_authors",
          "get_author_detail",
        ];
  if (!allowed.includes(name)) throw Error("未开放此工具");
  const r = await child.call("tools/call", { name, arguments: params });
  if (r.isError) throw Error("工具执行失败，请检查权限、授权或服务依赖");
  return r.structuredContent ?? r.content;
}
module.exports = { run, rpc, children, timeoutFor };
module.exports.local = function local(s, script, args, body, onStart) {
  const code = require("fs").readFileSync(path.join(__dirname, script), "utf8");
  const child = run(s, "-c", [code, ...args]);
  onStart?.(child);
  return new Promise((resolve, reject) => {
    let raw = "";
    const fail = (message = null) =>
      reject(
        Error(
          (typeof message === "string" ? message : child.reason()) +
            "。涉及提交时先人工核验",
        ),
      );
    const timer =
      timeoutFor(script, args) == null
        ? null
        : setTimeout(() => {
            child.kill();
            fail("操作超时");
          }, 900000);
    child.stdout.setEncoding("utf8").on("data", (s) => {
      raw += s;
      if (raw.length > 16000000) child.kill();
    });
    child.on("error", fail).on("close", (code) => {
      clearTimeout(timer);
      if (code) return fail();
      try {
        resolve(JSON.parse(raw));
      } catch {
        fail();
      }
    });
    child.stdin.end(JSON.stringify(body || {}));
  });
};
