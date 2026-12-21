const { spawn } = require("child_process"),
  path = require("path"),
  crypto = require("crypto");
const fs = require("node:fs");
const roots = { sau: "social-auto-upload", parser: "video-parser" };
const children = new Map();
function timeoutFor(script, args) {
  return script === "backend.py" && args[2] === "open" ? null : 900000;
}
function commandFor(s, file) {
  if (!Object.hasOwn(roots, s)) throw Error("服务无效");
  const external = path.join(process.env.YYBOX_ROOT || path.join(require("os").homedir(), "tools"), roots[s]);
  const platform = require("./platform.cjs");
  const bundled = !(process.env.YYBOX_ROOT && fs.existsSync(external));
  const cwd = bundled ? path.resolve(__dirname, "..", roots[s]) : external;
  const embedded = path.resolve(__dirname, "../runtime/python", process.platform === "win32" ? "python.exe" : "bin/python3.12");
  const python = bundled
    ? process.env.YYBOX_PYTHON || (fs.existsSync(embedded) ? embedded : platform.pythonFor("parser", file, cwd))
    : platform.pythonFor(s, file, cwd);
  return { python, cwd, bundled };
}

let dataRoot;
function sauData() {
  const { bundled, cwd } = commandFor("sau", "sau_cli.py");
  if (!bundled) return cwd;
  const { workspaceDir } = require("./platform.cjs");
  const workspace = workspaceDir();
  const old = path.join(require("node:os").homedir(), "tools", roots.sau);
  const data = dataRoot || path.join(workspace, roots.sau);
  // Keep the original account store for existing desktop users. We never
  // import Python modules from that directory or copy their credentials.
  if (!dataRoot && !process.env.YYBOX_TEST && !process.env.YYBOX_ROOT &&
      workspace === workspaceDir(process.platform, { ...process.env, STRATA_YYBOX_DIR: "" }) &&
      !fs.existsSync(data) && fs.existsSync(path.join(old, "cookies")) &&
      fs.existsSync(path.join(old, "sau_cli.py"))) {
    try {
      require("./boundaries.cjs").root(old);
      dataRoot = old;
      return old;
    } catch {
      console.error("旧版账号目录配置不匹配，已改用独立工作区");
    }
  }
  fs.mkdirSync(data, { recursive: true, mode: 0o700 });
  for (const folder of [data, path.join(data, "cookies")]) {
    if (fs.lstatSync(folder, { throwIfNoEntry: false })?.isSymbolicLink())
      throw Error("账号目录不能使用符号链接");
  }
  const resolved = fs.realpathSync(data);
  if (dataRoot && dataRoot !== resolved) throw Error("账号目录发生变化，请重启应用");
  dataRoot = resolved;
  return resolved;
}

function sauConfig() {
  const { python, cwd, bundled } = commandFor("sau", "sau_mcp.py");
  return { bundled, command: python, args: ["-B", "-X", "utf8", path.join(cwd, "sau_mcp.py")],
    ...(bundled ? { env: { STRATA_SAU_DATA: sauData() } } : {}) };
}

function parserConfig() {
  const { python, cwd, bundled } = commandFor("parser", "mcp_server.py");
  return { bundled, command: python, args: ["-B", "-X", "utf8", path.join(cwd, "mcp_server.py")] };
}

function run(s, file, argv = [], script = file) {
  const { python, cwd, bundled } = commandFor(s, file);
  if (s === "parser") {
    const required = script === "mcp_server.py" ? ["mcp_server.py", "web_server.py", "video_parse.py"]
      : script === "analysis.py" ? ["web_server.py"] : [];
    for (const entry of required) {
      const target = path.join(cwd, entry);
      if (!fs.statSync(target, { throwIfNoEntry: false })?.isFile())
        throw Error(bundled ? `安装包缺少 ${entry}，请重装完整桌面版。` : `未找到 ${target}。请安装完整的 video-parser，或将 YYBOX_ROOT 设为 video-parser 的上级目录后重启应用。`);
    }
  }
  if (s === "sau" && !bundled) require("./boundaries.cjs").root(cwd);
  if (!bundled && (
    file === "sau_keepalive.py" ||
    argv[0]?.includes("from sau_console.qr_login import")
  )) {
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
  const child = spawn(python, ["-B", "-X", "utf8", file, ...argv], {
    cwd,
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
    env: {
      ...process.env,
      STRATA_SAU_DATA: s === "sau" && bundled ? sauData() : undefined,
      STRATA_NODE: process.execPath,
      PYTHONUTF8: "1",
      PYTHONIOENCODING: "utf-8",
      PYTHONPATH: "",
      PYTHONNOUSERSITE: "1",
      SAU_MCP_TOKEN: crypto.randomBytes(32).toString("hex"),
    },
  });
  let launchError;
  child.once("error", (err) => { launchError = err.code; });
  let tail = "";
  child.stderr.on("data", (b) => (tail = (tail + b.toString()).slice(-2048)));
  child.reason = () => {
    if (s === "parser") {
      if (launchError === "ENOENT" || /Python was not found/i.test(tail))
        return "找不到 Python。请安装 Python 3.11+，或将 YYBOX_PYTHON 设为解释器的完整路径后重启应用。";
      if (launchError) return "无法启动视频解析服务，请检查 Python 路径及执行权限";
      const missing = tail.match(/ModuleNotFoundError: No module named '([\w.]+)'/);
      if (missing) return `视频解析环境缺少 Python 模块 ${missing[1]}，请检查 video-parser 依赖和 YYBOX_PYTHON。`;
      if (/FileNotFoundError/.test(tail)) return "视频解析所需的文件或程序不存在，请检查解析工具安装";
      if (/PermissionError/.test(tail)) return "视频解析工具无权访问所需文件或目录";
      if (/ImportError/.test(tail)) return "视频解析依赖加载失败，请检查 Python 环境及依赖版本";
      return "视频解析服务未正常响应，请检查 video-parser 版本和 Python 环境";
    }
    if (launchError === "ENOENT") return "找不到账号服务的 Python 运行环境，请检查安装包或 YYBOX_PYTHON";
    const missing = tail.match(/ModuleNotFoundError: No module named '([\w.]+)'/);
    if (missing) return "账号服务缺少依赖 " + missing[1] + "，请检查安装包或 YYBOX_PYTHON";
    return /ModuleNotFoundError|ImportError|No such file/i.test(tail)
      ? "缺少依赖或文件"
      : /PermissionError|auth|登录|授权/i.test(tail)
        ? "授权失效或访问被拒"
        : /ValueError|argument|usage:/i.test(tail)
          ? "参数或身份校验失败"
          : /timeout/i.test(tail)
            ? "请求超时"
            : "后台异常，检查安装和网络";
  };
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
    child.on("error", close).on("close", close);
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
          }, params?.name === "parse_video" ? 900000 : 180000);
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
module.exports = { run, rpc, children, timeoutFor, parserConfig, sauConfig, sauData };
module.exports.local = function local(s, script, args, body, onStart) {
  const code = require("fs").readFileSync(path.join(__dirname, script), "utf8");
  const child = run(s, "-c", [code, ...args], script);
  onStart?.(child);
  return new Promise((resolve, reject) => {
    let raw = "";
    const fail = (message = null) =>
      reject(
        Error(
          (typeof message === "string" ? message : child.reason()) +
            (s === "sau" ? "。涉及提交时先人工核验" : ""),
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
