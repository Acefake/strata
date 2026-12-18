import { expect, it } from "vitest";
import type { GroupChatMessage } from "../../types";
import { reactionRequest } from "./reaction";

const sender = { providerId: "gemini", uuid: "003" };
const message = {
  role: "assistant", sender, id: "m", content: "@all 你好", status: "done", targets: [],
} as unknown as GroupChatMessage;
function fixture(messages = [message]) {
  return {
    cueDirectChats: [{ providerId: "gemini", accountUuid: "003", activeTopicId: "topic", messages }],
    groupChats: [{ id: "g", members: [sender, { ...sender, uuid: "004" }], messages }],
  } as unknown as Parameters<typeof reactionRequest>[0];
}

it("quotes the message on the same direct topic and rejects a stale topic", () => {
  const state = fixture();
  const request = reactionRequest(state, "direct:gemini:003:topic", message, "😛");
  expect(request?.command).toBe("send_direct_message");
  expect(request?.args).toEqual({ ...sender, content: expect.stringContaining("「@all 你好」的表情回应是 😛") });
  expect(reactionRequest(state, "direct:gemini:003:old", message, "😛")).toBeUndefined();
});

it("targets only the sender and avoids mentions in archived quotes", () => {
  const send = (state: ReturnType<typeof fixture>) => reactionRequest(state, "group:g", message, "👍");
  expect(send(fixture())?.args).toMatchObject({ targetMembers: [sender], replyToId: "m" });
  const archived = send(fixture([]));
  expect(archived?.args).toMatchObject({ targetMembers: [sender], replyToId: null });
  expect(archived?.args.content).toContain("＠all 你好");
  expect(reactionRequest(fixture(), "group:g", { ...message, sender: null }, "👍")).toBeUndefined();
});

it("flags ongoing responses as busy", () => {
  const state = fixture([{ ...message, status: "streaming" }]);
  expect(reactionRequest(state, "group:g", message, "👍")?.busy).toBe(true);
});
