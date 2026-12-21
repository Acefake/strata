// Build-time only. No downloads or package installation at application startup.
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync, chmodSync, readdirSync, copyFileSync } from "node:fs";
import { join, basename } from "node:path";
import { fileURLToPath } from "node:url";

const ops = fileURLToPath(new URL("../src-tauri/operations/", import.meta.url));
const runtime = join(ops, "runtime");
const python = join(runtime, "python");
const sau = join(ops, "social-auto-upload");
const win = process.platform === "win32";
const targetTriple = process.env.TAURI_ENV_TARGET_TRIPLE || "";
const targetArch = targetTriple.startsWith("aarch64-") ? "arm64" : targetTriple.startsWith("x86_64-") ? "x64" : "";
if (targetArch && targetArch !== process.arch) {
  throw Error(`Bundled studio runtime must be built on ${targetArch}, current host is ${process.arch} (${targetTriple})`);
}
const run = (cmd, args, cwd = runtime) => execFileSync(cmd, args, { cwd, stdio: "inherit" });
function install(dir) {
  const args = ["ci", "--ignore-scripts", "--no-audit", "--no-fund", "--no-bin-links"];
  if (win) run("cmd.exe", ["/d", "/c", "npm", ...args], dir);
  else run("npm", args, dir);
}

rmSync(python, { recursive: true, force: true });
if (win) {
  await import("./prepare-studio-windows.mjs");
} else {
  const packages = fileURLToPath(new URL("./studio-unix/", import.meta.url));
  install(packages);
  const platform = process.platform + "-" + process.arch;
  const sha = {
    "darwin-arm64": "5ed4db0fcf1eaf84d91ad12462631d73bf4576c1377e192d222e48026a902640",
    "darwin-x64": "5ea50c9d6dea3dfa3abb66b2656f7a4e1c8cef23432b558d45fb538c7b5dedce",
    "linux-arm64": "25ba95dfb96871fa2ef977f11f95ea90818c8fa15c0f2110771db08d4ba423be",
    "linux-x64": "c33c39ed9c80deddde77c960d00119918b9e352426fd604ba41638d6526a4744",
  }[platform];
  if (!sha) throw Error("Unsupported desktop architecture " + platform);
  const temp = mkdtempSync(join(tmpdir(), "strata-node-"));
  try {
    const name = "node-v22.22.0-" + platform;
    const archive = join(temp, name + ".tar.gz");
    run("curl", ["-fsSL", "--retry", "3", "--max-time", "900", "-o", archive,
      "https://nodejs.org/dist/v22.22.0/" + name + ".tar.gz"]);
    if (createHash("sha256").update(readFileSync(archive)).digest("hex") !== sha)
      throw Error("Node distribution checksum mismatch");
    run("tar", ["-xzf", archive, "-C", temp, name + "/bin/node", name + "/LICENSE"]);
    copyFileSync(join(temp, name, "bin/node"), join(runtime, "node"));
    copyFileSync(join(temp, name, "LICENSE"), join(runtime, "LICENSE"));
    run(join(runtime, "node"), ["--version"]);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  for (const tool of ["ffmpeg", "ffprobe"]) {
    const pkg = join(packages, "node_modules", "@" + tool + "-installer/" + platform);
    const binary = join(runtime, tool);
    copyFileSync(join(pkg, tool), binary);
    chmodSync(binary, 0o755);
    run(binary, ["-version"]);
    for (const file of readdirSync(pkg).filter(f => /^(license|readme|package.json)/i.test(f)))
      cpSync(join(pkg, file), join(runtime, tool + "-NOTICE", file));
  }
  const version = "3.12.16";
  run("uv", ["python", "install", version, "--no-bin", "--no-registry"]);
  const exe = execFileSync("uv", ["python", "find", "--managed-python", version], { encoding: "utf8" }).trim();
  // Copy just CPython and its libraries. Never include build-host site packages.
  mkdirSync(join(python, "bin"), { recursive: true });
  copyFileSync(exe, join(python, "bin/python3.12"));
  cpSync(join(exe, "../../lib"), join(python, "lib"), {
    recursive: true, dereference: true,
    filter: path => !["site-packages", "__pycache__", "pkgconfig"].includes(basename(path)),
  });
  const lib = join(python, "lib/python3.12");
  for (const name of readdirSync(lib).filter(n => /^_sysconfigdata.*\.py$/.test(n))) {
    const file = join(lib, name);
    const source = readFileSync(file, "utf8").replaceAll(join(exe, "../.."), "{prefix}");
    writeFileSync(file, source + '\nimport sys\nfor k, v in build_time_vars.items():\n    if isinstance(v, str): build_time_vars[k] = v.replace("{prefix}", sys.prefix)\n');
  }
}
const site = join(python, win ? "Lib/site-packages" : "lib/python3.12/site-packages");
run("uv", ["pip", "install", "--target", site, "--python-version", win ? "3.13" : "3.12",
  "--only-binary", ":all:", "--require-hashes",
  "-r", join(sau, "requirements.lock")]);
// CLI entrypoints contain absolute shebangs from the packaging host.
for (const folder of ["Scripts", "bin"]) rmSync(join(site, folder), { recursive: true, force: true });
// conf.py points Playwright at Studio's Node instead of bundling it twice.
rmSync(join(site, "playwright/driver", win ? "node.exe" : "node"), { force: true });
const renderer = join(runtime, "article_renderer");
rmSync(renderer, { recursive: true, force: true });
cpSync(join(sau, "utils/article_renderer"), renderer, { recursive: true, filter: p => basename(p) !== "node_modules" });
install(renderer);
const { stageBiliup } = await import("./stage-biliup.mjs");
stageBiliup(runtime);
