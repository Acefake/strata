import { escapeHtml, t, tHtml } from "../i18n";

declare const __UI_ICONS__: typeof import("../../scripts/ui-icons").uiIcons;
const { ICON_QUOTE, ICON_MORE_DOTS, ICON_EXPORT, ICON_COPY } = __UI_ICONS__;
const smile = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8 14q4 5 8 0M9 9v1m6-1v1"/></svg>';

const reactions = ["👍", "❤️", "😄", "😛", "🎉", "🤔", "🙏"];
const reactionKey = (owner: string, id: string) => `strata.reaction.${JSON.stringify([owner, id])}`;

export function reactionBadge(owner: string, id: string): string {
  let emoji: string | null;
  try {
    emoji = localStorage.getItem(reactionKey(owner, id));
  } catch {
    return "";
  }
  if (!emoji || !reactions.includes(emoji)) return "";
  return `<button type="button" class="message-reaction" data-emoji-reply="${emoji}" title="${tHtml("取消表情回应")}" aria-label="${tHtml("取消表情回应")} ${emoji}">${emoji}</button>`;
}

export function messageTools(
  role: "user" | "assistant", time: string, hasText: boolean, extra: string, quoteGroupId?: string,
): string {
  if (!hasText && !extra) return "";
  const quick = (attrs: string, label: string, icon: string) =>
    `<button type="button" ${attrs} title="${label}" aria-label="${label}">${icon}</button>`;
  const quote = quoteGroupId ? `data-quote-group-msg-id="${escapeHtml(quoteGroupId)}"` : "data-message-quote";
  return `<div class="chat-msg-actions ${role}">
    ${quick('data-message-popup="reactions" aria-haspopup="true"', tHtml("表情回复"), smile)}
    ${hasText ? quick(quote, tHtml("引用回复"), ICON_QUOTE) : ""}
    ${quick('data-message-popup="options" aria-haspopup="true"', tHtml("更多操作"), ICON_MORE_DOTS)}
    <div popover="auto" class="message-popup reactions" role="group" aria-label="${tHtml("表情回复")}">
      ${reactions.map(icon => `<button type="button" data-emoji-reply="${icon}">${icon}</button>`).join("")}
    </div>
    <div popover="auto" class="message-popup options" role="group" aria-label="${tHtml("更多操作")}">
      <time>${escapeHtml(time)}</time>
      ${hasText ? `<button type="button" data-message-copy>${ICON_COPY}${tHtml("复制")}</button>
        <button type="button" data-message-share>${ICON_EXPORT}${tHtml("共享页面")}</button>` : ""}
      ${extra}
    </div>
  </div>`;
}

