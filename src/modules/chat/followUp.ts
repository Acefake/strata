type FollowUp = { label: string; query: string };

function parseSuggestion(line: string): FollowUp | undefined {
  const tag = /^<(?:FollowUp|Elicitation)\s+(label|query)=(?:"([^"]*)"|'([^']*)')\s+(label|query)=(?:"([^"]*)"|'([^']*)')\s*\/>$/i.exec(line);
  if (!tag || tag[1].toLowerCase() === tag[4].toLowerCase()) return;
  const first = (tag[2] ?? tag[3]).trim();
  const second = (tag[5] ?? tag[6]).trim();
  if (!first || !second) return;
  return tag[1].toLowerCase() === "label" ? { label: first, query: second } : { label: second, query: first };
}

function parseGroupTag(line: string): { kind: "open"; message: string } | { kind: "close" } | undefined {
  if (/^<\/ElicitationsGroup\s*>$/i.test(line)) return { kind: "close" };
  const open = /^<ElicitationsGroup(?:\s+message=(?:"([^"]*)"|'([^']*)'))?\s*>$/i.exec(line);
  if (!open) return;
  return { kind: "open", message: (open[1] ?? open[2] ?? "").trim() };
}

function isPendingTag(line: string): boolean {
  if (/^<(?:FollowUp|Elicitation)\b/i.test(line)) return !line.endsWith("/>");
  if (/^<\/?ElicitationsGroup\b/i.test(line)) return !line.endsWith(">");
  return false;
}

// Called only for the prose outside Markdown fences in direct assistant messages.
export function renderFollowUps(
  text: string, streaming: boolean, prose: (value: string) => string, button: (value: FollowUp) => string,
): string {
  if (!text.includes("<")) return prose(text);
  const lines = text.split("\n");
  let start = 0;
  let html = "";
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const suggestion = parseSuggestion(line);
    const group = suggestion ? undefined : parseGroupTag(line);
    const pending = streaming && i === lines.length - 1 && !suggestion && !group && isPendingTag(line);
    if (!suggestion && !group && !pending) continue;
    if (start < i) html += prose(lines.slice(start, i).join("\n"));
    if (suggestion) html += button(suggestion);
    else if (group?.kind === "open" && group.message) html += prose(group.message);
    start = i + 1;
  }
  return html + (start < lines.length ? prose(lines.slice(start).join("\n")) : "");
}

export function appendFollowUp(draft: string, query: string): string {
  if (!draft.trim()) return query;
  if (draft === query || draft.endsWith("\n" + query)) return draft;
  return draft + (draft.endsWith("\n") ? "" : "\n") + query;
}
