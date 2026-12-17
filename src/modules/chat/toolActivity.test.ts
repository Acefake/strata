import { expect, it } from "vitest";
import { renderToolActivity } from "./toolActivity";

const activity = { id: "a", name: "搜索<网页>", status: "running", startedAtMs: 1000, parameters: "query", result: "" } as const;
it("leaves plain messages unchanged", () => {
  expect(renderToolActivity({ status: "done" })).toBe("");
});
it("expands active operations and escapes untrusted labels", () => {
  const html = renderToolActivity({ status: "streaming", toolActivity: [activity] });
  expect(html).toContain(" open");
  expect(html).toContain("搜索&lt;网页&gt;");
  expect(html).not.toContain("搜索<网页>");
});
it("collapses completed operations, showing durations and failures", () => {
  const html = renderToolActivity({ status: "done", toolActivity: [{ ...activity, status: "failed", endedAtMs: 3300, result: "连接超时" }] });
  expect(html).not.toContain(" open");
  expect(html).toContain("2.3");
  expect(html).toContain("连接超时");
});
it("never invents a successful result for an incomplete stream", () => {
  expect(renderToolActivity({ status: "done", toolActivity: [activity] })).toContain("未返回结果");
});

it("keeps desktop actions visible after their text reply has finished", () => {
  const html = renderToolActivity({ status: "done", toolActivity: [{ ...activity, executing: true }] });
  expect(html).toContain(" open");
  expect(html).toContain("执行中");
});
