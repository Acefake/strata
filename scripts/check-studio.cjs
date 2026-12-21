const { chromium } = require("playwright-core"),
  assert = require("node:assert/strict"),
  { args, ingest, trend } = require("../src-tauri/operations/studio/core.cjs"),
  schema = require("../src-tauri/operations/studio/schema.json");
const account = { platform: "douyin", id: "sample" },
  rows = [120, 113].map((粉丝, i) => ({
    ...account,
    粉丝,
    播放: i ? 0 : null,
    scope: "后台累计",
    source: "授权导入",
    date: new Date(Date.now() - (2 - i) * 86400000).toISOString().slice(0, 10),
  }));
assert.equal(ingest(rows, rows, [account]).length, 2);
assert.equal(trend(rows, "粉丝", rows[1].date, rows[1].date)[0].delta, -7);
assert.equal(trend(rows, "播放", rows[1].date, rows[1].date)[0].last, 0);
assert.throws(() =>
  args({
    ...account,
    action: "upload-video",
    fields: { file: "--bad", title: "a" },
  }),
);
for (const [platform, ops] of Object.entries(schema))
  for (const [action, spec] of Object.entries(ops)) {
    const fields = Object.fromEntries(
      Object.entries(spec)
        .filter(([, v]) => v[0])
        .map(([k, v]) => [k, v[2]?.[0] || "sample"]),
    );
    assert.equal(args({ platform, id: "sample", action, fields })[0], platform);
  }
