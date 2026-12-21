const assert = require("node:assert/strict");
const manager = require("../src-tauri/operations/studio/manager.cjs");
const { chromium } = require("playwright-core");

(async () => {
  const actions = [];
  const service = await manager.serve(async (op, data) => {
    actions.push([op, data]);
    if (data[1] === "list_parsed_videos")
      return { videos: [{ item_id: "douyin_1", title: "<img src=x> 测试" }] };
    if (data[1] === "get_video_detail") return { title: "本机样本", transcript_txt: "字幕" };
    if (data[1] === "parse_video") return { title: "解析完成" };
    throw Error();
  });
  let browser;
  try {
    const { origin, auth } = service;
    assert.equal((await fetch(origin)).status, 403);
    const headers = { authorization: auth, "content-type": "application/json" };
    assert.equal((await fetch(origin + "/parse", { headers, method: "POST" })).status, 403);
    assert.equal((await fetch(origin + "/publish", { headers: { ...headers, origin }, method: "POST", body: "{}" })).status, 404);
    assert.equal(actions.length, 0);
    const executablePath = require("../src-tauri/operations/studio/browser.cjs").browserPath();
    browser = await chromium.launch(executablePath ? { executablePath } : { channel: "chrome" });
    const page = await browser.newPage();
    await page.route("**/*", route => route.continue({ headers: { ...route.request().headers(), authorization: auth } }));
    await page.goto(origin);
    await page.getByText("<img src=x> 测试").click({ timeout: 5000 });
    assert.equal(await page.locator("img").count(), 0);
    await page.getByText("字幕").waitFor({ timeout: 5000 });
    await page.locator("textarea").fill("https://www.douyin.com/video/123");
    await page.locator("#parse").click();
    await page.getByText("解析完成").waitFor({ timeout: 5000 });
    assert.equal(actions.length, 3);
    console.log("Studio loopback access, origin, allowed operations, history and parse UI passed");
  } finally {
    service.close();
    await browser?.close();
  }
})();
