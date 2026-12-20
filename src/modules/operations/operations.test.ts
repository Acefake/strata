import { describe, expect, it } from "vitest";
import { belongs, parseWorkspace, reports, values } from "./data";
import { frameContext, sampleTimes, isVideo } from "./video";

describe("yybox workspace", () => {
  const account = { id: "demo", platform: "tencent", binding: "one" };
  const row = {
    ...account,
    scope: "当日新增",
    date: "2026-12-01",
    source: "后台",
    阅读: 0,
  };
  it("separates scopes and sources and sorts the latest snapshot first", () => {
    const snapshot = { ...row, date: "2026-12-03" };
    const data = parseWorkspace({
      accounts: [account],
      works: [],
      rows: [
        row,
        snapshot,
        { ...row, source: "导入" },
        { ...row, scope: "后台累计" },
        { ...row, scope: "作品累计", work: "x" },
      ],
    });
    const groups = reports(data.rows);
    expect(groups).toHaveLength(3);
    expect(groups[0]).toEqual([snapshot, row]);
    expect(values({ ...row, 评论: null })).toEqual(["阅读 0"]);
  });
  it("ignores stale identities and rejects malformed workspaces", () => {
    expect(belongs({ ...row, binding: "two" }, account)).toBe(false);
    expect(() =>
      parseWorkspace({ accounts: [], works: [], rows: [{}] }),
    ).toThrow();
  });
});
describe("brain video", () => {
  it("keeps samples in bounds and respects available slots", () => {
    expect(sampleTimes(6, 6)).toEqual([0.5, 1.5, 2.5, 3.5, 4.5, 5.5]);
    expect(sampleTimes(0.1, 6)).toEqual([0.05]);
    expect(sampleTimes(10, 2)).toEqual([2.5, 7.5]);
    expect(() => sampleTimes(Infinity, 1)).toThrow();
    expect(() => sampleTimes(3, 0)).toThrow();
  });
  it("renumbers surviving frames without adding instructions to ordinary uploads", () => {
    expect(frameContext([{}])).toBe("");
    expect(frameContext([{}, { videoTime: "3s" }])).toContain("附件 2 · 3s");
    expect(isVideo("a.MOV", "")).toBe(true);
  });
});
