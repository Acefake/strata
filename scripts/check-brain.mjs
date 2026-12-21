// Run after vite build. Replay both platforms with no network or live credentials.
import { chromium } from "playwright-core";
import { fixture } from "../src/perf/fixtures.ts";
import { installReplay } from "../src/perf/replay.ts";
import assert from "node:assert/strict";

const browser = await chromium.launch({ channel: "chrome" });
const id = "00000000-0000-4000-8000-000000000b01";
try {
  for (const mobile of [false, true]) {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    page.on("pageerror", e => console.error(e.message));
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== "https://bench.invalid" || !/^\/[\w./-]*$/.test(url.pathname)) return route.abort();
      return route.fulfill({
        path: (process.argv[2] || "dist") + (url.pathname === "/" ? "/index.html" : url.pathname),
      }).catch(() => route.abort());
    });
    const state = fixture(mobile ? "S0" : "S1");
    if (mobile) state.platform = "android";
    state.accounts = state.accounts.slice(0, 5);
    state.accounts[4].authState = "logged_out";
    state.externalAgents = [
      { id, kind: "openai_api", name: "Shared", baseUrl: "https://shared.invalid", apiKey: "old", model: "test" },
      { id: "other", kind: "openai_api", name: "Other", baseUrl: "https://other.invalid", hostDeviceId: "remote" },
    ];
    state.activeGroupId = null;
    state.groupChats = [];
    if (!mobile) state.activeAccount = { providerId: "api", uuid: id };
    state.localDeviceId = "local";
    state.settings.computerUse = { localBrainAgentId: id, enabled: !mobile };
    await page.addInitScript(installReplay, state);
    await page.goto("https://bench.invalid/");
    await page.evaluate(() => {
      const host = window.__TAURI_INTERNALS__;
      const orig = host.invoke;
      window.calls = [];
      host.invoke = async (cmd, args) => {
        window.calls.push(cmd);
        if (cmd === "agent_workspace") {
          (window.workspaceOps ??= []).push(args.request.op);
          return { sessions: [{ id: "old", title: "已有会话", root: "", status: "completed" }], agents: [{ id: "brain", name: "自动调度", model: "test" }], servers: [], legacyConversations: [] };
        }
        if (cmd === "set_modal_active") return structuredClone(window.replay.state);
        if (cmd === "update_computer_use_settings") {
          window.saved = args;
          return structuredClone(window.replay.state);
        }
        if (cmd === "fetch_openai_models") {
          window.fetchArgs = args;
          return ["test"];
        }
        return orig(cmd, args);
      };
    });
    if (mobile) await page.click('[data-mobile-tab="me"]');
    else {
      assert.equal(await page.locator("#rail-brain-btn").count(), 0);
      await page.waitForSelector('[data-desktop-tab="agents"] .brain-rail-dot');
      await page.click("#settings-btn");
    }
    if (!mobile) await page.fill("#settings-search", "MCP");
    await page.click(mobile ? "#open-brain-mobile-btn" : "#settings-agent-btn");
    await page.waitForSelector("#brain-key-input");
    assert.equal(await page.locator("[data-brain-account-key]").count(), 5);
    assert.equal(await page.inputValue("#brain-key-input"), mobile ? "" : "old");
    assert(await page.isChecked('[data-brain-account-key="api:' + id + '"]'));
    if (!mobile) {
      await page.click('[data-brain-preset-id="openai"]');
      assert.equal(await page.inputValue("#brain-key-input"), "");
      await page.fill("#brain-key-input", "another");
      await page.fill("#brain-url-input", "https://new.invalid");
      await page.click("#brain-fetch-models-btn");
      assert.equal(await page.evaluate(() => window.fetchArgs.apiKey), "");
      await page.check('[data-brain-account-key="cue:a0"]');
      await page.selectOption("#brain-primary", "cue:a0");
      assert.equal(await page.inputValue("#brain-primary"), "cue:a0");
      await page.selectOption("#brain-strategy", "round_robin");
      await page.click("#brain-keys-clear-btn");
      await page.fill("#brain-url-input", "");
      await page.fill("#brain-model-input", "");
    }
    await page.click("#brain-save-btn");
    await page.waitForFunction(() => window.saved);
    const saved = await page.evaluate(() => window.saved);
    assert.deepEqual(saved.settings.localBrainAgentKeys, mobile ? ["api:" + id] : []);
    assert.equal(saved.settings.localBrainStrategy, mobile ? "priority" : "round_robin");
    if (mobile) assert.equal(saved.brainModel, null);
    else assert.equal(saved.brainModel.baseUrl, "");
    assert.equal(await page.evaluate(() => window.calls.includes("upsert_external_agent")), false);
    if (!mobile) {
      await page.waitForSelector("#settings-agent-btn");
      assert.equal(await page.inputValue("#settings-search"), "MCP");
      await page.keyboard.press("Escape");
      await page.fill("#cue-direct-input", "草稿测试");
      await page.click("#direct-agent-btn");
      assert.equal(await page.inputValue(".aw-task"), "草稿测试");
      assert.equal(await page.inputValue('.aw select[name="agent"]'), "brain");
      await page.click('.aw button[aria-label="模型与调度"]');
      await page.waitForSelector("#brain-key-input");
      await page.keyboard.press("Escape");
      assert.equal(await page.inputValue(".aw-task"), "草稿测试");
      assert.deepEqual(await page.evaluate(() => [...new Set(window.workspaceOps)]), ["list"]);
      await page.click('.workspace-nav [data-chat-filter="all"]');
      assert.equal(await page.inputValue("#cue-direct-input"), "草稿测试");
    }
    await page.close();
  }
  console.log("Desktop and mobile settings, Agent draft handoff and return passed");
} finally {
  await browser.close();
}
