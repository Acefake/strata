import type { DirectUploadAttachment, GroupChatMessage, GroupChatRecord } from "../../types";

type ResendActions = {
  isSending(): boolean;
  setSending(value: boolean): void;
  onError(error: unknown): void;
  rebuild(media: GroupChatMessage["media"]): Promise<DirectUploadAttachment[]>;
  send(command: "send_group_message", args: Record<string, unknown>): Promise<boolean>;
};

export function resendTargets(group: GroupChatRecord, msg: GroupChatMessage) {
  const valid = (msg.targets ?? []).filter(target =>
    group.members.some(m => m.providerId === target.providerId && m.uuid === target.uuid)
  );
  // Preserve the existing default routing for both empty and full selections.
  return valid.length > 0 && valid.length < group.members.length ? valid : null;
}

export async function resendGroupMessage(
  group: GroupChatRecord,
  msg: GroupChatMessage,
  actions: ResendActions
): Promise<void> {
  if (actions.isSending()) return;
  try {
    actions.setSending(true);
    const attachments = await actions.rebuild(msg.media);
    if (!msg.content.trim() && !attachments.length) return;
    await actions.send("send_group_message", {
      groupId: group.id,
      content: msg.content,
      targetMembers: resendTargets(group, msg),
      autoChannels: null,
      attachments: attachments.length ? attachments : undefined,
      replyToId: msg.replyToId ?? null,
    });
  } catch (error) {
    actions.onError(error);
  } finally {
    actions.setSending(false);
  }
}
