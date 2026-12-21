const fs = require("fs"),
  path = require("path"),
  { args } = require("./core.cjs"),
  { rpc, run, children } = require("./services.cjs"),
  schema = require("./schema.json");
const testing = !!process.env.YYBOX_TEST;
const home = require("os").homedir();
const dir = testing
  ? fs.mkdtempSync(path.join(require("os").tmpdir(), "strata-test-"))
  : require("./platform.cjs").workspaceDir();
fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const file = path.join(dir, "workspace.json"),
  audit = path.join(dir, "journal.json");

// stdout is reserved for the private JSON lines channel to Rust.
const write = (value) => process.stdout.write(JSON.stringify(value) + "\n");
let nextDialog = 0;
const dialogs = new Map();
function ask(kind, options) {
  return new Promise((resolve) => {
    const dialog = ++nextDialog;
    dialogs.set(dialog, resolve);
    write({ dialog, kind, options });
  });
}
const pickFile = (options) => ask("open", options);
// The original standalone app can still be installed. Never replace a newer snapshot.
function revision(file) {
  const stat = fs.statSync(file, { throwIfNoEntry: false, bigint: true });
  return stat ? [stat.ino, stat.size, stat.mtimeNs].join("/") : "";
}
const versions = new Map([file, audit].map((f) => [f, revision(f)]));
function unchanged(f) {
  if ((versions.get(f) ?? "") !== revision(f))
    throw Error("运营数据已由其他程序更新，请退出旧版运营盒并重启叠境");
}
function save(f, data) {
  const tmp = f + "." + require("crypto").randomUUID() + ".tmp";
  try {
    fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600, flag: "wx" });
    unchanged(f);
    fs.renameSync(tmp, f);
    versions.set(f, revision(f));
  } finally {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
  }
}
const journal = fs.existsSync(audit) ? JSON.parse(fs.readFileSync(audit)) : {},
  busy = new Map();
const media = require("./media-history.cjs");
const mediaHistory = media.createHistory(
  path.join(home, "Downloads", "video-parser"),
);

function cli(key, argv, keep = false) {
  return new Promise((resolve, reject) => {
    const child = run("sau", keep ? "sau_keepalive.py" : "sau_cli.py", argv);
    busy.set(key, child);
    let output = "";
    if (keep) child.stdout.on("data", (chunk) => (output += chunk));
    else child.stdout.resume();
    const t = setTimeout(() => child.kill(), 900000);
    child.on("error", () => reject(Error("无法启动账号服务，请检查安装包或解释器路径")));
    child.on("close", (code) => {
      clearTimeout(t);
      busy.delete(key);
      if (keep) {
        try {
          const r = JSON.parse(output);
          if (
            r.valid.length !== 1 ||
            r.valid[0].platform + "/" + r.valid[0].account !== key
          )
            code = 1;
        } catch {
          code = 1;
        }
      }
      code === 0 ? resolve("命令完成") : reject(Error(child.reason()));
    });
  });
}
const { active } = require("./boundaries.cjs"),
  { local } = require("./services.cjs");
const workspace = fs.existsSync(file)
  ? JSON.parse(fs.readFileSync(file))
  : { accounts: [], works: [], assets: [], rows: [], reports: [], theme: 0 };
const uid = () => require("crypto").randomUUID();
for (const a of workspace.accounts)
  if (!a.binding) {
    a.binding = uid();
    a.off = true;
    a.auto = false;
  }
function persist() {
  save(file, workspace);
  return workspace;
}
const { snapshotPatch, localDay } = require("./daily.cjs");
const consumeDaily = () =>
  testing ? null : require("./daily-inbox.cjs")(dir, workspace, persist);
function commitSync(a, result) {
  const patch = snapshotPatch(workspace, a, result, localDay());
  const accounts = workspace.accounts.map((x) =>
    x.binding === a.binding
      ? {
          ...x,
          alias: x.alias || result.nickname || "",
          lastSync: new Date().toLocaleString(),
          syncError: "",
          attempt: 0,
        }
      : x,
  );
  const next = { ...workspace, ...patch, accounts };
  save(file, next);
  Object.assign(workspace, next);
  return {
    workspace,
    imported: result.items.length,
    covers: result.items.filter((w) => w.cover).length,
  };
}
async function confirmNative(message, detail) {
  return (await ask("confirm", { message, detail })) === true;
}
const studios = new Map(),
  qr = new Map(),
  serviceLog = [],
  toolsFound = {};