// Only the selected message leaves the transcript. Never load remote assets in an export.
async function shareMessage(text: string) {
  const title = t("对话消息");
  const markup = `<!doctype html><html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title>
    <style>body{font:16px/1.65 system-ui;max-width:46rem;margin:8vh auto;padding:0 1rem}article{border-radius:22px;padding:16px 20px;white-space:pre-wrap;overflow-wrap:anywhere;background:#e9eaec;color:#18191a}</style><article>${escapeHtml(text)}</article></html>`;
  const file = new File([markup], title + ".html", { type: "text/html" });
  if (navigator.share && navigator.canShare?.({ files: [file] })) {
    await navigator.share({ title, files: [file] });
    return;
  }
  const link = document.createElement("a");
  link.download = file.name;
  link.href = URL.createObjectURL(file);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

const reacting = new Set<string>();

export function bindMessageTools(
  signal: AbortSignal, read: (owner: string, id: string) => string | undefined, notice: (text: string) => void,
  sendReaction: (owner: string, id: string, emoji: string) => Promise<void>,
) {
  let openButton: HTMLButtonElement | undefined;
  const close = () => document.querySelector<HTMLElement>(".message-popup:popover-open")?.hidePopover();
  document.addEventListener("pointerdown", event => {
    const button = (event.target as Element).closest<HTMLButtonElement>("[data-message-popup]");
    openButton = button?.parentElement?.querySelector(".message-popup:popover-open")?.classList.contains(button.dataset.messagePopup!)
      ? button : undefined;
  }, { signal });
  window.addEventListener("resize", close, { signal });
  document.addEventListener("scroll", event => {
    if (event.target instanceof Element && event.target.matches(".group-messages")) close();
  }, { signal, capture: true });
  document.addEventListener("click", async event => {
    const button = (event.target as Element).closest<HTMLButtonElement>(".chat-msg-actions button, .group-bubble > .message-reaction");
    if (!button) return;
    const trigger = button.dataset.messagePopup;
    if (trigger) {
      const popup = button.parentElement?.querySelector<HTMLElement>(".message-popup." + trigger);
      if (!popup) return;
      if (event.detail && openButton === button) {
        openButton = undefined;
        close();
        return;
      }
      if (popup.matches(":popover-open")) return popup.hidePopover();
      if (trigger === "reactions") {
        const selected = button.closest(".group-msg")?.querySelector<HTMLElement>(".message-reaction")?.dataset.emojiReply;
        popup.querySelectorAll<HTMLButtonElement>("[data-emoji-reply]").forEach(item => {
          item.setAttribute("aria-pressed", String(item.dataset.emojiReply === selected));
        });
      }
      const box = button.getBoundingClientRect();
      popup.showPopover();
      const { width, height } = popup.getBoundingClientRect();
      popup.style.left = Math.max(8, Math.min(innerWidth - width - 8, box.right - width)) + "px";
      popup.style.top = Math.max(8, box.top >= height + 8 ? box.top - height - 5 : Math.min(innerHeight - height - 8, box.bottom + 5)) + "px";
      if (event.detail === 0) popup.querySelector<HTMLButtonElement>("button:enabled")?.focus({ preventScroll: true });
      return;
    }
    close();
    const feed = button.closest<HTMLElement>("[data-chat-owner]");
    const owner = feed?.dataset.chatOwner;
    const id = button.closest<HTMLElement>("[data-msg-id]")?.dataset.msgId;
    if (!owner || !id) return;
    const emoji = button.dataset.emojiReply;
    if (emoji && reactions.includes(emoji)) {
      const bubble = button.closest(".group-msg")?.querySelector<HTMLElement>(".group-bubble");
      if (!bubble) return;
      const key = reactionKey(owner, id);
      if (reacting.has(key)) return;
      const update = (value: string | null) => {
        if (value) localStorage.setItem(key, value);
        else localStorage.removeItem(key);
        const current = Array.from(document.querySelectorAll<HTMLElement>("[data-chat-owner]"))
          .find(item => item.dataset.chatOwner === owner);
        const target = current?.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(id)}"] .group-bubble`);
        target?.querySelector(":scope > .message-reaction")?.remove();
        target?.insertAdjacentHTML("beforeend", reactionBadge(owner, id));
      };
      reacting.add(key);
      try {
        const previous = localStorage.getItem(key);
        if (previous === emoji) {
          update(null);
          return;
        }
        update(emoji);
        try {
          await sendReaction(owner, id, emoji);
        } catch (error) {
          update(previous);
          notice(error instanceof Error ? error.message : String(error));
        }
      } catch {
        notice(t("无法在本机保存表情回应"));
      } finally {
        reacting.delete(key);
      }
      return;
    }
    const text = read(owner, id);
    if (button.hasAttribute("data-message-share") || button.hasAttribute("data-message-copy")) {
      if (!text) return;
      try {
        if (button.hasAttribute("data-message-share")) await shareMessage(text);
        else {
          await navigator.clipboard.writeText(text);
          notice(t("已复制"));
        }
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "AbortError")) notice(String(error));
      }
      return;
    }
    const reply = button.hasAttribute("data-message-quote") && text
      ? text.split("\n").map(line => "> " + line).join("\n") + "\n\n" : "";
    if (!reply) return;
    const input = feed.parentElement?.querySelector<HTMLTextAreaElement>(
      owner.startsWith("direct:") ? "#cue-direct-input" : "#group-chat-input");
    if (!input || input.disabled || input.readOnly) return;
    input.value += (input.value && !input.value.endsWith("\n") ? "\n" : "") + reply;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }, { signal });
}
