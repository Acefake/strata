import { describe, expect, it } from "vitest";
import {
  GROUP_HEADER_MAX_AVATARS,
  normalizeAvatarMotionCacheFile,
  resolveDirectHeaderStatus,
  resolveGroupHeaderStatus,
  sliceGroupHeaderMembers,
} from "./headerAvatar";

describe("sliceGroupHeaderMembers", () => {
  it("returns all members with zero overflow when within limit", () => {
    const res = sliceGroupHeaderMembers(["a", "b", "c"]);
    expect(res).toEqual({ visible: ["a", "b", "c"], overflowCount: 0 });
  });

  it("caps visible members at 5 by default and computes overflowCount", () => {
    const res = sliceGroupHeaderMembers(["1", "2", "3", "4", "5", "6", "7"]);
    expect(res.visible).toEqual(["1", "2", "3", "4", "5"]);
    expect(res.overflowCount).toBe(2);
    expect(GROUP_HEADER_MAX_AVATARS).toBe(5);
  });

  it("handles empty member list", () => {
    expect(sliceGroupHeaderMembers([])).toEqual({ visible: [], overflowCount: 0 });
  });
});

describe("normalizeAvatarMotionCacheFile", () => {
  it("accepts valid avatar cache filenames", () => {
    expect(normalizeAvatarMotionCacheFile("avatar_acc-1_deadbeef.mp4")).toBe(
      "avatar_acc-1_deadbeef.mp4"
    );
    expect(normalizeAvatarMotionCacheFile("  avatar_u_0123abcd.webm  ")).toBe(
      "avatar_u_0123abcd.webm"
    );
    expect(normalizeAvatarMotionCacheFile("avatar_work_acc-1_deadbeef.mp4")).toBe(
      "avatar_work_acc-1_deadbeef.mp4"
    );
  });

  it("rejects empty or unsafe filenames", () => {
    expect(normalizeAvatarMotionCacheFile("")).toBeNull();
    expect(normalizeAvatarMotionCacheFile(null)).toBeNull();
    expect(normalizeAvatarMotionCacheFile("../evil.mp4")).toBeNull();
    expect(normalizeAvatarMotionCacheFile("avatar_acc.png")).toBeNull();
  });
});

describe("header center status", () => {
  it("resolves direct busy tool label and fallback working label", () => {
    expect(
      resolveDirectHeaderStatus({
        busy: true,
        toolLabel: "正在搜索网页",
        idleLabel: "空闲中",
        workingLabel: "努力工作中",
      })
    ).toEqual({ busy: true, label: "正在搜索网页" });

    expect(
      resolveDirectHeaderStatus({
        busy: true,
        toolLabel: "",
        idleLabel: "空闲中",
        workingLabel: "努力工作中",
      })
    ).toEqual({ busy: true, label: "努力工作中" });

    expect(
      resolveDirectHeaderStatus({
        busy: false,
        idleLabel: "空闲中",
        workingLabel: "努力工作中",
      })
    ).toEqual({ busy: false, label: "空闲中" });
  });

  it("resolves group busy status for single and multiple members", () => {
    expect(
      resolveGroupHeaderStatus({
        busySenders: ["001", "001"],
        memberCount: 4,
        idleLabel: "4 位成员",
        singleWorkingLabel: (s) => `${s} 努力工作中`,
        multiWorkingLabel: (n) => `${n} 人努力工作中`,
      })
    ).toEqual({ busy: true, label: "001 努力工作中" });

    expect(
      resolveGroupHeaderStatus({
        busySenders: ["001", "Gemini"],
        memberCount: 4,
        idleLabel: "4 位成员",
        singleWorkingLabel: (s) => `${s} 努力工作中`,
        multiWorkingLabel: (n) => `${n} 人努力工作中`,
      })
    ).toEqual({ busy: true, label: "2 人努力工作中" });
  });
});