const { inspiration } = require("./boundaries.cjs");
async function loggedRpc(s, n, params) {
  const row = { time: new Date().toLocaleTimeString(), s, n, state: "处理中" };
  if (typeof n !== "string" || !/^[a-z_]+$|^(启动|停止)$/.test(n))
    throw Error("无效工具");
  serviceLog.unshift(row);
  serviceLog.splice(12);
  try {
    const value = await rpc(s, n, params);
    if (n === "启动") toolsFound[s] = value;
    row.state = "完成";
    return value;
  } catch (e) {
    row.state = "失败";
    throw e;
  }
}
async function backend(a, op, argv = []) {
  const key = a.platform + "/" + a.id;
  if (busy.has(key) || (studios.has(key) && !["sync", "bind"].includes(op)))
    throw Error("账号繁忙");
  if (a.platform === "tencent" && ["sync", "connect"].includes(op))
    argv = [
      path.join(dir, "covers"),
      require("./daily.cjs").lastReport(workspace, a),
    ];
  const lock = op === "open" ? studios : busy;
  try {
    return await local(
      "sau",
      "backend.py",
      [a.platform, a.id, op, a.remote || "", ...argv],
      null,
      (c) => lock.set(key, c),
    );
  } finally {
    lock.delete(key);
  }
}
const { supported, discover, selected } = require("./accounts.cjs");
if (testing) process.env.STRATA_YYBOX_DIR = dir;
const sessionDir = path.join(require("./services.cjs").sauData(), "cookies");
let manager, openingManager = false;
let loginPending = false;
const modelDownloads = new Set();
let pending = null;
const fixtures = testing
  ? (process.env.YYBOX_QR_FIXTURE || "").split(",").filter(Boolean)
  : [];
const done = new Set(["succeeded", "cancelled", "timeout", "failed"]);
function advance(session, data) {
  if (session !== pending || done.has(session.status)) return;
  if (
    !["starting", "waiting_scan", "scanned", "refreshing", ...done].includes(
      data.status,
    )
  )
    return;
  session.status = data.status;
  session.image = done.has(data.status) ? null : data.image;
  if (data.status === "succeeded") {
    const account = session.account;
    if (
      workspace.accounts.some(
        (a) => a.platform === account.platform && a.id === account.id,
      )
    ) {
      session.status = "failed";
      return;
    }
    try {
      const next = [
        ...workspace.accounts,
        { ...account, state: "已登录，待巡检" },
      ];
      save(file, { ...workspace, accounts: next });
      workspace.accounts = next;
    } catch {
      session.status = "failed";
    }
  }
}
function pendingView() {
  if (!pending) return null;
  const { account, status, image } = pending;
  return {
    platform: account.platform,
    binding: account.binding,
    status,
    image,
  };
}
async function startPending(d) {
  if (
    !supported.includes(d.platform) ||
    typeof d.alias !== "string" ||
    d.alias.length > 80
  )
    throw Error("平台或备注不合法");
  if (testing && !fixtures.length) throw Error("隔离模式禁止服务访问");
  if (
    !testing &&
    !(await confirmNative(
      "扫码添加账号 · " + d.platform,
      "登录成功后保存本地关联。" +
        (["tencent", "douyin"].includes(d.platform)
          ? "随后读取平台作品。"
          : "") +
        d.alias,
    ))
  )
    return null;
  if (pending && !done.has(pending.status)) throw Error("请先结束当前扫码");
  const existing = testing ? [] : discover(sessionDir, workspace.accounts);
  let id;
  do {
    id = "acc_" + require("crypto").randomBytes(12).toString("hex");
  } while ([...workspace.accounts, ...existing].some((a) => a.id === id));
  const account = {
    platform: d.platform,
    id,
    alias: d.alias.trim(),
    remote: "",
    pageId: "",
    binding: uid(),
  };
  const key = account.platform + "/" + id;
  const child = testing
    ? null
    : run("sau", "-c", [
        fs.readFileSync(path.join(__dirname, "qr.py"), "utf8"),
        account.platform,
        id,
      ]);
  const session = (pending = { account, status: "starting", child });
  if (testing) {
    const status = fixtures.shift();
    advance(session, { status: "waiting_scan" });
    if (status !== "wait") setTimeout(() => advance(session, { status }), 500);
  } else {
    child.qr = true;
    busy.set(key, child);
    require("readline")
      .createInterface({ input: child.stdout })
      .on("line", (line) => {
        try {
          advance(session, JSON.parse(line));
        } catch {
          advance(session, { status: "failed" });
        }
      });
    child
      .on("error", () => advance(session, { status: "failed" }))
      .on("close", () => {
        busy.delete(key);
        advance(session, { status: "failed" });
      });
  }
  return pendingView();
}

