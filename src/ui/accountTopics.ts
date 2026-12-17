import type { DirectChatTopic } from "../types";

const recentLimit = 5;

export class AccountTopics {
  private expanded = new Map<string, boolean>();
  private showAll = new Set<string>();
  private order = new Map<string, string[]>();

  setExpanded(key: string, expanded: boolean) {
    this.expanded.set(key, expanded);
  }

  setShowAll(key: string, all: boolean) {
    if (all) this.showAll.add(key);
    else this.showAll.delete(key);
  }

  view(key: string, active: boolean, topics: readonly DirectChatTopic[], current?: DirectChatTopic) {
    if (active && !this.expanded.has(key)) this.expanded.set(key, true);
    const expanded = this.expanded.get(key) ?? false;
    const all = this.showAll.has(key);
    const extra = Math.max(0, topics.length - recentLimit);
    if (!expanded) return { expanded, all, extra, visible: [] };

    // Switching swaps the active record with an archive. Only new IDs get new positions.
    const records = new Map<string, DirectChatTopic>();
    if (current) records.set(current.id, current);
    for (const topic of [...topics].sort((a, b) => b.updatedAtMs - a.updatedAtMs)) records.set(topic.id, topic);
    const previous = this.order.get(key) ?? [];
    const assigned = topics[0]?.id;
    if (current?.id && previous.includes("") && assigned && !previous.includes(assigned)) {
      previous[previous.indexOf("")] = assigned;
    }
    const known = new Set(previous);
    const ids = [...records.keys()].filter(id => !known.has(id)).concat(previous.filter(id => records.has(id)));
    this.order.set(key, ids);
    let remaining = recentLimit;
    const visible = ids.filter(id => all || id === current?.id || remaining-- > 0).map(id => records.get(id)!);
    return { expanded, all, extra, visible };
  }
}