console.log("schema + metrics OK");
(async () => {
  const { fixture } = await import("../src/perf/fixtures.ts");
  const { installReplay } = await import("../src/perf/replay.ts");
  const child = require("node:child_process").spawn(
    process.execPath,
    ["src-tauri/operations/studio/main.cjs"],
    {
      env: {
        ...process.env,
        YYBOX_TEST: "1",
        YYBOX_QR_FIXTURE: "wait,failed,timeout,succeeded",
      },
      stdio: ["pipe", "pipe", "inherit"],
    },
  );
  const pending = new Map();
  let seq = 0;
  require("node:readline")
    .createInterface({ input: child.stdout })
    .on("line", (line) => {
      const { id, value, error } = JSON.parse(line);
      const { resolve, reject } = pending.get(id);
      pending.delete(id);
      if (error) reject(Error(error));
      else resolve(value);
    });
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const p = await browser.newPage({ viewport: { width: 1280, height: 800 } }),
      errors = [];
    await p.exposeFunction(
      "operation",
      (op, data) =>
        new Promise((resolve, reject) => {
          const id = ++seq;
          pending.set(id, { resolve, reject });
          child.stdin.write(JSON.stringify({ id, op, data }) + "\n");
        }),
    );
    await p.addInitScript(installReplay, fixture("S1"));
    await p.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (
        url.origin !== "https://bench.invalid" ||
        !/^\/[\w./-]*$/.test(url.pathname) ||
        url.pathname.includes("..")
      )
        return route.abort();
      return route
        .fulfill({
          path: "dist" + (url.pathname === "/" ? "/index.html" : url.pathname),
        })
        .catch(() => route.abort());
    });
    async function open() {
      await p.goto("https://bench.invalid/");
      await p.waitForSelector("#group-chat-input");
      await p.evaluate(() => {
        window.box = new Proxy(
          {},
          { get: (_, name) => (data) => window.operation(name, data) },
        );
        const host = window.__TAURI_INTERNALS__,
          original = host.invoke;
        host.invoke = (cmd, args) =>
          cmd === "operations_call"
            ? window.operation(args.op, args.data)
            : cmd === "read_yybox_workspace"
              ? window.operation("load", null)
              : original(cmd, args);
      });
      await p.click('[data-desktop-tab="operations"]');
      await p.locator(".operations-host [data-page='0']").click();
    }
    await open();
    const area = p.locator(".operations-host");
    assert(
      await p.evaluate(
        () => !!document.querySelector(".operations-host > aside"),
      ),
    );
    p.on("pageerror", (e) => errors.push(String(e)));
    p.setDefaultTimeout(4500);
    const click = async (t) => {
        if (await p.locator("dialog[open]").count()) {
          await p.keyboard.press("Escape");
          await p.locator("dialog").waitFor({ state: "detached" });
        }
        const parent = ["视频解析", "作者分析", "赛道对比"].includes(t)
          ? "视频分析"
          : ["选题素材", "发布日历"].includes(t)
            ? "作品管理"
            : null;
        if (
          parent &&
          !(await p.getByRole("button", { name: t, exact: true }).count())
        )
          await area
            .locator("aside")
            .getByText(parent, { exact: true })
            .click();
        await area
          .getByText(t, { exact: true })
          .filter({ visible: true })
          .first()
          .click();
      },
      shot = (name) =>
        p.screenshot({
          path: require("path").join(
            require("os").tmpdir(),
            "strata-studio-" + name + ".png",
          ),
        });
    await p.locator(".empty .brand").waitFor();
    await shot("empty");
    assert.deepEqual(await area.locator("aside button").allTextContents(), [
      "大脑分析",
      "工作台",
      "账号管理",
      "作品管理",
      "视频分析",
      "选题素材",
      "发布编辑",
      "发布日历",
      "服务设置",
      "返回消息",
    ]);
    await click("账号管理");
    const hover = async () => {
      const button = p.getByRole("button", { name: "扫码添加账号" });
      await p.mouse.move(0, 0);
      const colors = () =>
        button.evaluate((el) => {
          const s = getComputedStyle(el);
          return [s.backgroundColor, s.color, s.opacity];
        });
      const before = await colors();
      await p.bringToFront();
      await button.hover();
      await p.waitForFunction(
        (el) => el.matches(":hover"),
        await button.elementHandle(),
      );
      const after = await colors();
      assert.deepEqual(after.slice(0, 2), before.slice(0, 2));
      assert.equal(after[2], "0.86");
      assert.notEqual(after[0], after[1]);
    };
    await hover();
    assert(
      await p.evaluate(async () => {
        try {
          await window.box.discoverAccounts();
          return false;
        } catch {
          return true;
        }
      }),
    );
    const count = () =>
      p.evaluate(async () => (await window.box.load()).accounts.length);
    for (const status of ["已取消", "授权失败", "已过期", "授权成功"]) {
      await p.getByPlaceholder("显示备注名（选填）").fill("隔离扫码");
      await click("扫码添加账号");
      await area.getByText("等待扫码", { exact: true }).waitFor();
      assert.equal(await count(), 0);
      if (status === "已取消") await click("取消扫码");
      if (status === "授权成功") {
        await area.locator("h1", { hasText: "作品管理" }).waitFor();
        await p.getByRole("button", { name: "重新同步" }).waitFor();
        assert.equal(await area.getByText("暂无本地作品").count(), 0);
      } else await area.getByText(status, { exact: true }).waitFor();
      assert.equal(await count(), status === "授权成功" ? 1 : 0);
    }
    const added = await p.evaluate(async () => {
      const a = (await window.box.load()).accounts[0];
      await window.box.detach(a);
      return a;
    });
    assert.match(added.id, /^acc_[a-f0-9]{24}$/);
    assert.equal(added.alias, "隔离扫码");
    await open();
    await click("账号管理");
    await area.locator("main select").selectOption("youtube");
    assert(await p.getByPlaceholder("SAU 账号标识").isVisible());
    await area.locator("main select").selectOption("douyin");
    assert(await p.getByPlaceholder("SAU 账号标识").isHidden());
    assert(await area.getByRole("button", { name: "迁移账号" }).isVisible());
    await click("手动添加");
    await p.getByPlaceholder("SAU 账号标识").fill("sample");
    await click("添加账号");
    const options = await area.locator("main select option").allTextContents();
    assert.equal(options.length, 18);
    assert.equal(new Set(options).size, 18);
    assert(options.every(Boolean));
    await area.getByText("douyin/sample", { exact: true }).waitFor();
    await click("返回扫码");
    await p.getByRole("button", { name: "重新扫码" }).waitFor();
    const more = p
      .locator(".accountActions")
      .getByRole("button", { name: "更多操作" })
      .first();
    await more.hover();
    await more.locator(".iconHint").waitFor();
    const hint = await more.locator(".iconHint").boundingBox();
    assert(hint && hint.x + hint.width <= (await p.evaluate(() => innerWidth)));
    await more.click();
    await p.getByRole("button", { name: "解除关联" }).waitFor();
    await p.keyboard.press("Escape");
    await p.mouse.move(0, 0);
    await shot("accounts");
    await click("新建作品");
    const editor = p.getByRole("dialog", { name: "发布编辑" });
    await editor.waitFor();
    assert.equal(await area.locator("h1:visible").innerText(), "账号管理");
    const video = editor.locator(".grid input:visible").first();
    const title = editor.locator(".grid input:visible").nth(1);
    await video.fill("/tmp/sample.mp4");
    await title.fill("隔离测试作品");
    await p.keyboard.press("Escape");
    await editor.waitFor({ state: "detached" });
    await click("继续编辑");
    assert.equal(await title.inputValue(), "隔离测试作品");
    await editor.getByRole("button", { name: "保存草稿", exact: true }).click();
    await editor.getByText("预演参数", { exact: true }).click();
    await editor.locator("pre").waitFor();
    await editor.evaluate((el) => el.scrollTo(0, 0));
    await p.waitForTimeout(120);
    await shot("editor");
    await editor.getByText("选题素材", { exact: true }).click();
    const material = p.getByRole("dialog", { name: "选题素材" });
    await material.locator("input").first().fill("测试选题");
    await material.getByRole("button", { name: "保存素材" }).click();
    await material.locator("article").first().waitFor();
    await material.getByRole("button", { name: "关闭", exact: true }).click();
    assert.equal(await title.inputValue(), "隔离测试作品");
    await editor.getByText("视频解析", { exact: true }).click();
    await p.getByRole("dialog", { name: "视频解析" }).waitFor();
    await p.keyboard.press("Escape");
    assert.equal(await video.inputValue(), "/tmp/sample.mp4");
    await p.keyboard.press("Escape");
    await editor.waitFor({ state: "detached" });
    await open();
    await click("作品管理");
    await area.getByText("隔离测试作品").waitFor();
    await click("导入作品 JSON");
    await p.getByLabel("作品 JSON", { exact: true }).fill("invalid");
    await p.getByRole("button", { name: "导入", exact: true }).click();
    await p.locator("dialog [role=alert]").waitFor();
    await p.keyboard.press("Escape");
    const analyze = p.getByRole("button", { name: "AI 分析", exact: true });
    await p.getByRole("button", { name: "详情", exact: true }).press("Tab");
    await analyze.locator(".iconHint").waitFor();
    await shot("works");
    await area
      .locator("main:not(.ops)")
      .getByPlaceholder("搜索作品")
      .fill("测试作品");
    await analyze.press("Enter");
    const ai = p.getByRole("dialog", { name: "AI 分析" });
    await ai.getByText("隔离测试作品", { exact: true }).waitFor();
    await ai.getByRole("button", { name: "开始分析" }).waitFor();
    assert.equal(await ai.getByPlaceholder(/分享文案/).count(), 0);
    await shot("work-ai");
    await p.keyboard.press("Escape");
    await p.locator("dialog").waitFor({ state: "detached" });
    assert.equal(
      await area
        .locator("main:not(.ops)")
        .getByPlaceholder("搜索作品")
        .inputValue(),
      "测试作品",
    );
    await p.getByRole("button", { name: "详情", exact: true }).click();
    await p
      .locator("dialog")
      .getByText("隔离测试作品", { exact: true })
      .waitFor();
    await p.keyboard.press("Escape");
    await p.getByRole("button", { name: "续编", exact: true }).click();
    const edit = p.getByRole("dialog", { name: "续编作品" });
    await edit.waitFor();
    assert.equal(
      await edit.locator(".grid input:visible").nth(1).inputValue(),
      "隔离测试作品",
    );
    await p.keyboard.press("Escape");
    await edit.waitFor({ state: "detached" });
    assert.equal(
      await area
        .locator("main:not(.ops)")
        .getByPlaceholder("搜索作品")
        .inputValue(),
      "测试作品",
    );
    await click("工作台");
    assert.equal(await p.locator(".sectionTabs").count(), 0);
    await p.getByRole("button", { name: "导入后台报表" }).click();
    const samples = Array.from({ length: 7 }, (_, i) => ({
      ...rows[0],
      date: new Date(Date.now() - (6 - i) * 86400000).toLocaleDateString(
        "sv-SE",
        { timeZone: "Asia/Shanghai" },
      ),
      播放: [120, 230, 460, 510, 610, 850, 972][i],
      点赞: [0, 7, 13, 21, 31, 39, 42][i],
      粉丝: 120 + i,
      source: "隔离样本",
    }));
    await area.locator("textarea:visible").fill(JSON.stringify(samples));
    await p.getByRole("button", { name: "校验并导入" }).click();
    await p.locator("dialog").waitFor({ state: "detached" });
    await click("近 30 日");
    await p.locator(".statGrid").first().waitFor();
    await shot("home");
    await click("采样明细");
    await p.locator(".sampleDetails td").first().waitFor();
    await shot("dashboard");
    const interval = p.locator(".sampleDetails select");
    await interval.selectOption("周");
    const weeks = await p.locator(".sampleDetails tbody tr").count();
    assert(weeks > 0 && weeks <= 2);
    await interval.selectOption("日");
    assert.equal(await p.locator(".sampleDetails tbody tr").count(), 7);
    await click("视频解析");
    assert.equal(await p.getByLabel("选择已有作品").count(), 0);
    assert.equal(await p.getByPlaceholder(/分享文案/).inputValue(), "");
    await shot("parser");
    await p.evaluate(() => {
      const host = window.__TAURI_INTERNALS__;
      const invoke = host.invoke;
      host.invoke = async (cmd, args) => {
        if (cmd === "operations_call" && args.op === "api" && args.data[0] === "status")
          throw "未找到 video-parser，请检查 YYBOX_ROOT";
        if (cmd === "operations_call" && args.op === "rpc" && args.data[1] === "parse_video")
          throw "找不到 Python，请检查 YYBOX_PYTHON";
        return invoke(cmd, args);
      };
    });
    await p.getByRole("button", { name: "服务状态", exact: true }).click();
    await area.getByText("未找到 video-parser，请检查 YYBOX_ROOT", { exact: true }).waitFor();
    await p.getByPlaceholder(/分享文案/).fill("https://v.douyin.com/example/");
    await click("开始解析");
    await area.getByText("找不到 Python，请检查 YYBOX_PYTHON", { exact: true }).waitFor();
    await p.getByPlaceholder(/分享文案/).fill("");
    await click("作者分析");
    await p.getByPlaceholder("作者昵称、档案标识或主页链接").fill("本地作者");
    await click("赛道对比");
    await p.getByPlaceholder("输入赛道关键词").fill("测试赛道");
    await click("作者分析");
    assert.equal(
      await p.getByPlaceholder("作者昵称、档案标识或主页链接").inputValue(),
      "本地作者",
    );
    assert.equal(await p.getByLabel("关联作者").count(), 0);
    assert.equal(await area.getByText("分析账号", { exact: true }).count(), 0);
    await shot("authors");
    const platformPicker = p.getByLabel("作者平台");
    assert.equal(await platformPicker.locator("option").count(), 18);
    await platformPicker.selectOption("bilibili");
    await area.getByText("分析授权样本", { exact: true }).click();
    await p.getByLabel("作者授权样本").fill(
      JSON.stringify([
        {
          platform: "bilibili",
          author: "样本作者",
          title: "样本作品",
          work: "one",
          source: "授权",
          阅读: 321,
        },
      ]),
    );
    await p.getByRole("button", { name: "分析样本", exact: true }).click();
    const report = p.getByRole("dialog", { name: "作者样本报告" });
    await report.waitFor();
    assert((await report.innerText()).includes("321"));
    await report.getByText("保存本地版本").click();
    await p.keyboard.press("Escape");
    await p.getByLabel("作者记录筛选").selectOption("report");
    await p.getByLabel("搜索作者记录").fill("样本作者");
    await click("查看报告");
    await p.locator(".historyReport .output").waitFor();
    assert.equal(await p.locator("dialog").count(), 0);
    await p.locator(".historyActions").getByText("收起").first().click();
    await click("查看上次结果");
    await p.locator("dialog .output").waitFor();
    await p.keyboard.press("Escape");
    assert.equal(await area.locator("main .output").count(), 0);
    assert.deepEqual(await p.locator(".sectionTabs button").allTextContents(), [
      "视频解析",
      "作者分析",
      "赛道对比",
    ]);
    await click("服务设置");
    await shot("services");
    await p.getByRole("button", { name: "接入配置" }).first().click();
    await p.getByRole("dialog", { name: "接入配置" }).locator("pre").waitFor();
    await p.keyboard.press("Escape");
    await p.getByRole("dialog", { name: "服务设置" }).waitFor();
    await p.evaluate(() => {
      document.documentElement.dataset.theme = "dark";
    });
    assert.equal(
      await area.evaluate((el) => getComputedStyle(el).colorScheme),
      "dark",
    );
    await p.setViewportSize({ width: 752, height: 720 });
    await p.waitForTimeout(600);
    for (const t of [
      "工作台",
      "账号管理",
      "作品管理",
      "视频解析",
      "作者分析",
      "赛道对比",
      "选题素材",
      "发布编辑",
      "发布日历",
      "服务设置",
    ]) {
      await click(t);
      assert.equal(await area.locator("details").count(), 0, t);
      if (t === "账号管理") await hover();
      if (["工作台", "账号管理"].includes(t)) {
        await p.waitForTimeout(300);
        await shot("narrow-" + t);
      }
      assert(
        await p.evaluate(() =>
          [
            ...document
              .querySelector(".operations-host")
              .querySelectorAll("main,aside,dialog[open]"),
          ].every((x) => x.scrollWidth <= x.clientWidth + 1),
        ),
        t,
      );
    }
    const isolation = await p.evaluate(async () => {
      const api = window.box;
      const a = (await api.load()).accounts[0];
      let denied = false;
      try {
        await api.save({ accounts: [] });
      } catch {
        denied = true;
      }
      const old = await api.load();
      const left = await api.clearRows({ importId: old.rows[0].importId });
      if (left.rows.length !== 6) throw Error("单行清理失败");
      const none = await api.clearRows({ batch: left.rows[0].batch });
      if (none.rows.length) throw Error("批次清理失败");
      const next = await api.detach(a);
      const again = await api.add({ id: a.id, platform: a.platform });
      return [
        denied,
        next.rows.length,
        next.works.length,
        again.accounts[0].binding !== a.binding,
      ];
    });
    assert.deepEqual(isolation, [true, 0, 0, true]);
    assert.deepEqual(errors, []);
    assert.equal(p.context().pages().length, 1);
    console.log("Native studio OK");
  } finally {
    child.stdin.end();
    await browser.close();
  }
})();