const allowed = new Set([
  "load",
  "dailyInbox",
  "startAdd",
  "addStatus",
  "cancelAdd",
  "discoverAccounts",
  "importAccounts",
  "bind",
  "qr",
  "qrStatus",
  "yuanbaoLogin",
  "webManager",
  "services",
  "clearRows",
  "importRows",
  "save",
  "add",
  "edit",
  "detach",
  "journal",
  "pick",
  "preview",
  "inspect",
  "api",
  "publicAuthor",
  "analysisHistory",
  "mediaContent",
  "saveMedia",
  "prepareMedia",
  "rpc",
  "login",
  "cancel",
  "keep",
  "batch",
  "sync",
  "open",
  "render",
  "themes",
  "legacy",
  "manage",
]);
async function handle(op, d) {
  if (op === "thumbnail" && !testing) {
    const buffer = d.frame
      ? await mediaHistory.frame(d.id)
      : /^[a-f0-9]{64}$/.test(d.id) &&
          workspace.works.some((w) => w.cover === d.id)
        ? await fs.promises.readFile(path.join(dir, "covers", d.id + ".jpg"))
        : null;
    return buffer
      ? "data:image/jpeg;base64," + buffer.toString("base64")
      : null;
  }
  if (!allowed.has(op)) throw Error("未开放此操作");
  if (op === "dailyInbox") return consumeDaily();
  if (op === "load") return workspace;
  if (op === "save") {
    if (!d || typeof d !== "object" || Array.isArray(d))
      throw Error("无法保存");
    if (d.rows)
      d.rows = require("./core.cjs").ingest(
        workspace.rows,
        d.rows
          .filter(
            (x) =>
              !x.importId &&
              !x.batch &&
              !String(x.source).startsWith("导入 · "),
          )
          .filter(
            (x) =>
              !workspace.accounts.some(
                (a) => a.off && a.platform === x.platform && a.id === x.id,
              ),
          ),
        workspace.accounts,
      );

    for (const k of Object.keys(d))
      if (!["assets", "works", "reports", "rows", "theme"].includes(k))
        throw Error("禁止直接改写账号");
    for (const k of ["works", "rows"])
      if (d[k])
        for (const row of d[k]) {
          const a = workspace.accounts.find(
            (x) => x.platform === row.platform && x.id === row.id,
          );
          if (!a || (row.binding && a.binding !== row.binding))
            throw Error("数据归属错误");
          row.binding = a.binding;
        }
    Object.assign(workspace, d);
    persist();
    return;
  }
  if (op === "add") {
    const { platform, id, remote = "", pageId = "" } = d;
    if (
      typeof platform !== "string" ||
      typeof id !== "string" ||
      typeof remote !== "string" ||
      typeof pageId !== "string" ||
      pageId.length > 64
    )
      throw Error("身份字段无效");
    if (
      !(Object.hasOwn(schema, platform) || platform === "tiktok") ||
      !/^[-a-zA-Z0-9_]{1,60}$/.test(id) ||
      !/^[-\w.@]{0,128}$/.test(remote) ||
      (platform === "facebook-page" && !/^\d{1,32}$/.test(pageId))
    )
      throw Error("账号或主页 ID 无效");
    if (
      workspace.accounts.some(
        (x) =>
          x.platform === platform &&
          (x.id === id ||
            (remote &&
              x.remote === remote &&
              (platform !== "facebook-page" || x.pageId === pageId))),
      )
    )
      throw Error("该身份已关联");
    workspace.accounts.push({ platform, id, remote, pageId, binding: uid() });
    return persist();
  }
  if (["edit", "detach"].includes(op)) {
    const a = workspace.accounts.find((x) => x.binding === d.binding);
    if (!a) throw Error("关联已失效");
    if (op === "detach") {
      if (
        busy.has(a.platform + "/" + a.id) ||
        studios.has(a.platform + "/" + a.id)
      )
        throw Error("请等待当前操作结束");
      if (
        !testing &&
        !(await confirmNative(
          "解除关联并归档本地记录？",
          a.platform + "/" + a.id,
        ))
      )
        return workspace;
      if (pending?.account.binding === a.binding) pending = null;
      const belongs = (x) => x.id === a.id && x.platform === a.platform;
      save(path.join(dir, "archive-" + a.binding + ".json"), {
        account: a,
        works: workspace.works.filter(belongs),
        rows: workspace.rows.filter(belongs),
      });
      for (const k of ["accounts", "works", "rows"])
        workspace[k] = workspace[k].filter((x) => !belongs(x));
    } else {
      for (const k of Object.keys(d.patch))
        if (
          ![
            "alias",
            "auto",
            "last",
            "next",
            "state",
            "off",
            "autoSync",
            "syncAt",
            "syncError",
            "attempt",
            "lastSync",
          ].includes(k)
        )
          throw Error("字段受限");
      if (
        ("off" in d.patch && typeof d.patch.off !== "boolean") ||
        ("auto" in d.patch && typeof d.patch.auto !== "boolean") ||
        ("autoSync" in d.patch && typeof d.patch.autoSync !== "boolean")
      )
        throw Error("开关值无效");
      if (
        !testing &&
        (d.patch.auto === true || d.patch.autoSync === true) &&
        !(await confirmNative(
          d.patch.autoSync
            ? "允许每天 23:50 在后台同步作品和数据？"
            : "允许应用运行时自动访问账号？",
          a.platform + "/" + a.id,
        ))
      )
        return workspace;
      if (
        "off" in d.patch &&
        !testing &&
        !(await confirmNative(
          d.patch.off ? "停用账号？" : "重新启用账号？",
          a.platform + "/" + a.id,
        ))
      )
        return workspace;
      Object.assign(a, d.patch);
      if (a.off) {
        a.auto = false;
        a.autoSync = false;
      }
    }
    return persist();
  }
  if (op === "journal")
    return Object.values(journal).filter((r) =>
      workspace.accounts.some((a) => a.binding === r.binding),
    );
  if (op === "pick")
    return (
      await pickFile({
        properties: ["openFile", "multiSelections"],
      })
    ).filePaths.join("\n");
  if (op === "preview") return args(d);
  if (op === "inspect") {
    const { filePaths } =
      d?.file &&
      workspace.works.some((w) => w.fields.file === d.file) &&
      /\.(mp4|mov|m4v|webm)$/i.test(d.file)
        ? { filePaths: [d.file] }
        : await pickFile({
            properties: ["openFile"],
            filters: [
              { name: "视频", extensions: ["mp4", "mov", "m4v", "webm"] },
            ],
          });
    if (!filePaths.length) return;
    return new Promise((resolve, reject) =>
      require("child_process").execFile(
        process.env.YYBOX_PROBE || "ffprobe",
        [
          "-v",
          "error",
          "-protocol_whitelist",
          "file",
          "-show_entries",
          "format=duration,size:stream=codec_name,width,height,avg_frame_rate",
          "-of",
          "json",
          filePaths[0],
        ],
        { timeout: 20000, windowsHide: true },
        (error, out) =>
          error
            ? reject(Error("无法读取视频，请检查 ffprobe 或文件格式"))
            : resolve(JSON.parse(out)),
      ),
    );
  }
  if (op === "webManager") {
    if (testing || openingManager) throw Error("暂时无法打开管理页");
    if (manager?.active()) {
      manager.close();
      manager = undefined;
      return;
    }
    openingManager = true;
    try {
      if (await confirmNative("打开本机运营管理页？", "管理页可以解析链接、查看历史和关联账号。关闭窗口后本机服务停止。")) {
        manager = await require("./manager.cjs").open((op, data) => {
          unchanged(file);
          unchanged(audit);
          return handle(op, data);
        });
      }
    } finally {
      openingManager = false;
    }
    return;
  }
  if (op === "yuanbaoLogin") {
    if (testing) throw Error("隔离模式禁止服务访问");
    if (loginPending) throw Error("请先完成已打开的登录");
    loginPending = true;
    try {
      return await require("./browser.cjs").authorize(confirmNative);
    } finally {
      loginPending = false;
    }
  }
  if (op === "services")
    return {
      webManager: !!manager?.active(),
      browser: !!require("./browser.cjs").browserPath(),
      sau: require("./services.cjs").sauConfig(),
      parser: require("./services.cjs").parserConfig(),
      online: [...children.keys()],
      tools: toolsFound,
      logs: serviceLog,
    };
  if (op === "importRows") {
    const batch = uid();
    const incoming = d.map((x) => ({
      ...x,
      source: "导入 · " + x.source,
      importId: uid(),
      batch,
    }));
    if (d.some((x) => typeof x.source !== "string" || !x.source.trim()))
      throw Error("缺少来源");
    workspace.rows = require("./core.cjs").ingest(
      workspace.rows,
      incoming,
      workspace.accounts,
    );
    return persist();
  }
  if (op === "clearRows") {
    const remove = (x) =>
      x.importId &&
      x.batch &&
      (d.batch ? x.batch === d.batch : x.importId === d.importId);
    const count = workspace.rows.filter(remove).length;
    if (
      count &&
      (testing ||
        (await confirmNative(
          "清理 " + count + " 行本地导入数据？",
          "不影响平台与自动同步数据",
        )))
    )
      workspace.rows = workspace.rows.filter((x) => !remove(x));
    return persist();
  }
  if (op === "startAdd") return startPending(d);
  if (op === "addStatus") return pendingView();
  if (op === "cancelAdd") {
    if (pending && pending.account.binding === d && !done.has(pending.status)) {
      advance(pending, { status: "cancelled" });
      pending.child?.stdin.write("cancel\n");
    }
    return pendingView();
  }
  if (op === "analysisHistory") {
    if (testing) return [];
    if (d === "authors")
      return (await loggedRpc("parser", "list_authors", {})).authors;
    return mediaHistory.list();
  }
  if (testing) throw Error("隔离模式禁止服务访问");
  if (op === "mediaContent") return mediaHistory.content(d.id);
  if (op === "saveMedia") {
    const { id, kind } = d;
    const source = await mediaHistory.file(id, kind);
    const name = media.names[kind];
    const pick = await ask("save", {
      title: "保存文件",
      defaultPath: path.join(
        path.join(home, "Downloads"),
        path.basename(id) + "-" + name,
      ),
      filters: [{ name, extensions: [name.split(".").pop()] }],
    });
    if (pick.canceled) return false;
    if (pick.filePath !== source)
      await fs.promises.copyFile(source, pick.filePath);
    return true;
  }
  if (op === "prepareMedia") {
    if (!["audio", "subtitle", "text"].includes(d.kind))
      throw Error("不支持的媒体类型");
    await mediaHistory.file(d.id, "video");
    return local(
      "parser",
      "analysis.py",
      [],
      ["prepare-media", { id: d.id, kind: d.kind }, null],
    );
  }
  if (op === "publicAuthor")
    return require("./public-author.cjs").fetchProfile(d);
  if (op === "discoverAccounts")
    return discover(sessionDir, workspace.accounts);
  if (op === "importAccounts") {
    const candidates = selected(sessionDir, workspace.accounts, d);
    if (
      !(await confirmNative(
        "关联 " + candidates.length + " 个已有账号？",
        candidates.map((a) => a.platform + "/" + a.id).join("\n"),
      ))
    )
      return workspace;
    const next = [
      ...workspace.accounts,
      ...selected(sessionDir, workspace.accounts, d),
    ];
    save(file, { ...workspace, accounts: next });
    workspace.accounts = next;
    return workspace;
  }
  if (op === "legacy") {
    const pick = await pickFile({
      properties: ["openFile"],
      filters: [{ name: "旧库副本", extensions: ["db", "sqlite", "sqlite3"] }],
    });
    if (pick.canceled) return null;
    return local("parser", "legacy.py", [], pick.filePaths[0]);
  }
  if (op === "api") {
    const [route, body] = d;
    if (route === "install-model") {
      if (!require("./services.cjs").parserConfig().bundled) throw Error("请切换到内置解析器");
      if (!["speech", "stems"].includes(body)) throw Error("未知模型");
      if (modelDownloads.has(body)) throw Error("正在下载该模型，请稍候");
      const label = body === "speech" ? "SenseVoice 转写模型（约 163 MB）" : "Spleeter 人声分离模型（约 35 MB）";
      if (!await confirmNative("下载" + label + "？", "从 GitHub 下载并校验，之后在本机处理，不上传音视频。")) return "已取消";
      modelDownloads.add(body);
      try {
        const result = await local("parser", "analysis.py", [], [route, body, null]);
        if (result.error) throw Error(result.error);
        return label + "已就绪";
      } finally {
        modelDownloads.delete(body);
      }
    }
    if (route === "status") {
      const tools = await loggedRpc("parser", "启动", {});
      if (!tools.includes("parse_video")) throw Error("video-parser 未提供 parse_video，请更新解析工具");
      return local("parser", "analysis.py", [], [route, {}, null]);
    }
    if (route === "work/analyze") {
      const fields = {};
      for (const field of [
        "title",
        "desc",
        "note",
        "tags",
        "digest",
        "platform",
        "state",
        "goal",
      ]) {
        if (typeof body[field] === "string" && body[field].trim())
          fields[field] = body[field].trim().slice(0, 8000);
      }
      fields.metrics = {};
      for (const name of [
        "播放",
        "阅读",
        "点赞",
        "评论",
        "分享",
        "收藏",
        "完播率",
      ]) {
        const value = body.metrics?.[name];
        if (
          Number.isFinite(value) ||
          (typeof value === "string" && /^[\d.,万亿%]+$/.test(value))
        )
          fields.metrics[name] = value;
      }
      if (
        !fields.title &&
        !fields.note &&
        !fields.desc &&
        !fields.digest &&
        !Object.keys(fields.metrics).length
      )
        throw Error("请先填写作品标题或文案");
      if (
        !(await confirmNative(
          "将以下内容发送给已配置的 AI 模型分析？",
          JSON.stringify(fields, null, 2),
        ))
      )
        return null;
      return local("parser", "analysis.py", [], [route, fields, null]);
    }
    if (
      ![
        "niches",
        "author/analyze",
        "niche/batch-analyze",
        "extract-audio",
        "extract-prompt",
      ].includes(route)
    )
      throw Error("接口受限");
    if (
      route.includes("analyze") &&
      !(await confirmNative("生成分析报告并留存旧版？", JSON.stringify(body)))
    )
      return "已取消";
    return local(
      "parser",
      "analysis.py",
      [],
      [route, body, path.join(dir, "versions")],
    );
  }
  if (op === "rpc") {
    const [s, n, params = {}] = d;
    if (!["sau", "parser"].includes(s)) throw Error("未注册服务");
    if (s === "sau" && !["启动", "停止", "list_accounts"].includes(n)) {
      const a = active(workspace.accounts, {
        platform: params.platform,
        id: params.account,
        binding: params.binding,
      });
      if (
        ![
          "list_works",
          "list_drafts",
          "list_scheduled",
          "list_inspirations",
        ].includes(n)
      )
        throw Error("工具受限");
      return loggedRpc(
        s,
        n,
        n === "list_inspirations"
          ? inspiration(params, a)
          : { platform: a.platform, account: a.id },
      );
    }
    if (s === "sau" && n === "list_accounts") {
      const res = await loggedRpc(s, n, {});
      return res.accounts.filter((r) =>
        workspace.accounts.some(
          (a) => !a.off && a.id === r.account && a.platform === r.platform,
        ),
      );
    }
    const result = await loggedRpc(s, n, params);
    if (
      s === "parser" &&
      ["parse_video", "get_video_detail"].includes(n) &&
      Array.isArray(result.keyframes)
    ) {
      const root = path.join(home, "Downloads", "video-parser");
      result.keyframes = result.keyframes.slice(0, 10).flatMap((f) => {
        try {
          return require("./platform.cjs").isKeyframe(root, f) &&
            fs.realpathSync(f) === f &&
            fs.statSync(f).size < 3000000
            ? [
                "data:image/jpeg;base64," +
                  fs.readFileSync(f).toString("base64"),
              ]
            : [];
        } catch {
          return [];
        }
      });
    }
    return result;
  }
  if (op === "batch")
    return require("./flow.cjs").batch(d, {
      accounts: () => workspace.accounts,
      journal,
      record: (h, r) => {
        journal[h] = r;
        save(audit, journal);
      },
      confirm: (detail) =>
        confirmNative("复核每个账号。未排期且非草稿将立即发布", detail),
      send: (a, args, full) => backend(a, "publish", [full, ...args]),
    });
  if (op === "render" || op === "themes") {
    const params = ["article", "themes"];
    if (op === "render") {
      const pick = await pickFile({
        properties: ["openFile"],
        filters: [{ name: "文章", extensions: ["md", "html", "txt"] }],
      });
      if (pick.canceled) return "已取消";
      if (!/^[a-zA-Z0-9_-]+$/.test(d)) throw Error("主题不合法");
      const output = path.join(dir, uid() + ".html");
      params.splice(
        1,
        1,
        "render",
        "--content-file",
        pick.filePaths[0],
        "--theme",
        d,
        "--output",
        output,
      );
    }
    return new Promise((resolve, reject) => {
      const child = run("sau", "sau_cli.py", params);
      let raw = "";
      child.stdout.on("data", (b) => (raw += b));
      child
        .on("error", () => reject(Error("依赖缺失")))
        .on("close", (code) =>
          code
            ? reject(Error("检查主题与渲染依赖"))
            : resolve(
                op === "themes" ? raw : fs.readFileSync(params.at(-1), "utf8"),
              ),
        );
    });
  }
  const a = active(workspace.accounts, d),
    p = a.platform,
    id = a.id,
    key = p + "/" + id;
  if (!/^[-a-zA-Z0-9_]{1,60}$/.test(id)) throw Error("账号不合法");
  if (op === "qrStatus") return qr.get(a.binding) || null;
  if (op === "cancel" && busy.get(key)?.qr) {
    busy.get(key).stdin.write("cancel\n");
    return;
  }
  if (op === "qr") {
    if (
      !(await confirmNative(
        "扫码授权 " + key,
        "登录成功将更新该账号的原服务授权。",
      ))
    )
      return;
    active(workspace.accounts, d);
    if (busy.has(key) || studios.has(key)) throw Error("账号繁忙");
    const child = run("sau", "-c", [
      fs.readFileSync(path.join(__dirname, "qr.py"), "utf8"),
      p,
      id,
    ]);
    child.qr = true;
    busy.set(key, child);
    qr.set(a.binding, { status: "starting" });
    require("readline")
      .createInterface({ input: child.stdout })
      .on("line", (line) => {
        try {
          qr.set(a.binding, JSON.parse(line));
        } catch {}
      });
    child
      .on("error", () => qr.set(a.binding, { status: "failed" }))
      .on("close", (code) => {
        busy.delete(key);
        if (!done.has(qr.get(a.binding)?.status))
          qr.set(a.binding, { status: "failed" });
      });
    return true;
  }
  // The final QR event can arrive just before the child releases its account lock.
  const login = busy.get(key);
  if (
    op === "sync" &&
    login?.qr &&
    ((pending?.child === login && pending.status === "succeeded") ||
      qr.get(a.binding)?.status === "succeeded")
  ) {
    await new Promise((resolve) => login.once("close", resolve));
    active(workspace.accounts, d);
  }
  const connecting = op === "sync" && p === "tencent" && !a.remote;
  if (op === "bind" || connecting) {
    if (p !== "tencent") throw Error("仅支持视频号");
    const profile = await backend(a, connecting ? "connect" : "bind");
    if (
      !profile.remote ||
      !profile.nickname ||
      (a.remote && a.remote !== profile.remote)
    )
      throw Error("身份缺失或与当前绑定不一致");
    if (
      await confirmNative(
        connecting
          ? "确认这是你的视频号并同步历史作品及封面？"
          : "核验并绑定视频号身份",
        key + "\n昵称 " + profile.nickname + "\n平台 ID " + profile.remote,
      )
    ) {
      active(workspace.accounts, d);
      if (
        workspace.accounts.some(
          (x) => x !== a && x.platform === p && x.remote === profile.remote,
        )
      )
        throw Error("该平台身份已绑定");
      if (a.remote && a.remote !== profile.remote)
        throw Error("身份已变更，请重新同步");
      a.remote = profile.remote;
      if (!a.alias) a.alias = profile.nickname;
      persist();
      if (connecting) return commitSync(a, profile);
    }
    return connecting ? null : workspace;
  }
  if (studios.has(key) && !["sync", "cancel"].includes(op))
    throw Error("请先关闭该账号的创作者后台");
  if (op === "cancel") return busy.get(key)?.kill();
  if (busy.has(key)) throw Error("账号繁忙");
  if (op === "manage" && p === "tencent" && a.remote) {
    if (
      !["hide", "edit-schedule"].includes(d.action) ||
      !d.work ||
      typeof d.work !== "string" ||
      typeof d.target !== "string"
    )
      throw Error("缺少对象");
    const argv = [d.action, d.work, d.target];
    const preview = await backend(a, "manage", [...argv, ""]);
    if (!/^[a-f0-9]{64}$/.test(preview.signature)) throw Error("无法核实清单");
    const action =
      d.action === "hide"
        ? "设为仅自己可见"
        : d.target
          ? "修改定时"
          : "撤销定时并保留草稿";
    if (
      !(await confirmNative(
        action + " · " + key + " · " + a.remote,
        JSON.stringify(preview, null, 2),
      ))
    )
      return "已取消";
    active(workspace.accounts, d);
    const h = "manage-" + preview.signature;
    if (journal[h]) throw Error("该清单已执行或结果未知");
    journal[h] = {
      key,
      binding: a.binding,
      title: action,
      time: new Date().toISOString(),
      state: "待核验",
    };
    save(audit, journal);
    const result = await backend(a, "manage", [...argv, preview.signature]);
    journal[h].state = result.state;
    save(audit, journal);
    return result;
  }
  if (
    op === "open" &&
    [
      "tencent",
      "douyin",
      "xiaohongshu",
      "kuaishou",
      "bilibili",
      "wechat",
      "zhihu",
      "weibo",
      "youtube",
    ].includes(p)
  )
    return backend(a, "open");
  if (op === "sync" && p === "tencent")
    return commitSync(a, await backend(a, "sync"));
  if (op === "sync" && p === "douyin") return backend(a, "sync");
  if (
    op === "login" &&
    !(await confirmNative("打开授权窗口，可能更新原会话", key))
  )
    throw Error("已取消");
  if (op === "login") active(workspace.accounts, d);
  if (p === "tiktok" && ["login", "keep"].includes(op) && a.remote)
    return backend(a, op);
  if (!Object.hasOwn(schema, p)) throw Error("需绑定平台身份");
  if (op === "keep")
    return cli(
      key,
      ["--platform", p, "--account", id, "--source", "yybox"],
      true,
    );
  if (op === "login")
    return backend(
      a,
      "login",
      require("./headed.json").includes(p) ? ["--headed"] : [],
    );
  throw Error("未开放");
}

