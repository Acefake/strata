import { invoke } from "@tauri-apps/api/core";
import type { GroupChatMessage, ManagerSnapshot } from "../../types";

export interface ConversationSummary {
  conversationId: string;
  kind: "group" | "direct" | "direct_topic" | string;
  version: number;
  title: string;
  lastActivityMs: number;
  preview: string;
  totalMessages: number;
  liveStart: number;
  status: "idle" | "running" | "waiting_approval" | "error" | string;
  lastMessageId?: string;
  lastSenderName?: string;
  groupId?: string;
  providerId?: string;
  accountUuid?: string;
  topicId?: string;
}

export interface ConversationSummaryList {
  version: number;
  summaries: ConversationSummary[];
}

export interface SequencedMessage {
  sequence: number;
  message: GroupChatMessage;
}

export interface ConversationPage {
  conversationId: string;
  version: number;
  totalMessages: number;
  messages: SequencedMessage[];
  hasOlder: boolean;
  hasNewer: boolean;
  oldestSequence?: number;
  newestSequence?: number;
  truncatedByBytes: boolean;
}

export interface ConversationDeltaEvent {
  version: number;
  conversationId: string;
  kind: "updated" | "removed" | string;
  summary?: ConversationSummary;
}

export interface ConversationDeltaBatch {
  version: number;
  resetRequired: boolean;
  events: ConversationDeltaEvent[];
}

export interface ReadModelState {
  version: number;
  order: string[];
  byId: Map<string, ConversationSummary>;
}

export function createReadModelState(list: ConversationSummaryList): ReadModelState {
  const byId = new Map<string, ConversationSummary>();
  const order: string[] = [];
  for (const summary of list.summaries) {
    order.push(summary.conversationId);
    byId.set(summary.conversationId, summary);
  }
  return { version: list.version, order, byId };
}

/**
 * Apply an incremental delta batch to the local summary cache.
 * Drops duplicate/outdated events (version <= current) and signals `needsFullRefresh`
 * when a version gap or server-side ring-buffer overflow occurs.
 */
export function applyDeltaBatch(
  state: ReadModelState,
  batch: ConversationDeltaBatch,
): { state: ReadModelState; changedIds: string[]; needsFullRefresh: boolean } {
  if (batch.resetRequired) {
    return { state, changedIds: [], needsFullRefresh: true };
  }
  const byId = new Map(state.byId);
  const order = [...state.order];
  let version = state.version;
  const changedIds: string[] = [];

  for (const event of batch.events) {
    if (event.version <= version) continue;
    if (event.version > version + 1) {
      return { state, changedIds: [], needsFullRefresh: true };
    }
    version = event.version;
    if (event.kind === "removed") {
      byId.delete(event.conversationId);
      const idx = order.indexOf(event.conversationId);
      if (idx >= 0) order.splice(idx, 1);
      changedIds.push(event.conversationId);
    } else if (event.summary) {
      byId.set(event.conversationId, event.summary);
      if (!order.includes(event.conversationId)) order.push(event.conversationId);
      changedIds.push(event.conversationId);
    }
  }
  return {
    state: { version: Math.max(version, batch.version), order, byId },
    changedIds,
    needsFullRefresh: false,
  };
}

export function listSummaries(): Promise<ConversationSummaryList> {
  return invoke<ConversationSummaryList>("chat_list_summaries");
}

export function subscribeDeltas(afterVersion: number): Promise<ConversationDeltaBatch> {
  return invoke<ConversationDeltaBatch>("chat_subscribe_deltas", { afterVersion });
}

export function readConversationPage(
  conversationId: string,
  options: {
    beforeSequence?: number;
    afterSequence?: number;
    limit?: number;
    maxBytes?: number;
  } = {},
): Promise<ConversationPage> {
  return invoke<ConversationPage>("chat_read_page", {
    conversationId,
    beforeSequence: options.beforeSequence ?? null,
    afterSequence: options.afterSequence ?? null,
    limit: options.limit ?? null,
    maxBytes: options.maxBytes ?? null,
  });
}

export interface ParityMismatch {
  conversationId: string;
  field: "missing" | "extra" | "totalMessages" | "lastMessageId" | "status";
  expected?: string | number;
  actual?: string | number;
}

/**
 * Parallel-verification helper per runtime-v2.md: compares ConversationSummary read-model
 * against legacy ManagerSnapshot for conversation presence, counts, last message ID, and status.
 */
