import assert from "node:assert/strict";

// Both clicks hit the same control in an isolated replay context.
export async function checkResend(page) {
  const result = await page.evaluate(async () => {
    const { state, emit } = window.replay;
    const host = window.__TAURI_INTERNALS__;
    const invoke = host.invoke;
    const calls = [];
    const selector = "[data-resend-group-msg-id]";
    const first = document.querySelector(selector);
    const message = state.groupChats[0].messages.find(m => m.id === first.dataset.resendGroupMsgId);
    host.invoke = async (cmd, args) => {
      if (cmd !== "send_group_message") return invoke(cmd, args);
      calls.push(args);
      if (calls.length === 1) throw Error("simulated rejection");
      return structuredClone(state);
    };
    async function clickTwice() {
      const button = document.querySelector(selector);
      if (!button || button.disabled) throw Error("Resend unavailable");
      button.click();
      button.click();
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    await clickTwice();
    document.querySelector("#group-chat-input").focus();
    const input = document.activeElement;
    const oldButton = document.querySelector(selector);
    const updated = structuredClone(state);
    updated.groupChats[0].messages.find(m => m.id === "s0").content = "focused update";
    emit("manager-state-changed", updated);
    if (!document.querySelector('[data-msg-id="s0"]').textContent.includes("focused update")) throw Error("Missed snapshot");
    if (document.activeElement !== input || !oldButton.isConnected) throw Error("Local refresh remounted controls");
    await clickTwice();
    return { calls, content: message.content, unlocked: !document.querySelector(selector).disabled };
  });
  const expected = { groupId: "g0", content: result.content, targetMembers: null,
    autoChannels: null, attachments: undefined, replyToId: null };
  assert.deepEqual(result.calls, [expected, expected]);
  assert.equal(result.unlocked, true);
  console.log("PASS: full and partial render, double click, rejection and retry");
}