// macOS uses the existing launchd collector. Other desktops run only
// during this session, after the user has opted a bound account in.
let collector;
if (!testing && !(process.platform === "darwin" && fs.existsSync(path.join(home, "Library/LaunchAgents/local.yybox.daily.plist")))) {
  const tick = require("./platform.cjs").dailyTimer(() => {
    if (collector || !workspace.accounts.some(a => a.autoSync && !a.off && a.platform === "tencent" && a.remote)) return;
    collector = require("node:child_process").spawn(process.execPath, [path.join(__dirname, "daily-worker.cjs")], {
      stdio: "ignore", windowsHide: true,
    });
    collector.on("error", () => console.error("每日同步进程启动失败"));
    collector.on("close", () => { collector = undefined; });
  });
  setInterval(() => tick(new Date()), 30000).unref();
  tick(new Date());
}

let inFlight = 0;
let lastActivity = Date.now();
const hasAutoSync = () =>
  workspace.accounts.some(
    (a) => a.autoSync && !a.off && a.platform === "tencent" && a.remote,
  );
if (!testing) {
  setInterval(() => {
    if (
      Date.now() - lastActivity >= 60000 &&
      inFlight === 0 &&
      dialogs.size === 0 &&
      busy.size === 0 &&
      children.size === 0 &&
      studios.size === 0 &&
      !collector &&
      !hasAutoSync()
    ) {
      stop();
    }
  }, 15000).unref();
}

function stop() {
  manager?.close();
  collector?.kill();
  for (const child of [
    ...children.values(),
    ...busy.values(),
    ...studios.values(),
  ])
    child?.kill();
  process.exit(0);
}
process.on("SIGTERM", stop);
require("node:readline")
  .createInterface({ input: process.stdin })
  .on("close", stop)
  .on("line", async (line) => {
    lastActivity = Date.now();
    const { id, op, data, dialog, result } = JSON.parse(line);
    if (dialog) {
      dialogs.get(dialog)?.(result);
      dialogs.delete(dialog);
      return;
    }
    inFlight += 1;
    try {
      if (
        !testing &&
        ![
          "thumbnail",
          "services",
          "cancel",
          "cancelAdd",
          "addStatus",
          "qrStatus",
        ].includes(op)
      ) {
        unchanged(file);
        unchanged(audit);
      }
      if (op === "load" && !testing) consumeDaily();
      const value = await handle(op, data);
      write({ id, value: value ?? null });
    } catch (error) {
      write({ id, error: error.message || "运营操作失败" });
    } finally {
      inFlight = Math.max(0, inFlight - 1);
      lastActivity = Date.now();
    }
  });
