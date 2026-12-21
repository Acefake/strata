export type ChatDraft = { input: string; agent: string };
let pending: ChatDraft | undefined;

export function queueChatDraft(draft: ChatDraft) {
  pending = draft;
}

export function takeChatDraft() {
  const draft = pending;
  pending = undefined;
  return draft;
}
