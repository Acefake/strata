import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, copyFileSync, chmodSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const digests = {
  "aarch64-macos": "538ed573e478f92b764d7000b1e36b08d1f7803cff6257725b51115b13126edd",
  "aarch64-linux": "c4ecc70b138d47ac03838d25b8f8e0d32a64c203b088d463aab7c61cebcc2559",
  "x86_64-linux": "15c63852b893b7ed2051ca945be78b362e4456df4a36d612d806275f7f6536dd",
  "x86_64-windows": "e6dd348029d8144aea2f4bc72133f9496a9c3feda31cd269822efd0157256ed0",
};

export function stageBiliup(runtime, cached, targetArch = process.arch) {
  const win = process.platform === "win32";
  const platform = (targetArch === "arm64" ? "aarch64" : "x86_64") + "-" +
    (win ? "windows" : process.platform === "darwin" ? "macos" : "linux");
  if (!digests[platform]) {
    console.warn("No upstream Biliup binary for", platform);
    return;
  }
  const temp = mkdtempSync(join(tmpdir(), "strata-bili-"));
  const name = "biliupR-v1.5.1-" + platform;
  const url = "https://github.com/biliup/biliup/releases/download/v1.5.1/" + name + (win ? ".zip" : ".tar.xz");
  const binary = win ? "biliup.exe" : "biliup";
  try {
    const archive = cached || join(temp, "archive");
    if (!cached) execFileSync(win ? "curl.exe" : "curl", ["-fsSL", "--retry", "3", "--max-time", "900", "-o", archive, url]);
    if (createHash("sha256").update(readFileSync(archive)).digest("hex") !== digests[platform])
      throw Error("Biliup distribution checksum mismatch");
    const tar = win ? "tar.exe" : "tar";
    const files = execFileSync(tar, ["-tf", archive], { encoding: "utf8" }).split(/\r?\n/);
    for (const file of [binary, "THIRD-PARTY-NOTICES.txt"]) {
      const entry = files.find(f => f === file || f === name + "/" + file);
      if (!entry) throw Error("Biliup archive missing " + file);
      execFileSync(tar, ["-xf", archive, "-C", temp, entry]);
      copyFileSync(join(temp, entry), join(runtime, file));
    }
    if (!win) chmodSync(join(runtime, binary), 0o755);
    writeFileSync(join(runtime, "biliup-source.txt"), url + "\nhttps://github.com/biliup/biliup/tree/v1.5.1\n");
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
