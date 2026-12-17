import { describe, expect, it } from "vitest";
import { AccountTopics } from "./accountTopics";

const topics = [1, 6, 2, 7, 3, 5, 4].map(updatedAtMs => ({
  id: String(updatedAtMs), updatedAtMs, title: "Same title", messages: [],
}));

describe("desktop account topics", () => {
  it("keeps an opened account visible after navigating to another account", () => {
    const tree = new AccountTopics();
    tree.view("cue:a", true, topics);
    tree.view("cue:b", true, topics);
    expect(tree.view("cue:a", false, topics).expanded).toBe(true);
  });

  it("keeps rows in place when the backend exchanges the active and archived records", () => {
    const tree = new AccountTopics();
    const original = { ...topics[0], id: "original", updatedAtMs: 10 };
    const before = tree.view("cue:a", true, topics, original);
    const after = tree.view("cue:a", true, [original, ...topics.filter(t => t.id !== "5")], topics[5]);
    expect(before.visible.map(t => t.id)).toEqual(["original", "7", "6", "5", "4", "3"]);
    expect(after.visible.map(t => t.id)).toEqual(before.visible.map(t => t.id));
    expect(after.extra).toBe(2);
  });

  it("keeps a single remaining conversation visible and gives new topics their own row", () => {
    const tree = new AccountTopics();
    const original = { ...topics[0], id: "" };
    expect(tree.view("cue:a", true, [], original).visible).toHaveLength(1);
    const saved = { ...original, id: "assigned" };
    const next = tree.view("cue:a", true, [saved], topics[0]);
    expect(next.visible.map(t => t.id)).toEqual(["1", "assigned"]);
    expect(tree.view("cue:a", true, [], saved).visible.map(t => t.id)).toEqual(["assigned"]);
  });

  it("keeps an older selected topic in view after collapsing more", () => {
    const tree = new AccountTopics();
    const main = { ...topics[0], id: "main", updatedAtMs: 10 };
    tree.setShowAll("cue:a", true);
    tree.view("cue:a", true, topics, main);
    tree.setShowAll("cue:a", false);
    const result = tree.view("cue:a", true, [main, ...topics.slice(1)], topics[0]);
    expect(result.visible.map(t => t.id)).toEqual(["main", "7", "6", "5", "4", "1"]);
  });

  it("defaults to the active account and keeps manual overrides per provider and account", () => {
    const tree = new AccountTopics();
    expect(tree.view("muse:a", true, topics).expanded).toBe(true);
    expect(tree.view("api:a", false, topics).expanded).toBe(false);
    tree.setExpanded("muse:a", false);
    tree.setExpanded("api:a", true);
    expect(tree.view("muse:a", true, topics).expanded).toBe(false);
    expect(tree.view("api:a", false, topics).expanded).toBe(true);
    expect(tree.view("api:b", false, topics).expanded).toBe(false);
  });

  it("lists the five newest by id without mutating the account snapshot", () => {
    const tree = new AccountTopics();
    const first = tree.view("cue:a", true, topics);
    expect(first.visible.map(t => t.id)).toEqual(["7", "6", "5", "4", "3"]);
    expect(first.extra).toBe(2);
    expect(topics[0].id).toBe("1");
    tree.setShowAll("cue:a", true);
    expect(tree.view("cue:a", true, topics).visible).toHaveLength(7);
    expect(tree.view("cue:b", true, topics).visible).toHaveLength(5);
    tree.setShowAll("cue:a", false);
    expect(tree.view("cue:a", true, topics).visible).toHaveLength(5);
  });

  it("renders no archived rows when collapsed or empty", () => {
    const tree = new AccountTopics();
    expect(tree.view("cli:a", false, topics).visible).toEqual([]);
    expect(tree.view("api:a", true, []).extra).toBe(0);
    expect(tree.view("api:a", true, topics.slice(0, 5)).extra).toBe(0);
  });
});
