import { invoke } from "@tauri-apps/api/core";
import type { ConversationSummary } from "../modules/chat/readModel";

export const labels = {
  queued: "排队中",
  running: "执行中",
  dispatching: "读取中",
  waiting: "待审批",
  done: "已完成",
  cancelled: "已取消",
  failed: "失败",
  unknown: "待核实",
};
export type Status = keyof typeof labels;
export const active = (s: Status) => ["queued", "running", "dispatching", "waiting"].includes(s);
export type Session = {
  id: string;
  title: string;
  root: string;
  agent: string;
  mcp: string;
  status: Status | null;
  latest: string | null;
  sequence: number | null;
  activeBranch?: string;
  branchName?: string;
  branchCount?: number;
  sourceConversation?: string | null;
  legacyCount?: number;
};
export type Branch = {
  id: string;
  name: string;
  parentBranch: string | null;
  forkTurn: string | null;
  createdAtMs: number;
  active: boolean;
};
export type Artifact = {
  id: string;
  branchId: string | null;
  runId: string | null;
  kind: string;
  name: string;
  mime: string;
  sizeBytes: number;
  createdAtMs: number;
  body: string;
};
export type Checkpoint = {
  id: string;
  branchId: string;
  throughTurn: string | null;
  summary: string;
  turnCount: number;
  createdAtMs: number;
};
export type LegacyEntry = {
  position: number;
  role: string;
  sender: string;
  createdAtMs: number;
  content: string;
};
export type WorkspaceSkill = {
  skillId: string;
  version: string;
  title: string;
  instructions: string;
  enabled: boolean;
  updatedAtMs: number;
};
export type WorkspaceMcp = {
  serverId: string;
  credentialRef: string;
  allowedTools: string[];
  enabled: boolean;
  revoked: boolean;
  updatedAtMs: number;
};
export type WorkspacePlugin = {
  id: string;
  name: string;
  version: string;
  enabled: boolean;
  updatedAtMs: number;
};
export type PolicyConflict = {
  kind: string;
  target: string;
  message: string;
};
export type WorkspaceConfig = {
  workspaceId: string;
  revoked: boolean;
  skills: WorkspaceSkill[];
  mcpBindings: WorkspaceMcp[];
  plugins: WorkspacePlugin[];
  conflicts: PolicyConflict[];
};
type Source = { id: string; name: string };
export type Catalog = {
  sessions: Session[];
  agents: (Source & { model: string })[];
  servers: Source[];
  legacyConversations?: ConversationSummary[];
};
export type Entry = { sequence: number; status: Status; kind: string; body: string; call: string | null };
export type Run = {
  id: string;
  input: string;
  cursor: number;
  model: string;
  status: Status;
  branchId?: string;
  turnId?: string;
  parentRunId?: string | null;
  maxToolCalls?: number;
  skillVersions?: string;
  allowedTools?: string[];
  events: Entry[];
};

export const request = <T>(op: string, args: object = {}) =>
  invoke<T>("agent_workspace", { request: { op, ...args } });

// Notifications only wake the reader. SQLite remains authoritative across missed or duplicate events.
export async function catchUp(previous: Entry[], read: (after: number) => Promise<Entry[]>) {
  const events = [...previous];
  let gaps = 0;
  while (gaps < 3) {
    const batch = await read(events.length);
    let gap = false;
    for (const entry of batch) {
      if (entry.sequence <= events.length) continue;
      if (entry.sequence !== events.length + 1) {
        gaps++;
        gap = true;
        break;
      }
      events.push(entry);
    }
    if (!gap && batch.length < 64) return events;
  }
  throw new Error("执行记录不连续，请刷新重试");
}

export async function updateRun(row: Omit<Run, "events">, previous: Entry[] = []): Promise<Run> {
  const events = await catchUp(previous, (after) => request<Entry[]>("subscribe_run", { id: row.id, after }));
  return { ...row, events, status: events.at(-1)?.status ?? row.status };
}

export async function page(session: string, known: Run[], before?: number): Promise<Run[]> {
  const rows = await request<Omit<Run, "events">[]>("page", { session, before });
  return Promise.all(
    rows.reverse().map(async (row) => {
      const old = known.find((r) => r.id === row.id);
      if (old && !active(old.status)) return old;
      return updateRun(row, old?.events);
    }),
  );
}
