import { expect, test } from "vitest";
import { formatMemory, listenerState, isFailure } from "./runtimeStatus";

test("reports the listener even when only Muse is enabled", () => {
  expect(listenerState({ running: true, enabled: false, failed: false })).toBe("muse");
  expect(listenerState({ running: false, enabled: true, failed: true })).toBe("error");
  expect(listenerState({ running: false, enabled: false, failed: false })).toBe("off");
  expect(listenerState(null)).toBe("unknown");
});

test("formats private memory and distinguishes unavailable samples", () => {
  expect(formatMemory(null)).toBe("—");
  expect(formatMemory(128 * 1024 ** 2)).toBe("128 MB");
  expect(formatMemory(1.5 * 1024 ** 3)).toBe("1.50 GB");
});

test("error filter includes listener and tool failures", () => {
  expect(["started", "connectFailed", "done", "failed", "bindFailed"].filter(isFailure))
    .toEqual(["connectFailed", "failed", "bindFailed"]);
});
