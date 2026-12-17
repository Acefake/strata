import { expect, it } from "vitest";
import { isUpgrade, settingsKeywords } from "./settingsHelpers";

it.each([
  ["1.0.0-beta.1", "1.0.0", true],
  ["1.0.0", "1.0.0-beta.1", false],
  ["1.0.0+old", "1.0.0+new", false],
  ["v1.9.9", "1.10.0-beta", true],
] as const)("checks upgrade notes from %s to %s", (from, to, expected) => {
  expect(isUpgrade(from, to)).toBe(expected);
});

it("indexes inactive sync and update panels", () => {
  const sync = settingsKeywords("sync", key => key);
  const update = settingsKeywords("update", key => key);
  for (const word of ["WebDAV", "局域网", "备份"]) expect(sync).toContain(word);
  for (const word of ["更新日志", "自动下载", "构建信息"]) expect(update).toContain(word);
});
