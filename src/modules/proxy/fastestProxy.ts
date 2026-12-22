import type { AccountKey, ProviderId } from "../../types";

export interface ProxyNodeTestEntry {
  nodeId?: string | null;
  proxy: string;
  ok: boolean;
  latencyMs: number;
  message: string;
}

export interface RankedProxyNode {
  nodeId: string;
  label: string;
  latencyMs: number;
}

export interface AccountFastestAssignment {
  providerId: ProviderId;
  uuid: string;
  nodeId: string;
  label: string;
  latencyMs: number;
}

function normalizeTestedNodeId(item: ProxyNodeTestEntry): string | null {
  const subId = item.nodeId?.trim();
  if (subId) return subId;
  const rawProxy = item.proxy.trim();
  if (!rawProxy) return null;
  return `manual:${rawProxy}`;
}

export function rankReachableProxyNodes(
  results: readonly ProxyNodeTestEntry[]
): RankedProxyNode[] {
  const bestById = new Map<string, { node: RankedProxyNode; order: number }>();
  results.forEach((item, index) => {
    if (!item.ok) return;
    if (!Number.isFinite(item.latencyMs) || item.latencyMs < 0) return;
    const nodeId = normalizeTestedNodeId(item);
    if (!nodeId) return;
    const label = item.proxy.trim() || nodeId;
    const candidate: RankedProxyNode = {
      nodeId,
      label,
      latencyMs: Math.round(item.latencyMs),
    };
    const existing = bestById.get(nodeId);
    if (!existing || candidate.latencyMs < existing.node.latencyMs) {
      bestById.set(nodeId, { node: candidate, order: existing ? existing.order : index });
    }
  });
  return Array.from(bestById.values())
    .sort((a, b) => a.node.latencyMs - b.node.latencyMs || a.order - b.order)
    .map((entry) => entry.node);
}

export function pickFastestProxyNode(
  results: readonly ProxyNodeTestEntry[]
): RankedProxyNode | null {
  return rankReachableProxyNodes(results)[0] ?? null;
}

export function assignFastestNodesToAccounts(
  accounts: readonly AccountKey[],
  results: readonly ProxyNodeTestEntry[]
): AccountFastestAssignment[] {
  if (accounts.length === 0) return [];
  const ranked = rankReachableProxyNodes(results);
  if (ranked.length === 0) return [];
  return accounts.map((acc, index) => {
    const picked = ranked[index % ranked.length];
    return {
      providerId: acc.providerId,
      uuid: acc.uuid,
      nodeId: picked.nodeId,
      label: picked.label,
      latencyMs: picked.latencyMs,
    };
  });
}
