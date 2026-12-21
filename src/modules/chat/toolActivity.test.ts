import { expect, it } from "vitest";
import { currentToolLabel } from "./toolActivity";

const activity = { id: "a", name: "web_search", status: "running", startedAtMs: 1000, parameters: "private query", result: "" } as const;
it("shows only a short description during work", () => {
  const msg = { status: "streaming", toolActivity: [activity] } as const;
  expect(currentToolLabel({ ...msg, toolActivity: [activity] })).toBe("🔎 正在搜索");
  expect(currentToolLabel({ status: "sending", toolActivity: [activity] }, true)).toBe("🔎 Searching");
  expect(currentToolLabel({ status: "streaming", toolActivity: [{ ...activity, name: "custom" }] })).toBe("🛠️ 正在使用 custom");
});
it("hides completed turns, summaries, approvals and stale calls", () => {
  expect(currentToolLabel({ status: "done", toolActivity: [activity] })).toBe("");
  expect(currentToolLabel({ status: "waiting_approval", toolActivity: [activity] })).toBe("");
  for (const kind of ["turn", "summary", "thinking"] as const) {
    expect(currentToolLabel({ status: "streaming", toolActivity: [activity, { ...activity, kind, runId: "new" }] })).toBe("");
  }
  expect(currentToolLabel({ status: "sending", toolActivity: [activity, { ...activity, kind: "turn" }] })).toBe("");
});
it("keeps a tool running after text generation only until it finishes", () => {
  const tool = { ...activity, name: "desktop_shell", executing: true };
  expect(currentToolLabel({ status: "done", toolActivity: [tool] })).toBe("💻 正在执行命令");
  expect(currentToolLabel({ status: "done", toolActivity: [{ ...tool, status: "done" }] })).toBe("");
});
