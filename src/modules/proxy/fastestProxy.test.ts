import { describe, expect, it } from "vitest";
import {
  assignFastestNodesToAccounts,
  pickFastestProxyNode,
  rankReachableProxyNodes,
  type ProxyNodeTestEntry,
} from "./fastestProxy";

const sampleResults: ProxyNodeTestEntry[] = [
  { nodeId: "sub_jp", proxy: "日本 01", ok: true, latencyMs: 145, message: "ok" },
  { nodeId: "sub_bad", proxy: "美国 坏", ok: false, latencyMs: 0, message: "timeout" },
  { nodeId: null, proxy: "socks5://127.0.0.1:1080", ok: true, latencyMs: 68, message: "ok" },
  { nodeId: "sub_sg", proxy: "新加坡 01", ok: true, latencyMs: 92, message: "ok" },
  { nodeId: "sub_sg", proxy: "新加坡 01", ok: true, latencyMs: 120, message: "ok" },
];

describe("rankReachableProxyNodes", () => {
  it("filters unreachable nodes, normalizes manual nodes, deduplicates and sorts by latency", () => {
    expect(rankReachableProxyNodes(sampleResults)).toEqual([
      { nodeId: "manual:socks5://127.0.0.1:1080", label: "socks5://127.0.0.1:1080", latencyMs: 68 },
      { nodeId: "sub_sg", label: "新加坡 01", latencyMs: 92 },
      { nodeId: "sub_jp", label: "日本 01", latencyMs: 145 },
    ]);
  });

  it("ignores invalid latency numbers", () => {
    expect(
      rankReachableProxyNodes([
        { nodeId: "a", proxy: "A", ok: true, latencyMs: -5, message: "ok" },
        { nodeId: "b", proxy: "B", ok: true, latencyMs: Number.NaN, message: "ok" },
      ])
    ).toEqual([]);
  });
});

describe("pickFastestProxyNode", () => {
  it("picks lowest latency reachable node", () => {
    expect(pickFastestProxyNode(sampleResults)).toEqual({
      nodeId: "manual:socks5://127.0.0.1:1080",
      label: "socks5://127.0.0.1:1080",
      latencyMs: 68,
    });
  });

  it("returns null when no node is reachable", () => {
    expect(
      pickFastestProxyNode([{ nodeId: "x", proxy: "X", ok: false, latencyMs: 0, message: "err" }])
    ).toBeNull();
  });
});

describe("assignFastestNodesToAccounts", () => {
  it("spreads distinct fastest nodes across accounts and wraps around when accounts exceed nodes", () => {
    const accounts = [
      { providerId: "muse", uuid: "u1" },
      { providerId: "muse", uuid: "u2" },
      { providerId: "gemini", uuid: "u3" },
      { providerId: "dot", uuid: "u4" },
    ];
    const assigned = assignFastestNodesToAccounts(accounts, sampleResults);
    expect(assigned.map((a) => [a.uuid, a.nodeId, a.latencyMs])).toEqual([
      ["u1", "manual:socks5://127.0.0.1:1080", 68],
      ["u2", "sub_sg", 92],
      ["u3", "sub_jp", 145],
      ["u4", "manual:socks5://127.0.0.1:1080", 68],
    ]);
  });

  it("returns empty array when no accounts or no reachable nodes", () => {
    expect(assignFastestNodesToAccounts([], sampleResults)).toEqual([]);
    expect(
      assignFastestNodesToAccounts([{ providerId: "muse", uuid: "u1" }], [
        { nodeId: "sub_bad", proxy: "坏", ok: false, latencyMs: 0, message: "err" },
      ])
    ).toEqual([]);
  });
});
