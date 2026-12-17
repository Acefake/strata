import { expect, it } from "vitest";
import { renderToolActivity } from "./toolActivity";

const activity = { id: "a", name: "搜索<网页>", status: "running", startedAtMs: 1000, parameters: "query", result: "" } as const;
it("shows a process entry without inventing calls on historical replies", () => {
  const html = renderToolActivity({ status: "done" });
  expect(html).toContain("回复过程");
  expect(html).toContain("未记录工具调用");
  expect(html).toContain("思考摘要");
  expect(html).not.toContain("0 项工具");
});
it("separates stages and public summaries from actual calls", () => {
  const html = renderToolActivity({ status: "done", toolActivity: [
    { ...activity, kind: "summary", status: "done", result: "<summary>" },
    { ...activity, kind: "turn", status: "done", endedAtMs: 3100 },
    { ...activity, status: "done" },
  ] });
  expect(html).toContain("1 项工具操作");
  expect(html).toContain("&lt;summary&gt;");
  expect(html).toContain("2.1 s");
  expect(html.split("</summary>")[0]).toContain("搜索&lt;网页&gt;");
});
it("shows the current phase even before the first call", () => {
  expect(renderToolActivity({ status: "sending", stageLabel: "思考中…" })).toContain("思考中");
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
