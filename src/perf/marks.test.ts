import { expect, it } from "vitest";
import { p95 } from "./marks";

it("uses nearest rank without sorting the source", () => {
  const data = Array.from({ length: 100 }, (_, i) => 100 - i);
  expect(p95(data)).toBe(95);
  expect(data[0]).toBe(100);
});
it("rejects missing or invalid samples", () => {
  expect(() => p95([])).toThrow();
  expect(() => p95([NaN])).toThrow();
});
