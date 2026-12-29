// Exercise the real Studio -> MCP -> Python -> Node -> media pipeline offline.
// Replace only the remote platform response in a disposable installation.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, mkdtempSync, cpSync, writeFileSync, readFileSync, rmSync, existsSync, realpathSync } from "node:fs";
import { createServer } from "node:http";
import { createInterface } from "node:readline";
import { tmpdir } from "node:os";
import { join, delimiter } from "node:path";
import { fileURLToPath } from "node:url";

// Resolve Windows 8.3 aliases before launching bundled binaries. Use the
// runner's build volume for the disposable installation and test Unicode data separately.
const temp = process.platform === "win32" && process.env.RUNNER_TEMP || tmpdir();
const root = realpathSync.native(mkdtempSync(join(temp, "strata-parser-")));
const source = process.argv[2] || fileURLToPath(new URL("../src-tauri/operations/", import.meta.url));
const parser = join(root, "video-parser");
const runtime = join(root, "runtime");
const windows = process.platform === "win32";
const crossDarwinArm64 = process.platform === "darwin" && process.arch === "x64" &&
  (process.env.TAURI_ENV_TARGET_TRIPLE || "").startsWith("aarch64-");
const bundled = windows || existsSync(join(source, "runtime/node"));
const server = createServer((req, res) => res.end(readFileSync(join(root, "sample.mp4"))));
let worker;
try {
  for (const name of ["studio", "video-parser", ...(bundled ? ["runtime"] : [])])
    cpSync(join(source, name), join(root, name), { recursive: true });
  const node = windows ? join(runtime, "node.exe") : bundled ? join(runtime, "node") : process.execPath;
  const python = windows ? join(runtime, "python/python.exe") : bundled ? join(runtime, "python/bin/python3.12") : "python3";
  const env = { ...process.env, HOME: root, USERPROFILE: root, STRATA_YYBOX_DIR: join(root, "测试 数据"),
    SPH_COOKIE_FILE: join(root, "unused"), SPH_YUANBAO_COOKIE: "", YYBOX_ROOT: "", YYBOX_PYTHON: "", YYBOX_TEST: "", PYTHONPATH: "", PYTHONNOUSERSITE: "1" };
  if (bundled) {
    for (const k of Object.keys(env)) if (k.toUpperCase() === "PATH") delete env[k];
    env.PATH = windows ? [runtime, join(env.SystemRoot, "System32")].join(delimiter) : runtime;
  }
  const opts = { cwd: parser, env, timeout: 30000 };
  assert(existsSync(node), 'Missing Studio executable: ' + node);
  assert(existsSync(opts.cwd), 'Missing Studio working directory: ' + opts.cwd);
  if (crossDarwinArm64) {
    for (const rel of ["node", "ffmpeg", "ffprobe", "python/bin/python3.12"]) {
      const bin = join(runtime, rel);
      assert(existsSync(bin), "Missing staged binary: " + bin);
      assert.equal(execFileSync("lipo", ["-archs", bin], { encoding: "utf8" }).trim(), "arm64", "Expected arm64 binary: " + bin);
    }
    execFileSync(process.execPath, ["--check", "douyin_cdp.mjs"], { cwd: parser, encoding: "utf8" });
    execFileSync(process.execPath, ["--check", "main.cjs"], { cwd: join(root, "studio"), encoding: "utf8" });
    console.log("Bundled parser (cross darwin-arm64): verified arm64 runtime binaries and JS entrypoints");
  } else {
  execFileSync(node, ["--check", "douyin_cdp.mjs"], opts);
  execFileSync(python, ["-B", "-X", "utf8", "-c", `
import sph, web_server, author_analyzer as aa
from pathlib import Path
assert web_server.OUT_ROOT == Path.cwd().parent / 'Downloads/video-parser'
p = aa.directory(web_server.OUT_ROOT, 'demo')
aa.save(p / 'profile.json', {'name': '中文'})
assert '中文' in aa.read(p / 'profile.json')
`], opts);
  execFileSync(windows ? join(runtime, "ffmpeg.exe") : "ffmpeg", [
    "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=160x120:rate=10",
    "-f", "lavfi", "-i", "sine=frequency=440", "-t", "2", "-c:v", "mpeg4",
    "-c:a", "aac", join(root, "sample.mp4"),
  ], opts);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const fixture = { video_id: "1234567890123456789", title: "中文测试",
    download_url: "http://127.0.0.1:" + server.address().port + "/sample.mp4" };
  writeFileSync(join(parser, "douyin_cdp.mjs"), "console.log(JSON.stringify(" + JSON.stringify(fixture) + "));");
  worker = spawn(node, ["main.cjs"], { cwd: join(root, "studio"), env,
    stdio: ["pipe", "pipe", "inherit"], timeout: 45000 });
  const done = once(worker, "close");
  const lines = createInterface({ input: worker.stdout })[Symbol.asyncIterator]();
  let id = 0;
  async function call(op, data) {
    worker.stdin.write(JSON.stringify({ id: ++id, op, data }) + "\n");
    const line = await lines.next();
    assert(!line.done, "Studio exited early");
    const reply = JSON.parse(line.value);
    assert.equal(reply.id, id);
    assert.equal(reply.error, undefined);
    return reply.value;
  }
  const services = await call("services");
  assert.equal(services.parser.bundled, true);
  if (bundled) assert.equal(services.parser.command, python);
  const status = await call("api", ["status", {}]);
  assert.deepEqual(status.missing, []);
  assert.equal(typeof status.audio.online, "boolean");
  const video = await call("rpc", ["parser", "parse_video", {
    url: "https://www.douyin.com/video/" + fixture.video_id, transcribe: false,
  }]);
  assert.equal(video.title, fixture.title);
  const folder = join(root, "Downloads/video-parser", "douyin_" + fixture.video_id);
  assert.deepEqual(readFileSync(join(folder, "video.mp4")), readFileSync(join(root, "sample.mp4")));
  assert(existsSync(join(folder, "audio.m4a")));
  assert.equal((await call("analysisHistory", "videos"))[0].title, fixture.title);
  appendFileSync(join(parser, "sphlib", "resolve.py"), `
def resolve(short_id, cookie=None):
    return ResolveResult(short_id, share_url_of(short_id),
        dict(build_meta(short_id, {}), description='视频号样本'), '${fixture.download_url}')
`);
  const channels = await call("rpc", ["parser", "parse_video", {
    url: "https://weixin.qq.com/sph/sample01", transcribe: false,
  }]);
  assert.equal(channels.item_id, "shipinhao/sample01");
  assert.equal(channels.title, "视频号样本");
  assert.equal(channels.meta.video.verified_frames, 3);
  assert.equal((await call("analysisHistory", "videos")).length, 2);
  worker.stdin.end();
  assert.equal((await done)[0], 0);
  console.log("Bundled parser: Douyin, Channels, status, locks, download, audio and history passed");
  }
} finally {
  if (worker && worker.exitCode == null) worker.kill();
  server.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 });
}
