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

it("separates reused tool IDs and only applies the current stage to the latest run", () => {
  const html = renderToolActivity({ status: "streaming", stageLabel: "读取项目", toolActivity: [
    { ...activity, runId: 'one" onclick="bad', name: "旧工具", status: "failed" },
    { ...activity, runId: "two", name: "新工具" },
  ] });
  const [first, second] = html.split("</details>");
  expect(first).toContain("执行 1");
  expect(first).toContain("旧工具");
  expect(first).not.toContain("读取项目");
  expect(first).not.toContain(' onclick="');
  expect(second).toContain("执行 2");
  expect(second).toContain("新工具");
  expect(second).toContain("读取项目");
  expect(second).not.toContain("旧工具");
});

it("does not reopen stale desktop operations after a retry completes", () => {
  const html = renderToolActivity({ status: "done", toolActivity: [
    { ...activity, runId: "old", executing: true },
    { ...activity, runId: "new", status: "done" },
  ] });
  expect(html).not.toContain(" open");
  expect(html).not.toContain("执行中");
  expect(html).toContain("未返回结果");
});

it("keeps the same disclosure key across execution and reply phases", () => {
  const key = (executing: boolean) => renderToolActivity({
    id: "msg", status: "streaming", toolActivity: [{ ...activity, runId: "run", executing }],
  }).match(/data-activity-key="([^"]+)"/)?.[1];
  expect(key(true)).toBeTruthy();
  expect(key(true)).toEqual(key(false));
});

it.each(["queued", "sending", "streaming", "waiting_approval"] as const)(
  "keeps a finished run separate before the first retry event (%s)", status => {
    const toolActivity = [
      { ...activity, runId: "old", executing: true },
      { ...activity, runId: "old", kind: "turn", status: "done", endedAtMs: 3100 },
    ] as const;
    const [past, current, tail] = renderToolActivity({
      status, stageLabel: "思考中…", toolActivity: [...toolActivity],
    }).split("</details>");
    expect(past).toContain("历史执行");
    expect(past).toContain("2.1 s");
    expect(past).toContain("未返回结果");
    expect(past).not.toMatch(/ open|执行中|思考中/);
    expect(current).toContain("执行 2 · 思考中…");
    expect(current).not.toMatch(/搜索|2\.1 s/);
    expect(tail).toBe("");
    const next = renderToolActivity({ status, toolActivity: [...toolActivity, { ...activity, runId: "new" }] });
    expect(next.match(/<details/g)).toHaveLength(2);
    expect(next).toContain("执行中");
  },
);
