import { expect, it } from "vitest";
import { catchUp, type Entry } from "./feed";

it("resumes at the last contiguous event after duplicates and gaps", async () => {
  const entry = (sequence: number): Entry => ({
    sequence,
    kind: "stage",
    status: "running",
    body: "",
    call: null,
  });
  const reads: number[] = [];
  const events = await catchUp([entry(1)], async (after) => {
    reads.push(after);
    return (after === 1 ? [1, 2, 4] : [2, 3, 4]).map(entry);
  });
  expect(reads).toEqual([1, 2]);
  expect(events.map((e) => e.sequence)).toEqual([1, 2, 3, 4]);
});
