import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, copyFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";

const SING_BOX_VERSION = "1.12.24";
const TARGET_ASSETS = {
  "aarch64-apple-darwin": {
    archive: `sing-box-${SING_BOX_VERSION}-darwin-arm64.tar.gz`,
    sha256: "74327e8cf7a78c584857a2214d0cfb4b0f29abcde8a063730723236117911b41",
    binName: "sing-box",
    outName: "sing-box-aarch64-apple-darwin",
    isZip: false,
  },
  "x86_64-apple-darwin": {
    archive: `sing-box-${SING_BOX_VERSION}-darwin-amd64.tar.gz`,
    sha256: "df1a1df094aef7783405b31c2c10c375433bc7fef367d2e1836c18c9d81965e7",
    binName: "sing-box",
    outName: "sing-box-x86_64-apple-darwin",
    isZip: false,
  },
  "x86_64-pc-windows-msvc": {
    archive: `sing-box-${SING_BOX_VERSION}-windows-amd64.zip`,
    sha256: "41b9cc397ca6a0b364b3ac7abb6ce4fcc2fd925fde11b99e68441176a7014d0a",
    binName: "sing-box.exe",
    outName: "sing-box-x86_64-pc-windows-msvc.exe",
    isZip: true,
  },
  "aarch64-pc-windows-msvc": {
    archive: `sing-box-${SING_BOX_VERSION}-windows-arm64.zip`,
    sha256: "b8c615087f449ac805d44364ab175a32305d79a97fd19c131db968ee2ee92272",
    binName: "sing-box.exe",
    outName: "sing-box-aarch64-pc-windows-msvc.exe",
    isZip: true,
  },
};

function defaultHostTargets() {
  const target = process.env.TAURI_ENV_TARGET_TRIPLE;
  if (target === "universal-apple-darwin") return ["aarch64-apple-darwin", "x86_64-apple-darwin"];
  if (target) return [target];
  if (process.platform === "darwin") {
    return process.arch === "arm64" ? ["aarch64-apple-darwin"] : ["x86_64-apple-darwin"];
  }
  if (process.platform === "win32") {
    return [process.arch === "arm64" ? "aarch64-pc-windows-msvc" : "x86_64-pc-windows-msvc"];
  }
  return [];
}

function parseTargetsArg(argv) {
  const idx = argv.indexOf("--targets");
  if (idx >= 0 && argv[idx + 1]) {
    return argv[idx + 1]
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return defaultHostTargets();
}

function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

async function fetchBinaryForTarget(target, binDir) {
  const spec = TARGET_ASSETS[target];
  if (!spec) {
    throw new Error(`Unsupported sing-box target triple: ${target}`);
  }
  const destPath = join(binDir, spec.outName);
  const stampPath = join(binDir, `.sing-box-version-${target}`);
  const [version, digest] = existsSync(stampPath) ? readFileSync(stampPath, "utf8").trim().split(/\s+/) : [];
  if (
    existsSync(destPath) &&
    statSync(destPath).size > 1024 * 1024 &&
    version === SING_BOX_VERSION &&
    digest === sha256(readFileSync(destPath))
  ) {
    console.log(`[sing-box] already present (v${SING_BOX_VERSION}): ${destPath}`);
    return;
  }

  const url = `https://github.com/SagerNet/sing-box/releases/download/v${SING_BOX_VERSION}/${spec.archive}`;
  console.log(`[sing-box] downloading ${url}`);
  const resp = await fetch(url, { redirect: "follow" });
  if (!resp.ok) {
    throw new Error(`Failed to download ${url}: HTTP ${resp.status}`);
  }
  const bytes = Buffer.from(await resp.arrayBuffer());
  if (sha256(bytes) !== spec.sha256) {
    throw new Error(`Invalid SHA-256 for ${spec.archive}`);
  }
  const tmpDir = join(binDir, `.tmp-${target}-${process.pid}`);
  mkdirSync(tmpDir, { recursive: true });

  const archivePath = join(tmpDir, spec.archive);
  writeFileSync(archivePath, bytes);

  try {
    if (spec.isZip) {
      if (process.platform === "win32") {
        try {
          execFileSync("tar", ["-xf", archivePath, "-C", tmpDir], { stdio: "inherit" });
        } catch {
          execFileSync(
            "powershell",
            [
              "-NoProfile",
              "-Command",
              `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory('${archivePath.replaceAll("'", "''")}', '${tmpDir.replaceAll("'", "''")}')`,
            ],
            { stdio: "inherit" }
          );
        }
      } else {
        execFileSync("unzip", ["-oq", archivePath, "-d", tmpDir], { stdio: "inherit" });
      }
    } else {
      execFileSync("tar", ["-xzf", archivePath, "-C", tmpDir], { stdio: "inherit" });
    }
    const innerFolder = spec.archive.replace(/(\.tar\.gz|\.zip)$/, "");
    const extracted = join(tmpDir, innerFolder, spec.binName);
    if (!existsSync(extracted)) {
      throw new Error(`Expected binary not found in archive: ${extracted}`);
    }
    const stagingPath = `${destPath}.tmp-${process.pid}`;
    copyFileSync(extracted, stagingPath);
    if (!spec.isZip) {
      chmodSync(stagingPath, 0o755);
    }
    renameSync(stagingPath, destPath);
    writeFileSync(stampPath, `${SING_BOX_VERSION}\n${sha256(readFileSync(extracted))}\n`, "utf8");
    console.log(`[sing-box] ready (v${SING_BOX_VERSION}): ${destPath}`);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function main() {
  const targets = parseTargetsArg(process.argv.slice(2));
  if (targets.length === 0) {
    console.log("[sing-box] no targets to fetch on this platform");
    return;
  }
  const binDir = resolve(process.cwd(), "src-tauri", "binaries");
  mkdirSync(binDir, { recursive: true });
  for (const target of targets) {
    await fetchBinaryForTarget(target, binDir);
  }
  if (process.platform === "darwin" && targets.includes("aarch64-apple-darwin") && targets.includes("x86_64-apple-darwin")) {
    const arm64Bin = join(binDir, "sing-box-aarch64-apple-darwin");
    const x64Bin = join(binDir, "sing-box-x86_64-apple-darwin");
    const universalBin = join(binDir, "sing-box-universal-apple-darwin");
    const universalTmp = `${universalBin}.tmp-${process.pid}`;
    execFileSync("lipo", ["-create", "-output", universalTmp, arm64Bin, x64Bin], { stdio: "inherit" });
    chmodSync(universalTmp, 0o755);
    renameSync(universalTmp, universalBin);
    console.log(`[sing-box] ready (v${SING_BOX_VERSION}): ${universalBin}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
