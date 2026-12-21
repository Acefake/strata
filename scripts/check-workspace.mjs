// Only run against the isolated replay bridge.
export async function checkWorkspace(page) {
  await page.evaluate(async () => {
    const find = selector => document.querySelector(selector);
    const stable = [".desktop-shell", ".glass-topbar", ".wx-left-rail", ".wx-list-scroll",
      "#desktop-search-input", '[data-select-group-id="g2"]', '[data-switch-uuid="a1"]'];
    const original = stable.map(find);
    const paint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const { emit, state } = window.replay;
    const feed = find(".group-messages");
    const first = find("[data-msg-id]");
    const composer = find("#group-chat-input");
    emit("manager-state-changed", structuredClone(state));
    emit("manager-state-changed", structuredClone(state));
    if (!first.isConnected || !feed.isConnected || !composer.isConnected) throw Error("Chat remounted");
    const streaming = find('[data-msg-id="s0"]');
    const appended = structuredClone(state);
    appended.groupChats[0].messages.find(m => m.id === "s0").content = "updated reply";
    emit("manager-state-changed", appended);
    if (!streaming.isConnected || !streaming.textContent.includes("updated reply") || !first.isConnected) {
      throw Error("Expected in-place message update");
    }
    const host = window.__TAURI_INTERNALS__;
    const originalInvoke = host.invoke;
    host.invoke = (cmd, args) => cmd === "set_modal_active"
      ? Promise.resolve(structuredClone(state)) : originalInvoke(cmd, args);
    find("#glass-cmd-palette-btn").click();
    await paint();
    const palette = find("#cmd-palette-input");
    const card = palette.closest(".modal-card");
    palette.focus();
    palette.value = "Group";
    palette.setSelectionRange(2, 2);
    palette.dispatchEvent(new Event("input", { bubbles: true }));
    if (!card.isConnected || document.activeElement !== palette || palette.selectionStart !== 2) throw Error("Dialog remounted");
    find(".dialog-close, #modal-cancel-btn").click();
    await paint();
    if (palette.isConnected || !feed.isConnected) throw Error("Dialog did not close independently");
    find("#glass-cmd-palette-btn").click();
    await paint();
    const command = find("#cmd-palette-input");
    command.value = "外观";
    command.dispatchEvent(new Event("input", { bubbles: true }));
    await paint();
    find('[data-cmd-action="open-appearance"]').click();
    await paint();
    const filter = find("#settings-search");
    filter.focus();
    filter.value = "WebDAV";
    filter.dispatchEvent(new Event("input", { bubbles: true }));
    if (find('[data-settings-tab="sync"]').hidden || !find('[data-settings-tab="general"]').hidden) {
      throw Error("Inactive sync settings not indexed");
    }
    filter.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await paint();
    if (find("#settings-search").value || find('[data-settings-tab="general"]').hidden) {
      throw Error("Settings search was not cleared");
    }
    find(".dialog-close, #modal-cancel-btn").click();
    await paint();
    host.invoke = originalInvoke;
    const workflow = structuredClone(state);
    Object.assign(workflow.groupChats[0], { workflowMode: "commander", maxRelayHops: 15, commander: state.groupChats[0].members[0] });
    emit("manager-state-changed", workflow);
    const commander = find("#group-commander-select");
    const hops = find("#group-max-hops-input");
    const initial = commander.value;
    let updates = 0;
    host.invoke = async (cmd, args) => {
      if (cmd !== "update_group_workflow") return originalInvoke(cmd, args);
      if (++updates === 1) throw Error("Simulated rejection");
      return structuredClone(workflow);
    };
    commander.selectedIndex = 1;
    commander.dispatchEvent(new Event("change", { bubbles: true }));
    await paint();
    if (updates !== 1 || find("#group-commander-select").value !== initial) throw Error("Commander did not roll back");
    hops.value = "99";
    hops.dispatchEvent(new Event("change", { bubbles: true }));
    await paint();
    if (updates !== 2 || find("#group-max-hops-input").value !== "15") throw Error("Invalid relay limit");
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    let loads = 0;
    host.invoke = (cmd, args) => {
      if (cmd !== "load_chat_history") return originalInvoke(cmd, args);
      loads++;
      return pending;
    };
    find("[data-history-before]").click();
    emit("manager-state-changed", structuredClone(workflow));
    find("[data-history-before]").click();
    release([]);
    await paint();
    if (loads !== 1 || find("[data-history-before]").disabled) throw Error("History request lock failed");
    host.invoke = originalInvoke;
    emit("manager-state-changed", structuredClone(state));
    find("#group-search-toggle-btn").click();
    if (!find("#group-search-input")) throw Error("Search toggle did not open");
    find("#group-search-toggle-btn").click();
    if (find("#group-search-input")) throw Error("Search toggle did not close");
    await paint();
    const messages = find(".group-messages");
    messages.dispatchEvent(new WheelEvent("wheel", { deltaY: -500 }));
    messages.scrollTop = 10;
    messages.dispatchEvent(new Event("scroll"));
    emit("manager-stream-text", ["group:g0", "s0", "update while reading history"]);
    await paint();
    if (Math.abs(messages.scrollTop - 10) > 1) throw Error("Stream interrupted history reading");
    messages.scrollTop = messages.scrollHeight;
    messages.dispatchEvent(new Event("scroll"));
    const longText = "long reply\n\n".repeat(80);
    state.groupChats[0].messages.find(m => m.id === "s0").content = longText;
    emit("manager-stream-text", ["group:g0", "s0", longText]);
    emit("manager-state-changed", structuredClone(state));
    await paint();
    const current = find(".group-messages");
    if (current.scrollHeight - current.scrollTop - current.clientHeight > 2) throw Error("Lost bottom on snapshot");
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    let selections = 0;
    let permissions = 0;
    bridge.invoke = (cmd, args) => {
      if (cmd === "select_group_chat") selections++;
      if (cmd === "set_ai_note_access") {
        permissions++;
        state.settings.aiNoteAccessEnabled = args.enabled;
        return Promise.resolve(structuredClone(state));
      }
      return invoke(cmd, args);
    };
    for (const id of ["g1", "g0", "g1", "g2"]) {
      find('[data-select-group-id="' + id + '"]').click();
      await paint();
      if (!find('[data-chat-scroll-key="group:' + id + '"]')) throw Error("Wrong chat " + id);
      for (const [i, selector] of stable.entries()) {
        if (id !== "g2" && (!original[i] || original[i] !== find(selector))) throw Error("Replaced " + selector);
      }
    }
    if (selections !== 4) throw Error("Expected one command per selection, got " + selections);
    const search = find("#desktop-search-input");
    search.focus();
    search.value = "Group 2";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    if (document.activeElement !== search || find('[data-select-group-id="g1"]')) throw Error("Search lost focus or filter");
    find("#desktop-search-clear").click();
    if (search.value || !find('[data-select-group-id="g1"]')) throw Error("Clear failed");

    const direct = structuredClone(state);
    direct.activeGroupId = null;
    direct.activeAccount = { providerId: "cue", uuid: "a0" };
    direct.cueDirectChats = [{ providerId: "cue", accountUuid: "a0", activeTopicId: "first",
      messages: [structuredClone(state.groupChats[0].messages[0])] }];
    emit("manager-state-changed", structuredClone(direct));
    const directInput = find("#cue-direct-input");
    const directRow = find(".group-messages [data-msg-id]");
    direct.cueDirectChats[0].messages[0].content = "new direct text";
    emit("manager-state-changed", structuredClone(direct));
    if (!directInput?.isConnected || !directRow?.isConnected || !directRow.textContent.includes("new direct text")) {
      throw Error("Direct chat remounted or stale");
    }
    direct.cueDirectChats[0].activeTopicId = "second";
    emit("manager-state-changed", direct);
    if (directInput.isConnected || directRow.isConnected) throw Error("Direct topic reused previous controls");

    // Cue also changes the active topic when switching roles with no archived messages.
    const account = direct.accounts.find(a => a.uuid === "a0");
    account.cueAgents = ["one", "two"].map(agentUid => ({ agentUid, name: agentUid, isCustom: true }));
    account.activeCueAgentUid = "one";
    const chat = direct.cueDirectChats[0];
    chat.activeTopicId = "cue-agent-one";
    chat.messages = [];
    chat.archivedTopics = [];
    emit("manager-state-changed", structuredClone(direct));
    const previousInvoke = bridge.invoke;
    let releaseRole;
    let deletedRole = false;
    bridge.invoke = async (cmd, args) => {
      if (cmd === "delete_cue_custom_role") {
        deletedRole = true;
        return structuredClone(direct);
      }
      if (cmd !== "select_cue_agent") return previousInvoke(cmd, args);
      if (args.agentUid === "two") await new Promise(resolve => { releaseRole = resolve; });
      account.activeCueAgentUid = args.agentUid;
      chat.activeTopicId = "cue-agent-" + args.agentUid;
      return structuredClone(direct);
    };
    const composerOne = find("#cue-direct-input");
    composerOne.value = "role one draft";
    composerOne.dispatchEvent(new Event("input", { bubbles: true }));
    const transfer = new DataTransfer();
    transfer.items.add(new File(["private draft"], "role-one.txt", { type: "text/plain" }));
    const picker = find("#direct-file-input");
    picker.files = transfer.files;
    picker.dispatchEvent(new Event("change", { bubbles: true }));
    await paint();
    if (!find("[data-remove-attach-idx]")) throw Error("Missing test attachment");
    find('[data-select-cue-agent="two"]').click();
    find("#direct-search-toggle-btn").click();
    const newerSearch = find("#direct-search-input");
    newerSearch.value = "keep this";
    newerSearch.dispatchEvent(new Event("input", { bubbles: true }));
    releaseRole();
    await paint();
    if (find("#direct-search-input")?.value !== "keep this") throw Error("Late role change cleared search");
    if (account.activeCueAgentUid !== "two" || find("#cue-direct-input").value ||
        find("[data-remove-attach-idx]")) throw Error("Cue role draft leaked");
    find('[data-select-cue-agent="one"]').click();
    await paint();
    if (find("#cue-direct-input").value !== "role one draft" || !find("[data-remove-attach-idx]")) {
      throw Error("Cue role draft lost");
    }
    chat.activeTopicId = "topic-empty";
    emit("manager-state-changed", structuredClone(direct));
    releaseRole = undefined;
    find('[data-select-cue-agent="two"]').click();
    await paint();
    if (releaseRole || find("#cue-direct-input").value !== "role one draft" || !find("[data-remove-attach-idx]")) {
      throw Error("Unarchived topic lost its draft");
    }
    find('[data-delete-cue-role="one"]').click();
    await paint();
    if (deletedRole) throw Error("Deleted active role with unsaved temporary draft");
    bridge.invoke = previousInvoke;

    find('[data-desktop-tab="notes"]').click();
    await paint();
    emit("manager-state-changed", structuredClone(state));
    emit("manager-state-changed", structuredClone(state));
    find("[data-ai-note-access-toggle]").click();
    await paint();
    if (permissions !== 1 || !find("[data-ai-note-access-toggle]").checked) throw Error("Notebook permission changed incorrectly");
  });
  const timings = await page.evaluate(async () => {
    const { state, emit } = window.replay;
    const host = window.__TAURI_INTERNALS__;
    const original = host.invoke;
    const sample = structuredClone(state);
    sample.activeGroupId = null;
    for (const id of ["xiaodou", "muse"]) {
      sample.providers.push({ ...sample.providers[0], id, name: id, shortName: id });
      sample.accounts.push({ ...sample.accounts[0], providerId: id, uuid: id, lightweightChat: false });
    }
    const paint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const results = [];
    try {
      for (const [protocol, slow] of [[false, false], [true, false], [false, true], [true, true]]) {
        sample.accounts.at(-1).lightweightChat = protocol;
        sample.activeAccount = { providerId: "xiaodou", uuid: "xiaodou" };
        sample.selectedProviderId = "xiaodou";
        sample.warmAccounts = [{ providerId: "muse", uuid: "muse" }];
        emit("manager-state-changed", structuredClone(sample));
        document.querySelector('[data-chat-filter="xiaodou"]').click();
        await paint();
        const renderCount = () => performance.getEntriesByName("diehao.render").length;
        const before = renderCount();
        const start = performance.now();
        let dispatch, stale;
        let release;
        const delayed = new Promise(resolve => { release = resolve; });
        host.invoke = async (cmd, args) => {
          if (cmd !== "switch_account") return original(cmd, args);
          if (args.providerId !== "muse") throw Error("Wrong switch target");
          dispatch = performance.now() - start;
          stale = renderCount() - before;
          sample.activeAccount = { providerId: "muse", uuid: "muse" };
          sample.selectedProviderId = "muse";
          await delayed;
          return structuredClone(sample);
        };
        document.querySelector('[data-chat-filter="muse"]').click();
        if (slow) {
          await paint();
          if (!document.querySelector('[data-chat-filter="muse"][aria-busy="true"]')) throw Error("Missing switch feedback");
        }
        release();
        await paint();
        if (dispatch == null || !document.querySelector('[data-chat-filter="muse"][aria-pressed="true"]') ||
            Boolean(document.querySelector("#cue-direct-input")) !== protocol) throw Error("Wrong Muse stage");
        results.push({ protocol, slow, dispatch, stale, renders: renderCount() - before, paint: performance.now() - start });
        host.invoke = original;
      }
      let finishFirst;
      const calls = [];
      sample.accounts.unshift({ ...sample.accounts.at(-1), uuid: "other-muse" });
      emit("manager-state-changed", structuredClone(sample));
      host.invoke = async (cmd, args) => {
        if (cmd !== "switch_account") return original(cmd, args);
        calls.push(args.uuid);
        const response = structuredClone(sample);
        response.selectedProviderId = args.providerId;
        response.activeAccount = { providerId: args.providerId, uuid: args.uuid };
        if (calls.length === 1) await new Promise(resolve => { finishFirst = resolve; });
        return response;
      };
      document.querySelector('[data-chat-filter="xiaodou"]').click();
      document.querySelector('[data-chat-filter="xiaodou"]').click();
      document.querySelector('[data-chat-filter="muse"]').click();
      await paint();
      finishFirst();
      await paint();
      if (calls.join() !== "xiaodou,muse" || !document.querySelector("#cue-direct-input")) {
        throw Error("Stale switch replaced the latest selection");
      }
    } finally {
      host.invoke = original;
    }
    return results;
  });
  console.log("Xiaodou to Muse", timings);
  if (timings.some(t => t.stale || t.renders !== 1)) throw Error("Redundant account switch render");

  // Replay the same log interaction with and without native popover support.
  for (const fallback of [false, true]) {
    if (fallback) {
      await page.addInitScript(() => { delete HTMLElement.prototype.showPopover; });
      await page.reload();
      await page.waitForSelector("#group-chat-input");
    }
    await page.evaluate(async () => {
      const host = window.__TAURI_INTERNALS__;
      const original = host.invoke;
      const visibility = [];
      host.invoke = (cmd, args) => {
        if (cmd === "set_modal_active") {
          visibility.push(args.hideExtra);
          return Promise.resolve(structuredClone(window.replay.state));
        }
        return original(cmd, args);
      };
      const button = document.querySelector('[aria-controls="runtime-log-dialog"]');
      const paint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      try {
        button.click();
        await paint();
        if (button.getAttribute("aria-expanded") !== "true" || visibility.at(-1) !== true) {
          throw Error("Log panel closed early or did not hide extra webviews");
        }
        button.click();
        await paint();
        if (button.getAttribute("aria-expanded") !== "false" || visibility.at(-1) !== false) {
          throw Error("Log panel did not restore extra webviews");
        }
      } finally {
        host.invoke = original;
      }
    });
  }
  await checkAgentWorkspace(page);
}

