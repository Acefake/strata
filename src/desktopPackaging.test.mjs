import { existsSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

function config(platform) {
  const file = `src-tauri/tauri${platform ? "." + platform : ""}.conf.json`;
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
}

it.each(["windows", "macos", "android", "ios"])("selects the correct sing-box packaging for %s", platform => {
  const bundle = { ...config().bundle, ...config(platform).bundle };
  const sidecars = bundle.externalBin ?? [];
  if (platform === "windows" || platform === "macos") {
    expect(sidecars).toContain("binaries/sing-box");
    expect(config(platform).build.beforeBundleCommand).toContain("fetch-sing-box.mjs");
  } else {
    expect(sidecars).not.toContain("binaries/sing-box");
  }
});
