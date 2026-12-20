import { expect, it } from "vitest";
import type { ManagerSnapshot } from "../../types";
import {
  applyDeltaBatch,
  createReadModelState,
  ReadModelSync,
  verifyReadModelParity,
  type ConversationSummary,
} from "./readModel";

function summary(overrides: Partial<ConversationSummary> & { conversationId: string }): ConversationSummary {
  return {
    kind: "group",
    version: 1,
    title: "Group",
    lastActivityMs: 100,
    preview: "hi",
    totalMessages: 1,
    liveStart: 0,
    status: "idle",
    lastMessageId: "m1",
    ...overrides,
  };
}

it("drops duplicate versions and flags version gaps for refresh", () => {
  const s0 = createReadModelState({
    version: 10,
    summaries: [summary({ conversationId: "group:g1", version: 10 })],
  });

  // Duplicate event (<= 10) is ignored; version 11 applies cleanly.
  const r1 = applyDeltaBatch(s0, {
    version: 11,
    resetRequired: false,
    events: [
      { version: 10, conversationId: "group:g1", kind: "updated", summary: summary({ conversationId: "group:g1", preview: "stale" }) },
      { version: 11, conversationId: "group:g1", kind: "updated", summary: summary({ conversationId: "group:g1", version: 11, preview: "fresh" }) },
    ],
  });
  expect(r1.needsFullRefresh).toBe(false);
  expect(r1.changedIds).toEqual(["group:g1"]);
  expect(r1.state.byId.get("group:g1")?.preview).toBe("fresh");
  expect(r1.state.version).toBe(11);

  // Gap (jumps from 11 to 13) triggers full refresh.
  const r2 = applyDeltaBatch(r1.state, {
    version: 13,
    resetRequired: false,
    events: [
      { version: 13, conversationId: "group:g2", kind: "updated", summary: summary({ conversationId: "group:g2", version: 13 }) },
    ],
  });
  expect(r2.needsFullRefresh).toBe(true);
});

it("verifies parity between legacy ManagerSnapshot and ConversationSummary list", () => {
  const snap = {
    groupChats: [
      {
        id: "g1",
        name: "G1",
        messages: [{ id: "m1", status: "done" }, { id: "m2", status: "streaming" }],
      },
    ],
    cueDirectChats: [
      {
        providerId: "cue",
        accountUuid: "u1",
        activeTopicId: "t1",
        messages: [{ id: "d1", status: "done" }],
        archivedTopics: [{ id: "old", title: "Old", messages: [{ id: "o1", status: "error" }] }],
      },
    ],
    historyStarts: { "group:g1": 5 },
  } as unknown as ManagerSnapshot;

  const summaries: ConversationSummary[] = [
    summary({ conversationId: "group:g1", totalMessages: 7, lastMessageId: "m2", status: "running" }),
    summary({ conversationId: "direct:cue:u1:t1", kind: "direct", totalMessages: 1, lastMessageId: "d1", status: "idle" }),
    summary({ conversationId: "direct:cue:u1:old", kind: "direct_topic", totalMessages: 1, lastMessageId: "o1", status: "error" }),
  ];

  expect(verifyReadModelParity(snap, summaries)).toEqual([]);

  // Introduce a mismatch on totalMessages and confirm detection.
  summaries[0] = { ...summaries[0], totalMessages: 6 };
  expect(verifyReadModelParity(snap, summaries)).toEqual([
    { conversationId: "group:g1", field: "totalMessages", expected: 7, actual: 6 },
  ]);
});

it("ReadModelSync bootstraps via list, applies deltas, and recovers from overflow", async () => {
  let listCalls = 0;
  let deltaCalls = 0;
  const sync = new ReadModelSync({
    list: async () => {
      listCalls += 1;
      return {
        version: listCalls === 1 ? 5 : 20,
        summaries: [summary({ conversationId: "group:g1", version: listCalls === 1 ? 5 : 20, preview: `list-${listCalls}` })],
      };
    },
    deltas: async (after) => {
      deltaCalls += 1;
      if (after === 5) {
        return {
          version: 6,
          resetRequired: false,
          events: [{ version: 6, conversationId: "group:g1", kind: "updated", summary: summary({ conversationId: "group:g1", version: 6, preview: "delta-6" }) }],
        };
      }
      return { version: 20, resetRequired: true, events: [] };
    },
  });

  await sync.sync();
  expect(listCalls).toBe(1);
  expect(sync.getSummary("group:g1")?.preview).toBe("list-1");

  await sync.sync();
  expect(deltaCalls).toBe(1);
  expect(sync.getSummary("group:g1")?.preview).toBe("delta-6");

  // Next sync receives resetRequired and automatically falls back to full list refresh.
  await sync.sync();
  expect(listCalls).toBe(2);
  expect(sync.current?.version).toBe(20);
  expect(sync.getSummary("group:g1")?.preview).toBe("list-2");
});
