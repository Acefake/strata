import { expect, it, vi } from "vitest";
import type { AccountKey, GroupChatMessage, GroupChatRecord } from "../../types";
import { resendGroupMessage, resendTargets } from "./resend";

const a = { providerId: "cue", uuid: "a" };
const b = { providerId: "cue", uuid: "b" };
const other = { providerId: "dot", uuid: "a" };
const group: GroupChatRecord = {
  id: "g", members: [a,b], messages: [], name: "group", createdAtMs: 0,
  sharedContext: "", sharedSkills: [], memberRoles: [],
};
const message: GroupChatMessage = {
  id: "m", role: "user", content: " hello ", createdAtMs: 0, sender: null, senderName: "",
  status: "done", error: null, targets: [other,a], replyToId: "q",
};
const attachment = { name: "pic", mimeType: "image/png", size: 1, dataBase64: "YQ==" };

function setup() {
  let busy = false;
  return {
    isSending: () => busy,
    onError: vi.fn(),
    setSending: vi.fn((value: boolean) => { busy = value; }),
    rebuild: vi.fn(async () => [attachment]),
    send: vi.fn(async () => true),
  };
}

it.each<[AccountKey[], AccountKey[] | null]>([
  [[a,b], null], [[other,a], [a]], [[other], null], [[], null], [[b], [b]],
])("retains current member routing for %j", (targets, expected) => {
  expect(resendTargets(group, { ...message, targets })).toEqual(expected);
});

it("handles legacy records without targets", () => {
  const legacy = { ...message };
  Reflect.deleteProperty(legacy, "targets");
  expect(resendTargets(group, legacy)).toBeNull();
});

it("keeps the exact payload and blocks a second click during conversion", async () => {
  const deps = setup();
  const msg = { ...message, media: [{ kind: "image", url: "test" }] };
  await Promise.all([resendGroupMessage(group,msg,deps), resendGroupMessage(group,msg,deps)]);
  expect(deps.rebuild).toHaveBeenCalledWith(msg.media);
  expect(deps.send.mock.calls).toEqual([["send_group_message", {
    groupId: "g", content: " hello ", targetMembers: [a], autoChannels: null,
    attachments: [attachment], replyToId: "q",
  }]]);
  expect(deps.setSending.mock.calls).toEqual([[true],[false]]);
});

it("allows media-only but skips empty messages and omits absent attachments", async () => {
  const deps = setup();
  const blank = { ...message, content: " " };
  await resendGroupMessage(group,blank,deps);
  deps.rebuild.mockResolvedValue([]);
  await resendGroupMessage(group,blank,deps);
  await resendGroupMessage(group,{ ...message, replyToId: undefined },deps);
  expect(deps.send).toHaveBeenCalledTimes(2);
  expect(deps.send).toHaveBeenLastCalledWith("send_group_message", {
    groupId: "g", content: " hello ", targetMembers: [a], autoChannels: null,
    attachments: undefined, replyToId: null,
  });
});

it("unlocks after conversion failure, command rejection and false result", async () => {
  const deps = setup();
  deps.rebuild.mockRejectedValueOnce(Error("media"));
  await resendGroupMessage(group,message,deps);
  expect(deps.onError).toHaveBeenCalledWith(Error("media"));
  expect(deps.send).not.toHaveBeenCalled();
  deps.send.mockRejectedValueOnce(Error("send")).mockResolvedValueOnce(false);
  await resendGroupMessage(group,message,deps);
  expect(deps.onError).toHaveBeenLastCalledWith(Error("send"));
  await resendGroupMessage(group,message,deps);
  await resendGroupMessage(group,message,deps);
  expect(deps.send).toHaveBeenCalledTimes(3);
  expect(deps.isSending()).toBe(false);
});
