import { escapeHtml, t } from "../i18n";
import type { CliModelInfo, ExternalAgentRecord } from "../types";

export type BrandKind = "openai" | "claude" | "gemini" | "deepseek" | "ollama" | "cli";

export function detectCliBrand(agent: Pick<ExternalAgentRecord, "command" | "name" | "providerPreset" | "model">): BrandKind {
  const hay = `${agent.command} ${agent.name} ${agent.providerPreset ?? ""} ${agent.model}`.toLowerCase();
  if (hay.includes("codex") || hay.includes("openai") || hay.includes("gpt") || hay.includes("o1") || hay.includes("o3") || hay.includes("o4")) return "openai";
  if (hay.includes("claude") || hay.includes("anthropic")) return "claude";
  if (hay.includes("gemini")) return "gemini";
  if (hay.includes("deepseek")) return "deepseek";
  if (hay.includes("ollama")) return "ollama";
  return "cli";
}

export function renderBrandLogo(brand: BrandKind, size = 16): string {
  if (brand === "openai") {
    return `<svg class="cli-brand-svg is-openai" width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494zM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646zM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855l-5.833-3.387L15.119 7.2a.076.076 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667zm2.01-3.023l-.141-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.409 9.23V6.897a.066.066 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135l-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.795.795 0 0 0-.393.681zm1.097-2.365l2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5z"/></svg>`;
  }
  if (brand === "claude") {
    return `<svg class="cli-brand-svg is-claude" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="#d97757" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 2.5v19M2.5 12h19M5.3 5.3l13.4 13.4M18.7 5.3L5.3 18.7M8.3 3.2l7.4 17.6M15.7 3.2L8.3 20.8M3.2 8.3l17.6 7.4M3.2 15.7l17.6-7.4"/></svg>`;
  }
  if (brand === "gemini") {
    return `<img class="cli-brand-img" src="/logos/gemini.svg" width="${size}" height="${size}" alt="" draggable="false" />`;
  }
  if (brand === "deepseek") {
    return `<svg class="cli-brand-svg is-deepseek" width="${size}" height="${size}" viewBox="0 0 24 24" fill="#4d6bfe" aria-hidden="true"><path d="M21.5 11.2c-.8-.3-1.8-.1-2.5.4-.4-2.8-2.8-5.1-5.9-5.6-2.8-.4-5.7.6-7.6 2.6-.7.8-1.3 1.8-1.6 2.9-.8-.2-1.7.1-2.2.8-.6.8-.4 2 .4 2.6.5.4 1.2.5 1.8.3.9 2.5 3.3 4.3 6.2 4.5 3.8.3 7.3-1.9 8.5-5.3.9.2 1.9-.1 2.6-.7.8-.7.9-1.9.3-2.5zm-11.2 4.2c-1.8 0-3.3-1.3-3.5-3.1-.2-1.8 1.1-3.4 2.9-3.6 1.8-.2 3.4 1.1 3.6 2.9.2 1.8-1.1 3.4-3 3.8z"/></svg>`;
  }
  if (brand === "ollama") {
    return `<svg class="cli-brand-svg is-ollama" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 7V4.5a1.5 1.5 0 0 1 3 0V7m2 0V4.5a1.5 1.5 0 0 1 3 0V7"/><rect x="5" y="7" width="14" height="12" rx="6"/><circle cx="9.5" cy="12.5" r="1" fill="currentColor"/><circle cx="14.5" cy="12.5" r="1" fill="currentColor"/><path d="M10.5 15.5c.8.6 2.2.6 3 0"/></svg>`;
  }
  return `<svg class="cli-brand-svg is-cli" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M8 10l3 2.5L8 15M13 15h3"/></svg>`;
}

const EFFORT_LABELS: Record<string, string> = {
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "极高",
  max: "最大",
  ultra: "极限",
  persistent: "持久",
};

export function formatEffortShort(effort?: string | null): string {
  const key = (effort ?? "").trim().toLowerCase();
  if (!key) return "";
  return EFFORT_LABELS[key] ?? effort!.trim();
}

