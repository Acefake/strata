import { escapeHtml, t } from "../i18n";
import { availableSkills, library, type Skill } from "../modules/chat/skills";
import type { ManagerSnapshot } from "../types";

const icons: Record<string, string> = {
  image: "M3 5h18v14H3z M3 16l6-6 6 6 3-3 3 3 M15 9h1",
  video: "M3 5h18v14H3z M10 9l5 3-5 3z",
  music: "M9 17V6l11-3v12 M9 17a3 3 0 1 1-3-3h3 M20 15a3 3 0 1 1-3-3h3",
  write: "M13 4H4v16h16v-9 M9 15l1-4 9-9 3 3-9 9z",
  more: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  chat: "M4 17a9 8 0 1 1 4 2l-5 2z",
  skill: "M2 7l10-5 10 5-10 5z M2 12l10 5 10-5 M2 17l10 5 10-5",
};
export function skillIcon(id: string) {
  return (
    '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="1.7" aria-hidden="true"><path d="' +
    (icons[id] || icons.skill) +
    '"/></svg>'
  );
}
export function orderedSkills(state: ManagerSnapshot) {
  const data = library();
  const skills = availableSkills(
    state.promptTemplates ?? [],
    state.settings.mcpServers ?? [],
    data,
  );
  const order = (s: Skill) =>
    data.recent.includes(s.id) ? data.recent.indexOf(s.id) : 100;
  return skills.sort((a, b) => order(a) - order(b));
}
export function skillBar(state: ManagerSnapshot) {
  const skills = orderedSkills(state);
  const pins = library()
    .pins.map((id) => skills.find((s) => s.id === id))
    .filter((s): s is Skill => !!s);
  return `<div class="sk-bar"><div class="sk-pins">${pins.map((s) => `<button type="button" data-pick-skill="${escapeHtml(s.id)}" title="${escapeHtml(s.title)}">${skillIcon(s.id)}<span>${escapeHtml(s.title)}</span></button>`).join("")}</div>
  <button type="button" data-more-skills>${skillIcon("more")}${t("更多技能")} ›</button></div>`;
}
export function welcome(state: ManagerSnapshot) {
  const skills = orderedSkills(state);
  const group = (ids: string[], work: boolean) =>
    `<div class="sk-suggestions" data-work="${work}" ${work ? "hidden" : ""}><small>${t("为你推荐")}</small>${ids
      .flatMap((id) => skills.filter((s) => s.id === id))
      .map(
        (s) =>
          `<button type="button" data-pick-skill="${s.id}">${skillIcon(s.id)}${escapeHtml(s.description)}</button>`,
      )
      .join("")}</div>`;
  return `<div class="sk-welcome"><h2>${t("有什么我能帮你的吗？")}</h2>
  <div class="sk-tabs"><button type="button" data-work-mode="false" aria-pressed="true">${t("对话")}</button><button type="button" data-work-mode="true" aria-pressed="false">${t("工作")}</button></div>
  ${group(["write", "image", "music"], false)}${group(["plan", "meeting", "slides"], true)}</div>`;
}
