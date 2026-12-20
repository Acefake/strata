import type { ManagerSnapshot } from "../../types";

export interface GlobalSearchHit {
  kind: "group" | "direct";
  groupId?: string;
  providerId?: string;
  accountUuid?: string;
  topicId?: string | null;
  msgId: string;
  title: string;
  badge: string;
  snippet: string;
  createdAtMs: number;
}

function makeSearchSnippet(content: string, queryLower: string): string {
  const flat = content.replace(/\s+/g, " ").trim();
  const idx = flat.toLowerCase().indexOf(queryLower);
  if (idx < 0) return flat.slice(0, 72);
  const start = Math.max(0, idx - 18);
  const end = Math.min(flat.length, idx + queryLower.length + 46);
  return `${start > 0 ? "…" : ""}${flat.slice(start, end)}${end < flat.length ? "…" : ""}`;
}

export function searchRecentMessages(state: ManagerSnapshot, rawQuery: string, labels: { me: string; group: string }, limit = 24, filter = "all"): GlobalSearchHit[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q || limit <= 0) return [];
  type Candidate = Omit<GlobalSearchHit, "snippet"> & { content: string };
  const hits: Candidate[] = [];

  // Keep a small, stable newest-first window. A full window can reject older
  // messages before even reading their potentially very large bodies.
  function qualifies(m: { createdAtMs: number; content: string }): boolean {
    if (hits.length === limit && m.createdAtMs <= hits[limit - 1].createdAtMs) return false;
    return !!m.content && m.content.toLowerCase().includes(q);
  }

  function insert(hit: Candidate): void {
    let lo = 0, hi = hits.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (hits[mid].createdAtMs >= hit.createdAtMs) lo = mid + 1;
      else hi = mid;
    }
    hits.splice(lo, 0, hit);
    if (hits.length > limit) hits.pop();
  }

  const provMap = new Map(state.providers.map((p) => [p.id, p]));
  const accMap = new Map(state.accounts.map((a) => [`${a.providerId}:${a.uuid}`, a]));
  const extMap = new Map((state.externalAgents ?? []).map((e) => [e.id, e]));

  for (const g of filter === "all" || filter === "group" ? state.groupChats : []) {
    for (let i = g.messages.length - 1; i >= 0; i -= 1) {
      const m = g.messages[i];
      if (!qualifies(m)) continue;
      insert({
        kind: "group",
        groupId: g.id,
        msgId: m.id,
        title: g.name,
        badge: m.senderName || (m.role === "user" ? labels.me : labels.group),
        content: m.content,
        createdAtMs: m.createdAtMs,
      });
    }
  }

  for (const dc of state.cueDirectChats ?? []) {
    const pid = dc.providerId ?? "cue";
    if (filter === "group") continue;
    if (filter === "external" ? pid !== "api" && pid !== "cli" : filter !== "all" && filter !== pid) continue;
    const acc = accMap.get(`${pid}:${dc.accountUuid}`);
    const ext = extMap.get(dc.accountUuid);
    const prov = provMap.get(pid);
    const title = acc?.alias || ext?.name || dc.accountUuid;
    const badge = prov?.shortName || pid;

    for (let i = dc.messages.length - 1; i >= 0; i -= 1) {
      const m = dc.messages[i];
      if (!qualifies(m)) continue;
      insert({
        kind: "direct",
        providerId: pid,
        accountUuid: dc.accountUuid,
        topicId: null,
        msgId: m.id,
        title,
        badge,
        content: m.content,
        createdAtMs: m.createdAtMs,
      });
    }
    for (const topic of dc.archivedTopics ?? []) {
      for (let i = topic.messages.length - 1; i >= 0; i -= 1) {
        const m = topic.messages[i];
        if (!qualifies(m)) continue;
        insert({
          kind: "direct",
          providerId: pid,
          accountUuid: dc.accountUuid,
          topicId: topic.id,
          msgId: m.id,
          title: `${title} · ${topic.title}`,
          badge,
          content: m.content,
          createdAtMs: m.createdAtMs,
        });
      }
    }
  }

  return hits.map(({ content, ...hit }) => ({ ...hit, snippet: makeSearchSnippet(content, q) }));
}
