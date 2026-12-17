import type { GroupChatMessage, ToolActivity } from "../../types";

type ActivityMessage = Pick<GroupChatMessage, "toolActivity" | "status"> & Partial<Pick<GroupChatMessage, "id">>;
const disclosure = new Map<string, boolean>();

// Chat snapshots replace the bubble DOM. Keep the reader's choice during that phase.
export function rememberToolDisclosure(event: MouseEvent): void {
  const summary = event.target instanceof Element ? event.target.closest(".tool-activity > summary") : null;
  const panel = summary?.parentElement;
  if (!(panel instanceof HTMLDetailsElement) || !panel.dataset.activityKey) return;
  if (disclosure.size >= 200) disclosure.clear();
  disclosure.set(panel.dataset.activityKey, !panel.open);
}

export function renderToolActivity(msg: ActivityMessage, english = false): string {
  const rows = msg.toolActivity;
  if (!rows?.length) return "";
  const active = ["queued", "sending", "streaming", "waiting_approval"].includes(msg.status)
    || (msg.status === "done" && rows.some(row => row.executing && row.status === "running"));
  const key = `${msg.id}-${rows[0].startedAtMs}-${active ? "live" : "history"}`;
  const open = disclosure.get(key) ?? active;
  const labels = english
    ? { waiting: "Awaiting approval", running: "Running", failed: "Failed", rejected: "Declined", done: "Completed", unknown: "No result reported" }
    : { waiting: "等待确认", running: "执行中", failed: "失败", rejected: "已拒绝", done: "已完成", unknown: "未返回结果" };
  const safe = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  function statusOf(row: ToolActivity) {
    if (!active && (row.status === "running" || row.status === "waiting")) return "unknown";
    return Object.hasOwn(labels, row.status) ? row.status : "unknown";
  }
  const failures = rows.filter(row => row.status === "failed").length;
  const count = english ? `${rows.length} tool ${rows.length === 1 ? "call" : "calls"}` : `${rows.length} 项工具操作`;
  const warning = failures ? `<span class="tool-activity-error">${failures}${english ? " failed" : " 项失败"}</span>` : "";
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
    <summary><svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><path d="M2 3h2m2 0h8M2 8h2m2 0h8M2 13h2m2 0h8"/></svg>${count}${warning}</summary>
    <ol>${items}</ol></details>`;
}
