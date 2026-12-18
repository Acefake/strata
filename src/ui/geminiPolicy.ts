import { invoke } from "@tauri-apps/api/core";
import { escapeHtml as esc, t, tHtml as h } from "../i18n";
import "./geminiPolicy.css";

type Kind = "image" | "video";
type Policy = {
  groupId: string | null;
  sharedContext: string;
  dailyLimits: Record<string, Record<Kind, number | null>>;
};
type QuotaWindow = { remainingPercent: number; resetAtMs: number | null };
type Quota = { fiveHour: QuotaWindow | null; weekly: QuotaWindow | null; checkedAtMs: number };
type Settings = {
  policy: Policy;
  accounts: Array<{ id: string; name: string; auth: string; quota?: Quota | null; image: number; video: number }>;
  groups: Array<{ id: string; name: string; members: string[]; skills: number }>;
  resetAt: number;
};
export type GeminiEditor = {
  open?: boolean;
  busy?: boolean;
  error?: string;
  saved?: boolean;
  showLimits?: boolean;
  data?: Settings;
  draft?: Policy;
};

const errors: Record<string, string> = {
  policy_changed: "配置已在其他位置修改，请重新加载后再编辑。",
  invalid_gemini_policy: "请检查 Gemini 配置文件格式和每日上限。",
  no_knowledge_member: "请选择包含 Gemini 账号的群聊。",
  knowledge_too_long: "共享资料与群知识库合计过长，请缩短内容。",
  quota_storage_failed: "无法读取本地用量，请检查数据目录。",
  policy_write_failed: "无法保存设置，请检查数据目录的写入权限。",
};

export function budgetHint(used: number, limit: number | null) {
  if (limit === 0) return t("已停用");
  return limit === null ? t("已用 {0}", used) : t("已用 {0} · 余 {1}", used, Math.max(0, limit - used));
}

function quotaCell(label: string, metric?: QuotaWindow | null) {
  if (!metric) return `<div class="gem-metric"><small>${h(label)}</small>${h("暂不可用")}</div>`;
  const pct = metric.remainingPercent;
  const reset = metric.resetAtMs ? new Date(metric.resetAtMs).toLocaleString([], {
    month:"numeric", day:"numeric", hour:"2-digit", minute:"2-digit", hour12:false,
  }) : "";
  const percent = pct > 0 && pct < 0.01 ? "&lt;0.01" : String(Number(pct.toFixed(2)));
  return `<div class="gem-metric">
    <div>${h(label)} <b>${percent}%</b></div>
    <progress max="100" value="${pct}" aria-label="${h(label)}"></progress>
    <small>${reset ? h("{0} 重置",esc(reset)) : h("重置时间未知")}</small>
  </div>`;
}

const drawerRequests = new Map<string, Promise<Quota | null>>();

export function readGeminiDrawerQuota(uuid: string, refresh = false) {
  if (refresh) drawerRequests.delete(uuid);
  let request = drawerRequests.get(uuid);
  if (!request) {
    request = invoke<Quota | null>("gemini_policy_settings", { quotaUuid: uuid, update: null })
      .catch(() => null);
    drawerRequests.set(uuid, request);
    void request.then(q => {
      const expiry = q ? Math.min(q.checkedAtMs + 120000, q.fiveHour?.resetAtMs ?? Infinity,
        q.weekly?.resetAtMs ?? Infinity) : Date.now() + 30000;
      window.setTimeout(() => {
        if (drawerRequests.get(uuid) === request) drawerRequests.delete(uuid);
      }, Math.max(0, expiry - Date.now()));
    });
  }
  return request;
}

