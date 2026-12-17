import type { ManagerSnapshot, GroupChatMessage } from "../types";

// Runs in a fresh browser context, before the production entry module.
export function installReplay(state: ManagerSnapshot) {
  const callbacks: Array<(event: unknown) => void> = [];
  const listeners = new Map<string, number>();
  const host = window as typeof window & {
    historyPage(before: number): Promise<GroupChatMessage[]>;
  };
  function emit(event: string, payload: unknown) {
    const id = listeners.get(event);
    if (id === undefined) throw Error("Missing listener: " + event);
    callbacks[id]({ event, id, payload });
  }
  Object.assign(window, {
    replay: { state, emit },
    __TAURI_INTERNALS__: {
      transformCallback(fn: (event: unknown) => void) { return callbacks.push(fn) - 1; },
      async invoke(cmd: string, args: Record<string,unknown> = {}) {
        switch (cmd) {
          case "plugin:event|listen":
            listeners.set(String(args.event), Number(args.handler));
            return args.handler;
          case "select_group_chat":
            state.activeGroupId = String(args.groupId);
            return structuredClone(state);
          case "get_manager_state": return structuredClone(state);
          case "retry_group_message": {
            const group = state.groupChats.find(g => g.id === args.groupId);
            if (!group) throw Error("Wrong group");
            for (const msg of group.messages) {
              if (msg.id === args.msgId) {
                msg.status = "streaming";
                msg.error = null;
              }
            }
            return structuredClone(state);
          }
          case "load_chat_history": return host.historyPage(Number(args.before));
          case "send_group_message": throw Error("Unexpected outbound command");
          default: return null;
        }
      },
    },
  });
}

