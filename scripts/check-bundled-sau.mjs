// No real account, network, developer tools or publishing.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, cpSync, existsSync, writeFileSync, readFileSync, rmSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, delimiter } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

// Resolve Windows 8.3 aliases before launching bundled binaries. Use the
// runner's build volume for the disposable installation and test Unicode data separately.
const temp = process.platform === "win32" && process.env.RUNNER_TEMP || tmpdir();
const root = realpathSync.native(mkdtempSync(join(temp, "strata-sau-")));
const ops = process.argv[2] || fileURLToPath(new URL("../src-tauri/operations/", import.meta.url));
const runtime = join(root, "runtime");
const win = process.platform === "win32";
const data = join(root, "测试 数据");
const sau = join(root, "social-auto-upload");
const browser = createRequire(import.meta.url)(join(ops, "studio/browser.cjs"));
try {
  for (const name of ["studio", "social-auto-upload", "runtime"])
    cpSync(join(ops, name), join(root, name), { recursive: true });
  const env = { ...process.env, HOME: root, USERPROFILE: root, STRATA_YYBOX_DIR: data,
    YYBOX_ROOT: "", YYBOX_PYTHON: "", YYBOX_TEST: "", PYTHONPATH: "", PYTHONNOUSERSITE: "1" };
  for (const key of Object.keys(env)) if (key.toUpperCase() === "PATH") delete env[key];
  env.PATH = win ? [runtime, join(env.SystemRoot, "System32")].join(delimiter) : runtime;
  const opts = { cwd: join(root, "studio"), env, encoding: "utf8", timeout: 90000 };
  const node = join(runtime, win ? "node.exe" : "node");
  assert(existsSync(node), 'Missing Studio executable: ' + node);
  assert(existsSync(opts.cwd), 'Missing Studio working directory: ' + opts.cwd);
  execFileSync(node, ["-e", `
    const assert = require("node:assert/strict");
    const fs = require("node:fs");
    const path = require("node:path");
    const s = require("./services.cjs");
    (async () => {
      assert.equal(s.sauConfig().bundled, true);
      assert((await s.rpc("sau", "启动")).includes("list_accounts"));
      assert.equal((await s.rpc("sau", "list_accounts")).total, 0);
      fs.writeFileSync(path.join(s.sauData(), "cookies/douyin_sample.json"), '{"private":"secret-fixture"}');
      const value = await s.rpc("sau", "list_accounts");
      assert.equal(value.accounts[0].account, "sample");
      assert(!JSON.stringify(value).includes("secret-fixture"));
      await assert.rejects(s.rpc("sau", "upload_video"));
      fs.unlinkSync(path.join(s.sauData(), "cookies/douyin_sample.json"));
    })().finally(() => s.rpc("sau", "停止"));
  `], opts);
  const py = join(runtime, win ? "python/python.exe" : "python/bin/python3.12");
  env.STRATA_SAU_DATA = join(data, "social-auto-upload");
  const python = (...args) => execFileSync(py, ["-B", "-X", "utf8", ...args], { ...opts, cwd: sau });
  python("-c", `
from pathlib import Path
from conf import BASE_DIR
from sau_commands.arguments import resolve_account_file
from sau_console.qr_login import QRLoginManager
from sau_console.locks import account_file_lock, is_account_locked
from sau_console.tencent_queue import TencentQueueService
from sau_console.douyin_works import fetch_works
from sau_open import open_studio
from playwright.sync_api import sync_playwright
from sau_cli import build_parser
import cv2, numpy, requests, sherpa_onnx
from zoneinfo import ZoneInfo
ZoneInfo("Asia/Shanghai")
with sync_playwright() as pw:
    assert pw.chromium.name == "chromium"
assert resolve_account_file('douyin','sample') == BASE_DIR / 'cookies/douyin_sample.json'
with account_file_lock("douyin", "sample"):
    assert is_account_locked("douyin","sample")
assert not is_account_locked("douyin","sample")
file = BASE_DIR / "sample.mp4"
file.touch()
args = build_parser().parse_args(["douyin","upload-video","--account","sample","--file",str(file),"--title","测试"])
assert args.account == "sample"
`);
  python("sau_keepalive.py");
  python("-c", readFileSync(new URL("./studio-sau-fixtures.py", import.meta.url), "utf8"));
  const md = join(root, "示例.md"), out = join(root, "预览.html");
  writeFileSync(md, "# 文章预览\n\n正文");
  python("sau_cli.py", "article", "render", "--content-file", md, "--theme", "default", "--output", out);
  assert.match(readFileSync(out, "utf8"), /正文/);
  for (const name of ["logs", "cookies", "__pycache__"]) assert(!existsSync(join(sau, name)));
  const session = join(root, "test-session");
  const launch = (closed) => async () => ({
    newContext: async () => ({
      newPage: async () => ({ goto: async () => {}, isClosed: () => closed }),
      cookies: async () => ["hy_user", "hy_token"].map(name => ({ name, value: "fixture" })),
    }),
    close: async () => {},
  });
  assert.match(await browser.login(launch(true), session), /取消/);
  assert(!existsSync(session));
  assert.match(await browser.login(launch(false), session), /成功/);
  assert.equal(readFileSync(session, "utf8"), "hy_user=fixture; hy_token=fixture");
  console.log("Bundled SAU: stdio, account isolation, locks, browser driver, CLI, keepalive, Markdown and Yuanbao login fixtures passed");
} finally {
  rmSync(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
}
