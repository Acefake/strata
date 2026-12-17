import type { ManagerSnapshot, GroupChatMessage } from "../types";

export function historyMessage(i: number): GroupChatMessage {
  const text = i % 10 === 0 ? "\n```ts\nconst seed = 17;\n```" :
    i % 10 === 1 ? "\n> quote" : i % 10 === 2 ? " [image]" : "";
  return { id: "m" + i, content: "sample " + i + text, sender: null,
    senderName: "User", role: "user", createdAtMs: 1700000000000 + i * 1000,
    status: "done", targets: [], error: null };
}

export function fixture(scenario: string): ManagerSnapshot {
  const stress = scenario === "S2";
  const count = scenario === "S0-empty" ? 0 : scenario === "S0" ? 10 : stress ? 500 : 50;
  const accounts = Array.from({ length: count }, (_, i) => ({
    providerId: "cue", uuid: "a" + i, alias: "Agent " + i, createdAtMs: 17,
    autoAlias: false, proxyUrl: null, timezone: null, avatarUrl: null, quotaText: null,
    quotaPercent: 75, quotaDetail: null, authState: "authenticated" as const,
    cookieExpiresAtMs: null, cookieSessionOnly: false,
  }));
  const members = accounts.slice(0, stress ? 8 : 4).map(({ providerId, uuid }) => ({providerId, uuid}));
  const total = stress ? 100000 : 10000;
  const groupChats = Array.from({ length: scenario.startsWith("S0") ? 0 : count * 2 }, (_, i) => ({
    id: "g" + i, name: "Group " + i, members, createdAtMs: 17, sharedContext: "",
    sharedSkills: [], memberRoles: [],
    messages: i ? [historyMessage(i)] : [
      ...Array.from({ length: 60 }, (_, j) => historyMessage(total - 60 + j)),
      ...members.map((sender, j) => ({ ...historyMessage(total + j), id: "s" + j,
        role: "assistant", senderName: "Agent " + j, sender, content: "sample ", status: "streaming" as const })),
    ],
  }));
  return {
    platform: "windows", accounts, selectedProviderId: "cue",
    providers: [{ id: "cue", name: "Cue", shortName: "Cue", enabled: true,
      statusText: "", entryUrl: "", homepageUrl: "", callbackOrigins: [], verifiedMethods: [] }],
    activeAccount: null, switchingAccount: null, warmAccounts: [], lastCommitted: null,
    pendingCleanup: [], conflicts: [], notice: null, modalActive: false,
    settings: { minimizeToTray: false, globalShortcut: "", autoApprove: false,
      isolateSameProxyKeepAlive: false, silentSyncIntervalMins: 0 },
    globalShortcutActive: false, globalShortcutError: null, groupChats, externalAgents: [],
    activeGroupId: groupChats[0]?.id ?? null, historyStarts: groupChats.length ? { "group:g0": total - 60 } : {},
  };
}