export async function replay({ scenario, ticks }: { scenario: string, ticks: number }) {
  const { state, emit } = (window as typeof window & {
    replay: { state: ManagerSnapshot, emit(event: string, payload: unknown): void }
  }).replay;
  const samples: Record<string, number[]> = {};
  const record = (key: string, value: number) => {
    (samples[key] ??= []).push(value);
  };
  const now = () => performance.now();
  const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
  const paint = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  function find<T extends HTMLElement = HTMLElement>(selector: string): T {
    const el = document.querySelector<T>(selector);
    if (!el) throw Error("Missing " + selector);
    return el;
  }
  await paint();
  record("pageReady", now());
  if (scenario.startsWith("S0")) return samples;
  const group = state.groupChats[0];
  const streams = group.messages.filter(m => m.status === "streaming");
  let replaced = 0;
  const observer = new MutationObserver(entries => { replaced += entries.length; });
  observer.observe(find("#app"), { childList: true });
  if (scenario === "S2") {
    for (let i = 0; i < 20; i++) {
      const button = find("[data-history-before]");
      const before = button.dataset.historyBefore;
      button.click();
      const start = now();
      while (find("[data-history-before]").dataset.historyBefore === before) {
        if (now() - start > 5000) throw Error("History page timeout");
        await sleep(20);
      }
      record("rows", document.querySelectorAll(".group-msg").length);
    }
  }
  if (scenario === "S1-search") {
    find("#group-search-toggle-btn").click();
    const search = find<HTMLInputElement>("#group-search-input");
    search.value = "sample";
    search.dispatchEvent(new Event("input", { bubbles: true }));
  }
  const start = now();
  const tasks: Promise<void>[] = [];
  let previous = 0;
  let lastOwner: string | undefined;
  let interrupted = 0;
  let missing = 0;
  let inputLost = 0;
  const textFor = (id: string) =>
    document.querySelector('[data-msg-id="' + id + '"] .group-msg-text')?.textContent ?? "";
  function scroll(time: number) {
    const box = find(".group-messages");
    const before = box.scrollTop;
    box.scrollTop = (1 + Math.sin(time / 500)) * (box.scrollHeight - box.clientHeight) / 2;
    const moved = box.scrollTop !== before;
    if (previous && moved && lastOwner === box.dataset.chatScrollKey) record("frame", time - previous);
    previous = moved ? time : 0;
    lastOwner = box.dataset.chatScrollKey;
    frame = requestAnimationFrame(scroll);
  }
  let frame = requestAnimationFrame(scroll);
  for (let i = 0; i < ticks; i++) {
    const due = start + i * 50;
    await sleep(Math.max(0, due - now()));
    record("lag", now() - due);
    const sent = now();
    for (const msg of streams) {
      msg.content += msg.id + "0123456789";
      emit("manager-stream-text", ["group:g0", msg.id, msg.content]);
    }
    record("streamBatch", now() - sent);
    if (state.activeGroupId === "g0") {
      const expected = streams.map(m => m.content);
      tasks.push(paint().then(() => {
        const latency = now() - sent;
        streams.forEach((msg, index) => {
          if (state.activeGroupId !== "g0") interrupted++;
          else if (!textFor(msg.id).includes(expected[index])) missing++;
          else record("streamPaint", latency);
        });
      }));
    }
    if (i % 12 === 0) {
      const input = find<HTMLTextAreaElement>("#group-chat-input");
      const at = now();
      input.focus();
      input.value += "x";
      const expected = input.value;
      const owner = state.activeGroupId;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      tasks.push(paint().then(() => {
        const current = find<HTMLTextAreaElement>("#group-chat-input");
        if (state.activeGroupId !== owner || !current.getClientRects().length || !current.value.startsWith(expected)) inputLost++;
        else record("input", now() - at);
      }));
    }
    if (i % 24 === 6) {
      const id = state.activeGroupId === "g0" ? "g1" : "g0";
      const at = now();
      find('[data-select-group-id="' + id + '"]').click();
      await paint();
      find('[data-chat-scroll-key="group:' + id + '"]');
      record("switch", now() - at);
    }
  }
  cancelAnimationFrame(frame);
  await Promise.all(tasks);
  record("interrupted", interrupted);
  record("missing", missing);
  record("inputLost", inputLost);
  if (state.activeGroupId !== "g0") {
    find('[data-select-group-id="g0"]').click();
    await paint();
  }
  for (const msg of streams) {
    if (textFor(msg.id).trim() !== msg.content) throw Error("Pre-terminal mismatch " + msg.id);
  }
  if (scenario === "S2") {
    // Simulate cancellation by the backend. The chat no longer exposes a stop control.
    if (document.querySelector("#group-stop-relay-btn, [data-stop-group-relay], .tool-activity")) {
      throw Error("Unexpected chat controls");
    }
    for (const msg of streams) {
      msg.status = "error";
      msg.error = "cancelled";
    }
    emit("manager-state-changed", structuredClone(state));
    await paint();
    if (document.querySelectorAll("[data-retry-msg-id]").length < streams.length) throw Error("Missing retry actions");
    emit("manager-stream-text", ["group:g0", "s0", "late after stop"]);
    await paint();
    if (textFor("s0").includes("late after stop")) throw Error("Late update overwrote stop");
    find('[data-retry-msg-id="s0"]').click();
    await paint();
    if (streams.filter(m => m.status === "streaming").length !== 1 || streams[0].status !== "streaming") {
      throw Error("Retry routing mismatch");
    }
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
    streams[0].content += " recovered";
    emit("manager-stream-text", ["group:g0", "s0", streams[0].content]);
    Reflect.deleteProperty(document, "visibilityState");
    document.dispatchEvent(new Event("visibilitychange"));
    await paint();
    if (textFor("s0").trim() !== streams[0].content) throw Error("Resume mismatch");
  }
  for (const msg of streams) {
    if (msg.status === "streaming") msg.status = "done";
  }
  state.activeGroupId = "g0";
  emit("manager-state-changed", structuredClone(state));
  await paint();
  for (const msg of streams) {
    const row = find('[data-msg-id="' + msg.id + '"]');
    const pill = row.querySelector(".group-status-pill");
    if (textFor(msg.id).trim() !== msg.content ||
        (msg.status === "error" ? !pill?.classList.contains("err") : !!pill)) {
      throw Error("Final text or status mismatch " + msg.id);
    }
  }
  observer.disconnect();
  record("rootMutations", replaced);
  record("elapsed", now() - start);
  for (const entry of performance.getEntriesByType("measure")) {
    if (entry.name.startsWith("diehao.")) record(entry.name, entry.duration);
  }
  return samples;
}
