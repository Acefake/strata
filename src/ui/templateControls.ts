import { escapeHtml, t } from "../i18n";

// Native templates use the same button and chip styles without mounting a React root per row.
type Option = {
  label: string;
  title?: string;
  id?: string;
  data?: Record<string, string>;
  disabled?: boolean;
  selected: boolean;
  icon?: string;
};

export function segments(className: string, options: Option[]) {
  return options.map(({ label, title, id, data, disabled, selected, icon }) => {
    const attrs = Object.entries(data ?? {}).map(([key, value]) =>
      ` data-${key}="${escapeHtml(value)}"`).join("");
    const content = icon ? `${icon}<span class="btn-text">${escapeHtml(label)}</span>` : escapeHtml(label);
    return `<button type="button" class="${className}${selected ? " active" : ""}"
      aria-pressed="${selected}"${id ? ` id="${escapeHtml(id)}"` : ""}
      ${title ? `title="${escapeHtml(title)}"` : ""}${attrs}${disabled ? " disabled" : ""}>${content}</button>`;
  }).join("");
}

export function choices(className: string, key: string, selected: string | number, labels: Record<string, string>, icons: Record<string, string> = {}) {
  return segments(className, Object.entries(labels).map(([value, label]) => ({
    label: t(label), selected: value === String(selected), data: { [key]: value }, icon: icons[value],
  })));
}

export function stagePill(kind: "mode" | "quota" | "route", label: string, state = "", title = "") {
  return `<span class="wx-stage-${kind}-pill${state ? " " + escapeHtml(state) : ""}"${title ? ` title="${escapeHtml(title)}"` : ""}>${escapeHtml(label)}</span>`;
}
