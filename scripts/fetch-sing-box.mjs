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

function expandTargets(rawTargets) {
  const expanded = [];
  for (const target of rawTargets) {
    if (target === "universal-apple-darwin") {
      expanded.push("aarch64-apple-darwin", "x86_64-apple-darwin");
    } else if (target) {
      expanded.push(target);
    }
  }
  return Array.from(new Set(expanded));
}

function defaultHostTargets() {
  const target = process.env.TAURI_ENV_TARGET_TRIPLE;
  if (target) return expandTargets([target]);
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
    return expandTargets(
      argv[idx + 1]
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    );
  }
  return defaultHostTargets();
}

function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

function hasValidCachedBinary(destPath, stampPath) {
  if (!existsSync(destPath) || !existsSync(stampPath)) return false;
  const [version, digest] = readFileSync(stampPath, "utf8").trim().split(/\s+/);
  return (
    statSync(destPath).size > 1024 * 1024 &&
    version === SING_BOX_VERSION &&
    digest === sha256(readFileSync(destPath))
  );
}

const sleepState = new Int32Array(new SharedArrayBuffer(4));
function sleepSync(ms) {
  Atomics.wait(sleepState, 0, 0, ms);
}

function renameWithRetry(from, to) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      renameSync(from, to);
      return;
    } catch (err) {
      if ((err?.code === "EPERM" || err?.code === "EBUSY" || err?.code === "EACCES") && attempt < 4) {
        sleepSync(100 * (attempt + 1));
        continue;
      }
      throw err;
    }
  }
}

async function fetchBinaryForTarget(target, binDir) {
  const spec = TARGET_ASSETS[target];
  if (!spec) {
    throw new Error(`Unsupported sing-box target triple: ${target}`);
  }
  const destPath = join(binDir, spec.outName);
  const stampPath = join(binDir, `.sing-box-version-${target}`);
  if (hasValidCachedBinary(destPath, stampPath)) {
    console.log(`[sing-box] already present (v${SING_BOX_VERSION}): ${destPath}`);
    return;
  }

  const url = `https://github.com/SagerNet/sing-box/releases/download/v${SING_BOX_VERSION}/${spec.archive}`;
  console.log(`[sing-box] downloading ${url}`);
  const resp = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(60_000) });
  if (!resp.ok) {
    throw new Error(`Failed to download ${url}: HTTP ${resp.status}`);
  }
  const bytes = Buffer.from(await resp.arrayBuffer());
  if (sha256(bytes) !== spec.sha256) {
    throw new Error(`Invalid SHA-256 for ${spec.archive}`);
  }
  const tmpDir = join(binDir, `.tmp-${target}-${process.pid}`);
  const extractDir = join(tmpDir, "extract");
  const stagingPath = `${destPath}.tmp-${process.pid}`;
  const stampTmpPath = `${stampPath}.tmp-${process.pid}`;
  mkdirSync(extractDir, { recursive: true });

  const archivePath = join(tmpDir, spec.archive);
  writeFileSync(archivePath, bytes);

  try {
    if (spec.isZip) {
      if (process.platform === "win32") {
        try {
          execFileSync("tar", ["-xf", archivePath, "-C", extractDir], { stdio: "inherit" });
        } catch {
          rmSync(extractDir, { recursive: true, force: true });
          mkdirSync(extractDir, { recursive: true });
          execFileSync(
            "powershell",
            [
              "-NoProfile",
              "-Command",
              `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory('${archivePath.replaceAll("'", "''")}', '${extractDir.replaceAll("'", "''")}')`,
            ],
            { stdio: "inherit" }
          );
        }
      } else {
        execFileSync("unzip", ["-oq", archivePath, "-d", extractDir], { stdio: "inherit" });
      }
    } else {
      execFileSync("tar", ["-xzf", archivePath, "-C", extractDir], { stdio: "inherit" });
    }
    const innerFolder = spec.archive.replace(/(\.tar\.gz|\.zip)$/, "");
    const extracted = join(extractDir, innerFolder, spec.binName);
    if (!existsSync(extracted)) {
      throw new Error(`Expected binary not found in archive: ${extracted}`);
    }
    const extractedDigest = sha256(readFileSync(extracted));
    copyFileSync(extracted, stagingPath);
    if (!spec.isZip) {
      chmodSync(stagingPath, 0o755);
    }
    try {
      renameWithRetry(stagingPath, destPath);
      writeFileSync(stampTmpPath, `${SING_BOX_VERSION}\n${extractedDigest}\n`, "utf8");
      renameWithRetry(stampTmpPath, stampPath);
    } catch (err) {
      if (!hasValidCachedBinary(destPath, stampPath)) {
        throw err;
      }
    }
    console.log(`[sing-box] ready (v${SING_BOX_VERSION}): ${destPath}`);
  } finally {
    rmSync(stagingPath, { force: true });
    rmSync(stampTmpPath, { force: true });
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
    try {
      execFileSync("lipo", ["-create", "-output", universalTmp, arm64Bin, x64Bin], { stdio: "inherit" });
      chmodSync(universalTmp, 0o755);
      renameWithRetry(universalTmp, universalBin);
      console.log(`[sing-box] ready (v${SING_BOX_VERSION}): ${universalBin}`);
    } finally {
      rmSync(universalTmp, { force: true });
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
