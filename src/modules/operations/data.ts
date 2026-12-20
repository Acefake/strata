export type Account = {
  platform: string;
  id: string;
  alias?: string;
  binding?: string;
};
export type Work = Account & {
  work: string;
  date: string;
  state: string;
  fields?: { title?: string };
  metrics?: Record<string, number>;
  source?: string;
};
export type Row = Account & {
  scope: string;
  source: string;
  date: string;
  work?: string;
} & Record<string, unknown>;
export type WorkspaceData = { accounts: Account[]; works: Work[]; rows: Row[] };

export function parseWorkspace(raw: unknown): WorkspaceData {
  const data = raw as WorkspaceData;
  const valid = (v: unknown) => v == null || typeof v === "string";
  if (
    !data ||
    ![data.accounts, data.works, data.rows].every(
      (items) =>
        Array.isArray(items) &&
        items.every(
          (a) =>
            a &&
            typeof a.platform === "string" &&
            typeof a.id === "string" &&
            valid(a.alias) &&
            valid(a.binding),
        ),
    ) ||
    !data.rows.every(
      (r) =>
        typeof r.date === "string" &&
        typeof r.source === "string" &&
        typeof r.scope === "string",
    ) ||
    !data.works.every(
      (w) =>
        valid(w.date) &&
        valid(w.state) &&
        valid(w.fields?.title) &&
        valid(w.source) &&
        ["number", "string"].includes(typeof w.work),
    )
  )
    throw Error("文件格式不匹配，请使用 yybox 的 workspace.json");
  return data;
}

export function belongs(item: Account, account: Account) {
  return (
    item.platform === account.platform &&
    item.id === account.id &&
    (!item.binding || !account.binding || item.binding === account.binding)
  );
}

export const metrics = ["播放", "阅读", "点赞", "评论", "分享", "收藏", "粉丝"];
export function values(row?: Record<string, unknown>) {
  return metrics.flatMap((k) =>
    typeof row?.[k] === "number" ? [k + " " + row[k]] : [],
  );
}

// Keep snapshots separate by account, reporting source and scope, as in yybox HomeStats.
export function reports(rows: Row[]) {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    if (row.work || row.scope === "作品累计") continue;
    const key = JSON.stringify([
      row.platform,
      row.id,
      row.binding,
      row.source,
      row.scope,
    ]);
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  return [...groups.values()].map((group) =>
    group.sort((a, b) => b.date.localeCompare(a.date)),
  );
}
