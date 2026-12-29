// Run the actual newline-delimited backend with an isolated workspace and no platform requests.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawn, execFileSync } = require("node:child_process");
const { createInterface } = require("node:readline");
const { once } = require("node:events");
const { workspaceDir, pythonFor, isKeyframe, dailyTimer } = require("../src-tauri/operations/studio/platform.cjs");
const crossDarwinArm64 = process.platform === "darwin" && process.arch === "x64" &&
  (process.env.TAURI_ENV_TARGET_TRIPLE || "").startsWith("aarch64-");

const home = "C:\\Users\\测试 用户";
assert.equal(workspaceDir("win32", { APPDATA: "D:\\数据" }, home), "D:\\数据\\yybox");
assert.equal(workspaceDir("win32", {}, home), home + "\\AppData\\Roaming\\yybox");
assert.equal(workspaceDir("linux", {}, "/home/dev"), "/home/dev/.local/share/yybox");
assert.equal(workspaceDir("darwin", {}, "/Users/dev"), "/Users/dev/Library/Application Support/yybox");
assert.equal(pythonFor("sau", "sau_mcp.py", home, "win32"), home + "\\.venv-mcp\\Scripts\\python.exe");
assert.equal(pythonFor("sau", "-c", home, "win32"), home + "\\.venv\\Scripts\\python.exe");
assert.equal(pythonFor("parser", "-c", home, "win32", {}), "python");
assert.equal(pythonFor("parser", "-c", home, "win32", { YYBOX_PYTHON: "custom" }), "custom");
assert.equal(pythonFor("sau", "-c", "/tools", "darwin"), "/tools/.venv/bin/python");
for (const [paths, root] of [[path.win32, home], [path.posix, "/tmp/history"]]) {
  const suffix = paths.join("shipinhao", "item", "keyframes", "kf_1.jpg");
  assert(isKeyframe(root, paths.join(root, suffix), paths));
  assert(!isKeyframe(root, paths.join(root + "-other", suffix), paths));
  assert(!isKeyframe(root, root + paths.sep + ".." + paths.sep + suffix, paths));
}
let attempts = 0;
const tick = dailyTimer(() => attempts++);
for (const minute of [49, 50, 50, 51, 55, 59, 59]) tick(new Date(2026, 0, 1, 23, minute));
assert.equal(attempts, 3);

const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "运营 测试-"));
let studioNode = path.resolve(process.argv[2] || process.execPath);
if (crossDarwinArm64 && process.argv[2]) {
  const archs = execFileSync("lipo", ["-archs", studioNode], { encoding: "utf8" }).trim();
  assert.equal(archs, "arm64", `Expected arm64 bundled node at ${studioNode}, got: ${archs}`);
  studioNode = process.execPath;
}
async function session(write) {
  const child = spawn(studioNode, ["main.cjs"], {
    cwd: path.resolve(__dirname, "../src-tauri/operations/studio"),
    env: { ...process.env, STRATA_YYBOX_DIR: dir, YYBOX_ROOT: dir, YYBOX_PYTHON: path.join(dir, "missing-python.exe"), YYBOX_TEST: "" },
    stdio: ["pipe", "pipe", "inherit"], timeout: 15000,
  });
  const done = once(child, "close");
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let id = 0;
  async function request(op, data, expectedError) {
    child.stdin.write(JSON.stringify({ id: ++id, op, data }) + "\n");
    const reply = JSON.parse((await lines.next()).value);
    assert.equal(reply.id, id);
    if (expectedError) {
      assert.match(reply.error, expectedError);
      assert.doesNotMatch(reply.error, /涉及提交|后台异常/);
      return;
    }
    assert.equal(reply.error, undefined);
    return reply.value;
  }
  try {
    if (write) {
      assert.deepEqual((await request("load")).accounts, []);
      const parser = path.join(dir, "video-parser");
      fs.mkdirSync(parser);
      await request("api", ["status", {}], /mcp_server\.py.*YYBOX_ROOT/);
      await request("rpc", ["parser", "parse_video", {}], /YYBOX_ROOT/);
      for (const file of ["mcp_server.py", "web_server.py", "video_parse.py"])
        fs.writeFileSync(path.join(parser, file), "");
      await request("api", ["status", {}], /YYBOX_PYTHON/);
      await request("add", { platform: "douyin", id: "sample" });
      await request("save", { assets: [{ title: "中文素材" }] });
    }
    const data = await request("load");
    assert.equal(data.accounts[0].id, "sample");
    assert.equal(data.assets[0].title, "中文素材");
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, "workspace.json"))), data);
  } finally {
    child.stdin.end();
    assert.equal((await done)[0], 0);
  }
}
session(true).then(() => session(false))
  .then(() => console.log("Platform paths, daily timer, save and restart OK"))
  .finally(() => fs.rmSync(dir, { recursive: true, force: true }));
