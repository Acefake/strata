// Bundle the same Windows Node distribution used by the release build.
import { copyFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

if (process.platform !== "win32" || Number(process.versions.node.split(".")[0]) < 22)
  throw Error("Build the Windows installer with Node.js 22+ on Windows");
const dir = fileURLToPath(new URL("../src-tauri/operations/runtime/", import.meta.url));
const license = ["LICENSE", "LICENSE.txt"]
  .map(name => join(dirname(process.execPath), name)).find(existsSync);
if (!license) throw Error("Use the official Windows Node.js distribution including its LICENSE");
copyFileSync(license, join(dir, "LICENSE"));
copyFileSync(process.execPath, join(dir, "node.exe"));

const { stageRuntime } = await import("./studio-runtime.mjs");
await stageRuntime(dir);