export function bindGeminiDrawerQuota(signal: AbortSignal) {
  const host = document.querySelector<HTMLElement>("[data-gem-quota]");
  const uuid = host?.dataset.gemQuota;
  if (!host || !uuid) return;
  const active = () => !signal.aborted && host.isConnected && host.dataset.gemQuota === uuid;
  const load = async () => {
    if (!active()) return;
    host.textContent = t("加载中…");
    const request = readGeminiDrawerQuota(uuid);
    const quota = await request;
    if (!active()) return;
    if (quota) {
      host.innerHTML = quotaCell("5 小时剩余", quota.fiveHour) + quotaCell("本周剩余", quota.weekly);
    } else {
      host.innerHTML = `<div class="wx-drawer-kv"><span>${h("暂不可用")}</span><button type="button" class="mini-btn">${h("重试")}</button></div>`;
      host.querySelector("button")?.addEventListener("click", () => {
        if (drawerRequests.get(uuid) === request) drawerRequests.delete(uuid);
        void load();
      }, { signal });
    }
  };
  const timer = window.setTimeout(load, drawerRequests.has(uuid) ? 0 : 400);
  signal.addEventListener("abort", () => window.clearTimeout(timer), { once: true });
}

export function renderGeminiEditor(state: GeminiEditor) {
  const { data, draft, busy, error, open } = state;
  const toggle = `<button type="button" id="gem-policy-toggle" class="mini-btn" aria-expanded="${!!open}" aria-controls="gem-policy">${h(open ? "收起额度与知识库" : "动态额度与统一知识库")}</button>`;
  const feedback = error ? `<span role="alert" class="mcp-test-err">${esc(error)}</span>`
    : state.saved ? `<span role="status" class="gem-saved">${h("设置已保存")}</span>` : "";
  const reload = `<button type="button" class="mini-btn" id="gem-policy-reload">${h("重新加载")}</button>`;
  if (!open) return toggle;
  if (!draft || !data) return toggle + `<div id="gem-policy">${busy ? h("正在同步 Gemini 用量…") : feedback + reload}</div>`;
  const group = data.groups.find(g => g.id === draft.groupId);
  const missing = draft.groupId !== null && !group;
  const accounts = data.accounts.map(a => {
    const excluded = missing || (group && !group.members.includes(a.id));
    const status = excluded ? "不在所选群聊" : a.auth === "logged_out" ? "未登录" :
      a.auth === "authenticated" ? "已登录" : "登录状态未知";
    return `<div class="gem-row gem-auto">
      <div class="gem-name"><strong>${esc(a.name || a.id)}</strong><small>${h(status)}</small></div>
      ${quotaCell("5 小时剩余",a.quota?.fiveHour)}
      ${quotaCell("本周剩余",a.quota?.weekly)}
    </div>`;
  }).join("");
  const rows = data.accounts.map((a, index) => {
    const name = esc(a.name || a.id);
    const field = (kind: Kind) => {
      const limit = draft.dailyLimits[a.id]?.[kind] ?? null;
      const title = h(kind === "image" ? "图片每日上限" : "视频每日上限");
      return `<label><span class="gem-mobile-label">${title}</span>
        <input class="modal-input" type="number" min="0" max="4294967295" step="1" aria-label="${name} ${title}"
          data-index="${index}" data-kind="${kind}" placeholder="${h("不限")}" value="${limit ?? ""}">
        <small>${budgetHint(a[kind],limit)}</small></label>`;
    };
    return `<div class="gem-row"><div class="gem-name"><strong title="${name}">${name}</strong>
      </div>
      ${field("image")}${field("video")}</div>`;
  }).join("");
  return toggle + `<fieldset id="gem-policy" ${busy ? "disabled" : ""}>
    <div class="mcp-section-head"><span class="mcp-section-title">${h("动态额度分配")}</span>
      <small>${h("自动分配")}</small></div>
    <div class="modal-desc">${h("优先使用剩余算力较多的账号。两个周期取较低值，无法获取时按本机用量均衡分配。")}</div>
    ${accounts ? `<div class="gem-table">${accounts}</div>
    <details id="gem-limits" ${state.showLimits ? "open" : ""}>
      <summary>${h("本机每日上限（可选）")} · ${h("每日 {0} 重置",new Date(data.resetAt).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit",hour12:false}))}</summary>
      <div class="modal-desc">${h("留空不限制，填 0 停用该类型。次数仅统计本机 MCP。")}</div>
      <div class="gem-table"><div class="gem-row gem-head"><span>${h("账号")}</span><span>${h("图片每日上限")}</span><span>${h("视频每日上限")}</span></div>${rows}</div>
    </details>` : `<div class="modal-desc">${h("添加 Gemini 账号后可设置每日上限。")}</div>`}
    <label for="gem-context" class="mcp-section-title">${h("统一知识库")}</label>
    <textarea id="gem-context" class="modal-input" rows="3" maxlength="32000" placeholder="${h("填写所有参与账号共用的背景资料、画面风格或生成要求") }">${esc(draft.sharedContext)}</textarea>
    <label for="gem-group">${h("关联群聊知识库")}</label>
    <select id="gem-group" class="modal-input">
      <option value="">${h("不关联群聊 · 所有 Gemini 账号")}</option>
      ${missing ? `<option selected disabled>${h("原群聊已删除，请重新选择")}</option>` : ""}
      ${data.groups.map(g=>`<option value="${esc(g.id)}" ${g.id===draft.groupId?"selected":""} ${g.members.length?"":"disabled"}>${esc(g.name)} · ${h("{0} 个 Gemini 账号",g.members.length)}</option>`).join("")}
    </select>
    <div class="modal-desc">${group ? h("仅群内 Gemini 账号参与，附加群共享上下文和 {0} 个已启用技能。",group.skills) : ""}${h("生成时会将共享资料发送给 Gemini。")}</div>
    <div class="mcp-btn-row">${feedback}<span class="gem-spacer"></span>${reload}</div>
  </fieldset>`;
}

export function bindGeminiEditor(state: GeminiEditor, render: () => void, options: AddEventListenerOptions) {
  const sync = async (save: boolean) => {
    if (state.busy) return;
    state.error = undefined;
    state.saved = false;
    state.busy = true;
    render();
    try {
      const update = save ? { previous: state.data?.policy, next: state.draft } : null;
      const data = await invoke<Settings>("gemini_policy_settings", { update });
      state.data = data;
      state.draft = structuredClone(data.policy);
      state.saved = save;
    } catch (err) {
      state.error = t(errors[String(err)] ?? String(err));
    } finally {
      state.busy = false;
      render();
      if (state.open && !save) {
        document.querySelector("#gem-policy-toggle")?.scrollIntoView({block:"start"});
      }
      if (save) document.querySelector("#gem-policy .mcp-btn-row")?.scrollIntoView({block:"nearest"});
    }
  };
  document.querySelector("#gem-policy-toggle")?.addEventListener("click", () => {
    state.open = !state.open;
    if (state.open && !state.data && !state.busy) void sync(false);
    else {
      render();
      if (state.open) document.querySelector("#gem-policy-toggle")?.scrollIntoView({block:"start"});
    }
  }, options);
  const panel = document.querySelector("#gem-policy");
  panel?.querySelector<HTMLDetailsElement>("#gem-limits")?.addEventListener("toggle", ev => {
    state.showLimits = (ev.currentTarget as HTMLDetailsElement).open;
  },options);
  panel?.querySelector("#gem-policy-reload")?.addEventListener("click", () => void sync(false), options);
  document.querySelector("#gem-policy-save")?.addEventListener("click", () => {
    if (!panel || !state.data) return;
    const invalid = panel.querySelector<HTMLInputElement>("input:invalid");
    if (invalid) { invalid.closest("details")!.open = true; invalid.reportValidity(); return; }
    void sync(true);
  }, options);
  panel?.addEventListener("input", event => {
    const el = event.target;
    const { data, draft } = state;
    if (!data || !draft) return;
    state.saved = false;
    panel.querySelector(".gem-saved")?.remove();
    if (el instanceof HTMLTextAreaElement) draft.sharedContext = el.value;
    if (el instanceof HTMLSelectElement) {
      draft.groupId = el.value || null;
      render();
      document.querySelector<HTMLElement>("#gem-group")?.focus({ preventScroll: true });
    }
    if (el instanceof HTMLInputElement) {
      const a = data.accounts[Number(el.dataset.index)];
      const kind = el.dataset.kind as Kind;
      if (!a || !kind) return;
      const limits = draft.dailyLimits[a.id] ??= {image:null,video:null};
      const hint = el.nextElementSibling!;
      if (!el.validity.valid) { hint.textContent = t("请输入非负整数"); return; }
      limits[kind] = el.value === "" ? null : el.valueAsNumber;
      hint.textContent = budgetHint(a[kind],limits[kind]);
    }
  },options);
}