export function verifyReadModelParity(
  snapshot: ManagerSnapshot,
  summaries: ConversationSummary[],
): ParityMismatch[] {
  const mismatches: ParityMismatch[] = [];
  const summaryMap = new Map(summaries.map((s) => [s.conversationId, s]));
  const seen = new Set<string>();

  const deriveStatus = (msgs: GroupChatMessage[]): string => {
    if (msgs.some((m) => m.status === "waiting_approval")) return "waiting_approval";
    if (msgs.some((m) => m.status === "queued" || m.status === "sending" || m.status === "streaming")) return "running";
    if (msgs.at(-1)?.status === "error") return "error";
    return "idle";
  };

  const check = (id: string, msgs: GroupChatMessage[]) => {
    seen.add(id);
    const actual = summaryMap.get(id);
    if (!actual) {
      mismatches.push({ conversationId: id, field: "missing" });
      return;
    }
    const expectedTotal = (snapshot.historyStarts?.[id] ?? 0) + msgs.length;
    if (actual.totalMessages !== expectedTotal) {
      mismatches.push({ conversationId: id, field: "totalMessages", expected: expectedTotal, actual: actual.totalMessages });
    }
    const expectedLast = msgs.at(-1)?.id;
    if ((actual.lastMessageId ?? undefined) !== expectedLast) {
      mismatches.push({ conversationId: id, field: "lastMessageId", expected: expectedLast, actual: actual.lastMessageId });
    }
    const expectedStatus = deriveStatus(msgs);
    if (actual.status !== expectedStatus) {
      mismatches.push({ conversationId: id, field: "status", expected: expectedStatus, actual: actual.status });
    }
  };

  for (const g of snapshot.groupChats) {
    check(`group:${g.id}`, g.messages);
  }
  for (const dc of snapshot.cueDirectChats ?? []) {
    const pid = dc.providerId ?? "cue";
    check(`direct:${pid}:${dc.accountUuid}:${dc.activeTopicId ?? ""}`, dc.messages);
    for (const topic of dc.archivedTopics ?? []) {
      check(`direct:${pid}:${dc.accountUuid}:${topic.id}`, topic.messages);
    }
  }
  for (const s of summaries) {
    if (!seen.has(s.conversationId)) {
      mismatches.push({ conversationId: s.conversationId, field: "extra" });
    }
  }
  return mismatches;
}

export interface ReadModelSyncOptions {
  list?: () => Promise<ConversationSummaryList>;
  deltas?: (afterVersion: number) => Promise<ConversationDeltaBatch>;
  onParityMismatch?: (mismatches: ParityMismatch[]) => void;
}

/**
 * Coalesced incremental reader for ConversationSummary read-model.
 * Keeps a local version cursor, applies compact deltas on wakeups, and falls back
 * to a full summary list refresh on version gaps or ring-buffer overflows.
 */
export class ReadModelSync {
  private state: ReadModelState | null = null;
  private inflight: Promise<ReadModelState | null> | null = null;
  private dirty = false;
  private readonly listFn: () => Promise<ConversationSummaryList>;
  private readonly deltasFn: (afterVersion: number) => Promise<ConversationDeltaBatch>;
  private readonly onParityMismatch?: (mismatches: ParityMismatch[]) => void;

  constructor(options: ReadModelSyncOptions = {}) {
    this.listFn = options.list ?? listSummaries;
    this.deltasFn = options.deltas ?? subscribeDeltas;
    this.onParityMismatch = options.onParityMismatch;
  }

  get current(): ReadModelState | null {
    return this.state;
  }

  getSummary(conversationId: string): ConversationSummary | undefined {
    return this.state?.byId.get(conversationId);
  }

  async sync(snapshotForParity?: ManagerSnapshot | null): Promise<ReadModelState | null> {
    if (this.inflight) {
      this.dirty = true;
      return this.inflight;
    }
    this.inflight = this.runSync(snapshotForParity).finally(() => {
      this.inflight = null;
      if (this.dirty) {
        this.dirty = false;
        void this.sync(snapshotForParity);
      }
    });
    return this.inflight;
  }

  private async runSync(snapshotForParity?: ManagerSnapshot | null): Promise<ReadModelState | null> {
    if (!this.state) {
      const list = await this.listFn();
      this.state = createReadModelState(list);
    } else {
      const batch = await this.deltasFn(this.state.version);
      const applied = applyDeltaBatch(this.state, batch);
      if (applied.needsFullRefresh) {
        const list = await this.listFn();
        this.state = createReadModelState(list);
      } else {
        this.state = applied.state;
      }
    }
    if (snapshotForParity && this.state && this.onParityMismatch) {
      const mismatches = verifyReadModelParity(snapshotForParity, [...this.state.byId.values()]);
      if (mismatches.length > 0) this.onParityMismatch(mismatches);
    }
    return this.state;
  }
}
