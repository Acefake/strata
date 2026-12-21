import { chromium } from "playwright-core";
import { fixture } from "../src/perf/fixtures.ts";
import { installReplay } from "../src/perf/replay.ts";
import assert from "node:assert/strict";

const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(4500);
  const state = fixture("S0");
  state.platform = "macos";
  state.selectedProviderId = state.accounts[0].providerId = state.providers[0].id = "muse";
  state.providers[0].name = state.providers[0].shortName = "Muse";
  state.activeAccount = { providerId: "muse", uuid: "a0" };
  await page.addInitScript(installReplay, state);
  await page.addInitScript(() => {
    const host = window.__TAURI_INTERNALS__, invoke = host.invoke;
    host.invoke = (cmd, args) => {
      if (cmd === "set_desktop_left_pane_width") window.layout = args;
      return invoke(cmd, args);
    };
  });
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== "https://bench.invalid" || !/^\/[\w./-]*$/.test(url.pathname) || url.pathname.includes(".."))
      return route.abort();
    return route.fulfill({ path: "dist" + (url.pathname === "/" ? "/index.html" : url.pathname) });
  });
  await page.goto("https://bench.invalid/");
  await page.waitForSelector(".wx-webview-mount-hole");
  for (const width of [1280, 980, 900]) {
    await page.setViewportSize({width, height: 800});
    await page.waitForFunction(() => window.layout?.viewportWidth === innerWidth);
    for (const height of [54, 76]) {
      await page.locator(".wx-stage-header").evaluate((el, h) => el.style.setProperty("min-height", h + "px", "important"), height);
      await page.waitForFunction(() => window.layout.topOffset === Math.ceil(document.querySelector(".wx-webview-mount-hole").getBoundingClientRect().top));
      assert(await page.evaluate(() => window.layout.topOffset >= document.querySelector(".wx-stage-header").getBoundingClientRect().bottom));
      console.log(width, height, await page.evaluate(() => window.layout.topOffset));
    }
  }
  // A switch can report a transient visual offset. Moving the stage back
  // does not resize it, so ResizeObserver alone cannot repair a stale inset.
  await page.setViewportSize({width: 981, height: 620});
  await page.waitForFunction(() => window.layout?.viewportWidth === 981);
  await page.locator(".wx-stage-webview").evaluate(el => {
    el.style.transform = "translateY(-28px)";
    el.querySelector(".wx-stage-header").style.minHeight = "69px";
    window.layout = null;
  });
  await page.waitForFunction(() => window.layout !== null);
  await page.locator(".wx-stage-webview").evaluate(el => el.style.transform = "");
  const geometry = await page.evaluate(() => ({
    top: window.layout.topOffset,
    bottom: document.querySelector(".wx-stage-header").getBoundingClientRect().bottom,
  }));
  assert(geometry.top >= geometry.bottom, JSON.stringify(geometry));
} finally {
  await browser.close();
}
