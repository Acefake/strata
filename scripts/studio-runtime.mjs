// Stage verified archives only at build time. No installer or first-run downloads.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, mkdtemp, readdir, copyFile, writeFile, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";

const py = "https://www.python.org/ftp/python/3.13.12/python-3.13.12-embed-amd64.zip";
const ff = "ffmpeg-N-129410-g7deb6639f9-win64-lgpl";
const media = "https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/autobuild-2026-11-30-12-45/" + ff + ".zip";

async function extract(url, hash, dest, entries, cached) {
  const archive = cached || join(dest, "archive.zip");
  if (!cached) {
    execFileSync("curl.exe", ["-fSL", "--retry", "3", "--max-time", "900", "-o", archive, url], { stdio: "inherit" });
  }
  const sha = createHash("sha256");
  for await (const bytes of createReadStream(archive)) sha.update(bytes);
  if (sha.digest("hex") !== hash) throw Error("Archive verification failed: " + url);
  execFileSync(process.platform === "win32" ? "tar.exe" : "bsdtar",
    ["-xf", archive, "-C", dest, ...entries], { stdio: "inherit" });
}

export async function stageRuntime(dir, cache = {}) {
  const temp = await mkdtemp(join(tmpdir(), "strata-runtime-"));
  try {
    const python = join(dir, "python");
    await mkdir(python, { recursive: true });
    await extract(py, "76f238f606250c87c6beac75dccd35ee99070a13490555936abb6cb64ecce3d0",
      temp, [], cache.python);
    for (const file of await readdir(temp)) {
      if (file !== "archive.zip") await copyFile(join(temp, file), join(python, file));
    }
    // Embedded CPython ignores PYTHONPATH. Allow only the packaged modules.
    await writeFile(join(python, "python313._pth"), "python313.zip\n.\n../../video-parser\n../../social-auto-upload\nLib/site-packages\n");
    await extract(media, "b63089a6e0f4f5d15f5e7f84b230277dedbe1d5db23f0ab0b21200589ce58237",
      temp, [ff + "/bin/ffmpeg.exe", ff + "/bin/ffprobe.exe", ff + "/LICENSE.txt"], cache.ffmpeg);
    for (const exe of ["ffmpeg.exe", "ffprobe.exe"])
      await copyFile(join(temp, ff, "bin", exe), join(dir, exe));
    await copyFile(join(temp, ff, "LICENSE.txt"), join(dir, "FFmpeg-LICENSE.txt"));
    await writeFile(join(dir, "SOURCES.txt"), [
      "Python embedded distribution: " + py,
      "FFmpeg and ffprobe (unmodified LGPL binaries): " + media,
      "Build scripts: https://github.com/FFmpeg-Builds/FFmpeg-Builds",
      "Source: https://github.com/FFmpeg/FFmpeg/tree/7deb6639f9",
    ].join("\n"));
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
