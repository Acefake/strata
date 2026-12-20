import type { GroupChatMessage, ToolActivity } from "../../types";

type ActivityMessage = Pick<GroupChatMessage, "toolActivity" | "status" | "stageLabel"> & Partial<Pick<GroupChatMessage, "id" | "role" | "createdAtMs">>;
const disclosure = new Map<string, boolean>();

// Chat snapshots replace the bubble DOM. Keep the reader's choice across streaming and completion.
export function rememberToolDisclosure(event: MouseEvent): void {
  const summary = event.target instanceof Element ? event.target.closest(".tool-activity > summary") : null;
  const panel = summary?.parentElement;
  if (!(panel instanceof HTMLDetailsElement) || !panel.dataset.activityKey) return;
  disclosure.delete(panel.dataset.activityKey);
  if (disclosure.size >= 200) disclosure.delete(disclosure.keys().next().value!);
  disclosure.set(panel.dataset.activityKey, !panel.open);
}

function inProgress(msg: ActivityMessage): boolean {
  return ["queued", "sending", "streaming", "waiting_approval"].includes(msg.status);
}

export function renderToolActivity(msg: ActivityMessage, english = false): string {
  if (msg.role && msg.role !== "assistant") return "";
  const runs = new Map<string | undefined, ToolActivity[]>();
  for (const event of msg.toolActivity ?? []) {
    const events = runs.get(event.runId);
    if (events) events.push(event);
    else runs.set(event.runId, [event]);
  }
  const groups = Array.from(runs.values());
  // A retry can be queued before its first event supplies a run ID.
  if (!groups.length || (inProgress(msg) && groups.at(-1)?.some(row => row.kind === "turn"))) {
    groups.push([]);
  }
  return groups.map((events, index) => {
    const label = groups.length === 1 ? "" : english ? `Run ${index + 1}` : `执行 ${index + 1}`;
    return renderRun(msg, events, english, label, index === groups.length - 1);
  }).join("");
}

function renderRun(msg: ActivityMessage, events: ToolActivity[], english: boolean, label: string, latest: boolean): string {
  const rows = events.filter(row => !row.kind);
  const turn = events.find(row => row.kind === "turn");
  const summary = events.find(row => row.kind === "summary")?.result;
  const thinking = events.some(row => row.kind === "thinking");
  const executing = latest && rows.find(row => row.executing && row.status === "running");
  const active = latest && (inProgress(msg)
    || (msg.status === "done" && !!executing));
  const runKey = events.length ? events[0].runId ?? "legacy" : "pending";
  const key = `${msg.id}-${msg.createdAtMs ?? 0}-${runKey}`;
  const open = disclosure.get(key) ?? (active && (rows.length > 0 || !!summary));
  const labels = english
    ? { waiting: "Awaiting approval", running: "Running", failed: "Failed", rejected: "Declined", done: "Completed", unknown: "No result reported" }
    : { waiting: "等待确认", running: "执行中", failed: "失败", rejected: "已拒绝", done: "已完成", unknown: "未返回结果" };
  const safe = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  function statusOf(row: ToolActivity) {
    if (!active && (row.status === "running" || row.status === "waiting")) return "unknown";
    return Object.hasOwn(labels, row.status) ? row.status : "unknown";
  }
  const tr = (zh: string, en: string) => english ? en : zh;
  const elapsed = turn?.endedAtMs ? Math.max(0, turn.endedAtMs - turn.startedAtMs) : 0;
  const timing = elapsed ? tr("处理耗时 ", "Elapsed ") + (elapsed < 100 ? "&lt;0.1" : (elapsed / 1000).toFixed(1)) + " s" : "";
  const stage = {
    queued: tr("排队中", "Queued"), sending: tr("等待回复", "Waiting for reply"),
    streaming: tr("正在生成", "Generating"), waiting_approval: labels.waiting,
    done: tr("回复完成", "Reply complete"), needs_auth: tr("需要登录", "Sign-in required"),
    error: tr("回复中断", "Reply interrupted"),
  }[msg.status];
  const current = !latest ? tr("历史执行", "Past run") : active && msg.stageLabel ? safe(msg.stageLabel) : stage;
  const failures = rows.filter(row => row.status === "failed").length;
  const count = english ? `${rows.length} tool ${rows.length === 1 ? "call" : "calls"}` : `${rows.length} 项工具操作`;
  const warning = failures ? `<span class="tool-activity-error">${failures}${english ? " failed" : " 项失败"}</span>` : "";
  const last = rows.at(-1);
  const headline = [
    label,
    active && executing ? labels.running : active ? current : tr("回复过程", "Reply activity"),
    timing,
    summary ? tr("思考摘要", "Reasoning summary") : thinking ? tr("思考阶段", "Thinking reported") : "",
    last ? count + " · " + safe(last.name) : active ? "" : tr("未记录工具调用", "No tool calls recorded"),
  ].filter(Boolean).join(" · ");
  const processItem = (title: string, detail: string) =>
    `<li><span class="tool-phase" aria-hidden="true"></span><div><span class="tool-name">${title}</span>
      ${detail ? `<div class="tool-detail">${detail}</div>` : ""}</div></li>`;
  const process = [
    active && !executing ? "" : processItem(current, timing),
    processItem(tr("思考摘要", "Reasoning summary"), summary ? safe(summary) :
      thinking ? tr("服务报告了思考阶段，未提供摘要", "Thinking reported without a summary") :
      active ? tr("尚未收到摘要", "No summary yet") : tr("未记录摘要", "No summary recorded")),
    rows.length ? "" : processItem(tr("工具调用", "Tool calls"),
      active ? tr("尚未收到工具事件", "No tool events yet") : tr("未记录工具调用", "No tool calls recorded")),
  ].join("");
  const items = rows.map(row => {
    const status = statusOf(row);
    const elapsed = (row.endedAtMs ?? 0) - row.startedAtMs;
    const duration = elapsed > 0 ? `<span>${elapsed < 100 ? "&lt;0.1" : (elapsed / 1000).toFixed(1)} s</span>` : "";
    const params = row.parameters ? `${english ? "Parameters" : "参数"} · ${safe(row.parameters)}` : "";
    const detail = [params, row.result && row.result !== labels[status] ? safe(row.result) : ""].filter(Boolean).join("　");
    return `<li data-phase="${status}"><span class="tool-phase" aria-hidden="true"></span>
      <div><span class="tool-name">${safe(row.name)}</span>${detail ? `<div class="tool-detail">${detail}</div>` : ""}</div>
      <div class="tool-status">${labels[status]}${duration}</div></li>`;
  }).join("");
  return `<details class="tool-activity" data-activity-key="${safe(key)}"${open ? " open" : ""}>
    <summary><svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><path d="M2 3h2m2 0h8M2 8h2m2 0h8M2 13h2m2 0h8"/></svg><span class="activity-title">${headline}</span>${warning}</summary>
    <ol>${process}${items}</ol></details>`;
}
