import { expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";

const row = { build: "test", scenario: "S0", seconds: 60, samples: 1, device: "test",
  rounds: 1, run: 1, metric: "pageReady", unit: "ms", value: 100 };

function compare(base, candidate) {
  const dir = mkdtempSync(join(tmpdir(), "diehao-report-"));
  try {
    const paths = [base, candidate].map((data, i) => {
      const path = join(dir, i + ".json");
      writeFileSync(path, JSON.stringify(data));
      return path;
    });
    return spawnSync(process.execPath, ["scripts/perf-report.mjs", ...paths], { encoding: "utf8" });
  } finally {
    rmSync(dir, { recursive: true });
  }
}

it("distinguishes identical samples from a regression", () => {
  const result = compare([row], [row]);
  expect(result.status).toBe(0);
  expect(result.stdout).toContain("0.00%");
  expect(compare([row], [{ ...row, value: 106 }]).status).toBe(2);
});
it("rejects mismatched devices and incomplete runs even on both sides", () => {
  expect(compare([row], [{ ...row, device: "other" }]).status).toBe(1);
  for (const input of [[], [row, row], [{ ...row, rounds: 2 }], [{ ...row, scenario: "S1" }]]) {
    expect(compare(input, input).status).toBe(1);
  }
});
