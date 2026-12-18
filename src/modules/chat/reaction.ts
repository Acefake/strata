import type { GroupChatMessage, ManagerSnapshot } from "../../types";

export function reactionRequest(
  state: Pick<ManagerSnapshot, "cueDirectChats" | "groupChats">,
  owner: string, message: GroupChatMessage, emoji: string,
) {
  const busy = (messages: GroupChatMessage[]) =>
    messages.some(m => ["queued", "sending", "streaming", "waiting_approval"].includes(m.status));
  const excerpt = Array.from(message.content.trim().replace(/\s+/g, " ")).slice(0, 180).join("");
  const prompt = (quote: boolean) => {
    const source = message.role === "user" ? "我之前的消息" : "你的回复";
    const reference = quote && excerpt ? "「" + excerpt + "」" : "";
    return `我对${source}${reference}的表情回应是 ${emoji}。请简短自然地回应这个表情，不执行任何操作。`;
  };

  if (owner.startsWith("direct:")) {
    const chat = state.cueDirectChats?.find(c =>
      `direct:${c.providerId ?? "cue"}:${c.accountUuid}:${c.activeTopicId ?? ""}` === owner);
    if (!chat) return;
    const providerId = chat.providerId ?? "cue";
    return {
      command: "send_direct_message" as const,
      args: { providerId, uuid: chat.accountUuid, content: prompt(true) },
      scrollKey: `direct:${providerId}:${chat.accountUuid}`,
      busy: busy(chat.messages),
    };
  }
  const group = state.groupChats.find(g => "group:" + g.id === owner);
  if (!group) return;
  const target = message.role === "assistant" ? message.sender :
    message.targets.length === 1 ? message.targets[0] : undefined;
  if (!target || !group.members.some(m => m.providerId === target.providerId && m.uuid === target.uuid)) return;
  const canQuote = group.messages.some(m => m.id === message.id && !!m.content.trim());
  // Older messages may have left the server's active window. Don't let quoted mentions change routing.
  const content = prompt(!canQuote).replaceAll("@", "＠");
  return {
    command: "send_group_message" as const,
    args: { groupId: group.id, targetMembers: [target], replyToId: canQuote ? message.id : null, content },
    scrollKey: owner,
    busy: busy(group.messages),
  };
}

// Keep the protocol turn in history for context and retries. Its bubble is already represented by the badge.
const turnKey = (owner: string, id: string) => "strata.reactionTurn." + JSON.stringify([owner, id]);
export function markReactionTurn(owner: string, id: string) {
  try { localStorage.setItem(turnKey(owner, id), "1"); } catch { /* Keep the ordinary message visible. */ }
}
export function isReactionTurn(owner: string, message: GroupChatMessage) {
  if (message.role !== "user") return false;
  try { return localStorage.getItem(turnKey(owner, message.id)) === "1"; } catch { return false; }
}
