// Isolated desktop replay. Pass a short, six-second H.264 test video as argv[2].
import { chromium } from "playwright-core";
import { fixture } from "../src/perf/fixtures.ts";
import { installReplay } from "../src/perf/replay.ts";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  page.on("pageerror", (e) => console.error(e.message));
  await page.route("**/*", (route) => {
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
  const state = fixture("S1");
  state.externalAgents = [
    {
      id: "00000000-0000-4000-8000-000000000b01",
      kind: "openai_api",
      name: "Brain",
      model: "vision",
      baseUrl: "https://example.invalid",
      supportsVision: true,
    },
  ];
  await page.addInitScript(installReplay, state);
  await page.goto("https://bench.invalid/");
  await page.waitForSelector("#group-chat-input");
  await page.evaluate(() => {
    const host = window.__TAURI_INTERNALS__;
    const orig = host.invoke;
    const { state } = window.replay;
    host.invoke = async (cmd, args) => {
      if (cmd === "analyze_operations_media") {
        window.mediaLink = args.link;
        return {
          title: "fixture",
          duration: 6,
          frames: [],
          subtitle: "00:00:00,000 --> 00:00:01,000\n测试字幕",
          warning: "",
        };
      }
      if (cmd === "operations_call" && args.op === "load")
        return {
          accounts: [],
          works: [],
          assets: [],
          rows: [],
          reports: [],
          theme: 0,
        };
      if (cmd === "operations_call" && args.op === "services")
        return { online: [], tools: {}, logs: [] };
      if (cmd === "read_yybox_workspace")
        return {
          accounts: [{ platform: "test", id: "demo" }],
          works: [],
          rows: [],
        };
      if (cmd === "switch_account") {
        state.activeAccount = args;
        state.activeGroupId = null;
        state.selectedProviderId = "api";
        return structuredClone(state);
      }
      if (cmd === "send_direct_message") {
        window.sent = args;
        return structuredClone(state);
      }
      return orig(cmd, args);
    };
  });
  await page.click('[data-desktop-tab="operations"]');
  await page.waitForSelector(".ops select");
  await page.setInputFiles('.ops input[accept="video/*"]', process.argv[2]);
  await page.locator(".operations-host [data-page='9']").click();
  await page.locator(".operations-host dialog").waitFor();
  await page.keyboard.press("Escape");
  assert.equal(page.context().pages().length, 1);
  await page.getByText("放入内置大脑草稿").click();
  await page.waitForSelector("#brain-video-btn");
  assert.equal(await page.locator(".composer-attach-img-thumb").count(), 6);
  assert.equal(await page.evaluate(() => window.sent), undefined);
  await page.click("#cue-direct-send-btn");
  await page.waitForFunction(() => !!window.sent);
  const sent = await page.evaluate(() => window.sent);
  assert.equal(sent.uuid, state.externalAgents[0].id);
  assert.match(sent.content, /5\.50s/);
  assert.equal(new Set(sent.attachments.map((a) => a.dataBase64)).size, 6);
  assert.ok(
    sent.attachments.every((a) => a.mimeType === "image/jpeg" && !a.localPath),
  );
  await page.setInputFiles("#brain-video-input", process.argv[2]);
  await page.waitForSelector(".composer-attach-img-thumb");
  await page.click("[data-remove-attach-idx]");
  await page.fill("#cue-direct-input", "请分析构图");
  await page.click("#cue-direct-send-btn");
  await page.waitForFunction(() => window.sent.attachments.length === 5);
  const direct = await page.evaluate(() => window.sent.content);
  assert.match(direct, /请分析构图/);
  assert.match(direct, /附件 1 .*1\.50s/);
  const url = "https://v.douyin.com/example/";
  await page.fill("#cue-direct-input", url);
  await page.click("#brain-asr-btn");
  await page.waitForFunction(() =>
    document.querySelector("#cue-direct-input").value.includes("测试字幕"),
  );
  assert.equal(await page.evaluate(() => window.mediaLink), url);
  assert.equal(await page.evaluate(() => window.sent.content), direct);
  await page.click('[data-desktop-tab="operations"]');
  await page.fill('[aria-label="分享链接"]', url);
  await page.getByText("解析并转写").click();
  await page.fill('[aria-label="时间轴字幕"]', "人工校正");
  await page.getByText("放入内置大脑草稿").click();
  const draft = await page.inputValue("#cue-direct-input");
  assert.match(draft, /测试字幕/);
  assert.match(draft, /人工校正/);
  console.log("Video draft, subtitle, studio routing and brain payload passed");
} finally {
  await browser.close();
}