export function renderCliModelPicker(params: {
  agent: ExternalAgentRecord;
  allCliAgents: ExternalAgentRecord[];
  models: CliModelInfo[];
  loading: boolean;
}): string {
  const { agent, allCliAgents, models, loading } = params;
  const brand = detectCliBrand(agent);
  const activeModelId = agent.model.trim();
  const matched =
    models.find((m) => m.id === activeModelId) ??
    models.find((m) => m.isDefault) ??
    models[0];
  const displayModelName = activeModelId
    ? (matched?.id === activeModelId ? matched.displayName : activeModelId)
    : (matched?.displayName ?? t("默认模型"));
  const efforts = matched?.supportedEfforts ?? [];
  const activeEffort = (agent.reasoningEffort ?? "").trim();
  const effortIdx = activeEffort ? Math.max(0, efforts.indexOf(activeEffort)) : 0;
  const effortBadge = activeEffort ? formatEffortShort(activeEffort) : (efforts.length > 0 ? formatEffortShort(efforts[0]) : "");

  const railAgents = allCliAgents.length > 0 ? allCliAgents : [agent];
  const railHtml = railAgents
    .map((item) => {
      const b = detectCliBrand(item);
      const isActive = item.id === agent.id;
      return `<button type="button" class="cli-picker-rail-btn${isActive ? " active" : ""}" data-cli-switch-agent="${escapeHtml(item.id)}" title="${escapeHtml(item.name)}" aria-pressed="${isActive}">${renderBrandLogo(b, 20)}</button>`;
    })
    .join("");

  const hasCustom = Boolean(activeModelId) && !models.some((m) => m.id === activeModelId);
  const rows: Array<{ id: string; name: string; selected: boolean }> = [];
  if (hasCustom) {
    rows.push({ id: activeModelId, name: activeModelId, selected: true });
  }
  for (const m of models) {
    const isSel = activeModelId ? m.id === activeModelId : m.id === matched?.id;
    rows.push({ id: m.id, name: m.displayName, selected: isSel });
  }

  const listHtml =
    rows.length > 0
      ? rows
          .map(
            (r) =>
              `<button type="button" class="cli-picker-row${r.selected ? " active" : ""}" role="option" aria-selected="${r.selected}" data-cli-pick-model="${escapeHtml(r.id)}" data-search-text="${escapeHtml((r.name + " " + r.id).toLowerCase())}">
                <span class="cli-picker-row-name">${escapeHtml(r.name)}</span>
                ${r.selected ? `<svg class="cli-picker-check" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>` : ""}
              </button>`
          )
          .join("")
      : `<div class="cli-picker-empty">${loading ? t("正在加载模型列表…") : t("暂无可选模型，点此重试")}</div>`;

  const effortTrackHtml =
    efforts.length > 0
      ? (() => {
          const pct = efforts.length > 1 ? (effortIdx / (efforts.length - 1)) * 100 : 0;
          const dots = efforts
            .map(
              (ef, idx) =>
                `<button type="button" class="cli-effort-dot${idx === effortIdx ? " active" : ""}" data-cli-pick-effort="${escapeHtml(ef)}" title="${escapeHtml(formatEffortShort(ef))} (${escapeHtml(ef)})" aria-label="${escapeHtml(formatEffortShort(ef))}"></button>`
            )
            .join("");
          return `<div class="cli-picker-footer">
            <span class="cli-effort-label">${escapeHtml(formatEffortShort(efforts[effortIdx]))}</span>
            <div class="cli-effort-track" data-efforts="${escapeHtml(efforts.join(","))}" style="--effort-pct:${pct.toFixed(1)}%">
              <div class="cli-effort-fill"></div>
              <div class="cli-effort-dots">${dots}</div>
              <span class="cli-effort-thumb" aria-hidden="true"></span>
            </div>
          </div>`;
        })()
      : "";

  return `<div class="cli-model-picker" data-ext-id="${escapeHtml(agent.id)}" data-cli-cmd="${escapeHtml(agent.command)}" data-cli-workdir="${escapeHtml(agent.workdir ?? "")}" data-active-model="${escapeHtml(activeModelId)}" data-active-effort="${escapeHtml(activeEffort)}">
    <button id="cli-model-trigger" class="cli-model-trigger" type="button" aria-haspopup="listbox" aria-expanded="false" title="${t("切换模型与推理档位")}">
      ${renderBrandLogo(brand, 15)}
      <span class="cli-trigger-name">${escapeHtml(displayModelName)}</span>
      ${effortBadge ? `<span class="cli-trigger-effort">${escapeHtml(effortBadge)}</span>` : ""}
      <svg class="cli-trigger-caret" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
    </button>
    <div id="cli-model-popover" class="cli-model-popover" role="dialog" hidden>
      <div class="cli-picker-search-row">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>
        <input id="cli-model-search" class="cli-picker-search" type="text" placeholder="${t("搜索所有模型和智能体...")}" autocomplete="off" />
      </div>
      <div class="cli-picker-body">
        <div class="cli-picker-rail" role="tablist">${railHtml}</div>
        <div class="cli-picker-list" role="listbox">${listHtml}</div>
      </div>
      ${effortTrackHtml}
    </div>
  </div>`;
}
