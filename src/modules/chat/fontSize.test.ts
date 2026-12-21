import { describe, expect, it } from "vitest";
import {
  CHAT_FONT_SIZE_KEY,
  DEFAULT_CHAT_FONT_SIZE,
  MAX_CHAT_FONT_SIZE,
  MIN_CHAT_FONT_SIZE,
  clampChatFontSize,
  loadChatFontSize,
  saveChatFontSize,
  stepChatFontSize,
} from "./fontSize";

describe("chat font size", () => {
  it("clamps invalid and out-of-range values", () => {
    expect(clampChatFontSize(undefined)).toBe(DEFAULT_CHAT_FONT_SIZE);
    expect(clampChatFontSize("abc")).toBe(DEFAULT_CHAT_FONT_SIZE);
    expect(clampChatFontSize(8)).toBe(MIN_CHAT_FONT_SIZE);
    expect(clampChatFontSize(40)).toBe(MAX_CHAT_FONT_SIZE);
    expect(clampChatFontSize(17.6)).toBe(18);
  });

  it("steps within bounds", () => {
    expect(stepChatFontSize(16, 1)).toBe(17);
    expect(stepChatFontSize(16, -2)).toBe(14);
    expect(stepChatFontSize(MIN_CHAT_FONT_SIZE, -1)).toBe(MIN_CHAT_FONT_SIZE);
    expect(stepChatFontSize(MAX_CHAT_FONT_SIZE, 1)).toBe(MAX_CHAT_FONT_SIZE);
  });

  it("loads and saves through storage", () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
    };
    expect(loadChatFontSize(storage)).toBe(DEFAULT_CHAT_FONT_SIZE);
    expect(saveChatFontSize(storage, 19)).toBe(19);
    expect(map.get(CHAT_FONT_SIZE_KEY)).toBe("19");
    expect(loadChatFontSize(storage)).toBe(19);
  });
});
