import { expect, it } from "vitest";
import type { ManagerSnapshot } from "../../types";
import { searchRecentMessages } from "./search";

const labels = { me: "我", group: "群聊" };
function snapshot(messages: unknown[], direct: unknown[] = []) {
  return {
    providers: [], accounts: [], groupChats: [{ id: "g", name: "G", messages }],
    cueDirectChats: direct,
  } as unknown as ManagerSnapshot;
}

it("only reads 24 bodies when scanning 100k matching messages newest first", () => {
  const messages = Array.from({ length: 100_000 }, (_, id) => ({
    id: String(id), createdAtMs: id,
    get content() {
      if (id < 99_976) throw Error("read outside top 24");
      return "Hello";
    },
  }));
  const hits = searchRecentMessages(snapshot(messages), " HELLO ", labels);
  expect(hits.map(h => h.msgId)).toEqual(messages.slice(-24).reverse().map(m => m.id));
});

it("keeps stable ties and ranks out-of-order archived topics across conversations", () => {
  const msg = (id: string, createdAtMs: number) => ({ id, createdAtMs, content: "a   b" });
  const state = snapshot([msg("a", 3), msg("b", 3), msg("c", 1)], [{
    accountUuid: "u", messages: [msg("d", 3)],
    archivedTopics: [{ id: "old", title: "old", messages: [msg("e", 4)] }],
  }]);
  const hits = searchRecentMessages(state, "b", labels, 3);
  expect(hits.map(h => h.msgId)).toEqual(["e", "b", "a"]);
  expect(hits[0]).toMatchObject({ topicId: "old", snippet: "a b" });
});

it("filters conversations before ranking the newest 24 matches", () => {
  const state = snapshot(Array.from({ length: 25 }, (_, i) => ({
    id: String(i), createdAtMs: i + 2, content: "match",
  })), [{
    accountUuid: "u", providerId: "cli", messages: [],
    archivedTopics: [{ id: "old", messages: [{ id: "hit", createdAtMs: 1, content: "match" }] }],
  }]);
  for (const filter of ["cli", "external"]) {
    expect(searchRecentMessages(state, "match", labels, 24, filter).map(h => h.msgId)).toEqual(["hit"]);
  }
  expect(searchRecentMessages(state, "match", labels, 24, "api")).toEqual([]);
  expect(searchRecentMessages(state, "match", labels, 24, "group")).toHaveLength(24);
});