export async function checkAgentWorkspace(page) {
  await page.evaluate(() => {
    const host = window.__TAURI_INTERNALS__;
    const original = host.invoke;
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
    const session = {id:"s",title:"Workspace test",root:"/demo",agent:"api",mcp:"",status:null,activeBranch:"main-s",branchName:"main",branchCount:1};
    const branches = [{id:"main-s",name:"main",parentBranch:null,forkTurn:null,createdAtMs:1,active:true}];
    const artifacts = [];
    const checkpoints = [];
    const skills = [];
    const events = [];
    window.rejectCatalog = true;
    host.invoke = async (cmd,args) => {
      if (cmd !== "agent_workspace") return original(cmd,args);
      const r = args.request;
      if (r.op === "list" && window.rejectCatalog) throw Error("agent_workspace not allowed. Command not found");
      switch (r.op) {
        case "list": return {sessions:[{...session}],agents:[{id:"api",name:"API",model:"local"}],servers:[],legacyConversations:[]};
        case "page": return events.length ? [{id:"r",cursor:1,input:"read",model:"local",status:session.status}] : [];
        case "subscribe_run": return events.slice(r.after);
        case "branches": return branches;
        case "artifacts": return artifacts;
        case "checkpoints": return checkpoints;
        case "workspace_config": return {workspaceId:"w1",revoked:false,skills,mcpBindings:[],plugins:[],conflicts:[]};
        case "upsert_workspace_skill":
          skills.push({skillId:r.skill_id,version:r.version,title:r.title,instructions:r.instructions,enabled:r.enabled,updatedAtMs:1});
          return null;
        case "save_artifact":
          artifacts.push({id:"a1",branchId:session.activeBranch,runId:r.run_id,kind:r.kind,name:r.name,mime:r.mime,sizeBytes:r.body.length,createdAtMs:1,body:r.body});
          return "a1";
        case "create_checkpoint":
          checkpoints.push({id:"cp1",branchId:session.activeBranch,throughTurn:null,summary:r.summary,turnCount:1,createdAtMs:1});
          return "cp1";
        case "send":
          session.latest="r";
          session.status="waiting";
          events.push({sequence:1,kind:"approval",status:"waiting",call:"c",body:"Read demo.txt"});
          break;
        case "decide":
          if(r.call!=="c"||!r.allow||r.id!=="r") throw Error("Wrong approval");
          session.status="done";
          events.push({sequence:2,kind:"answer",status:"done",body:"Approved result"});
          break;
        default: throw Error("Unexpected request: " + r.op);
      }
      window.replay.emit("agent-run-changed","r");
    };
  });
  await page.locator('[data-desktop-tab="agents"]').click({timeout:4000});
  const alert = page.locator('.aw [role="alert"]');
  await alert.waitFor({timeout:4000});
  if (await page.getByText("正在读取会话…").count()) throw Error("Loading persisted after failure");
  await page.evaluate(() => { window.rejectCatalog = false; });
  await alert.getByRole("button", {name:"重试"}).click();
  await alert.waitFor({state:"hidden",timeout:4000});
  const input = page.locator(".aw-compose textarea");
  await input.fill("read",{timeout:4000});
  await page.locator(".aw-compose button.aw-primary").click();
  await page.locator(".aw-tools .aw-primary").click({timeout:4000});
  await page.getByText("Approved result").waitFor({timeout:4000});
  await page.getByRole("button", { name: "存为产物" }).click({timeout:4000});
  await page.getByText("产物预览 (1)").waitFor({timeout:4000});
  await page.getByRole("button", { name: "检查点" }).click({timeout:4000});
  await page.locator(".aw-checkpoint-form textarea").fill("阶段结论");
  await page.locator(".aw-checkpoint-form button").click();
  await page.getByText("上下文检查点 (1)").waitFor({timeout:4000});
  await page.getByRole("button", { name: "扩展与权限" }).click({timeout:4000});
  await page.getByPlaceholder("Skill ID（如 lint）").fill("lint");
  await page.getByRole("button", { name: "锁定并启用 Skill" }).click();
  await page.getByText("lint@1.0.0 · 已启用").waitFor({timeout:4000});
  await input.fill("keep draft");
  await page.evaluate(() => {
    const input = document.querySelector(".aw-compose textarea");
    window.replay.emit("manager-state-changed",structuredClone(window.replay.state));
    if (!input.isConnected) throw Error("Workspace remounted on snapshot");
  });
  await page.locator('[data-desktop-tab="skills"]').click();
  await page.locator('[data-desktop-tab="agents"]').click();
  await input.waitFor({timeout:4000});
  if (await input.inputValue() !== "keep draft") throw Error("Draft lost on reentry");
}
