import { queueChatDraft } from "./agent-workspace/handoff";
import { currentToolLabel } from "./modules/chat/toolActivity";
import { ReadModelSync } from "./modules/chat/readModel";
import { searchRecentMessages, type GlobalSearchHit } from "./modules/chat/search";
import type { ChatAction } from "./ui/Controls";
/// <reference types="vite/client" />
import { isUpgrade, settingsKeywords } from "./ui/settingsHelpers";
import { version as appVersion } from "../src-tauri/tauri.conf.json";
import licenseText from "../LICENSE?raw";
import { appendFollowUp, renderFollowUps } from "./modules/chat/followUp";
import {
  CHAT_FONT_SIZE_PRESETS,
  DEFAULT_CHAT_FONT_SIZE,
  MAX_CHAT_FONT_SIZE,
  MIN_CHAT_FONT_SIZE,
  loadChatFontSize,
  saveChatFontSize,
  stepChatFontSize,
} from "./modules/chat/fontSize";
import { isReactionTurn, markReactionTurn, reactionRequest } from "./modules/chat/reaction";
import {
  normalizeAvatarMotionCacheFile,
  resolveDirectHeaderStatus,
} from "./modules/chat/headerAvatar";
import {
  assignFastestNodesToAccounts,
  pickFastestProxyNode,
} from "./modules/proxy/fastestProxy";
import { bindMessageTools, messageTools, reactionBadge } from "./ui/messageTools";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { readGeminiDrawerQuota, bindGeminiDrawerQuota, bindGeminiEditor, renderGeminiEditor, type GeminiEditor } from "./ui/geminiPolicy";
import { ensureLanguageResources, escapeHtml, getLanguage, setLanguage, t, tBackend, tHtml } from "./i18n";

const VIDEO_PROMPT =
  "请按时间顺序分析视频的开场、构图、镜头变化和叙事节奏，并给出具体剪辑建议。";
const isVideo = (name: string, type: string) =>
  type.startsWith("video/") || /\.(mp4|mov|webm|m4v|mkv|avi)$/i.test(name);
function frameContext(files: { videoTime?: string }[]): string {
  const times = files.flatMap((f, i) =>
    f.videoTime ? [`附件 ${i + 1} · ${f.videoTime}`] : []
  );
  return times.length
    ? [
        "视频抽样画面。仅根据画面及已提供的转写内容分析，请区分观察与推测，不要编造台词。",
        ...times,
      ].join("\n")
    : "";
}

function localizeProviderName(prov: Pick<ProviderInfo, "name"> | null | undefined): string {
  const raw = prov?.name ?? "";
  return raw ? t(raw) : "";
}

function localizeProviderShortName(prov: Pick<ProviderInfo, "shortName"> | null | undefined): string {
  const raw = prov?.shortName ?? "";
  return raw ? t(raw) : "";
}

function localizeAccountAlias(alias: string | null | undefined): string {
  const clean = (alias ?? "").trim();
  return clean === "已登录账号" ? t("已登录账号") : (alias ?? "");
}
import "./styles.css";
import "./workspace.css";
import "./ui/chat.css";
import "./ui/settings.css";
import "./ui/skills.css";
import { bindContactOrder } from "./ui/contactOrder";
import { choices, segments, stagePill } from "./ui/templateControls";
import { renderWorkspace } from "./ui/Workspace";
import { orderedSkills, skillIcon, welcome } from "./ui/skillComposer";
import { detectCliBrand, formatEffortShort, renderBrandLogo, renderCliModelPicker } from "./ui/cliModelPicker";
import { instruction, remember, type Skill } from "./modules/chat/skills";
import { patchHtml } from "./ui/HtmlRegion";
import { attachLiquidLens } from "./liquid_glass";
import {
  closeActiveExtensionModal,
  collectExtensionPreservedInputIds,
  findDesktopExtensionTab,
  getDesktopExtensions,
  getDesktopExtensionTabs,
  hasActiveExtensionModal,
  hasProExtensions,
  type DesktopExtensionContext,
  type DesktopExtensionTab,
  type ExtensionUnreadTarget,
} from "./extensions";
import type {
  AccountKey,
  AccountRecord,
  AiReplyNotificationPayload,
  AppearanceConfig,
  AppearanceDensity,
  BrowserBridgeStatus,
  BrowserBridgeUpdateResponse,
  CachedMediaPayload,
  ComputerUseApprovalMode,
  CueDirectChatRecord,
  CustomProviderRecord,
  DesktopControlProgressPayload,
  DesktopPermissionStatus,
  DirectChatTopic,
  DirectUploadAttachment,
  DownloadNoticeEvent,
  ExternalAgentKind,
  ExternalAgentRecord,
  ExportSyncBundleResponse,
  GroupAutomationConfig,
  GroupChatMessage,
  GroupChatRecord,
  GroupMemberRole,

  GroupRelayTemplateStep,
  GroupSharedSkill,

  ImChannelConfig,
  ImChannelKind,
  ImChannelRuntimeStatus,
  ImChannelSaveResponse,
  ImWechatQrPollResult,
  ImWechatQrStartResult,
  ImportSyncBundleResponse,
  InstallUpdateOutcome,
  CloudSyncConfigQrResult,
  CloudSyncProvider,
  CloudSyncPushResult,
  CloudSyncTestResult,
  CliModelInfo,
  LanSyncShareInfo,
  ManagerSnapshot,
  NotificationClickTarget,
  PromptTemplate,
  LocalMcpStatus,
  LocalGatewayConfig,
  LocalGatewayPool,
  LocalGatewayPoolTestResult,
  LocalGatewayStatus,
  GatewayRoutingStrategy,
  McpServerConfig,
  McpToolTestResult,
  McpTransportKind,
  PickedLocalAttachment,
  ProviderId,
  ProviderInfo,
  ProxyPool,
  ProxyTestResult,
  QuotaDetail,
  ScanQrResult,
  SelfHostedDeviceInfo,
  SiteAdaptersSnapshot,
  SubscriptionNode,
  SyncImportSummary,
  ThemeMode,
  UpdateCheckResult,
  UpdateProgressEvent,
} from "./types";

type BatchCookieItemDraft = {
  alias: string;
  rawCookies: string;
};

type BatchImportAccountsUiResult = {
  total: number;
  succeeded: number;
  failed: number;
  results: Array<{
    index: number;
    alias: string;
    ok: boolean;
    uuid?: string;
    error?: string;
  }>;
};

function parseBatchCookieItems(
  rawText: string,
  uploadedFiles: BatchCookieItemDraft[] = []
): BatchCookieItemDraft[] {
  const out: BatchCookieItemDraft[] = uploadedFiles
    .filter((f) => f.rawCookies.trim().length > 0)
    .map((f) => ({ alias: f.alias.trim(), rawCookies: f.rawCookies.trim() }));

  const trimmed = rawText.trim();
  if (!trimmed) return out;

  const parseLineWithAlias = (line: string): BatchCookieItemDraft | null => {
    const clean = line.trim();
    if (!clean) return null;
    const dashIdx = clean.indexOf("----");
    if (dashIdx > 0 && clean.slice(dashIdx + 4).includes("=")) {
      return {
        alias: clean.slice(0, dashIdx).trim(),
        rawCookies: clean.slice(dashIdx + 4).trim(),
      };
    }
    const pipeIdx = clean.indexOf("|");
    if (pipeIdx > 0 && clean.slice(pipeIdx + 1).includes("=") && !clean.slice(0, pipeIdx).includes("=")) {
      return {
        alias: clean.slice(0, pipeIdx).trim(),
        rawCookies: clean.slice(pipeIdx + 1).trim(),
      };
    }
    return { alias: "", rawCookies: clean };
  };

  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) {
        if (parsed.length > 0 && parsed.every((el) => Array.isArray(el))) {
          for (const sub of parsed) {
            out.push({ alias: "", rawCookies: JSON.stringify(sub) });
          }
          return out;
        }
        if (
          parsed.length > 0 &&
          parsed.every(
            (el) =>
              el !== null &&
              typeof el === "object" &&
              Array.isArray((el as { cookies?: unknown }).cookies)
          )
        ) {
          for (const item of parsed as Array<{ alias?: unknown; name?: unknown; cookies: unknown[] }>) {
            const aliasStr =
              typeof item.alias === "string"
                ? item.alias.trim()
                : typeof item.name === "string"
                  ? item.name.trim()
                  : "";
            out.push({ alias: aliasStr, rawCookies: JSON.stringify(item.cookies) });
          }
          return out;
        }
      }
      out.push({ alias: "", rawCookies: trimmed });
      return out;
    } catch {
      // 非完整单一 JSON 时回退到按块/按行拆分
    }
  }

  if (/^\s*(?:---+|===+)\s*$/m.test(trimmed)) {
    const blocks = trimmed.split(/^\s*(?:---+|===+)\s*$/m);
    for (const blk of blocks) {
      const b = blk.trim();
      if (!b) continue;
      const lines = b.split(/\r?\n/);
      const first = lines[0]?.trim() || "";
      if (
        first.startsWith("#") &&
        !first.startsWith("#HttpOnly_") &&
        !/^#\s*Netscape\b/i.test(first) &&
        lines.length > 1
      ) {
        const rest = lines.slice(1).join("\n").trim();
        if (rest) {
          out.push({ alias: first.replace(/^#+\s*/, "").trim(), rawCookies: rest });
        }
      } else if (lines.length === 1) {
        const one = parseLineWithAlias(first);
        if (one) out.push(one);
      } else {
        out.push({ alias: "", rawCookies: b });
      }
    }
    return out;
  }

  const isNetscape = /^[^\r\n]*\t[^\r\n]*\t[^\r\n]*\t[^\r\n]*\t[^\r\n]*\t[^\r\n]*\t/m.test(trimmed);
  if (!isNetscape) {
    for (const line of trimmed.split(/\r?\n/)) {
      const parsed = parseLineWithAlias(line);
      if (parsed) out.push(parsed);
    }
    return out;
  }

  out.push({ alias: "", rawCookies: trimmed });
  return out;
}

type AccountDraft = {
  draft: string;
  proxyDraft: string;
  proxyViaRelayDraft?: boolean;
  proxyPoolIdDraft: string;
  proxyPoolNodeIdDraft: string;
  timezoneDraft: string;
  cookieDraft?: string;
  cookieImporting?: boolean;
  batchMode?: boolean;
  batchTextDraft?: string;
  batchFiles?: BatchCookieItemDraft[];
  batchResult?: BatchImportAccountsUiResult | null;
  error?: string;
  saving?: boolean;
  proxyTesting?: boolean;
  proxyPickingFastest?: boolean;
  proxyRotating?: boolean;
  proxyTestResult?: ProxyTestResult | null;
  confirmClear?: boolean;
  lightweightChat?: boolean;
};

const TIMEZONE_PRESETS: Array<{ label: string; value: string }> = [
  { label: "跟随系统", value: "" },
  { label: "纽约", value: "America/New_York" },
  { label: "洛杉矶", value: "America/Los_Angeles" },
  { label: "伦敦", value: "Europe/London" },
  { label: "东京", value: "Asia/Tokyo" },
  { label: "新加坡", value: "Asia/Singapore" },
  { label: "上海", value: "Asia/Shanghai" },
  { label: "UTC", value: "UTC" },
];

type ProxyPoolNodeTestResult = {
  nodeId?: string;
  proxy: string;
  ok: boolean;
  latencyMs: number;
  message: string;
};

type ProxyPoolSubLatency = {
  ok: boolean;
  latencyMs: number;
  message: string;
};

type AccountProxyHealthResult = {
  providerId: ProviderId;
  uuid: string;
  configured: boolean;
  ok: boolean;
  latencyMs: number | null;
  message: string;
  routeLabel?: string;
};

const proxyHealthMap = new Map<string, AccountProxyHealthResult>();
let proxyHealthInFlight = false;

function proxyHealthKey(providerId: ProviderId, uuid: string): string {
  return `${providerId}:${uuid}`;
}

function resolvePoolNodeDisplayName(pool: ProxyPool, nodeId: string | null | undefined): string | null {
  const clean = (nodeId ?? "").trim();
  if (!clean) return null;
  if (clean.startsWith("manual:")) {
    return clean.slice("manual:".length);
  }
  const found = (pool.subscriptionNodes ?? []).find((n) => n.enabled && n.id === clean);
  return found ? found.name : null;
}

function resolveAccountPoolSummary(
  snapshot: ManagerSnapshot,
  acc: AccountRecord
): { poolName: string; pinnedNodeName: string | null } | null {
  if (!acc.proxyPoolId) return null;
  const pool = (snapshot.proxyPools ?? []).find((pl) => pl.id === acc.proxyPoolId);
  if (!pool) return null;
  return {
    poolName: pool.name,
    pinnedNodeName: resolvePoolNodeDisplayName(pool, acc.proxyPoolNodeId),
  };
}

function resolveProxyPoolTestProviderId(
  selected: AccountKey[],
  fallback: ProviderId,
  isSubTab: boolean,
  providers: ProviderInfo[]
): ProviderId {
  if (selected.length > 0) {
    const overseas = selected.find((a) => a.providerId !== "xiaodou");
    return overseas ? overseas.providerId : selected[0].providerId;
  }
  if (isSubTab && fallback === "xiaodou") {
    const overseasProvider = providers.find((p) => p.id !== "xiaodou");
    return overseasProvider ? overseasProvider.id : fallback;
  }
  return fallback;
}

async function refreshProxyHealth(providerId: ProviderId): Promise<void> {
  if (proxyHealthInFlight) return;
  proxyHealthInFlight = true;
  try {
    const list = await invoke<AccountProxyHealthResult[]>("check_accounts_proxy_health", {
      providerId,
    });
    for (const item of list) {
      proxyHealthMap.set(proxyHealthKey(item.providerId, item.uuid), item);
    }
    if (modal.kind === "none") {
      rerenderPreservingScroll();
    }
  } catch {
  } finally {
    proxyHealthInFlight = false;
  }
}

type SettingsTab = "general" | "appearance" | "automation" | "notifications" | "integrations" | "pools" | "network" | "sync" | "update";

type ModalMode =
  | { kind: "none" }
  | ({ kind: "add"; providerId: ProviderId } & AccountDraft)
  | ({ kind: "rename"; account: AccountRecord } & AccountDraft)
  | { kind: "remove"; account: AccountRecord }
  | {
      kind: "proxy-pool";
      poolId: string | null;
      settingsDraft?: Extract<ModalMode, { kind: "settings" }>;
      relayOpen?: boolean;
      advancedOpen?: boolean;
      poolQuery?: string;
      savedFields?: string;
      nameDraft: string;
      proxiesDraft: string;
      timezoneDraft: string;
      bypassTunDraft: boolean;
      dynamicRotatingDraft: boolean;
      selectedAccounts: AccountKey[];
      sourceTab: "sub" | "manual";
      subUrlDraft: string;
      subFilterDraft: string;
      subNodes: SubscriptionNode[];
      subFetching?: boolean;
      subError?: string;
      subTestMap?: Record<string, ProxyPoolSubLatency>;
      testing?: boolean;
      assigningFastest?: boolean;
      fastestNotice?: string | null;
      testResults?: ProxyPoolNodeTestResult[];
      saving?: boolean;
      error?: string;
      relayEnabledDraft: boolean;
      relayPoolIdDraft: string;
      relayNodeIdDraft: string;
      relayManualUrlDraft: string;
      relayBypassTunDraft: boolean;
      relayEnableIpv6Draft: boolean;
      relaySaving?: boolean;
      relayError?: string;
      relaySavedMsg?: string;
    }
  | {
      kind: "group";
      group?: GroupChatRecord;
      nameDraft: string;
      selectedMembers: AccountKey[];
      error?: string;
      saving?: boolean;
    }
  | {
      kind: "group-knowledge";
      group: GroupChatRecord;
      tab: "context" | "skills" | "roles" | "templates" | "automation" | "adapters";
      contextDraft: string;
      skillsDraft: GroupSharedSkill[];
      rolesDraft: GroupMemberRole[];
      skillNameDraft: string;
      skillDescDraft: string;
      skillContentDraft: string;
      editingSkillId: string | null;
      editingTemplateId: string | null;
      tplNameDraft: string;
      tplDescDraft: string;
      tplStepsDraft: GroupRelayTemplateStep[];
      autoDraft: GroupAutomationConfig;
      adaptersSnap?: SiteAdaptersSnapshot | null;
      adaptersJsonDraft: string;
      adaptersLoaded?: boolean;
      error?: string;
      saving?: boolean;
    }
  | {
      kind: "brain";
      tab: "model" | "computer" | "mcp" | "gateway";
      nameDraft: string;
      baseUrlDraft: string;
      apiKeyDraft: string;
      modelDraft: string;
      providerPresetDraft: string;
      supportsVisionDraft: boolean;
      fetchedModels: string[];
      fetchingModels?: boolean;
      cuEnabledDraft: boolean;
      cuApprovalModeDraft: ComputerUseApprovalMode;
      cuMaxStepsDraft: number;
      cuBlocklistDraft: string;
      cuAllowRemoteControlDraft: boolean;
      brainStrategy: "priority" | "round_robin";
      modelRevision: number;
      hadCustomModel: boolean;
      localBrainKeysDraft: string[];
      cuPerms?: DesktopPermissionStatus | null;
      localMcpEnabledDraft: boolean;
      geminiEditor: GeminiEditor;
      localMcpPortDraft: number;
      localMcpStatus?: LocalMcpStatus | null;
      mcpNameDraft: string;
      mcpTransportDraft: McpTransportKind;
      mcpCommandDraft: string;
      mcpArgsDraft: string;
      mcpUrlDraft: string;
      mcpTokenDraft: string;
      mcpTestingId?: string | null;
      mcpTestResults: Record<string, McpToolTestResult>;
      gwEnabledDraft: boolean;
      gwPortDraft: number;
      gwAllowLanDraft: boolean;
      gwShowKey?: boolean;
      gwStatus?: LocalGatewayStatus | null;
      gwEditingPoolId?: string | null;
      gwPoolNameDraft: string;
      gwPoolAliasDraft: string;
      gwPoolStrategyDraft: GatewayRoutingStrategy;
      gwPoolKeysDraft: string[];
      gwPoolTestingId?: string | null;
      gwPoolTestResults: Record<string, LocalGatewayPoolTestResult>;
      error?: string;
      saving?: boolean;
    }
  | {
      kind: "external-agents";
      editingId: string | null;
      formKind: ExternalAgentKind;
      nameDraft: string;
      baseUrlDraft: string;
      apiKeyDraft: string;
      modelDraft: string;
      reasoningEffortDraft: string;
      commandDraft: string;
      argsDraft: string;
      workdirDraft: string;
      providerPresetDraft: string;
      supportsVisionDraft: boolean;
      enableComputerUseDraft: boolean;
      fetchedModels: string[];
      cliModels: CliModelInfo[];
      fetchingModels?: boolean;
      error?: string;
      saving?: boolean;
    }
  | {
      kind: "chat-filter-config";
      orderDraft: string[];
      hiddenDraft: string[];
    }
  | { kind: "delete-group"; group: GroupChatRecord }
  | { kind: "notes-mobile"; query: string }
  | {
      kind: "note-editor";
      noteId: string | null;
      titleDraft: string;
      contentDraft: string;
      tagsDraft: string;
      pinnedDraft: boolean;
      sourceLabelDraft: string | null;
      previewMode: boolean;
      error?: string;
      saving?: boolean;
    }
  | {
      kind: "note-picker";
      target: "direct" | "group";
      query: string;
    }
  | {
      kind: "settings";
      tab: SettingsTab;
      searchQuery?: string;
      minimizeToTray: boolean;
      globalShortcut: string;
      autoApprove: boolean;
      isolateSameProxyKeepAlive: boolean;
      maxWarmDesktopViews: number;
      idleReclaimMins: number;
      silentSyncIntervalMins: number;
      enableProtocolTransport: boolean;
      uiZoomPercent: number;
      downloadDirectory: string;
      pickingDownloadDirectory?: boolean;
      replyNotificationEnabled: boolean;
      replySoundEnabled: boolean;
      replySoundPreset: string;
      replySoundVolume: number;
      replySoundCustomName: string | null;
      replySoundCustomDataUrl: string | null;
      clearReplySoundCustom: boolean;
      notifyOnlyWhenBackground: boolean;
      bridgeEnabled: boolean;
      bridgePort: number;
      bridgeMaxSteps: number;
      bridgeRequireApproval: boolean;
      bridgeStatus?: BrowserBridgeStatus | null;
      bridgeSaving?: boolean;
      bridgeMessage?: string | null;
      imStatuses?: ImChannelRuntimeStatus[];
      imEditing?: ImChannelConfig | null;
      imSaving?: boolean;
      imMessage?: string | null;
      imWechatQr?: ImWechatQrStartResult | null;
      imWechatQrStatus?: string | null;
      imWechatQrPolling?: boolean;
      translationEngine: string;
      translationTargetLang: string;
      translationSecondaryLang: string;
      translationMuseUuids: string[];
      error?: string;
      saving?: boolean;
    }
  | {
      kind: "sync";
      settingsDraft?: Extract<ModalMode, { kind: "settings" }>;
      tab: "lan" | "webdav" | "file";
      includeProxy: boolean;
      selectedAccountKeys: string[];
      accountPickerExpanded: boolean;
      relayEnabled: boolean;
      relayUrlDraft: string;
      lanSharePassDraft: string;
      lanShareInfo?: LanSyncShareInfo | null;
      lanShareBusy?: boolean;
      lanPullAddrDraft: string;
      lanPullPassDraft: string;
      lanPullBusy?: boolean;
      lanScanBusy?: boolean;
      cloudProvider: CloudSyncProvider;
      cloudDraftsByProvider?: Partial<
        Record<
          CloudSyncProvider,
          {
            url: string;
            username: string;
            password: string;
            filename: string;
            authHeaderName: string;
            authToken: string;
            gistId: string;
            slotId: string;
          }
        >
      >;
      webdavUrlDraft: string;
      webdavUserDraft: string;
      webdavPassDraft: string;
      webdavFilenameDraft: string;
      cloudAuthHeaderDraft: string;
      cloudAuthTokenDraft: string;
      cloudGistIdDraft: string;
      cloudSlotIdDraft: string;
      webdavSyncPassDraft: string;
      webdavAutoEnabled: boolean;
      webdavAutoPullStartup: boolean;
      cloudAutoPushOnAuth: boolean;
      cloudAutoPullOnResume: boolean;
      webdavAutoIntervalMins: number;
      webdavAutoIncludeProxy: boolean;
      selfHostedAuthMode: "login" | "register";
      selfHostedPassDraft: string;
      selfHostedInviteDraft: string;
      selfHostedRealtimeEnabled: boolean;
      selfHostedAuthBusy?: boolean;
      selfHostedPullEventsBusy?: boolean;
      selfHostedDevicesBusy?: boolean;
      selfHostedDevicesOpen?: boolean;
      selfHostedDevices?: SelfHostedDeviceInfo[] | null;
      selfHostedRevokingId?: string | null;
      selfHostedLogoutBusy?: boolean;
      webdavTestBusy?: boolean;
      webdavPushBusy?: boolean;
      webdavPullBusy?: boolean;
      webdavAutoSaving?: boolean;
      cloudConfigQr?: CloudSyncConfigQrResult | null;
      cloudConfigQrBusy?: boolean;
      cloudConfigImportDraft: string;
      cloudConfigImportBusy?: boolean;
      webdavHint?: string;
      fileExportPassDraft: string;
      fileExportResult?: ExportSyncBundleResponse | null;
      fileExportBusy?: boolean;
      fileImportJsonDraft: string;
      fileImportFileName?: string;
      fileImportPassDraft: string;
      fileImportBusy?: boolean;
      importSummary?: SyncImportSummary | null;
      copyHint?: string;
      error?: string;
    }
  | { kind: "update"; changelog?: boolean }
  | { kind: "cue-auth"; providerId?: ProviderId; uuid: string }
  | {
      kind: "custom-provider";
      nameDraft: string;
      shortNameDraft: string;
      entryUrlDraft: string;
      allowedHostsDraft: string;
      saving?: boolean;
      error?: string;
    }
  | {
      kind: "prompt-templates";
      editingId: string | null;
      shortcutDraft: string;
      titleDraft: string;
      contentDraft: string;
      saving?: boolean;
      error?: string;
    }
  | {
      kind: "dashboard";
      providerFilter: string;
      statusFilter: "all" | "alerts" | "available";
      refreshingAll?: boolean;
    }
  | {
      kind: "media-preview";
      mediaKind: "image" | "video" | "audio" | "document" | "file";
      url: string;
      localPath?: string | null;
      mimeType?: string | null;
      name: string;
      textPreview?: string | null;
      sizeBytes?: number | null;
      loading?: boolean;
      loadedText?: string | null;
      loadedBlobUrl?: string | null;
      pdfPages?: string[] | null;
      pdfPageCount?: number | null;
      error?: string | null;
    }
  | {
      kind: "command-palette";
      query: string;
    };

const mediaObjectUrlCache = new Map<string, string>();
const mediaLoadingPromises = new Map<string, Promise<CachedMediaPayload>>();
const mediaImageDimensions = new Map<string, { width: number; height: number }>();
const pdfPreviewPagesCache = new Map<string, { pageCount: number; pages: string[] }>();
const pdfPreviewLoadingPromises = new Map<string, Promise<{ pageCount: number; pages: string[] }>>();
let pdfWorkerConfigured = false;

function isSafeExternalHttpUrl(raw: string): boolean {
  return /^https?:\/\//i.test(raw.trim());
}

function base64ToUint8Array(dataBase64: string): Uint8Array {
  const binStr = atob(dataBase64);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i += 1) {
    bytes[i] = binStr.charCodeAt(i);
  }
  return bytes;
}

async function renderPdfPagesFromBytes(
  cacheKey: string,
  bytes: Uint8Array
): Promise<{ pageCount: number; pages: string[] }> {
  const cached = pdfPreviewPagesCache.get(cacheKey);
  if (cached) {
    setPdfPreviewCached(cacheKey, cached);
    return cached;
  }
  const inflight = pdfPreviewLoadingPromises.get(cacheKey);
  if (inflight) return inflight;

  const taskPromise = (async () => {
    const [pdfjs, workerMod] = await Promise.all([
      import("pdfjs-dist"),
      import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
    ]);
    if (!pdfWorkerConfigured) {
      pdfjs.GlobalWorkerOptions.workerSrc = workerMod.default;
      pdfWorkerConfigured = true;
    }
    const loadingTask = pdfjs.getDocument({ data: bytes });
    const pages: string[] = [];
    try {
      const pdf = await loadingTask.promise;
      const pageCount = pdf.numPages;
      const limit = Math.min(pageCount, 30);
      for (let pageNum = 1; pageNum <= limit; pageNum += 1) {
        const page = await pdf.getPage(pageNum);
        try {
          const baseVp = page.getViewport({ scale: 1 });
          const scale = Math.min(2.2, Math.max(1.5, 1100 / Math.max(baseVp.width, 1)));
          const viewport = page.getViewport({ scale });
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(viewport.width));
          canvas.height = Math.max(1, Math.round(viewport.height));
          await page.render({ canvas, viewport }).promise;
          const pageUrl = await new Promise<string>((resolve) => {
            canvas.toBlob(
              (blob) => {
                resolve(blob ? URL.createObjectURL(blob) : canvas.toDataURL("image/png"));
              },
              "image/png"
            );
          });
          pages.push(pageUrl);
        } finally {
          page.cleanup();
        }
      }
      const result = { pageCount, pages };
      setPdfPreviewCached(cacheKey, result);
      return result;
    } catch (err) {
      for (const p of pages) {
        if (p.startsWith("blob:")) URL.revokeObjectURL(p);
      }
      throw err;
    } finally {
      await loadingTask.destroy().catch(() => {});
    }
  })().finally(() => {
    pdfPreviewLoadingPromises.delete(cacheKey);
  });

  pdfPreviewLoadingPromises.set(cacheKey, taskPromise);
  return taskPromise;
}

async function extractPdfTextFromBytes(bytes: Uint8Array): Promise<string> {
  try {
    const [pdfjs, workerMod] = await Promise.all([
      import("pdfjs-dist"),
      import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
    ]);
    if (!pdfWorkerConfigured) {
      pdfjs.GlobalWorkerOptions.workerSrc = workerMod.default;
      pdfWorkerConfigured = true;
    }
    const loadingTask = pdfjs.getDocument({ data: bytes });
    try {
      const pdf = await loadingTask.promise;
      const maxPages = Math.min(pdf.numPages, 60);
      const chunks: string[] = [];
      let totalLen = 0;
      for (let pageNum = 1; pageNum <= maxPages; pageNum += 1) {
        const page = await pdf.getPage(pageNum);
        try {
          const tc = await page.getTextContent();
          const line = (tc.items as Array<{ str?: string }>)
            .map((it) => it?.str ?? "")
            .join(" ")
            .replace(/\s+/g, " ")
            .trim();
          if (line) {
            const part = `--- 第 ${pageNum} 页 ---\n${line}`;
            chunks.push(part);
            totalLen += part.length;
            if (totalLen >= 50_000) break;
          }
        } finally {
          page.cleanup();
        }
      }
      if (pdf.numPages > maxPages && chunks.length > 0) {
        chunks.push(`...（PDF 共 ${pdf.numPages} 页，已提取前 ${maxPages} 页）`);
      }
      return chunks.join("\n\n").slice(0, 50_000);
    } finally {
      await loadingTask.destroy().catch(() => {});
    }
  } catch {
    return "";
  }
}

async function extractPdfTextFromBase64(dataBase64: string): Promise<string> {
  if (!dataBase64.trim()) return "";
  return extractPdfTextFromBytes(base64ToUint8Array(dataBase64));
}

async function renderPdfPagesFromBase64(
  cacheKey: string,
  dataBase64: string
): Promise<{ pageCount: number; pages: string[] }> {
  const cached = pdfPreviewPagesCache.get(cacheKey);
  if (cached) return cached;
  return renderPdfPagesFromBytes(cacheKey, base64ToUint8Array(dataBase64));
}

async function renderPdfPagesFromUrl(
  url: string
): Promise<{ pageCount: number; pages: string[] }> {
  const cached = pdfPreviewPagesCache.get(url);
  if (cached) return cached;
  if (url.startsWith("data:")) {
    const commaIdx = url.indexOf(",");
    if (commaIdx > 0 && url.slice(0, commaIdx).includes(";base64")) {
      return renderPdfPagesFromBase64(url, url.slice(commaIdx + 1));
    }
  }
  const resp = await fetch(url);
  const buf = await resp.arrayBuffer();
  return renderPdfPagesFromBytes(url, new Uint8Array(buf));
}

function computeMediaImgDisplaySize(
  naturalWidth: number,
  naturalHeight: number
): { width: number; height: number } {
  if (!naturalWidth || !naturalHeight || naturalWidth <= 0 || naturalHeight <= 0) {
    return { width: 260, height: 180 };
  }
  const scale = Math.min(260 / naturalWidth, 220 / naturalHeight, 1);
  return {
    width: Math.max(1, Math.round(naturalWidth * scale)),
    height: Math.max(1, Math.round(naturalHeight * scale)),
  };
}

function fetchCachedMediaPayload(cacheFile: string): Promise<CachedMediaPayload> {
  const existing = mediaLoadingPromises.get(cacheFile);
  if (existing) return existing;
  const p = invoke<CachedMediaPayload>("load_cached_media", { cacheFile }).finally(() => {
    mediaLoadingPromises.delete(cacheFile);
  });
  mediaLoadingPromises.set(cacheFile, p);
  return p;
}

async function rebuildAttachmentsFromMessageMedia(
  media?: GroupChatMessage["media"]
): Promise<DirectUploadAttachment[]> {
  if (!media || media.length === 0) return [];
  const out: DirectUploadAttachment[] = [];
  for (const m of media) {
    if (m.textPreview?.startsWith("本地大文件路径：")) {
      const absPath = m.textPreview.slice("本地大文件路径：".length).trim();
      if (absPath) {
        out.push({
          name: m.name?.trim() || "attachment",
          mimeType: m.mimeType || "application/octet-stream",
          dataBase64: "",
          size: m.sizeBytes ?? 0,
          localPath: absPath,
        });
        continue;
      }
    }
    if (m.localPath) {
      const payload = await fetchCachedMediaPayload(m.localPath);
      if (payload.dataBase64) {
        out.push({
          name: m.name?.trim() || payload.filename || "attachment",
          mimeType: payload.mimeType || m.mimeType || "application/octet-stream",
          dataBase64: payload.dataBase64,
          size: payload.sizeBytes || m.sizeBytes || Math.floor((payload.dataBase64.length * 3) / 4),
        });
      }
      continue;
    }
    if (m.url.startsWith("data:")) {
      const comma = m.url.indexOf(",");
      if (comma > 5) {
        const meta = m.url.slice(5, comma);
        const mime = meta.split(";")[0]?.trim() || m.mimeType || "application/octet-stream";
        const b64 = m.url.slice(comma + 1).trim();
        if (b64) {
          out.push({
            name: m.name?.trim() || "attachment",
            mimeType: mime,
            dataBase64: b64,
            size: m.sizeBytes ?? Math.floor((b64.length * 3) / 4),
          });
        }
      }
    }
  }
  return out;
}

function setMediaObjectUrlCached(cacheFile: string, blobUrl: string): void {
  if (mediaObjectUrlCache.has(cacheFile)) {
    mediaObjectUrlCache.delete(cacheFile);
  }
  mediaObjectUrlCache.set(cacheFile, blobUrl);
  if (mediaObjectUrlCache.size <= 60) return;

  const activeCacheFiles = new Set<string>();
  document.querySelectorAll<HTMLElement>("[data-cache-file]").forEach((el) => {
    const cf = el.dataset.cacheFile;
    if (cf) activeCacheFiles.add(cf);
  });
  if (modal.kind === "media-preview" && modal.localPath) {
    activeCacheFiles.add(modal.localPath);
  }
  for (const [k, url] of mediaObjectUrlCache) {
    if (mediaObjectUrlCache.size <= 60) break;
    if (k === cacheFile || activeCacheFiles.has(k)) continue;
    mediaObjectUrlCache.delete(k);
    URL.revokeObjectURL(url);
  }
}

function setPdfPreviewCached(
  cacheKey: string,
  value: { pageCount: number; pages: string[] }
): void {
  if (pdfPreviewPagesCache.has(cacheKey)) {
    pdfPreviewPagesCache.delete(cacheKey);
  }
  pdfPreviewPagesCache.set(cacheKey, value);
  if (pdfPreviewPagesCache.size <= 12) return;

  const activeKey =
    modal.kind === "media-preview" ? modal.localPath || modal.url : "";
  for (const [k, entry] of pdfPreviewPagesCache) {
    if (pdfPreviewPagesCache.size <= 12) break;
    if (k === cacheKey || k === activeKey) continue;
    pdfPreviewPagesCache.delete(k);
    for (const pageUrl of entry.pages) {
      if (pageUrl.startsWith("blob:")) {
        URL.revokeObjectURL(pageUrl);
      }
    }
  }
}

const mediaBlobUrlInflight = new Map<string, Promise<string>>();

async function getOrCreateMediaBlobUrl(cacheFile: string): Promise<string> {
  const cached = mediaObjectUrlCache.get(cacheFile);
  if (cached) {
    setMediaObjectUrlCached(cacheFile, cached);
    return cached;
  }
  const existing = mediaBlobUrlInflight.get(cacheFile);
  if (existing) return existing;
  const promise = (async () => {
    const payload = await fetchCachedMediaPayload(cacheFile);
    const binStr = atob(payload.dataBase64);
    const bytes = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i += 1) {
      bytes[i] = binStr.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: payload.mimeType || "application/octet-stream" });
    const blobUrl = URL.createObjectURL(blob);
    setMediaObjectUrlCached(cacheFile, blobUrl);
    return blobUrl;
  })();
  mediaBlobUrlInflight.set(cacheFile, promise);
  try {
    return await promise;
  } finally {
    mediaBlobUrlInflight.delete(cacheFile);
  }
}

function hydrateCachedMediaElements(): void {
  if (!document.querySelector("[data-cache-file]")) return;
  document.querySelectorAll<HTMLElement>("[data-cache-file]").forEach((el) => {
    const cacheFile = el.dataset.cacheFile;
    if (!cacheFile) return;
    if (
      el instanceof HTMLVideoElement &&
      el.dataset.avatarVideo === "1" &&
      el.getAttribute("src")
    ) {
      el.muted = true;
      el.disableRemotePlayback = true;
      if (el.paused) void el.play().catch(() => {});
      return;
    }
    if (
      (el instanceof HTMLImageElement ||
        el instanceof HTMLVideoElement ||
        el instanceof HTMLAudioElement) &&
      !el.getAttribute("src")
    ) {
      const readyUrl = mediaObjectUrlCache.get(cacheFile);
      if (readyUrl) {
        el.src = readyUrl;
        if (el instanceof HTMLVideoElement && el.dataset.avatarVideo === "1") {
          el.muted = true;
          el.disableRemotePlayback = true;
          void el.play().catch(() => {});
        }
        return;
      }
      if (el.dataset.cacheLoading === "1") return;
      el.dataset.cacheLoading = "1";
      void getOrCreateMediaBlobUrl(cacheFile)
        .then((blobUrl) => {
          if (el.isConnected) {
            el.src = blobUrl;
            if (el instanceof HTMLVideoElement && el.dataset.avatarVideo === "1") {
              el.muted = true;
              el.disableRemotePlayback = true;
              void el.play().catch(() => {});
            }
          }
        })
        .catch((err) => {
          console.warn("[media-cache] hydrate failed:", cacheFile, err);
        })
        .finally(() => {
          if (el.isConnected) {
            delete el.dataset.cacheLoading;
          }
        });
    }
  });
}

function formatFileBytes(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function mediaFileExtBadge(item: { name?: string | null; url: string; mimeType?: string | null; kind: string }): string {
  const raw = (item.name || item.url.split("?")[0] || "").trim();
  const dot = raw.lastIndexOf(".");
  if (dot >= 0 && dot < raw.length - 1 && raw.length - dot <= 10) {
    return raw.slice(dot + 1).toUpperCase();
  }
  const mime = (item.mimeType || "").toLowerCase();
  if (mime.includes("pdf")) return "PDF";
  if (mime.includes("json")) return "JSON";
  if (mime.includes("markdown")) return "MD";
  if (mime.includes("csv")) return "CSV";
  if (mime.startsWith("text/")) return "TXT";
  return item.kind === "document" ? "DOC" : "FILE";
}

function isMediaPreviewableDoc(item: {
  textPreview?: string | null;
  mimeType?: string | null;
  name?: string | null;
  url: string;
}): boolean {
  if (item.textPreview) return true;
  const mime = (item.mimeType || "").toLowerCase();
  if (
    mime.startsWith("text/") ||
    mime.includes("pdf") ||
    mime.includes("json") ||
    mime.includes("xml") ||
    mime.includes("yaml") ||
    mime.includes("csv")
  ) {
    return true;
  }
  const probe = `${item.name || ""} ${item.url.split(/[?#]/)[0] || ""}`.toLowerCase();
  return /\.(txt|md|markdown|pdf|csv|tsv|json|xml|ya?ml|log|html?|py|rs|tsx?|jsx?|css|sql|sh|toml|ini|conf)$/.test(
    probe
  );
}

type DirectDraftAttachment = {
  name: string;
  mimeType: string;
  size: number;
  isBinary: boolean;
  textContent?: string;
  dataBase64?: string;
  previewDataUrl?: string;
  localPath?: string;
  videoTime?: string;
  extractedText?: string;
};

async function buildUploadAttachmentsWithPdfText(
  files: DirectDraftAttachment[]
): Promise<DirectUploadAttachment[]> {
  return Promise.all(
    files.map(async (f) => {
      const b64 = f.dataBase64 ?? (f.textContent != null ? utf8ToBase64(f.textContent) : "");
      let extractedText = f.extractedText;
      const isPdf =
        f.mimeType.toLowerCase().includes("pdf") || f.name.toLowerCase().endsWith(".pdf");
      if (isPdf && !extractedText && b64) {
        const txt = await extractPdfTextFromBase64(b64);
        if (txt.trim()) {
          extractedText = txt;
          f.extractedText = txt;
        }
      }
      return {
        name: f.name,
        mimeType: f.mimeType,
        dataBase64: b64,
        size: f.size,
        localPath: f.localPath,
        ...(extractedText ? { extractedText } : {}),
      };
    })
  );
}

function inferImageMimeFromName(name: string): string | null {
  const dot = name.lastIndexOf(".");
  if (dot < 0) return null;
  const ext = name.slice(dot + 1).trim().toLowerCase();
  const map: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    bmp: "image/bmp",
    svg: "image/svg+xml",
    avif: "image/avif",
    ico: "image/x-icon",
    heic: "image/heic",
    heif: "image/heif",
  };
  return map[ext] ?? null;
}

function extractClipboardFiles(cd: DataTransfer | null): File[] {
  if (!cd) return [];
  const raw: File[] = [];
  if (cd.items?.length) {
    for (const item of Array.from(cd.items)) {
      if (item.kind === "file") {
        const f = item.getAsFile();
        if (f) raw.push(f);
      }
    }
  }
  if (raw.length === 0 && cd.files?.length) {
    raw.push(...Array.from(cd.files));
  }
  return raw.map((f, idx) => {
    if (f.name && f.name.trim()) return f;
    const ext = (f.type.split("/")[1] || "png").split(";")[0].trim() || "png";
    return new File([f], `pasted-${Date.now()}-${idx}.${ext}`, {
      type: f.type || "image/png",
    });
  });
}

function readFileAsBase64(file: File): Promise<{ dataUrl: string; base64: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : "";
      const comma = dataUrl.indexOf(",");
      resolve({
        dataUrl,
        base64: comma >= 0 ? dataUrl.slice(comma + 1) : "",
      });
    };
    reader.onerror = () => reject(reader.error ?? new Error("read_failed"));
    reader.readAsDataURL(file);
  });
}

function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function autoResizeComposerTextarea(el: HTMLTextAreaElement | null): void {
  if (!el) return;
  el.style.height = "auto";
  const next = Math.min(Math.max(el.scrollHeight, 36), 132);
  el.style.height = `${next}px`;
}

function renderComposerAttachTray(files: DirectDraftAttachment[], removeAttr: string): string {
  if (!files || files.length === 0) return "";
  const cards = files
    .map((f, idx) => {
      if (f.previewDataUrl) {
        return `
          <div class="composer-attach-img-card">
            <img
              class="composer-attach-img-thumb"
              src="${escapeHtml(f.previewDataUrl)}"
              alt="${escapeHtml(f.name)}"
              title="${escapeHtml(f.name)}"
              data-media-preview-btn="1"
              data-media-kind="image"
              data-media-url="${escapeHtml(f.previewDataUrl)}"
              data-media-mime="${escapeHtml(f.mimeType)}"
              data-media-name="${escapeHtml(f.name)}"
            />
            <button class="composer-attach-del" ${removeAttr}="${idx}" type="button" aria-label="${tHtml("移除附件")}">×</button>
          </div>
        `;
      }
      const extBadge = mediaFileExtBadge({
        name: f.name,
        url: f.name,
        mimeType: f.mimeType,
        kind: f.isBinary ? "file" : "document",
      });
      const sizeText = formatFileBytes(f.size);
      const sizeLabel =
        f.localPath && !f.dataBase64
          ? `${sizeText ? `${sizeText} · ` : ""}${t("路径")}`
          : sizeText;
      return `
        <div class="composer-attach-file-card" title="${escapeHtml(f.localPath || f.name)}">
          <span class="composer-attach-file-ext">${escapeHtml(extBadge)}</span>
          <div class="composer-attach-file-meta">
            <span class="composer-attach-file-name">${escapeHtml(f.name)}</span>
            ${sizeLabel ? `<span class="composer-attach-file-size">${escapeHtml(sizeLabel)}</span>` : ""}
          </div>
          <button class="composer-attach-del" ${removeAttr}="${idx}" type="button" aria-label="${tHtml("移除附件")}">×</button>
        </div>
      `;
    })
    .join("");
  return `<div class="composer-attach-tray">${cards}</div>`;
}

function renderMessageMediaHtml(
  mediaItems: Array<{
    kind: string;
    url: string;
    mimeType?: string | null;
    name?: string | null;
    localPath?: string | null;
    textPreview?: string | null;
    sizeBytes?: number | null;
  }>,
  { imageOnly = false } = {}
): string {
  if (!mediaItems || mediaItems.length === 0) return "";
  const cards = mediaItems
    .map((m) => {
      const displayName = m.name?.trim() || t("附件");
      const safeName = escapeHtml(displayName);
      const safeUrl = escapeHtml(m.url);
      const safeCache = m.localPath ? escapeHtml(m.localPath) : "";
      const safeMime = m.mimeType ? escapeHtml(m.mimeType) : "";
      const safePreview = m.textPreview ? escapeHtml(m.textPreview.slice(0, 1500)) : "";
      const sizeStr = formatFileBytes(m.sizeBytes);
      const readyBlob = m.localPath ? mediaObjectUrlCache.get(m.localPath) ?? "" : "";
      const imgSrc = readyBlob || m.url;
      const dimKey = m.localPath || m.url;
      const cachedDim = dimKey ? mediaImageDimensions.get(dimKey) : undefined;
      const dimAttrs = cachedDim
        ? ` width="${cachedDim.width}" height="${cachedDim.height}" style="width:${cachedDim.width}px;height:${cachedDim.height}px"`
        : "";

      if (m.kind === "image") {
        const imgTag = m.localPath
          ? `<img class="group-media-img" ${imgSrc ? `src="${escapeHtml(imgSrc)}"` : ""} data-cache-file="${safeCache}" data-dim-key="${escapeHtml(dimKey)}"${dimAttrs} alt="${escapeHtml(m.name || t("生成图片"))}" />`
          : `<img class="group-media-img" src="${safeUrl}" data-dim-key="${escapeHtml(dimKey)}"${dimAttrs} alt="${escapeHtml(m.name || t("生成图片"))}" />`;
        return `
          <div class="group-media-thumb-wrap">
            <button
              class="group-media-img-btn"
              type="button"
              data-media-preview-btn="1"
              data-media-kind="image"
              data-media-url="${safeUrl}"
              data-media-cache="${safeCache}"
              data-media-mime="${safeMime}"
              data-media-name="${safeName}"
              title="${escapeHtml(m.name || t("点击查看大图"))}"
            >${imgTag}</button>
            ${
              m.localPath && !imageOnly
                ? `<div class="group-media-doc-ops"><button class="mini-link-btn" data-media-save-cache="${safeCache}" data-media-save-name="${safeName}" type="button">${btnLabel(uiIcons.ICON_SAVE, "保存")}</button></div>`
                : ""
            }
          </div>
        `;
      }

      if (m.kind === "video") {
        const srcAttr = m.localPath
          ? `${readyBlob ? `src="${escapeHtml(readyBlob)}" ` : ""}data-cache-file="${safeCache}"`
          : `src="${safeUrl}"`;
        return `
          <div class="group-media-video-wrap">
            <video class="group-media-video" ${srcAttr} controls preload="metadata"></video>
            <div class="group-media-doc-ops">
              ${m.localPath ? `<button class="mini-btn" data-media-save-cache="${safeCache}" data-media-save-name="${safeName}" type="button">${btnLabel(uiIcons.ICON_UPDATE, "保存到下载")}</button>` : ""}
              ${!m.localPath && isSafeExternalHttpUrl(m.url) ? `<a class="mini-btn" href="${safeUrl}" target="_blank" rel="noopener noreferrer">${tHtml("打开链接")}</a>` : ""}
            </div>
          </div>
        `;
      }

      if (m.kind === "audio") {
        const srcAttr = m.localPath
          ? `${readyBlob ? `src="${escapeHtml(readyBlob)}" ` : ""}data-cache-file="${safeCache}"`
          : `src="${safeUrl}"`;
        return `
          <div class="group-media-audio-wrap">
            <audio class="group-media-audio" ${srcAttr} controls preload="metadata"></audio>
            ${m.localPath ? `<button class="mini-btn" data-media-save-cache="${safeCache}" data-media-save-name="${safeName}" type="button">${btnLabel(uiIcons.ICON_SAVE, "保存")}</button>` : ""}
          </div>
        `;
      }

      const extBadge = mediaFileExtBadge(m);
      const canPreview = isMediaPreviewableDoc(m);
      const snippet = m.textPreview
        ? m.textPreview.trim().slice(0, 140)
        : "";
      const previewUrl = m.localPath && m.url.startsWith("data:") ? "" : safeUrl;
      return `
        <div class="group-media-doc-card">
          <div class="group-media-doc-head">
            <span class="group-media-ext-badge">${escapeHtml(extBadge)}</span>
            <div class="group-media-doc-meta">
              <span class="group-media-doc-name" title="${safeName}">${safeName}</span>
              ${sizeStr ? `<span class="group-media-doc-size">${escapeHtml(sizeStr)}</span>` : ""}
            </div>
          </div>
          ${snippet ? `<div class="group-media-doc-snippet">${escapeHtml(snippet)}</div>` : ""}
          <div class="group-media-doc-ops">
            ${
              canPreview
                ? `<button class="mini-btn primary-text" type="button" data-media-preview-btn="1" data-media-kind="${escapeHtml(m.kind === "document" ? "document" : "file")}" data-media-url="${previewUrl}" data-media-cache="${safeCache}" data-media-mime="${safeMime}" data-media-name="${safeName}" data-media-preview-text="${safePreview}" data-media-size="${m.sizeBytes ?? ""}">${btnLabel(uiIcons.ICON_EYE, "预览")}</button>`
                : ""
            }
            ${
              m.localPath
                ? `<button class="mini-btn" type="button" data-media-save-cache="${safeCache}" data-media-save-name="${safeName}">${btnLabel(uiIcons.ICON_SAVE, "保存")}</button>`
                : ""
            }
            ${
              !m.localPath && isSafeExternalHttpUrl(m.url)
                ? `<a class="mini-btn" href="${safeUrl}" target="_blank" rel="noopener noreferrer">${tHtml("打开")}</a>`
                : ""
            }
          </div>
        </div>
      `;
    })
    .join("");
  return `<div class="group-msg-media">${cards}</div>`;
}

let directTopicsOpen = false;
let switchingTopicKey: string | null = null;
let pendingScrollMessageId: string | null = null;
let dashboardProviderFilter = "all";
let dashboardStatusFilter: "all" | "alerts" | "available" = "all";
let dashboardRefreshingAll = false;

const UNREAD_STORAGE_KEY = "maam_unread_counts_v2";
let unreadCountsMap: Record<string, number> = loadUnreadCountsMap();

function loadUnreadCountsMap(): Record<string, number> {
  try {
    localStorage.removeItem("maam_unread_counts_v1");
    const raw = localStorage.getItem(UNREAD_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const out: Record<string, number> = {};
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === "number" && v > 0) {
            out[k] = Math.floor(v);
          }
        }
        return out;
      }
    }
  } catch {
  }
  return {};
}

function saveUnreadCountsMap(): void {
  try {
    localStorage.setItem(UNREAD_STORAGE_KEY, JSON.stringify(unreadCountsMap));
  } catch {
  }
}

function unreadKeyForGroup(groupId: string): string {
  return `group:${groupId}`;
}

function unreadKeyForAccount(providerId: string, uuid: string): string {
  return `acc:${providerId}:${uuid}`;
}

function getUnreadCount(key: string): number {
  return unreadCountsMap[key] ?? 0;
}

function reconcileUnreadCounts(state: ManagerSnapshot | null): void {
  if (!state) return;
  const enabledProviders = new Set(
    state.providers.filter((p) => p.enabled).map((p) => p.id)
  );
  const validKeys = new Set<string>();
  for (const g of state.groupChats) {
    validKeys.add(unreadKeyForGroup(g.id));
  }
  for (const a of state.accounts) {
    if (!enabledProviders.has(a.providerId)) continue;
    validKeys.add(unreadKeyForAccount(a.providerId, a.uuid));
  }
  for (const ext of getDirectListExternalAgents(state)) {
    const pid = ext.kind === "openai_api" ? "api" : "cli";
    validKeys.add(unreadKeyForAccount(pid, ext.id));
  }
  let changed = false;
  for (const k of Object.keys(unreadCountsMap)) {
    if (!validKeys.has(k)) {
      delete unreadCountsMap[k];
      changed = true;
    }
  }
  if (changed) {
    saveUnreadCountsMap();
  }
}

function totalUnreadCount(): number {
  reconcileUnreadCounts(snapshot);
  let sum = 0;
  for (const v of Object.values(unreadCountsMap)) {
    sum += v;
  }
  return sum;
}

function clearUnreadForTarget(key: string): boolean {
  if (!unreadCountsMap[key]) return false;
  delete unreadCountsMap[key];
  saveUnreadCountsMap();
  return true;
}

function incrementUnreadForTarget(key: string): void {
  unreadCountsMap[key] = (unreadCountsMap[key] ?? 0) + 1;
  saveUnreadCountsMap();
}

function clearUnreadForActiveSelection(state: ManagerSnapshot | null): boolean {
  if (!state) return false;
  if (viewMode === "groups" && state.activeGroupId) {
    return clearUnreadForTarget(unreadKeyForGroup(state.activeGroupId));
  }
  if (viewMode === "provider" && state.activeAccount) {
    return clearUnreadForTarget(
      unreadKeyForAccount(state.activeAccount.providerId, state.activeAccount.uuid)
    );
  }
  return false;
}

function renderUnreadBadgeHtml(count: number, cls = "wx-unread-badge"): string {
  if (count <= 0) return "";
  return `<span class="${cls}">${count > 99 ? "99+" : count}</span>`;
}

let cueStageBusy = false;
let cueTokenDraft = "";
let cueStageError = "";
let cueShowTokenPaste = false;
let cueDirectSending = false;
let dotCallbackDraft = "";
let dotShowManualPaste = false;
type XiaodouQrState = {
  uuid: string;
  token: string;
  qrDataUrl: string;
  status: "loading" | "new" | "scanned" | "confirmed" | "expired" | "refused" | "error";
  message?: string;
};
let xiaodouQrState: XiaodouQrState | null = null;
let xiaodouQrPollTimer: number | null = null;
let xiaodouQrPollingInflight = false;
let xiaodouCookieDraft = "";
let xiaodouLoginTab: "sms" | "qr" | "cookie" = "sms";
let xiaodouSmsHint = "";

function clearXiaodouAuthDrafts(): void {
  stopXiaodouQrPolling();
  xiaodouQrState = null;
  xiaodouCookieDraft = "";
  xiaodouSmsHint = "";
}

function stopXiaodouQrPolling(): void {
  if (xiaodouQrPollTimer !== null) {
    window.clearInterval(xiaodouQrPollTimer);
    xiaodouQrPollTimer = null;
  }
  xiaodouQrPollingInflight = false;
}

async function loadXiaodouQrCode(uuid: string): Promise<void> {
  stopXiaodouQrPolling();
  xiaodouQrState = {
    uuid,
    token: "",
    qrDataUrl: "",
    status: "loading",
  };
  rerenderPreservingScroll();
  try {
    const res = await invoke<{ token: string; qrDataUrl: string; expireTime: number }>(
      "start_xiaodou_qr_login",
      { uuid }
    );
    if (xiaodouQrState?.uuid !== uuid) return;
    xiaodouQrState = {
      uuid,
      token: res.token,
      qrDataUrl: res.qrDataUrl,
      status: "new",
    };
    rerenderPreservingScroll();
  } catch (err) {
    if (xiaodouQrState?.uuid !== uuid) return;
    xiaodouQrState = {
      uuid,
      token: "",
      qrDataUrl: "",
      status: "error",
      message: String(err),
    };
    rerenderPreservingScroll();
  }
}

function ensureXiaodouQrLifecycle(
  target:
    | {
        providerId: ProviderId;
        uuid: string;
        account?: AccountRecord;
      }
    | null
): void {
  const needsQr = Boolean(
    target &&
      target.providerId === "xiaodou" &&
      target.account &&
      target.account.authState !== "authenticated" &&
      xiaodouLoginTab === "qr"
  );
  if (!needsQr || !target) {
    stopXiaodouQrPolling();
    return;
  }
  const uuid = target.uuid;
  if (!xiaodouQrState || xiaodouQrState.uuid !== uuid) {
    void loadXiaodouQrCode(uuid);
    return;
  }
  if (xiaodouQrState.status !== "new" && xiaodouQrState.status !== "scanned") {
    stopXiaodouQrPolling();
    return;
  }
  if (xiaodouQrPollTimer !== null) {
    return;
  }
  xiaodouQrPollTimer = window.setInterval(async () => {
    if (
      xiaodouQrPollingInflight ||
      !xiaodouQrState ||
      xiaodouQrState.uuid !== uuid ||
      !xiaodouQrState.token ||
      (xiaodouQrState.status !== "new" && xiaodouQrState.status !== "scanned")
    ) {
      return;
    }
    xiaodouQrPollingInflight = true;
    const tok = xiaodouQrState.token;
    try {
      const res = await invoke<{
        status: "new" | "scanned" | "confirmed" | "expired" | "refused" | "error";
        message?: string | null;
        snapshot?: ManagerSnapshot | null;
      }>("poll_xiaodou_qr_login", { uuid, token: tok });
      if (!xiaodouQrState || xiaodouQrState.uuid !== uuid || xiaodouQrState.token !== tok) {
        return;
      }
      if (res.status === "confirmed") {
        clearXiaodouAuthDrafts();
        cueStageError = "";
        if (res.snapshot) {
          snapshot = res.snapshot;
        }
        rerenderPreservingScroll();
        return;
      }
      const changed =
        xiaodouQrState.status !== res.status ||
        (xiaodouQrState.message ?? "") !== (res.message ?? "");
      xiaodouQrState.status = res.status;
      if (res.message !== undefined) {
        xiaodouQrState.message = res.message ?? undefined;
      }
      if (res.status === "expired" || res.status === "refused" || res.status === "error") {
        stopXiaodouQrPolling();
      }
      if (changed) {
        rerenderPreservingScroll();
      }
    } catch (err) {
      stopXiaodouQrPolling();
      if (xiaodouQrState && xiaodouQrState.uuid === uuid) {
        xiaodouQrState.status = "error";
        xiaodouQrState.message = String(err);
        rerenderPreservingScroll();
      }
    } finally {
      xiaodouQrPollingInflight = false;
    }
  }, 2000);
}
let harkStageBusy = false;
let harkStageError = "";
let directSearchRevision = 0;
let directSearchOpen = false;
let directSearchQuery = "";
let groupSearchOpen = false;
let groupSearchQuery = "";
const cueDirectDrafts: Record<string, string> = {};
const directAttachedFiles: Record<string, DirectDraftAttachment[]> = {};
const loadingDirectAttachments = new Set<string>();

type ProviderLogoSpec = { src: string; fullBleed: boolean; monoDark?: boolean };

const PROVIDER_LOGOS: Record<string, ProviderLogoSpec> = {
  muse: { src: "/logos/muse.png", fullBleed: true },
  hark: { src: "/logos/hark.svg", fullBleed: false, monoDark: true },
  cue: { src: "/logos/cue.png", fullBleed: true },
  xiaodou: { src: "/logos/xiaodou.png", fullBleed: true },
  dot: { src: "/logos/dot.png", fullBleed: false },
  gemini: { src: "/logos/gemini.svg", fullBleed: false },
};

const UNSUPPORTED_BUILTIN_PROVIDER_IDS = new Set(["grok", "instinct"]);

function isUnsupportedProvider(provider?: ProviderInfo | null): boolean {
  if (!provider) return false;
  return !provider.enabled || (!provider.isCustom && UNSUPPORTED_BUILTIN_PROVIDER_IDS.has(provider.id));
}

function isUnsupportedProviderId(
  providerId?: string | null,
  state?: ManagerSnapshot | null
): boolean {
  if (!providerId) return false;
  const prov = state?.providers.find((p) => p.id === providerId);
  if (prov) return isUnsupportedProvider(prov);
  return UNSUPPORTED_BUILTIN_PROVIDER_IDS.has(providerId);
}

const BUILTIN_BRAIN_AGENT_ID = "00000000-0000-4000-8000-000000000b01";
const MOBILE_BRAIN_AGENT_ID = "00000000-0000-4000-8000-000000000b02";

const BRAIN_MODEL_PRESETS: Array<{
  presetId: string;
  label: string;
  name: string;
  baseUrl: string;
  model: string;
  supportsVision: boolean;
}> = [
  {
    presetId: "magpie",
    label: "Magpie 本地",
    name: "内置大脑",
    baseUrl: "http://127.0.0.1:3425/v1",
    model: "claude-sonnet-4",
    supportsVision: true,
  },
  {
    presetId: "openai",
    label: "OpenAI",
    name: "内置大脑",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o",
    supportsVision: true,
  },
  {
    presetId: "openrouter",
    label: "OpenRouter",
    name: "内置大脑",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "anthropic/claude-sonnet-4",
    supportsVision: true,
  },
  {
    presetId: "gemini",
    label: "Gemini 兼容",
    name: "内置大脑",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "gemini-2.5-pro",
    supportsVision: true,
  },
  {
    presetId: "deepseek",
    label: "DeepSeek",
    name: "内置大脑",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    supportsVision: false,
  },
  {
    presetId: "ollama",
    label: "Ollama 本地",
    name: "内置大脑",
    baseUrl: "http://127.0.0.1:11434/v1",
    model: "qwen2.5vl:7b",
    supportsVision: true,
  },
];

const EXTERNAL_AGENT_PRESETS: Array<{
  presetId: string;
  label: string;
  kind: ExternalAgentKind;
  name: string;
  baseUrl: string;
  model: string;
  command: string;
  args: string;
  supportsVision: boolean;
}> = [
  {
    presetId: "openai",
    label: "OpenAI",
    kind: "openai_api",
    name: "GPT-4o",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o",
    command: "",
    args: "",
    supportsVision: true,
  },
  {
    presetId: "deepseek",
    label: "DeepSeek",
    kind: "openai_api",
    name: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    command: "",
    args: "",
    supportsVision: false,
  },
  {
    presetId: "openrouter",
    label: "OpenRouter",
    kind: "openai_api",
    name: "OpenRouter-Claude",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "anthropic/claude-sonnet-4",
    command: "",
    args: "",
    supportsVision: true,
  },
  {
    presetId: "gemini",
    label: "Gemini 兼容",
    kind: "openai_api",
    name: "Gemini-2.5-Pro",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "gemini-2.5-pro",
    command: "",
    args: "",
    supportsVision: true,
  },
  {
    presetId: "ollama",
    label: "Ollama 本地",
    kind: "openai_api",
    name: "Ollama-Qwen",
    baseUrl: "http://127.0.0.1:11434/v1",
    model: "qwen2.5vl:7b",
    command: "",
    args: "",
    supportsVision: true,
  },
  {
    presetId: "claude_cli",
    label: "Claude CLI",
    kind: "local_cli",
    name: "Claude-Code",
    baseUrl: "",
    model: "",
    command: "claude",
    args: "-p",
    supportsVision: false,
  },
  {
    presetId: "codex_cli",
    label: "Codex CLI",
    kind: "local_cli",
    name: "Codex-CLI",
    baseUrl: "",
    model: "",
    command: "codex",
    args: "exec {prompt}",
    supportsVision: false,
  },
];

declare const __UI_ICONS__: typeof import("../scripts/ui-icons").uiIcons;

const uiIcons = __UI_ICONS__;
const {
  ICON_PROXY_STATUS, ICON_REFRESH, ICON_EDIT, ICON_TRASH, ICON_USER_PLUS, ICON_UPDATE,
  ICON_SETTINGS, ICON_THEME_DARK, ICON_THEME_LIGHT, ICON_THEME_SYSTEM, ICON_BOLT, ICON_SORT,
  ICON_GROUP, ICON_SEND, ICON_THUMBTACK,  ICON_SYNC, ICON_QR_SCAN, ICON_COPY,
  ICON_SEARCH, ICON_EXPORT, ICON_CONTACTS, ICON_ME, ICON_PLUS, ICON_GRIP_SIX,
  ICON_CHAT_BUBBLE, ICON_PANEL_LEFT_CLOSE, ICON_PANEL_RIGHT_OPEN,
  ICON_PANEL_RIGHT_CLOSE, ICON_CHEVRON_DOWN, ICON_CHEVRON_RIGHT,
  ICON_DASHBOARD, ICON_TEMPLATE, ICON_HISTORY, ICON_NOTEBOOK_SM
} = uiIcons;

/** Icon + translated label for text buttons; a leading "+ " is dropped because the icon says it. */
function btnLabel(icon: string, text: string): string {
  return `${icon}<span class="btn-text">${tHtml(text).replace(/^\+\s*/, "")}</span>`;
}

/** Spinner shown while a save/submit is running. */
const ICON_SPIN = `<span class="btn-spin" aria-hidden="true">${uiIcons.ICON_SPINNER}</span>`;

/** Async button label: spinning icon while busy, semantic icon when idle. */
function busyBtnLabel(busy: boolean | undefined, busyText: string, icon: string, idleText: string): string {
  return busy ? `${ICON_SPIN}<span class="btn-text">${tHtml(busyText)}</span>` : btnLabel(icon, idleText);
}

function renderChatPin(id: string, name: string, pinned: boolean): string {
  const label = escapeHtml(t(pinned ? "取消置顶" : "置顶会话") + " · " + name);
  return `<button type="button" class="wx-pin-btn ${pinned ? "pinned" : ""}" data-desktop-pin-id="${escapeHtml(id)}"
    title="${label}" aria-label="${label}" aria-pressed="${pinned}">${ICON_THUMBTACK}<span>${pinned ? tHtml("已置顶") : tHtml("置顶")}</span></button>`;
}

const CUSTOM_SITE_PRESETS: Array<{ name: string; shortName: string; entryUrl: string; allowedHosts: string }> = [
  { name: "ChatGPT", shortName: "GPT", entryUrl: "https://chatgpt.com/", allowedHosts: "auth.openai.com, openai.com" },
  { name: "Claude", shortName: "Claude", entryUrl: "https://claude.ai/", allowedHosts: "accounts.google.com" },
  { name: "DeepSeek", shortName: "DS", entryUrl: "https://chat.deepseek.com/", allowedHosts: "" },
  { name: "Kimi", shortName: "Kimi", entryUrl: "https://kimi.moonshot.cn/", allowedHosts: "kimi.com" },
  { name: "Grok", shortName: "Grok", entryUrl: "https://grok.com/", allowedHosts: "x.ai, accounts.x.ai" },
];

function customProviderBadgeColor(providerId: string): string {
  const palette = ["#2563eb", "#7c3aed", "#059669", "#d97706", "#db2777", "#0891b2"];
  let hash = 0;
  for (let i = 0; i < providerId.length; i += 1) {
    hash = (hash * 31 + providerId.charCodeAt(i)) >>> 0;
  }
  return palette[hash % palette.length];
}

function findBestAvailableAccount(
  state: ManagerSnapshot,
  providerId: string,
  excludeUuid?: string
): AccountRecord | null {
  const candidates = state.accounts.filter((a) => {
    if (a.providerId !== providerId) return false;
    if (excludeUuid && a.uuid === excludeUuid) return false;
    if (a.authState !== "authenticated") return false;
    if (findAccountPageError(state, a)) return false;
    const presence = resolveAccountPresence(state, a);
    if (presence.state === "limited" || presence.state === "offline") return false;
    return true;
  });
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const ra = typeof a.quotaPercent === "number" ? Math.max(0, 100 - a.quotaPercent) : 50;
    const rb = typeof b.quotaPercent === "number" ? Math.max(0, 100 - b.quotaPercent) : 50;
    return rb - ra;
  });
  return candidates[0];
}

function searchAllMessages(state: ManagerSnapshot, query: string, filter: string): GlobalSearchHit[] {
  return searchRecentMessages(state, query, { me: t("我"), group: t("群聊") }, 24, filter);
}

function collectDashboardAlertItems(state: ManagerSnapshot): Array<{
  acc: AccountRecord;
  providerName: string;
  issueType: "logged_out" | "limited" | "cookie_expired" | "cookie_expiring" | "error";
  issueText: string;
  replacement: AccountRecord | null;
}> {
  const enabledProviders = new Map(
    state.providers.filter((p) => p.enabled).map((p) => [p.id, p])
  );
  const items: Array<{
    acc: AccountRecord;
    providerName: string;
    issueType: "logged_out" | "limited" | "cookie_expired" | "cookie_expiring" | "error";
    issueText: string;
    replacement: AccountRecord | null;
  }> = [];

  for (const acc of state.accounts) {
    const prov = enabledProviders.get(acc.providerId);
    if (!prov) continue;
    const pageError = findAccountPageError(state, acc);
    const presence = resolveAccountPresence(state, acc);
    const cookieInfo = formatCookieExpiry(acc);

    if (prov.isCustom) {
      if (pageError) {
        items.push({
          acc,
          providerName: localizeProviderShortName(prov),
          issueType: "error",
          issueText: tBackend(pageError),
          replacement: findBestAvailableAccount(state, acc.providerId, acc.uuid),
        });
      }
      continue;
    }

    if (acc.authState === "logged_out") {
      items.push({
        acc,
        providerName: localizeProviderShortName(prov),
        issueType: "logged_out",
        issueText: t("登录已失效"),
        replacement: findBestAvailableAccount(state, acc.providerId, acc.uuid),
      });
    } else if (pageError) {
      items.push({
        acc,
        providerName: localizeProviderShortName(prov),
        issueType: "error",
        issueText: tBackend(pageError),
        replacement: findBestAvailableAccount(state, acc.providerId, acc.uuid),
      });
    } else if (presence.state === "limited") {
      items.push({
        acc,
        providerName: localizeProviderShortName(prov),
        issueType: "limited",
        issueText: t("额度耗尽{0}", presence.resetText ? ` (${presence.resetText})` : ""),
        replacement: findBestAvailableAccount(state, acc.providerId, acc.uuid),
      });
    } else if (cookieInfo && (cookieInfo.tone === "expired" || cookieInfo.tone === "critical")) {
      items.push({
        acc,
        providerName: localizeProviderShortName(prov),
        issueType: cookieInfo.tone === "expired" ? "cookie_expired" : "cookie_expiring",
        issueText: cookieInfo.shortText,
        replacement: findBestAvailableAccount(state, acc.providerId, acc.uuid),
      });
    }
  }
  return items;
}

const THEME_STORAGE_KEY = "maam_theme_mode";
const systemDarkQuery = window.matchMedia("(prefers-color-scheme: dark)");
let themeMode: ThemeMode = loadSavedThemeMode();
let nativeLanguageUpdate = Promise.resolve();

function syncNativeLanguage(): Promise<void> {
  const language = getLanguage();
  nativeLanguageUpdate = nativeLanguageUpdate
    .then(() => invoke<void>("set_app_language", { language }))
    .catch(() => {});
  return nativeLanguageUpdate;
}

function loadSavedThemeMode(): ThemeMode {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === "light" || raw === "dark" || raw === "system") {
      return raw;
    }
  } catch {
    // ignore storage errors
  }
  return "light";
}

function effectiveTheme(): "light" | "dark" {
  if (themeMode === "system") {
    return systemDarkQuery.matches ? "dark" : "light";
  }
  return themeMode;
}

function applyTheme(): void {
  const effective = effectiveTheme();
  document.documentElement.dataset.theme = effective;
  void invoke("set_app_theme", {
    mode: themeMode,
    effectiveDark: effective === "dark",
  }).catch(() => {});
}

function themeLabel(mode: ThemeMode): string {
  if (mode === "dark") return t("深色");
  if (mode === "light") return t("浅色");
  return t("跟随");
}

function themeIcon(mode: ThemeMode): string {
  if (mode === "dark") return ICON_THEME_DARK;
  if (mode === "light") return ICON_THEME_LIGHT;
  return ICON_THEME_SYSTEM;
}

function cycleThemeMode(): void {
  setThemeMode(themeMode === "system" ? "light" : themeMode === "light" ? "dark" : "system");
}

function setThemeMode(mode: ThemeMode): void {
  if (themeMode === mode) return;
  themeMode = mode;
  try {
    localStorage.setItem(THEME_STORAGE_KEY, themeMode);
  } catch {
    // ignore storage errors
  }
  applyTheme();
  rerenderPreservingScroll();
}

applyTheme();

const APPEARANCE_STORAGE_KEY = "maam_appearance_v1";
const ACCENT_PRESETS: Array<{ label: string; color: string }> = [
  { label: "紫罗兰", color: "#6d28d9" },
  { label: "科技蓝", color: "#2563eb" },
  { label: "青碧", color: "#0891b2" },
  { label: "翠绿", color: "#10b981" },
  { label: "暖橙", color: "#f97316" },
  { label: "霓虹粉", color: "#ec4899" },
  { label: "极简灰", color: "#64748b" },
];

const DEFAULT_APPEARANCE: AppearanceConfig = {
  accent: "auto",
  density: "comfortable",
  glassBlurPx: 28,
  reduceMotion: true,
  performanceMode: false,
};

function loadAppearanceConfig(): AppearanceConfig {
  try {
    const raw = localStorage.getItem(APPEARANCE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_APPEARANCE };
    const parsed = JSON.parse(raw) as Partial<AppearanceConfig>;
    const accent =
      typeof parsed.accent === "string" && /^#[0-9a-fA-F]{6}$/.test(parsed.accent.trim())
        ? parsed.accent.trim()
        : DEFAULT_APPEARANCE.accent;
    const density: AppearanceDensity = parsed.density === "compact" ? "compact" : "comfortable";
    const glassBlurPx = Number.isFinite(Number(parsed.glassBlurPx))
      ? Math.max(0, Math.min(60, Math.round(Number(parsed.glassBlurPx))))
      : DEFAULT_APPEARANCE.glassBlurPx;
    return {
      accent,
      density,
      glassBlurPx,
      reduceMotion: parsed.reduceMotion !== false,
      performanceMode: Boolean(parsed.performanceMode),
    };
  } catch {
    return { ...DEFAULT_APPEARANCE };
  }
}

let appearanceConfig: AppearanceConfig = loadAppearanceConfig();

function darkenHex(hex: string, ratio = 0.14): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return hex;
  const r = Math.max(0, Math.round(parseInt(clean.slice(0, 2), 16) * (1 - ratio)));
  const g = Math.max(0, Math.round(parseInt(clean.slice(2, 4), 16) * (1 - ratio)));
  const b = Math.max(0, Math.round(parseInt(clean.slice(4, 6), 16) * (1 - ratio)));
  return `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return `rgba(37, 99, 235, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function applyAppearance(): void {
  const rootEl = document.documentElement;
  const { accent } = appearanceConfig;
  if (accent === "auto") {
    for (const key of ["--primary", "--primary-hover", "--primary-soft", "--accent", "--accent-text"]) {
      rootEl.style.removeProperty(key);
    }
  } else {
    const [r, g, b] = [1, 3, 5].map(offset => {
      const channel = parseInt(accent.slice(offset, offset + 2), 16) / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    rootEl.style.setProperty("--accent-text", luminance > 0.179 ? "#000" : "#fff");
    rootEl.style.setProperty("--primary", accent);
    rootEl.style.setProperty("--primary-hover", darkenHex(accent, 0.14));
    rootEl.style.setProperty("--primary-soft", hexToRgba(accent, 0.14));
    rootEl.style.setProperty("--accent", accent);
  }
  rootEl.style.setProperty("--glass-blur", `${appearanceConfig.glassBlurPx}px`);
  rootEl.dataset.customAccent = String(appearanceConfig.accent !== DEFAULT_APPEARANCE.accent);
  rootEl.dataset.density = appearanceConfig.density;
  rootEl.dataset.reduceMotion = appearanceConfig.reduceMotion ? "true" : "false";
  rootEl.dataset.perfMode = appearanceConfig.performanceMode ? "true" : "false";
}

function updateAppearanceConfig(patch: Partial<AppearanceConfig>, rerender = true): void {
  appearanceConfig = {
    ...appearanceConfig,
    ...patch,
    glassBlurPx: Math.max(
      0,
      Math.min(60, Math.round(Number(patch.glassBlurPx ?? appearanceConfig.glassBlurPx)))
    ),
  };
  try {
    localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(appearanceConfig));
  } catch {
    // ignore storage errors
  }
  applyAppearance();
  if (rerender && snapshot) {
    rerenderPreservingScroll();
  }
}

applyAppearance();

let chatFontSize = loadChatFontSize(typeof localStorage !== "undefined" ? localStorage : undefined);

function applyChatFontSize(): void {
  document.documentElement.style.setProperty("--chat-font-size", `${chatFontSize}px`);
}

function setChatFontSize(next: number): void {
  chatFontSize = saveChatFontSize(typeof localStorage !== "undefined" ? localStorage : undefined, next);
  applyChatFontSize();
  document.querySelectorAll<HTMLElement>(".chat-font-wrap").forEach((wrap) => {
    const valEl = wrap.querySelector<HTMLElement>("[data-chat-font-value]");
    if (valEl) valEl.textContent = `${chatFontSize}px`;
    const resetBtn = wrap.querySelector<HTMLButtonElement>("[data-chat-font-reset]");
    if (resetBtn) resetBtn.disabled = chatFontSize === DEFAULT_CHAT_FONT_SIZE;
    const decBtn = wrap.querySelector<HTMLButtonElement>('[data-chat-font-step="-1"]');
    if (decBtn) decBtn.disabled = chatFontSize <= MIN_CHAT_FONT_SIZE;
    const incBtn = wrap.querySelector<HTMLButtonElement>('[data-chat-font-step="1"]');
    if (incBtn) incBtn.disabled = chatFontSize >= MAX_CHAT_FONT_SIZE;
    wrap.querySelectorAll<HTMLButtonElement>("[data-chat-font-size]").forEach((btn) => {
      const active = Number(btn.dataset.chatFontSize) === chatFontSize;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
  });
}

function closeAllChatFontPopovers(): boolean {
  let closed = false;
  document.querySelectorAll<HTMLElement>(".chat-font-popover:not([hidden])").forEach((pop) => {
    pop.hidden = true;
    closed = true;
    const btn = pop.closest(".chat-font-wrap")?.querySelector<HTMLButtonElement>("[data-chat-font-toggle]");
    if (btn) {
      btn.setAttribute("aria-expanded", "false");
      btn.classList.remove("active", "primary");
    }
  });
  return closed;
}

function renderChatFontSizeControlHtml(buttonClass: string): string {
  const presetsHtml = CHAT_FONT_SIZE_PRESETS.map(
    ({ label, size }) =>
      `<button type="button" class="chat-font-preset-btn${chatFontSize === size ? " active" : ""}" data-chat-font-size="${size}" aria-pressed="${chatFontSize === size}">${tHtml(label)}</button>`
  ).join("");
  return `
    <div class="chat-font-wrap">
      <button type="button" class="${buttonClass} chat-font-size-btn" data-chat-font-toggle="1" title="${tHtml("对话文字大小")}" aria-label="${tHtml("对话文字大小")}" aria-expanded="false">Aa</button>
      <div class="chat-font-popover" role="dialog" aria-label="${tHtml("对话文字大小")}" hidden>
        <div class="chat-font-head">
          <span class="chat-font-title">${tHtml("对话文字大小")}</span>
          <span class="chat-font-value" data-chat-font-value="1">${chatFontSize}px</span>
          <button type="button" class="chat-font-reset" data-chat-font-reset="1" ${chatFontSize === DEFAULT_CHAT_FONT_SIZE ? "disabled" : ""}>${tHtml("恢复默认")}</button>
        </div>
        <div class="chat-font-presets">${presetsHtml}</div>
        <div class="chat-font-stepper">
          <button type="button" class="chat-font-step-btn" data-chat-font-step="-1" title="${tHtml("缩小字号")}" aria-label="${tHtml("缩小字号")}" ${chatFontSize <= MIN_CHAT_FONT_SIZE ? "disabled" : ""}>A-</button>
          <span class="chat-font-step-hint">${MIN_CHAT_FONT_SIZE}–${MAX_CHAT_FONT_SIZE}px</span>
          <button type="button" class="chat-font-step-btn" data-chat-font-step="1" title="${tHtml("放大字号")}" aria-label="${tHtml("放大字号")}" ${chatFontSize >= MAX_CHAT_FONT_SIZE ? "disabled" : ""}>A+</button>
        </div>
      </div>
    </div>
  `;
}

applyChatFontSize();

document.addEventListener("click", (event) => {
  const target = event.target as HTMLElement | null;
  if (!target) return;
  const toggleBtn = target.closest<HTMLButtonElement>("[data-chat-font-toggle]");
  if (toggleBtn) {
    event.stopPropagation();
    const wrap = toggleBtn.closest<HTMLElement>(".chat-font-wrap");
    const popover = wrap?.querySelector<HTMLElement>(".chat-font-popover");
    if (!popover) return;
    const willOpen = popover.hidden;
    closeAllChatFontPopovers();
    if (willOpen) {
      popover.hidden = false;
      toggleBtn.setAttribute("aria-expanded", "true");
      toggleBtn.classList.add(toggleBtn.classList.contains("btn") ? "primary" : "active");
    }
    return;
  }
  const presetBtn = target.closest<HTMLButtonElement>("[data-chat-font-size]");
  if (presetBtn) {
    event.stopPropagation();
    setChatFontSize(Number(presetBtn.dataset.chatFontSize));
    return;
  }
  const stepBtn = target.closest<HTMLButtonElement>("[data-chat-font-step]");
  if (stepBtn) {
    event.stopPropagation();
    setChatFontSize(stepChatFontSize(chatFontSize, Number(stepBtn.dataset.chatFontStep)));
    return;
  }
  const resetBtn = target.closest<HTMLButtonElement>("[data-chat-font-reset]");
  if (resetBtn) {
    event.stopPropagation();
    setChatFontSize(DEFAULT_CHAT_FONT_SIZE);
    return;
  }
  if (!target.closest(".chat-font-wrap")) {
    closeAllChatFontPopovers();
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && closeAllChatFontPopovers()) {
    event.stopPropagation();
  }
});

systemDarkQuery.addEventListener("change", () => {
  if (themeMode === "system") {
    applyTheme();
    if (snapshot) {
      rerenderPreservingScroll();
    }
  }
});

let snapshotEventSeq = 0;

let snapshot: ManagerSnapshot | null = null;
let hoverPrewarmTimer: number | null = null;
const cliModelsCache = new Map<string, CliModelInfo[]>();
const cliModelsInFlight = new Set<string>();
const cliModelsFailedAt = new Map<string, number>();

function cliModelsCacheKey(command: string, workdir?: string | null): string {
  return `${command.trim().toLowerCase()}::${(workdir ?? "").trim()}`;
}

function requestCliModelsInBackground(command: string, workdir?: string | null, refresh = false): void {
  const cleanCmd = command.trim();
  if (!cleanCmd) return;
  const key = cliModelsCacheKey(cleanCmd, workdir);
  if (!refresh && (cliModelsCache.has(key) || cliModelsInFlight.has(key))) return;
  const failedAt = cliModelsFailedAt.get(key) ?? 0;
  if (!refresh && failedAt > 0 && Date.now() - failedAt < 4000) return;
  cliModelsInFlight.add(key);
  void invoke<CliModelInfo[]>("list_local_cli_models", {
    command: cleanCmd,
    workdir: workdir?.trim() || null,
    refresh,
  })
    .then((list) => {
      cliModelsInFlight.delete(key);
      cliModelsFailedAt.delete(key);
      cliModelsCache.set(key, list);
      if (snapshot) {
        rerenderPreservingScroll();
      }
    })
    .catch((err) => {
      cliModelsInFlight.delete(key);
      console.warn("[cli-models] list_local_cli_models failed:", err);
      cliModelsFailedAt.set(key, Date.now());
      if (snapshot) {
        rerenderPreservingScroll();
      }
    });
}

function clearHoverPrewarmTimer(): void {
  if (hoverPrewarmTimer !== null) {
    window.clearTimeout(hoverPrewarmTimer);
    hoverPrewarmTimer = null;
  }
}

let modal: ModalMode = { kind: "none" };
let modalReturnStack: ModalMode[] = [];
let optimisticSwitching: AccountKey | null = null;
let busy = false;
let viewMode: "provider" | "groups" = "provider";
let mobileGroupListOpen = false;
type MobileTab = "messages" | "contacts" | "me";
let mobileTab: MobileTab = "messages";
let mobileQuickMenuOpen = false;
let mobileContactQuery = "";
let mobileMessagesQuery = "";
let mobileGroupToolsOpen = false;
const MOBILE_COLLAPSED_GROUPS_KEY = "maam.mobile.collapsedGroups";
const DESKTOP_COLLAPSED_GROUPS_KEY = "maam.desktop.collapsedGroups";
const DESKTOP_PINNED_IDS_KEY = "maam.desktop.pinnedIds";
const DESKTOP_CHAT_SORT_MODE_KEY = "maam.desktop.chatSortMode";
const DESKTOP_CHAT_ORDER_KEY = "maam.desktop.chatOrder";
const DESKTOP_SIDEBAR_LAYOUT_KEY = "maam_desktop_sidebar_layout_v1";
const DESKTOP_SPLIT_SOCIAL_KEY = "maam_desktop_split_social_v1";
const DESKTOP_SPLIT_VIEW_MODE_KEY = "maam_desktop_split_view_mode_v1";
const DESKTOP_SPLIT_WIDTH_KEY = "maam_desktop_split_width_v1";
const DESKTOP_SPLIT_SOCIAL_LIST_KEY = "maam_desktop_split_social_list_v1";
const SYNC_INCLUDE_PROXY_KEY = "maam_sync_include_proxy";
const DESKTOP_RAIL_DEFAULT_W = 60;
const DESKTOP_RAIL_MIN_W = 52;
const DESKTOP_RAIL_MAX_W = 124;
const DESKTOP_RAIL_COLLAPSE_THRESHOLD = 36;
const DESKTOP_LIST_DEFAULT_W = 268;
const DESKTOP_LIST_MIN_W = 180;
const DESKTOP_LIST_MAX_W = 400;
const DESKTOP_LIST_COLLAPSE_THRESHOLD = 130;

const REPLY_SOUND_PRESETS = [
  { id: "crystal", label: "清脆琉璃", src: "/sounds/crystal.mp3" },
  { id: "pop", label: "轻快气泡", src: "/sounds/pop.mp3" },
  { id: "marimba", label: "温暖木琴", src: "/sounds/marimba.mp3" },
  { id: "piano", label: "柔和钢琴", src: "/sounds/piano.mp3" },
] as const;

function resolveReplySoundPreset(id?: string | null) {
  const normalized = (id || "").trim().toLowerCase();
  return REPLY_SOUND_PRESETS.find((item) => item.id === normalized) ?? REPLY_SOUND_PRESETS[0];
}

let sharedNotifyAudioCtx: AudioContext | null = null;
let sharedNotifyAudioEl: HTMLAudioElement | null = null;
let sharedNotifyAudioStopTimer: number | null = null;
let lastReplySoundAt = 0;

function ensureNotifyAudioContext(): AudioContext | null {
  try {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    if (!sharedNotifyAudioCtx || sharedNotifyAudioCtx.state === "closed") {
      sharedNotifyAudioCtx = new Ctor();
    }
    if (sharedNotifyAudioCtx.state === "suspended") {
      void sharedNotifyAudioCtx.resume().catch(() => {});
    }
    return sharedNotifyAudioCtx;
  } catch {
    return null;
  }
}

async function playBuiltInChime(vol: number): Promise<void> {
  const ctx = ensureNotifyAudioContext();
  if (!ctx || vol <= 0) return;
  if (ctx.state === "suspended") {
    try {
      await ctx.resume();
    } catch {
    }
  }
  const t0 = ctx.currentTime;
  const master = ctx.createGain();
  master.gain.setValueAtTime(1, t0);
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.setValueAtTime(-12, t0);
  compressor.knee.setValueAtTime(12, t0);
  compressor.ratio.setValueAtTime(6, t0);
  master.connect(compressor);
  compressor.connect(ctx.destination);

  const playNote = (
    freq: number,
    startOffset: number,
    duration: number,
    mainPeak: number,
    harmonicPeak: number
  ) => {
    const osc = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const g1 = ctx.createGain();
    const g2 = ctx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(freq, t0 + startOffset);
    osc2.type = "sine";
    osc2.frequency.setValueAtTime(freq * 2, t0 + startOffset);

    g1.gain.setValueAtTime(0.0001, t0 + startOffset);
    g1.gain.exponentialRampToValueAtTime(Math.max(0.001, mainPeak), t0 + startOffset + 0.014);
    g1.gain.exponentialRampToValueAtTime(0.0001, t0 + startOffset + duration);

    g2.gain.setValueAtTime(0.0001, t0 + startOffset);
    g2.gain.exponentialRampToValueAtTime(Math.max(0.001, harmonicPeak), t0 + startOffset + 0.012);
    g2.gain.exponentialRampToValueAtTime(0.0001, t0 + startOffset + duration * 0.85);

    osc.connect(g1);
    osc2.connect(g2);
    g1.connect(master);
    g2.connect(master);
    osc.start(t0 + startOffset);
    osc2.start(t0 + startOffset);
    osc.stop(t0 + startOffset + duration + 0.03);
    osc2.stop(t0 + startOffset + duration + 0.03);
  };

  playNote(880, 0, 0.18, 0.58 * vol, 0.24 * vol);
  playNote(1318.51, 0.11, 0.28, 0.62 * vol, 0.24 * vol);
}

function playReplyNotificationSound(
  force = false,
  override?: { volume?: number; preset?: string | null; customDataUrl?: string | null }
): void {
  const now = Date.now();
  if (!force && now - lastReplySoundAt < 1200) return;
  lastReplySoundAt = now;

  const rawVol = override?.volume ?? snapshot?.settings?.replySoundVolume ?? 85;
  const vol = Math.max(0, Math.min(100, rawVol)) / 100;
  if (vol <= 0) return;

  const customDataUrl =
    override && "customDataUrl" in override
      ? override.customDataUrl ?? null
      : snapshot?.settings?.replySoundCustomDataUrl ?? null;

  const preset = resolveReplySoundPreset(
    override && "preset" in override ? override.preset : snapshot?.settings?.replySoundPreset
  );
  const audioSrc =
    customDataUrl && customDataUrl.startsWith("data:audio/") ? customDataUrl : preset.src;

  void (async () => {
    try {
      if (sharedNotifyAudioStopTimer !== null) {
        clearTimeout(sharedNotifyAudioStopTimer);
        sharedNotifyAudioStopTimer = null;
      }
      if (sharedNotifyAudioEl) {
        sharedNotifyAudioEl.pause();
        sharedNotifyAudioEl.currentTime = 0;
      }
      const audio = new Audio(audioSrc);
      audio.volume = vol;
      sharedNotifyAudioEl = audio;
      sharedNotifyAudioStopTimer = window.setTimeout(() => {
        if (sharedNotifyAudioEl === audio) {
          audio.pause();
          audio.currentTime = 0;
        }
        sharedNotifyAudioStopTimer = null;
      }, 4000);
      await audio.play();
      return;
    } catch {
    }
    try {
      const ctx = ensureNotifyAudioContext();
      if (ctx) {
        if (ctx.state === "suspended") await ctx.resume();
        const res = await fetch(audioSrc);
        const buf = await res.arrayBuffer();
        const decoded = await ctx.decodeAudioData(buf);
        const src = ctx.createBufferSource();
        src.buffer = decoded;
        const gain = ctx.createGain();
        gain.gain.value = vol;
        src.connect(gain);
        gain.connect(ctx.destination);
        src.start(0, 0, Math.min(4, decoded.duration || 4));
        return;
      }
    } catch {
    }
    await playBuiltInChime(vol);
  })();
}

type DesktopSidebarLayout = {
  railVisible: boolean;
  listVisible: boolean;
  railWidth: number;
  listWidth: number;
};

function loadDesktopSidebarLayout(): DesktopSidebarLayout {
  const def: DesktopSidebarLayout = {
    railVisible: true,
    listVisible: true,
    railWidth: DESKTOP_RAIL_DEFAULT_W,
    listWidth: DESKTOP_LIST_DEFAULT_W,
  };
  try {
    const raw = localStorage.getItem(DESKTOP_SIDEBAR_LAYOUT_KEY);
    if (!raw) return def;
    const p = JSON.parse(raw) as Partial<DesktopSidebarLayout>;
    return {
      railVisible: true,
      listVisible: typeof p.listVisible === "boolean" ? p.listVisible : true,
      railWidth:
        typeof p.railWidth === "number" && Number.isFinite(p.railWidth)
          ? Math.max(DESKTOP_RAIL_MIN_W, Math.min(DESKTOP_RAIL_MAX_W, Math.round(p.railWidth)))
          : DESKTOP_RAIL_DEFAULT_W,
      listWidth:
        typeof p.listWidth === "number" && Number.isFinite(p.listWidth)
          ? Math.max(DESKTOP_LIST_MIN_W, Math.min(DESKTOP_LIST_MAX_W, Math.round(p.listWidth)))
          : DESKTOP_LIST_DEFAULT_W,
    };
  } catch {
    return def;
  }
}

let desktopSidebarLayout: DesktopSidebarLayout = loadDesktopSidebarLayout();
let desktopBackendWidthRaf: number | null = null;
let desktopStageResizeObserver: ResizeObserver | null = null;
let observedDesktopStageEl: HTMLElement | null = null;
let observedDesktopMount: HTMLElement | null = null;
let lastSyncedDesktopLayoutKey = "";

function attachDesktopStageResizeObserver(): void {
  if (typeof ResizeObserver === "undefined" || !snapshot || isMobilePlatform(snapshot.platform)) {
    return;
  }
  const stageEl =
    document.querySelector<HTMLElement>(".wx-workspace-body > .wx-stage") ??
    document.querySelector<HTMLElement>(".glass-split-stage > .wx-stage") ??
    document.querySelector<HTMLElement>(".wx-stage");
  if (!stageEl) {
    desktopStageResizeObserver?.disconnect();
    observedDesktopStageEl = null;
    observedDesktopMount = null;
    return;
  }
  const mount = stageEl.querySelector<HTMLElement>(".wx-webview-mount-hole");
  if (observedDesktopStageEl === stageEl && observedDesktopMount === mount && desktopStageResizeObserver) return;
  desktopStageResizeObserver?.disconnect();
  desktopStageResizeObserver = new ResizeObserver(() => {
    syncDesktopLeftPaneWidthToBackend(false);
  });
  desktopStageResizeObserver.observe(stageEl);
  if (mount) desktopStageResizeObserver.observe(mount);
  observedDesktopMount = mount;
  observedDesktopStageEl = stageEl;
}

function saveDesktopSidebarLayout(): void {
  try {
    localStorage.setItem(DESKTOP_SIDEBAR_LAYOUT_KEY, JSON.stringify(desktopSidebarLayout));
  } catch {
  }
}

function getEffectiveRailWidth(): number {
  return desktopSidebarLayout.railVisible ? 62 : 0;
}

function hideEmptyPlatformList(state: ManagerSnapshot): boolean {
  return !state.conflicts.length && Boolean(emptyFilterProvider(state));
}

function getEffectiveListWidth(): number {
  if (snapshot && hideEmptyPlatformList(snapshot)) return 0;
  const raw = desktopSidebarLayout.listVisible ? desktopSidebarLayout.listWidth : 0;
  if (raw <= 0) return 0;
  const vw = window.innerWidth;
  if (Number.isFinite(vw) && vw > 320) {
    const rw = getEffectiveRailWidth();
    const maxList = Math.max(0, Math.floor(vw - rw - 260));
    return Math.min(raw, maxList);
  }
  return raw;
}

function getDesktopLeftPaneWidth(): number {
  return getEffectiveRailWidth() + getEffectiveListWidth();
}

const UI_ZOOM_MIN = 70;
const UI_ZOOM_MAX = 150;
const UI_ZOOM_STEP = 5;
const UI_ZOOM_PRESETS = [80, 90, 100, 110, 125] as const;

function clampUiZoomPercent(v?: number | null): number {
  const raw = Number(v);
  if (!Number.isFinite(raw)) return 100;
  return Math.max(UI_ZOOM_MIN, Math.min(UI_ZOOM_MAX, Math.round(raw)));
}

function syncAndroidDocumentZoom(zoomPercent: number): void {
  if (snapshot?.platform !== "android") return;
  const clamped = clampUiZoomPercent(zoomPercent);
  document.documentElement.style.zoom = clamped === 100 ? "" : String(clamped / 100);
}

function scheduleDesktopLayoutSyncAfterZoom(): void {
  if (!snapshot || isMobilePlatform(snapshot.platform)) return;
  lastSyncedDesktopLayoutKey = "";
  requestAnimationFrame(() => {
    syncDesktopLeftPaneWidthToBackend(true);
  });
  window.setTimeout(() => {
    lastSyncedDesktopLayoutKey = "";
    syncDesktopLeftPaneWidthToBackend(true);
  }, 80);
}

async function applyFrontendUiZoom(zoomPercent: number, persist: boolean): Promise<void> {
  const clamped = clampUiZoomPercent(zoomPercent);
  syncAndroidDocumentZoom(clamped);
  try {
    const nextSnap = await invoke<ManagerSnapshot>("set_ui_zoom", {
      zoomPercent: clamped,
      persist,
    });
    if (persist) {
      snapshot = nextSnap;
      syncViewModeFromSnapshot(nextSnap);
      const draft = currentSettingsDraft(modal);
      if (draft) draft.uiZoomPercent = clamped;
      rerenderPreservingScroll();
    }
  } catch {
  }
  scheduleDesktopLayoutSyncAfterZoom();
}

let lastDesktopLayoutTopoKey = "";
let lastRenderedIsWebViewStage = false;

function desktopLayoutTopoKey(): string {
  return `${desktopTab}|${desktopSidebarLayout.railVisible ? 1 : 0}|${desktopSidebarLayout.listVisible ? 1 : 0}|${desktopSidebarLayout.railWidth}|${desktopSidebarLayout.listWidth}|${canShowDesktopDrawer() ? 1 : 0}|${desktopSplitViewMode}|${isDesktopSplitWorkspaceActive() ? 1 : 0}|${lastRenderedIsWebViewStage ? 1 : 0}|${window.innerWidth}x${window.innerHeight}`;
}

function syncDesktopLeftPaneWidthToBackend(immediate = false): void {
  if (!snapshot || isMobilePlatform(snapshot.platform)) return;
  if (!immediate && !lastRenderedIsWebViewStage && lastSyncedDesktopLayoutKey && desktopLayoutTopoKey() === lastDesktopLayoutTopoKey) {
    return;
  }
  const push = () => {
    desktopBackendWidthRaf = null;
    if (!snapshot || isMobilePlatform(snapshot.platform)) return;
    lastDesktopLayoutTopoKey = desktopLayoutTopoKey();
    const stageEl =
      document.querySelector<HTMLElement>(".wx-workspace-body > .wx-stage") ??
      document.querySelector<HTMLElement>(".glass-split-stage > .wx-stage") ??
      document.querySelector<HTMLElement>(".wx-stage");
    // A native or switching stage has no webview header. Keep the last safe
    // inset until the actual webview mount has been laid out.
    const mount = stageEl?.querySelector(".wx-webview-mount-hole");
    const header = stageEl?.querySelector<HTMLElement>(":scope > .wx-stage-header");
    const mountRect = mount?.getBoundingClientRect();
    const headerRect = header?.getBoundingClientRect();
    const stageRect = stageEl ? stageEl.getBoundingClientRect() : null;
    const vw = Number.isFinite(window.innerWidth) ? window.innerWidth : 0;
    const vh = Number.isFinite(window.innerHeight) ? window.innerHeight : 0;
    const rawWidth = stageRect ? stageRect.left + 1 : getDesktopLeftPaneWidth();
    // Visual rects may move during a mode switch without another resize.
    // Keep the full layout height reserved even if the stage slides above y=0.
    const headerFloor = header ? Math.max(0, stageRect?.top ?? 0) + header.offsetHeight : 0;
    const rawTop = Math.ceil(Math.max(headerFloor, mountRect?.top ?? 0, headerRect?.bottom ?? 0));
    const rawRightInset = stageRect && vw > 0 ? vw - stageRect.right + 1 : 15;
    const rawBottomInset = stageRect && vh > 0 ? vh - stageRect.bottom + 1 : 15;
    const width = Number.isFinite(rawWidth) ? Math.max(0, rawWidth) : getDesktopLeftPaneWidth();
    const topOffset = Number.isFinite(rawTop) && rawTop > 0 ? rawTop : undefined;
    const rightInset = Number.isFinite(rawRightInset) ? Math.max(0, rawRightInset) : 15;
    const bottomInset = Number.isFinite(rawBottomInset) ? Math.max(0, rawBottomInset) : 15;
    const key = `${width.toFixed(1)}|${topOffset ?? "pending"}|${rightInset.toFixed(1)}|${bottomInset.toFixed(1)}|${vw.toFixed(1)}|${vh.toFixed(1)}`;
    if (lastSyncedDesktopLayoutKey === key) return;
    lastSyncedDesktopLayoutKey = key;
    desktopLayoutPending = invoke<void>("set_desktop_left_pane_width", {
      width,
      topOffset,
      rightInset,
      bottomInset,
      viewportWidth: vw > 0 ? vw : undefined,
      viewportHeight: vh > 0 ? vh : undefined,
    }).catch(() => {
      if (lastSyncedDesktopLayoutKey === key) lastSyncedDesktopLayoutKey = "";
    });
  };
  if (immediate) {
    if (desktopBackendWidthRaf !== null) {
      cancelAnimationFrame(desktopBackendWidthRaf);
      desktopBackendWidthRaf = null;
    }
    push();
    return;
  }
  if (desktopBackendWidthRaf === null) {
    desktopBackendWidthRaf = requestAnimationFrame(push);
  }
}

function applyDesktopSidebarDom(): void {
  const shell = document.querySelector<HTMLElement>(".desktop-shell.wx-desktop");
  if (!shell) return;
  const rw = getEffectiveRailWidth();
  const lw = getEffectiveListWidth();
  const topbarPl = 14;
  const listSearchPl = 10;
  const stageHeaderPl = 14;

  const setVar = (k: string, v: string) => {
    if (shell.style.getPropertyValue(k) !== v) shell.style.setProperty(k, v);
  };
  setVar("--wx-rail-w", `${rw}px`);
  setVar("--wx-list-w", `${lw}px`);
  setVar("--wx-topbar-pl", `${topbarPl}px`);
  setVar("--wx-list-search-pl", `${listSearchPl}px`);
  setVar("--wx-stage-header-pl", `${stageHeaderPl}px`);

  const rail = shell.querySelector<HTMLElement>(".wx-left-rail");
  if (rail) {
    rail.classList.toggle("is-collapsed", !desktopSidebarLayout.railVisible);
    rail.classList.toggle("is-compact", rw > 0 && rw <= 58);
    rail.classList.toggle("is-wide", rw >= 95);
  }
  const railResizer = shell.querySelector<HTMLElement>("#wx-rail-resizer");
  if (railResizer) {
    railResizer.style.display = desktopSidebarLayout.railVisible ? "" : "none";
  }

  const listCol = shell.querySelector<HTMLElement>(".wx-middle-col");
  if (listCol) {
    listCol.classList.toggle("is-collapsed", !desktopSidebarLayout.listVisible);
    listCol.classList.toggle("is-narrow", lw > 0 && lw < 215);
  }
  const listResizer = shell.querySelector<HTMLElement>("#wx-list-resizer");
  if (listResizer) {
    listResizer.style.display = desktopSidebarLayout.listVisible ? "" : "none";
  }

  shell.querySelectorAll<HTMLElement>("[data-toggle-desktop-pane='rail']").forEach((btn) => {
    btn.classList.toggle("active", desktopSidebarLayout.railVisible);
  });
  shell.querySelectorAll<HTMLElement>("[data-toggle-desktop-pane='list']").forEach((btn) => {
    const visible = desktopSidebarLayout.listVisible;
    const label = visible ? t("收起左侧列表") : t("展开左侧列表");
    btn.classList.toggle("active", visible);
    btn.setAttribute("aria-expanded", String(visible));
    btn.setAttribute("aria-label", label);
    btn.title = label;
  });
  attachDesktopStageResizeObserver();
}

function loadStringSetStorage(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function saveStringSetStorage(key: string, values: Set<string>): void {
  try {
    localStorage.setItem(key, JSON.stringify([...values]));
  } catch {
    // ignore storage errors
  }
}

const CHAT_PLATFORM_FILTER_KEY = "maam_chat_platform_filter_v1";
const CHAT_FILTER_PREFS_STORAGE_KEY = "maam_chat_filter_prefs_v1";
type ChatFilterPrefs = {
  order: string[];
  hidden: string[];
};
let chatPlatformFilter: string = (() => {
  try {
    const saved = localStorage.getItem(CHAT_PLATFORM_FILTER_KEY);
    return saved && saved !== "group" ? saved : "all";
  } catch {
    return "all";
  }
})();
let chatFilterPrefs: ChatFilterPrefs = (() => {
  try {
    const raw = localStorage.getItem(CHAT_FILTER_PREFS_STORAGE_KEY);
    if (!raw) return { order: [], hidden: [] };
    const parsed = JSON.parse(raw) as Partial<ChatFilterPrefs> | null;
    return {
      order: Array.isArray(parsed?.order)
        ? parsed.order.filter((x): x is string => typeof x === "string" && x !== "all")
        : [],
      hidden: Array.isArray(parsed?.hidden)
        ? parsed.hidden.filter((x): x is string => typeof x === "string" && x !== "all")
        : [],
    };
  } catch {
    return { order: [], hidden: [] };
  }
})();
let lastChatFilterBarScrollLeft = 0;

function saveChatFilterPrefs(next: ChatFilterPrefs): void {
  chatFilterPrefs = {
    order: next.order.filter((x) => x !== "all"),
    hidden: next.hidden.filter((x) => x !== "all"),
  };
  try {
    localStorage.setItem(CHAT_FILTER_PREFS_STORAGE_KEY, JSON.stringify(chatFilterPrefs));
  } catch {
    // ignore storage errors
  }
}

function setChatPlatformFilter(next: string): void {
  chatPlatformFilter = next;
  try {
    localStorage.setItem(CHAT_PLATFORM_FILTER_KEY, next);
  } catch {
    // ignore storage errors
  }
}

const mobileCollapsedGroups = new Set<string>(loadStringSetStorage(MOBILE_COLLAPSED_GROUPS_KEY));
type DesktopTab = "chats" | "contacts" | "notes" | (string & {});
let desktopTab: DesktopTab = "chats";
let desktopSearchQuery = "";
let desktopQuickMenuOpen = false;
let desktopDrawerOpen = false;
type DesktopSplitViewMode = "both" | "left" | "right";
let desktopSplitViewMode: DesktopSplitViewMode = (() => {
  try {
    const saved = localStorage.getItem(DESKTOP_SPLIT_VIEW_MODE_KEY);
    if (saved === "both" || saved === "left" || saved === "right") return saved;
    return localStorage.getItem(DESKTOP_SPLIT_SOCIAL_KEY) === "0" ? "left" : "both";
  } catch {
    return "both";
  }
})();
let desktopSplitSocialWidth = (() => {
  try {
    const n = Number(localStorage.getItem(DESKTOP_SPLIT_WIDTH_KEY));
    return Number.isFinite(n) ? Math.max(320, Math.min(960, Math.round(n))) : 460;
  } catch {
    return 460;
  }
})();
let desktopSplitSocialListVisible = (() => {
  try {
    const raw = localStorage.getItem(DESKTOP_SPLIT_SOCIAL_LIST_KEY);
    if (raw === "1") return true;
    if (raw === "0") return false;
  } catch {}
  return typeof window !== "undefined" ? window.innerWidth >= 1120 : true;
})();
let desktopSplitSocialSearchQuery = "";
function saveDesktopSplitSocialState(): void {
  try {
    localStorage.setItem(DESKTOP_SPLIT_VIEW_MODE_KEY, desktopSplitViewMode);
    localStorage.setItem(DESKTOP_SPLIT_SOCIAL_KEY, desktopSplitViewMode === "left" ? "0" : "1");
    localStorage.setItem(DESKTOP_SPLIT_WIDTH_KEY, String(desktopSplitSocialWidth));
    localStorage.setItem(DESKTOP_SPLIT_SOCIAL_LIST_KEY, desktopSplitSocialListVisible ? "1" : "0");
  } catch {}
}
function changeDesktopTab(next: DesktopTab): void {
  const prev = desktopTab;
  desktopTab = next;
  if (prev !== next && snapshot) {
    findDesktopExtensionTab(prev)?.onDeselect?.(buildDesktopExtensionContext(snapshot));
  }
}

function findSplitExtensionTab() {
  return getDesktopExtensionTabs().find((tab) => typeof tab.renderSplitStage === "function");
}

function isDesktopSplitWorkspaceActive(): boolean {
  if (desktopTab === "skills" || desktopTab === "operations" || desktopTab === "agents") return false;
  if (!snapshot || isMobilePlatform(snapshot.platform)) return false;
  const splitTab = findSplitExtensionTab();
  if (!splitTab || desktopTab === splitTab.id || findDesktopExtensionTab(desktopTab)?.fullWidthStage) {
    return false;
  }
  return window.innerWidth >= 880;
}
function isDesktopSplitLeftVisible(): boolean {
  return !isDesktopSplitWorkspaceActive() || desktopSplitViewMode !== "right";
}
function isDesktopSplitRightVisible(): boolean {
  return isDesktopSplitWorkspaceActive() && desktopSplitViewMode !== "left";
}
function isDesktopSplitSocialActive(): boolean {
  return isDesktopSplitRightVisible();
}
function setDesktopSplitViewMode(next: DesktopSplitViewMode): void {
  if (!snapshot || isMobilePlatform(snapshot.platform)) return;
  if (next !== "left" && window.innerWidth < 880) {
    snapshot = { ...snapshot, notice: t("当前窗口较窄，请拉宽窗口后使用分屏") };
    rerenderPreservingScroll();
    return;
  }
  const splitTab = findSplitExtensionTab();
  if ((splitTab && desktopTab === splitTab.id) || findDesktopExtensionTab(desktopTab)?.fullWidthStage) {
    changeDesktopTab("chats");
  }
  desktopSplitViewMode = next;
  saveDesktopSplitSocialState();
  if (next !== "left" && splitTab) {
    splitTab.onSplitActivate?.(buildDesktopExtensionContext(snapshot));
  }
  lastSyncedDesktopLayoutKey = "";
  rerenderPreservingScroll();
  syncDesktopLeftPaneWidthToBackend(true);
}
function computeDesktopSplitLayout(): {
  effectiveListVisible: boolean;
  rightExtra: number;
  maxAllowed: number;
  minPaneW: number;
  splitWidth: number;
} {
  const rightRailSpace = 76;
  if (!isDesktopSplitRightVisible()) {
    return {
      effectiveListVisible: false,
      rightExtra: rightRailSpace,
      maxAllowed: 960,
      minPaneW: 260,
      splitWidth: desktopSplitSocialWidth,
    };
  }
  const leftVisible = isDesktopSplitLeftVisible();
  const leftW = leftVisible ? getDesktopLeftPaneWidth() : getEffectiveRailWidth();
  const minStageW = leftVisible ? 280 : 0;
  const availWithList = window.innerWidth - leftW - minStageW - rightRailSpace - 230;
  const effectiveListVisible = desktopSplitSocialListVisible && availWithList >= 260;
  const rightExtra = rightRailSpace + (effectiveListVisible ? 230 : 0);
  const avail = window.innerWidth - leftW - minStageW - rightExtra;
  const maxAllowed = Math.max(220, Math.min(960, avail));
  const minPaneW = Math.min(260, maxAllowed);
  const splitWidth = Math.max(minPaneW, Math.min(desktopSplitSocialWidth, maxAllowed));
  return { effectiveListVisible, rightExtra, maxAllowed, minPaneW, splitWidth };
}

type DesktopChatSortMode = "manual" | "recent";
function loadDesktopChatSortMode(): DesktopChatSortMode {
  try {
    return localStorage.getItem(DESKTOP_CHAT_SORT_MODE_KEY) === "recent" ? "recent" : "manual";
  } catch {
    return "manual";
  }
}
function saveDesktopChatSortMode(mode: DesktopChatSortMode): void {
  try {
    localStorage.setItem(DESKTOP_CHAT_SORT_MODE_KEY, mode);
  } catch {}
}
function loadDesktopChatOrder(): string[] {
  try {
    const raw = localStorage.getItem(DESKTOP_CHAT_ORDER_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
function saveDesktopChatOrder(order: string[]): void {
  try {
    localStorage.setItem(DESKTOP_CHAT_ORDER_KEY, JSON.stringify(order));
  } catch {}
}

function sortChatEntries<
  T extends { id: string; pinned: boolean; orderRank: number; timeMs: number; activityMs: number }
>(entries: T[]): void {
  const orderIndexMap = new Map<string, number>();
  desktopChatOrder.forEach((entryId, idx) => orderIndexMap.set(entryId, idx));
  const compareManual = (a: T, b: T): number => {
    const ai = orderIndexMap.get(a.id);
    const bi = orderIndexMap.get(b.id);
    if (ai !== undefined && bi !== undefined) return ai - bi;
    if (ai !== undefined) return -1;
    if (bi !== undefined) return 1;
    if (a.orderRank !== b.orderRank) return a.orderRank - b.orderRank;
    if (a.orderRank === 0) return b.timeMs - a.timeMs;
    return 0;
  };
  entries.sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (a.pinned) return compareManual(a, b);
    if (desktopChatSortMode === "recent") {
      if (a.activityMs !== b.activityMs) return b.activityMs - a.activityMs;
      return compareManual(a, b);
    }
    return compareManual(a, b);
  });
}

function applyChatOrderReorder(visibleIds: string[], reorderedVisible: string[]): void {
  if (visibleIds.length === 0 || visibleIds.length !== reorderedVisible.length) return;
  const visibleSet = new Set(reorderedVisible);
  const baseOrder = [...desktopChatOrder];
  for (const id of visibleIds) {
    if (!baseOrder.includes(id)) baseOrder.push(id);
  }
  let visCursor = 0;
  const merged = baseOrder.map((id) => (visibleSet.has(id) ? reorderedVisible[visCursor++] : id));
  desktopChatOrder = merged;
  saveDesktopChatOrder(merged);
}

const desktopCollapsedGroups = new Set<string>(loadStringSetStorage(DESKTOP_COLLAPSED_GROUPS_KEY));
const desktopPinnedIds = new Set<string>(loadStringSetStorage(DESKTOP_PINNED_IDS_KEY));
let desktopChatSortMode: DesktopChatSortMode = loadDesktopChatSortMode();
let desktopChatOrder: string[] = loadDesktopChatOrder();
let draggingChatEntryId: string | null = null;
let draggingChatEntryPinned = false;
let desktopRailAiPage = 0;
let desktopSplitRightRailPage = 0;
let lastDockNavAvailHeight = 0;
let lastSplitRightNavAvailHeight = 0;
let dockNavHeightDirty = true;
let dockRailResizeObserver: ResizeObserver | null = null;
let lastDockWheelAt = 0;

function invalidateDockNavHeightCache(): void {
  dockNavHeightDirty = true;
}

function observeDockRailResize(rail: HTMLElement | null): void {
  if (!rail || typeof ResizeObserver === "undefined") return;
  if (!dockRailResizeObserver) {
    dockRailResizeObserver = new ResizeObserver(() => {
      dockNavHeightDirty = true;
    });
  }
  dockRailResizeObserver.disconnect();
  dockRailResizeObserver.observe(rail);
}

function computeDockNavAvailableHeight(selector = ".wx-left-rail.lg-dock-rail"): number {
  const isRight = selector.includes("wx-split-right-rail");
  if (!dockNavHeightDirty) {
    if (isRight && lastSplitRightNavAvailHeight > 96) return lastSplitRightNavAvailHeight;
    if (!isRight && lastDockNavAvailHeight > 96) return lastDockNavAvailHeight;
  }
  const rail = document.querySelector<HTMLElement>(selector);
  if (rail && rail.clientHeight > 120) {
    if (!isRight) observeDockRailResize(rail);
    const footer = rail.querySelector<HTMLElement>(".wx-rail-footer");
    const domain = rail.querySelector<HTMLElement>(".lg-dock-domain-switch");
    const navigation = rail.querySelector<HTMLElement>(".workspace-nav");
    const used = (navigation?.offsetHeight ?? 0) + (footer?.offsetHeight ?? (isRight ? 186 : 236)) + (domain ? domain.offsetHeight + 8 : 0) + 28;
    const avail = Math.max(96, rail.clientHeight - used);
    if (isRight) lastSplitRightNavAvailHeight = avail;
    else {
      lastDockNavAvailHeight = avail;
      dockNavHeightDirty = false;
    }
    return avail;
  }
  if (isRight && lastSplitRightNavAvailHeight > 96) return lastSplitRightNavAvailHeight;
  if (!isRight && lastDockNavAvailHeight > 96) return lastDockNavAvailHeight;
  return Math.max(96, window.innerHeight - (isRight ? 300 : 480));
}

let lastSyncedDesktopOverlayActive = false;
let lastPopoverOpen = false;
let desktopLayoutPending = Promise.resolve();

function unreadKeyForExtensionTarget(target: ExtensionUnreadTarget): string {
  return target.kind === "group"
    ? unreadKeyForGroup(target.groupId)
    : unreadKeyForAccount(target.providerId, target.uuid);
}

function patchDesktopUnreadBadgesInDom(state: ManagerSnapshot | null): void {
  if (!state || isMobilePlatform(state.platform)) return;
  const splitActive = isDesktopSplitWorkspaceActive();
  const railExtTab = getDesktopExtensionTabs().find(
    (tab) => typeof tab.renderRailItems === "function"
  );
  if (!splitActive && railExtTab && desktopTab === railExtTab.id) return;
  const unreadTotal = totalUnreadCount();
  const aiPills = buildChatPlatformFilterPills(state);
  for (const p of aiPills) {
    const btn = document.querySelector<HTMLElement>(
      p.id === "all" || p.id === "group"
        ? `.conversation-tabs [data-chat-filter="${p.id}"] .conversation-indicator`
        : `.wx-desktop .wx-rail-btn[data-chat-filter="${CSS.escape(p.id)}"] .wx-rail-icon`
    );
    if (!btn) continue;
    if (p.id === "all") {
      const curDot = btn.querySelector<HTMLElement>(".wx-badge-dot");
      if (unreadTotal > 0) {
        const txt = unreadTotal > 99 ? "99+" : String(unreadTotal);
        if (curDot) {
          curDot.textContent = txt;
        } else {
          const span = document.createElement("span");
          span.className = "wx-badge-dot";
          span.textContent = txt;
          btn.appendChild(span);
        }
      } else if (curDot) {
        curDot.remove();
      }
      continue;
    }
    const curUnread = btn.querySelector<HTMLElement>(".lg-dock-dot.unread");
    const curAlert = btn.querySelector<HTMLElement>(".lg-dock-dot.alert");
    if (p.hasUnread) {
      if (curAlert) curAlert.remove();
      if (!curUnread) {
        const dot = document.createElement("span");
        dot.className = "lg-dock-dot unread";
        dot.setAttribute("aria-hidden", "true");
        btn.appendChild(dot);
      }
    } else {
      if (curUnread) curUnread.remove();
      if (p.hasAlert && !curAlert) {
        const dot = document.createElement("span");
        dot.className = "lg-dock-dot alert";
        dot.setAttribute("aria-hidden", "true");
        btn.appendChild(dot);
      } else if (!p.hasAlert && curAlert) {
        curAlert.remove();
      }
    }
  }
}

function buildDesktopExtensionContext(state: ManagerSnapshot): DesktopExtensionContext {
  return {
    snapshot: state,
    activeTab: desktopTab,
    searchQuery: desktopSearchQuery,
    splitLeftVisible: isDesktopSplitLeftVisible(),
    splitRightVisible: isDesktopSplitRightVisible(),
    hasOverlayModal: modal.kind !== "none" || hasActiveExtensionModal() || statusPopoverOpen(),
    ensureSplitRightVisible() {
      if (isDesktopSplitWorkspaceActive() && desktopSplitViewMode === "left") {
        desktopSplitViewMode = "both";
        saveDesktopSplitSocialState();
        lastSyncedDesktopLayoutKey = "";
        syncDesktopOverlayActive();
        if (snapshot) {
          findSplitExtensionTab()?.onSplitActivate?.(buildDesktopExtensionContext(snapshot));
        }
        syncDesktopLeftPaneWidthToBackend(true);
      }
    },
    setActiveTab(tab: string) {
      changeDesktopTab(tab);
      desktopQuickMenuOpen = false;
      if (snapshot) {
        findDesktopExtensionTab(tab)?.onSelect?.(buildDesktopExtensionContext(snapshot));
      }
      rerenderPreservingScroll();
    },
    rerender: rerenderPreservingScroll,
    syncOverlay: syncDesktopOverlayActive,
    async closeHostModal() {
      await setModal({ kind: "none" });
    },
    clearUnread(target: ExtensionUnreadTarget): boolean {
      const changed = clearUnreadForTarget(unreadKeyForExtensionTarget(target));
      if (changed) {
        patchDesktopUnreadBadgesInDom(snapshot);
      }
      return changed;
    },
    getUnreadCount(target: ExtensionUnreadTarget): number {
      return getUnreadCount(unreadKeyForExtensionTarget(target));
    },
    t,
    tHtml,
    escapeHtml,
    modalOverlayClass,
    showToast(message: string) {
      if (!snapshot) return;
      snapshot = { ...snapshot, notice: message };
      rerenderPreservingScroll();
    },
  };
}

function isLibraryTab(): boolean {
  return desktopTab === "notes" || desktopTab === "skills" || desktopTab === "operations" || desktopTab === "agents";
}

function emptyFilterProvider(state: ManagerSnapshot): ProviderInfo | undefined {
  if (desktopTab !== "chats" || chatPlatformFilter === "all") return;
  const filter = resolveEffectiveChatFilter(buildChatPlatformFilterPills(state));
  return state.providers.find(p => p.id === filter && p.enabled &&
    !state.accounts.some(account => account.providerId === p.id));
}

function statusPopoverOpen(): boolean {
  return ["mcp-status-dialog", "runtime-log-dialog"].some(id => {
    const panel = document.getElementById(id);
    return panel && ("showPopover" in HTMLElement.prototype ? panel.matches(":popover-open") : !panel.hidden);
  });
}

function workspaceHidesWebview(state: ManagerSnapshot): boolean {
  if (statusPopoverOpen()) return true;
  return isLibraryTab() || (desktopTab === "chats" && chatPlatformFilter === "group") || Boolean(emptyFilterProvider(state)) || hasActiveExtensionModal() ||
    Boolean(findDesktopExtensionTab(desktopTab)?.hidesNativeWebview) || !isDesktopSplitLeftVisible();
}

// Native account WebViews sit above the manager's HTML dialog layer.
document.addEventListener("toggle", event => {
  if (event.target instanceof HTMLElement && ["mcp-status-dialog", "runtime-log-dialog"].includes(event.target.id)) {
    syncDesktopOverlayActive();
  }
}, true);

function syncDesktopOverlayActive(): void {
  if (!snapshot || isMobilePlatform(snapshot.platform)) return;
  const shouldHide = modal.kind !== "none" || workspaceHidesWebview(snapshot);
  const hideExtra = statusPopoverOpen();
  if (lastSyncedDesktopOverlayActive === shouldHide && lastPopoverOpen === hideExtra) return;
  lastSyncedDesktopOverlayActive = shouldHide;
  lastPopoverOpen = hideExtra;
  const sync = async () => {
    if (!shouldHide) {
      syncDesktopLeftPaneWidthToBackend(true);
      await desktopLayoutPending;
      if (lastSyncedDesktopOverlayActive) return;
    }
    await invoke<ManagerSnapshot>("set_modal_active", { active: shouldHide, hideExtra });
  };
  void sync().catch(() => {
    if (lastSyncedDesktopOverlayActive === shouldHide) lastSyncedDesktopOverlayActive = !shouldHide;
  });
}

function canShowDesktopDrawer(): boolean {
  if (!isDesktopSplitLeftVisible()) return false;
  const splitExtra = isDesktopSplitWorkspaceActive()
    ? isDesktopSplitRightVisible()
      ? (() => {
          const sl = computeDesktopSplitLayout();
          return sl.splitWidth + 22 + sl.rightExtra;
        })()
      : 76
    : 0;
  return desktopDrawerOpen && window.innerWidth - getDesktopLeftPaneWidth() - splitExtra >= 620;
}

async function setDesktopDrawerOpen(open: boolean): Promise<void> {
  desktopDrawerOpen = open;
  try {
    await invoke<void>("set_desktop_drawer_open", { open });
  } catch {
  }
  rerenderPreservingScroll();
}

function saveCollapsedMobileGroups(): void {
  saveStringSetStorage(MOBILE_COLLAPSED_GROUPS_KEY, mobileCollapsedGroups);
}

function resolveElementProviderId(el: HTMLElement | null, fallback: ProviderId): ProviderId {
  const pid =
    el?.dataset.providerId ||
    el?.closest<HTMLElement>("[data-provider-id]")?.dataset.providerId;
  return (pid as ProviderId) || fallback;
}
let lastGroupListScroll = 0;
let shouldAnimateModal = false;
let suppressStateChangedRenderDuringSetModal = false;
let modalOverlayScrollTop = 0;
let groupMemberPickerScrollTop = 0;
let modalCardScrollTop = 0;
let lastRenderedModalKind: ModalMode["kind"] = "none";
let modalInnerScrollTops: Record<string, number> = {};
const MODAL_INNER_SCROLL_SELECTORS = [
  ".group-member-picker",
  ".tpl-list",
  ".ext-list",
  ".pool-list",
  ".dashboard-body",
  ".note-preview-box",
  ".group-knowledge-body",
  ".settings-tab-body",
];

function modalOverlayClass(): string {
  return shouldAnimateModal ? "inline-modal animate-in" : "inline-modal";
}

type ChatScrollState = {
  scrollTop: number;
  atBottom: boolean;
};
const chatScrollStates: Record<string, ChatScrollState> = {};
const forceChatScrollBottomKeys = new Set<string>();
let imeComposing = false;
let lastCompositionEndMs = 0;
let pendingRenderAfterComposition = false;

function isImeComposingKeyEvent(ev: KeyboardEvent): boolean {
  return (
    ev.isComposing ||
    imeComposing ||
    ev.keyCode === 229 ||
    // Chat composers accept a fresh Enter immediately after candidate selection.
    (!(ev.target instanceof HTMLTextAreaElement && ev.target.matches("#cue-direct-input, #group-chat-input")) &&
      Date.now() - lastCompositionEndMs < 120)
  );
}
let lastRenderedUpdateStage: string | null = null;
const copyingCookies = new Set<string>();
let downloadToast: DownloadNoticeEvent | null = null;
let downloadToastTimer: number | undefined;
let lastDesktopNoticeText: string | null = null;
let desktopNoticeTimer: number | undefined;
let desktopNoticeHovering = false;
let desktopControlProgress: DesktopControlProgressPayload | null = null;
let draggingAccountUuid: string | null = null;
let draggingAccountProviderId: ProviderId | null = null;

function clearDesktopNoticeTimer(): void {
  if (desktopNoticeTimer !== undefined) {
    window.clearTimeout(desktopNoticeTimer);
    desktopNoticeTimer = undefined;
  }
}

function dismissDesktopNoticeNow(): void {
  clearDesktopNoticeTimer();
  desktopNoticeHovering = false;
  lastDesktopNoticeText = null;
  if (snapshot?.notice) {
    snapshot = { ...snapshot, notice: null };
    rerenderPreservingScroll();
  }
  void invoke("dismiss_notice").catch(() => {});
}

function showInlineNotice(text: string): void {
  if (!snapshot) return;
  snapshot = { ...snapshot, notice: text };
  rerenderPreservingScroll();
}

function scheduleDesktopNoticeDismiss(text: string): void {
  clearDesktopNoticeTimer();
  const isErr = /失败|错误|异常|拒绝|无法|失效|超时|failed|error|denied|invalid|expired|timeout|forbidden/i.test(text);
  const delayMs = isErr ? 5000 : 2800;
  desktopNoticeTimer = window.setTimeout(() => {
    desktopNoticeTimer = undefined;
    if (desktopNoticeHovering) return;
    if (snapshot?.notice?.trim() === text) {
      dismissDesktopNoticeNow();
    }
  }, delayMs);
}

function syncDesktopNoticeAutoDismiss(state: ManagerSnapshot): void {
  const cur = state.notice?.trim() || null;
  if (!cur) {
    clearDesktopNoticeTimer();
    desktopNoticeHovering = false;
    lastDesktopNoticeText = null;
    return;
  }
  if (cur !== lastDesktopNoticeText) {
    lastDesktopNoticeText = cur;
    desktopNoticeHovering = false;
    scheduleDesktopNoticeDismiss(cur);
  }
}

function renderDesktopNoticeToast(state: ManagerSnapshot): string {
  const rawText = state.notice?.trim();
  if (!rawText) return "";
  const text = tBackend(rawText);
  const isErr = /失败|错误|异常|拒绝|无法|失效|超时|failed|error|denied|invalid|expired|timeout|forbidden/i.test(rawText);
  return `
    <div id="wx-top-toast" class="wx-top-toast ${isErr ? "is-error" : "is-info"}" role="status" aria-live="polite">
      <span class="wx-top-toast-dot" aria-hidden="true"></span>
      <span class="wx-top-toast-text" title="${escapeHtml(text)}">${escapeHtml(text)}</span>
      <button id="dismiss-notice-btn" class="wx-top-toast-close" type="button" title="${tHtml("关闭提示")}" aria-label="${tHtml("关闭提示")}">×</button>
    </div>
  `;
}

function clearDownloadToastTimer(): void {
  if (downloadToastTimer !== undefined) {
    window.clearTimeout(downloadToastTimer);
    downloadToastTimer = undefined;
  }
}

function scheduleDownloadToastDismiss(): void {
  clearDownloadToastTimer();
  if (!downloadToast || downloadToast.status === "started") return;
  downloadToastTimer = window.setTimeout(() => {
    downloadToast = null;
    rerenderPreservingScroll();
  }, 12000);
}

const updateState: {
  prefetching: boolean;
  checking: boolean;
  installing: boolean;
  result: UpdateCheckResult | null;
  progress: UpdateProgressEvent | null;
  error: string | null;
  outcomeStatus: string | null;
  outcomeMessage: string | null;
  lastCheckedAt: number;
  lastFailedAt: number;
} = {
  checking: false,
  prefetching: false,
  installing: false,
  result: null,
  progress: null,
  error: null,
  outcomeStatus: null,
  outcomeMessage: null,
  lastCheckedAt: 0,
  lastFailedAt: 0,
};

const scrollOffsets: Record<string, number> = {};

function toggleDesktopPin(itemId: string): void {
  if (desktopPinnedIds.has(itemId)) {
    desktopPinnedIds.delete(itemId);
  } else {
    desktopPinnedIds.add(itemId);
  }
  saveStringSetStorage(DESKTOP_PINNED_IDS_KEY, desktopPinnedIds);
}

function toggleDesktopCollapsedGroup(groupKey: string): void {
  if (desktopCollapsedGroups.has(groupKey)) {
    desktopCollapsedGroups.delete(groupKey);
  } else {
    desktopCollapsedGroups.add(groupKey);
  }
  saveStringSetStorage(DESKTOP_COLLAPSED_GROUPS_KEY, desktopCollapsedGroups);
}

type AccountPresenceState = "online" | "low" | "limited" | "offline" | "unknown";

function isCustomProviderId(providerId: string): boolean {
  return providerId.startsWith("custom-");
}

function resolveAccountPresence(
  state: ManagerSnapshot,
  acc: AccountRecord
): {
  state: AccountPresenceState;
  label: string;
  resetText: string;
} {
  const pageError = findAccountPageError(state, acc);
  if (isCustomProviderId(acc.providerId)) {
    if (pageError) {
      return {
        state: "offline",
        label: t("异常"),
        resetText: "",
      };
    }
    return {
      state: "online",
      label: t("已就绪"),
      resetText: "",
    };
  }
  if (acc.authState === "logged_out" || Boolean(pageError)) {
    return {
      state: "offline",
      label: pageError ? t("异常") : t("需重登"),
      resetText: "",
    };
  }
  const quotaState = resolveQuotaState(acc);
  const resetText = formatShortResetText(acc.quotaDetail?.planSubtext ?? null);
  if (quotaState.status === "critical") {
    return {
      state: "limited",
      label: quotaState.label || t("已限额"),
      resetText,
    };
  }
  if (quotaState.status === "low") {
    return {
      state: "low",
      label: quotaState.label || t("偏低"),
      resetText,
    };
  }
  if (acc.authState === "authenticated") {
    return {
      state: "online",
      label: t("在线可聊"),
      resetText,
    };
  }
  return {
    state: "unknown",
    label: t("待检测"),
    resetText,
  };
}

function renderPresencePip(presence: { state: AccountPresenceState; label: string; resetText: string }): string {
  const title = presence.resetText
    ? `${presence.label} · ${presence.resetText}`
    : presence.label;
  if (presence.state === "limited") {
    return `<span class="wx-presence-dot limited" title="${escapeHtml(title)}">${tHtml("限")}</span>`;
  }
  if (presence.state === "offline") {
    return `<span class="wx-presence-dot offline" title="${escapeHtml(title)}">!</span>`;
  }
  if (presence.state === "low") {
    return `<span class="wx-presence-dot low" title="${escapeHtml(title)}"></span>`;
  }
  if (presence.state === "online") {
    return `<span class="wx-presence-dot online" title="${escapeHtml(title)}"></span>`;
  }
  return `<span class="wx-presence-dot unknown" title="${escapeHtml(title)}"></span>`;
}

type SidebarQuotaTone = "normal" | "extra" | "low" | "limited";

interface SidebarQuotaSummary {
  tone: SidebarQuotaTone;
  barPct: number | null;
  wideText: string;
  narrowText: string;
  resetText: string;
  title: string;
}

function formatCompactSidebarReset(raw: string | null): string {
  const short = formatShortResetText(raw);
  if (!short) return "";
  if (!/(重置|有效|后|天|小时|分|秒|reset|expire|valid|\d)/i.test(short)) {
    return "";
  }
  return short.replace(/^约\s*/, "").trim();
}

function buildSidebarQuotaSummary(
  acc: AccountRecord,
  presence: { state: AccountPresenceState; label: string; resetText: string },
  quotaState: { status: QuotaStatus; label: string; extraDepleted: boolean }
): SidebarQuotaSummary | null {
  if (presence.state === "offline") return null;
  const d = acc.quotaDetail;
  const hasAnyQuota = Boolean(
    d || (acc.quotaText && acc.quotaText.trim()) || typeof acc.quotaPercent === "number"
  );
  if (!hasAnyQuota) return null;

  const tone: SidebarQuotaTone =
    presence.state === "limited"
      ? "limited"
      : quotaState.status === "extra"
        ? "extra"
        : quotaState.status === "low" || presence.state === "low"
          ? "low"
          : "normal";

  const resetText = formatCompactSidebarReset(d?.planSubtext ?? null);

  if (tone === "limited") {
    const limitedLabel =
      quotaState.label && quotaState.label !== t("用尽") ? quotaState.label : t("已限额");
    return {
      tone: "limited",
      barPct: 100,
      wideText: limitedLabel,
      narrowText: t("已限额"),
      resetText,
      title: [acc.quotaText ? tBackend(acc.quotaText) : limitedLabel, d?.planSubtext ? tBackend(d.planSubtext) : ""].filter(Boolean).join(" · "),
    };
  }

  if (d) {
    const extraIsCap = Boolean(d.extraLabel && /月|周|monthly|weekly/i.test(d.extraLabel));
    if (extraIsCap) {
      const primaryPct =
        typeof d.planUsedPercent === "number"
          ? Math.max(0, Math.min(100, d.planUsedPercent))
          : null;
      const secondaryPct =
        typeof d.extraUsedPercent === "number"
          ? Math.max(0, Math.min(100, d.extraUsedPercent))
          : null;
      const primaryKey = /5小时|5h/i.test(d.planLabel) ? "5h {0}%" : "日 {0}%";
      const secondaryKey = /周|weekly/i.test(d.extraLabel || "") ? "周 {0}%" : "月 {0}%";
      const parts: string[] = [];
      if (primaryPct !== null) parts.push(t(primaryKey, primaryPct));
      if (secondaryPct !== null) parts.push(t(secondaryKey, secondaryPct));
      const fallback = tBackend(splitQuotaValue(d.planValue).main || acc.quotaText || "");
      const wideText = parts.length > 0 ? parts.join(" · ") : fallback;
      const narrowText = primaryPct !== null ? t(primaryKey, primaryPct) : fallback;
      return {
        tone,
        barPct: primaryPct,
        wideText,
        narrowText,
        resetText,
        title: [acc.quotaText ? tBackend(acc.quotaText) : wideText, d.planSubtext ? tBackend(d.planSubtext) : ""].filter(Boolean).join(" · "),
      };
    }

    if (quotaState.status === "extra") {
      const shortExtra = formatShortExtraText(d, quotaState.extraDepleted) || t("用额外");
      const extraPct =
        typeof d.extraUsedPercent === "number"
          ? Math.max(0, Math.min(100, d.extraUsedPercent))
          : null;
      return {
        tone: "extra",
        barPct: extraPct ?? 100,
        wideText: shortExtra,
        narrowText: extraPct !== null ? t("额外 {0}%", extraPct) : t("用额外"),
        resetText: formatCompactSidebarReset(d.extraSubtext ?? d.planSubtext ?? null),
        title:
          [
            d.extraLabel ? tBackend(d.extraLabel) : "",
            d.extraValue ? tBackend(d.extraValue) : "",
            d.extraSubtext ? tBackend(d.extraSubtext) : "",
          ].filter(Boolean).join(" · ") || shortExtra,
      };
    }

    if (typeof d.planUsedPercent === "number") {
      const usedPct = Math.max(0, Math.min(100, d.planUsedPercent));
      const hasUsableExtra =
        Boolean(d.extraLabel || d.extraValue || d.extraUsedPercent !== null) &&
        !quotaState.extraDepleted;
      const baseText = t("已用 {0}%", usedPct);
      const wideText = hasUsableExtra ? `${baseText} · ${t("+额外")}` : baseText;
      return {
        tone,
        barPct: usedPct,
        wideText,
        narrowText: `${usedPct}%`,
        resetText,
        title: [acc.quotaText ? tBackend(acc.quotaText) : wideText, d.planSubtext ? tBackend(d.planSubtext) : ""].filter(Boolean).join(" · "),
      };
    }

    const parsedMain = tBackend(splitQuotaValue(d.planValue).main || acc.quotaText || "");
    const pct =
      typeof acc.quotaPercent === "number"
        ? Math.max(0, Math.min(100, acc.quotaPercent))
        : null;
    return {
      tone,
      barPct: pct,
      wideText: parsedMain,
      narrowText: parsedMain,
      resetText,
      title: [acc.quotaText ? tBackend(acc.quotaText) : parsedMain, d.planSubtext ? tBackend(d.planSubtext) : ""].filter(Boolean).join(" · "),
    };
  }

  const remPct =
    typeof acc.quotaPercent === "number"
      ? Math.max(0, Math.min(100, acc.quotaPercent))
      : null;
  const usedBar = remPct !== null ? Math.max(0, Math.min(100, 100 - remPct)) : null;
  const text =
    (acc.quotaText ? tBackend(acc.quotaText.trim()) : "") || (usedBar !== null ? t("已用 {0}%", usedBar) : "");
  if (!text) return null;
  return {
    tone,
    barPct: usedBar,
    wideText: text,
    narrowText: usedBar !== null ? `${usedBar}%` : text,
    resetText: "",
    title: text,
  };
}

function renderSidebarQuotaStrip(acc: AccountRecord, summary: SidebarQuotaSummary | null): string {
  if (!summary) return "";
  const barHtml =
    summary.barPct !== null
      ? `<span class="wx-quota-bar ${summary.tone}"><i style="width:${summary.barPct}%"></i></span>`
      : "";
  const resetHtml = summary.resetText
    ? `<span class="wx-quota-reset">${escapeHtml(summary.resetText)}</span>`
    : "";
  return `
    <div class="wx-quota-strip ${summary.tone}" data-quota-hover-provider="${escapeHtml(acc.providerId)}" data-quota-hover-uuid="${escapeHtml(acc.uuid)}">
      ${barHtml}
      <span class="wx-quota-text wx-quota-text-wide">${escapeHtml(summary.wideText)}</span>
      <span class="wx-quota-text wx-quota-text-narrow">${escapeHtml(summary.narrowText)}</span>
      ${resetHtml}
    </div>
  `;
}

let activeQuotaHoverKey = "";
let activeQuotaHoverHtml = "";
let suppressQuotaScrollHideUntil = 0;

function hideQuotaHoverPopover(): void {
  activeQuotaHoverKey = "";
  activeQuotaHoverHtml = "";
  const el = document.querySelector<HTMLElement>("#wx-quota-hover-popover");
  if (el) {
    el.style.display = "none";
  }
}

function showQuotaHoverPopover(stripEl: HTMLElement, fromRerender = false): void {
  if (!snapshot || isMobilePlatform(snapshot.platform) || modal.kind !== "none") {
    hideQuotaHoverPopover();
    return;
  }
  const providerId = stripEl.dataset.quotaHoverProvider;
  const uuid = stripEl.dataset.quotaHoverUuid;
  if (!providerId || !uuid) {
    hideQuotaHoverPopover();
    return;
  }
  const acc = snapshot.accounts.find((a) => a.providerId === providerId && a.uuid === uuid);
  if (!acc || (!acc.quotaDetail && !acc.quotaText)) {
    hideQuotaHoverPopover();
    return;
  }
  const key = `${providerId}:${uuid}`;

  let pop = document.querySelector<HTMLElement>("#wx-quota-hover-popover");
  if (!pop) {
    pop = document.createElement("div");
    pop.id = "wx-quota-hover-popover";
    pop.className = "wx-quota-popover";
    document.body.appendChild(pop);
  }

  const prov = snapshot.providers.find((p) => p.id === acc.providerId);
  const quotaState = resolveQuotaState(acc);
  const presence = resolveAccountPresence(snapshot, acc);
  const badgeTone =
    presence.state === "limited"
      ? "limited"
      : quotaState.status === "extra"
        ? "extra"
        : quotaState.status === "low" || presence.state === "low"
          ? "low"
          : "normal";
  const badgeText =
    badgeTone === "limited"
      ? t("已限额")
      : badgeTone === "extra"
        ? t("用额外")
        : badgeTone === "low"
          ? t("额度偏低")
          : t("在线可用");
  const detailHtml = acc.quotaDetail
    ? `${renderQuotaDetailPanel(acc.quotaDetail, quotaState.status, quotaState.extraDepleted)}${
        acc.quotaDetail.extraSubtext
          ? `<div class="wx-quota-popover-note">${escapeHtml(tBackend(acc.quotaDetail.extraSubtext))}</div>`
          : ""
      }`
    : `<div class="wx-quota-popover-fallback">${escapeHtml(tBackend(acc.quotaText || ""))}</div>`;

  const nextHtml = `
    <div class="wx-quota-popover-head">
      <div class="wx-quota-popover-title-wrap">
        <span class="wx-quota-popover-title">${escapeHtml(localizeAccountAlias(acc.alias))}</span>
        <span class="wx-quota-popover-sub">${escapeHtml(prov ? localizeProviderShortName(prov) : acc.providerId)}</span>
      </div>
      <span class="wx-quota-popover-badge ${badgeTone}"><i></i>${escapeHtml(badgeText)}</span>
    </div>
    <div class="wx-quota-popover-body">${detailHtml}</div>
  `;

  const rowRect = (stripEl.closest<HTMLElement>(".wx-chat-row, .wx-contact-row") || stripEl).getBoundingClientRect();
  const middleCol = stripEl.closest<HTMLElement>(".wx-middle-col");
  const colRect = middleCol?.getBoundingClientRect() ?? rowRect;
  const left = Math.max(8, Math.round(colRect.left + 8));
  const width = Math.max(168, Math.round(colRect.width - 16));
  const wasVisible = pop.style.display === "block" && pop.style.visibility !== "hidden";

  if (wasVisible && activeQuotaHoverKey === key && activeQuotaHoverHtml === nextHtml && !fromRerender) {
    return;
  }

  activeQuotaHoverKey = key;
  if (activeQuotaHoverHtml !== nextHtml) {
    pop.innerHTML = nextHtml;
    activeQuotaHoverHtml = nextHtml;
  }

  pop.style.left = `${left}px`;
  pop.style.width = `${width}px`;
  if (!wasVisible) {
    pop.style.visibility = "hidden";
    pop.style.display = "block";
  }

  const popHeight = pop.offsetHeight || 96;
  const top =
    rowRect.bottom + 6 + popHeight <= window.innerHeight - 8
      ? Math.round(rowRect.bottom + 6)
      : Math.max(8, Math.round(rowRect.top - popHeight - 6));
  pop.style.top = `${top}px`;
  pop.style.visibility = "visible";
}

function renderAppLogo(className: string): string {
  return `<img class="${className}" src="/logos/krew-logo.png" alt="" draggable="false" />`;
}

function normalizeCloudProviderUi(provider?: CloudSyncProvider | null): "self_hosted" | "webdav" {
  return provider === "webdav" ? "webdav" : "self_hosted";
}

function loadSavedIncludeProxy(fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(SYNC_INCLUDE_PROXY_KEY);
    if (raw === "1") return true;
    if (raw === "0") return false;
  } catch {
  }
  return fallback;
}

function getCloudSyncIndicator(state: ManagerSnapshot): {
  dotClass: "online" | "connecting" | "idle";
  badgeClass: "online" | "connecting" | "offline";
  badgeText: string;
  subtitle: string;
  tooltip: string;
} | null {
  const w = state.settings.webdav;
  if (!w) return null;
  if (w.provider === "self_hosted" && w.authToken) {
    const st = state.selfHostedSyncStatus;
    const connected = Boolean(st?.connected);
    const connecting = Boolean(st?.connecting);
    const badgeText = connected
      ? t("已实时连接")
      : connecting
        ? t("连接中...")
        : t("未实时连接");
    let host = w.url || "";
    try {
      host = new URL(w.url).host || host;
    } catch {
    }
    const userLabel = w.username || "-";
    return {
      dotClass: connected ? "online" : connecting ? "connecting" : "idle",
      badgeClass: connected ? "online" : connecting ? "connecting" : "offline",
      badgeText,
      subtitle: host ? `${userLabel} · ${host}` : userLabel,
      tooltip: t(
        "自建实时同步 · {0} ({1}) · {2}",
        userLabel,
        host || "-",
        badgeText
      ),
    };
  }
  if (w.provider === "webdav" && w.autoSyncEnabled) {
    let host = w.url || "";
    try {
      host = new URL(w.url).host || host;
    } catch {
    }
    return {
      dotClass: "online",
      badgeClass: "online",
      badgeText: t("WebDAV 已启用"),
      subtitle: host || t("WebDAV 自动同步"),
      tooltip: t("WebDAV 自动同步 · {0}", host || "-"),
    };
  }
  return null;
}

function workspaceRail(state: ManagerSnapshot) {
  const unreadTotal = totalUnreadCount();

  const allAiPills = buildAllChatPlatformFilterPills(state);
  const aiPills = buildChatPlatformFilterPills(state);
  const effectiveAiFilter = resolveEffectiveChatFilter(aiPills);

  const extCtx = buildDesktopExtensionContext(state);
  const splitActive = isDesktopSplitWorkspaceActive();
  const railExtTab = getDesktopExtensionTabs().find(
    (tab) => typeof tab.renderRailItems === "function"
  );
  const showingExtRail = Boolean(!splitActive && railExtTab && desktopTab === railExtTab.id);

  const navAriaLabel = showingExtRail
    ? railExtTab!.railAriaLabel?.(extCtx) || railExtTab!.label(extCtx)
    : t("AI 助手子分类");
  type DockNavEntry = { html: string; hasAlert: boolean };
  const dockEntries: DockNavEntry[] = showingExtRail
    ? (railExtTab!.renderRailItems?.(extCtx) ?? []).map((item) => ({
        html: item.html,
        hasAlert: Boolean(item.hasAlert),
      }))
    : aiPills.filter(p => p.id !== "all" && p.id !== "group").map((p) => {
    const active = desktopTab === "chats" && effectiveAiFilter === p.id;
    const prov =
      p.id !== "all" && p.id !== "group" && p.id !== "external"
        ? state.providers.find((x) => x.id === p.id)
        : undefined;
    const unsupported = Boolean(prov && isUnsupportedProvider(prov));
    const baseTip = p.count > 0 ? `${p.label} (${p.count})` : p.label;
    const tip = unsupported ? `${baseTip} · ${t("暂未支持")}` : baseTip;
    let iconInner = "";
    if (p.id === "external") {
      iconInner = `
        <span class="lg-dock-app-tile ext-api">API</span>
        ${p.hasUnread ? `<span class="lg-dock-dot unread" aria-hidden="true"></span>` : p.hasAlert ? `<span class="lg-dock-dot alert" aria-hidden="true"></span>` : ""}
      `;
    } else {
      const logoHtml = prov
        ? renderProviderLogo(prov, "lg-dock-provider-logo")
        : `<span class="lg-dock-provider-fallback">${escapeHtml(Array.from(p.label.trim())[0] ?? "A")}</span>`;
      iconInner = `
        <span class="lg-dock-app-tile ai-prov ${unsupported ? "is-unsupported" : ""}">${logoHtml}</span>
        ${p.hasUnread ? `<span class="lg-dock-dot unread" aria-hidden="true"></span>` : p.hasAlert ? `<span class="lg-dock-dot alert" aria-hidden="true"></span>` : ""}
      `;
    }
    return {
      hasAlert: Boolean(p.hasUnread || p.hasAlert),
      html: `
        <button class="wx-rail-btn ${active ? "active" : ""} ${unsupported ? "is-unsupported" : ""}" aria-label="${escapeHtml(tip)}" aria-pressed="${active}" data-chat-filter="${escapeHtml(p.id)}" title="${escapeHtml(tip)}" type="button" ${unsupported ? `disabled aria-disabled="true"` : ""}>
          <span class="wx-rail-icon" aria-hidden="true">${iconInner}</span>
        </button>
      `,
    };
  });

  const aiDomainIconSvg = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/><path d="M19 3v3M20.5 4.5h-3"/></svg>`;
  const extDomainIconSvg =
    railExtTab?.railIconSvg ||
    `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3.6 9h16.8M3.6 15h16.8"/><path d="M12 3a13.5 13.5 0 0 1 0 18M12 3a13.5 13.5 0 0 0 0 18"/></svg>`;
  const domainSwitchHtml =
    railExtTab && !splitActive
      ? `
      <div class="lg-dock-domain-switch" role="tablist" aria-label="${tHtml("工作区切换")}">
        <button class="lg-dock-domain-btn ${!showingExtRail ? "active" : ""}" data-dock-domain="ai" title="${tHtml("AI 助手")}" aria-label="${tHtml("AI 助手")}" type="button">${aiDomainIconSvg}</button>
        <button class="lg-dock-domain-btn ${showingExtRail ? "active" : ""}" data-dock-domain="${escapeHtml(railExtTab.id)}" title="${escapeHtml(railExtTab.label(extCtx))}" aria-label="${escapeHtml(railExtTab.label(extCtx))}" type="button">${extDomainIconSvg}</button>
      </div>
    `
      : "";

  const availNavH = computeDockNavAvailableHeight(".wx-left-rail.lg-dock-rail");
  const maxFitDirect = Math.max(2, Math.floor((availNavH + 6) / 48));
  let visibleEntries = dockEntries;
  let pagerHtml = "";
  if (dockEntries.length > maxFitDirect) {
    const pageSize = Math.max(2, Math.floor((availNavH - 36 + 6) / 48));
    const totalPages = Math.max(1, Math.ceil(dockEntries.length / pageSize));
    const curPage = Math.max(0, Math.min(totalPages - 1, desktopRailAiPage));
    desktopRailAiPage = curPage;
    const start = curPage * pageSize;
    const end = start + pageSize;
    visibleEntries = dockEntries.slice(start, end);
    const otherPageHasAlert = dockEntries.some(
      (entry, idx) => (idx < start || idx >= end) && entry.hasAlert
    );
    const isLastPage = curPage >= totalPages - 1;
    const chevronSvg = isLastPage
      ? `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="18 15 12 9 6 15"/></svg>`
      : `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>`;
    pagerHtml = `
      <button id="dock-rail-pager-btn" class="lg-dock-pager-btn" data-dock-pager-total="${totalPages}" title="${tHtml("切换平台页（第 {0}/{1} 页，点击翻页）", curPage + 1, totalPages)}" type="button">
        ${chevronSvg}
        <span class="lg-dock-pager-text">${curPage + 1}/${totalPages}</span>
        ${otherPageHasAlert ? `<span class="lg-dock-dot unread" aria-hidden="true"></span>` : ""}
      </button>
    `;
  } else {
    desktopRailAiPage = 0;
  }
  const navItemsHtml = visibleEntries.map((e) => e.html).join("");

  return {
    filter: effectiveAiFilter,
    unreadTotal, navAriaLabel, domainSwitchHtml, navItemsHtml, pagerHtml,
    settingsTitle: state.globalShortcutError || t("设置与外观"),
    warn: Boolean(state.globalShortcutError || updateState.result?.hasUpdate),
    configurable: allAiPills.length > 2,
    computerUse: Boolean(state.settings.computerUse?.enabled),
  };
}

function renderDesktopSplitRightRail(
  _state: ManagerSnapshot,
  socialExtTab: DesktopExtensionTab,
  splitExtCtx: DesktopExtensionContext
): string {
  const dockEntries = (socialExtTab.renderRailItems?.(splitExtCtx) ?? []).map((item) => ({
    html: item.html,
    hasAlert: Boolean(item.hasAlert),
  }));
  const availNavH = computeDockNavAvailableHeight(".wx-split-right-rail.lg-dock-rail");
  const maxFitDirect = Math.max(2, Math.floor((availNavH + 6) / 48));
  let visibleEntries = dockEntries;
  let pagerHtml = "";
  if (dockEntries.length > maxFitDirect) {
    const pageSize = Math.max(2, Math.floor((availNavH - 36 + 6) / 48));
    const totalPages = Math.max(1, Math.ceil(dockEntries.length / pageSize));
    const curPage = Math.max(0, Math.min(totalPages - 1, desktopSplitRightRailPage));
    desktopSplitRightRailPage = curPage;
    const start = curPage * pageSize;
    const end = start + pageSize;
    visibleEntries = dockEntries.slice(start, end);
    const otherPageHasAlert = dockEntries.some(
      (entry, idx) => (idx < start || idx >= end) && entry.hasAlert
    );
    const isLastPage = curPage >= totalPages - 1;
    const chevronSvg = isLastPage
      ? `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="18 15 12 9 6 15"/></svg>`
      : `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>`;
    pagerHtml = `
      <button id="dock-split-right-pager-btn" class="lg-dock-pager-btn" data-split-pager-total="${totalPages}" title="${tHtml("切换平台页（第 {0}/{1} 页，点击翻页）", curPage + 1, totalPages)}" type="button">
        ${chevronSvg}
        <span class="lg-dock-pager-text">${curPage + 1}/${totalPages}</span>
        ${otherPageHasAlert ? `<span class="lg-dock-dot unread" aria-hidden="true"></span>` : ""}
      </button>
    `;
  } else {
    desktopSplitRightRailPage = 0;
  }
  const navAriaLabel =
    socialExtTab.railAriaLabel?.(splitExtCtx) || socialExtTab.label(splitExtCtx);
  const expandIcon = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>`;
  const rightVisible = isDesktopSplitRightVisible();
  return `
    <aside class="wx-rail wx-split-right-rail lg-dock-rail" data-wx-drag="1">
      <nav class="wx-rail-nav" aria-label="${escapeHtml(navAriaLabel)}">
        ${visibleEntries.map((e) => e.html).join("")}
      </nav>
      ${pagerHtml}
      <div class="wx-rail-footer">
        <button id="fp-split-rail-new-btn" class="wx-rail-util-btn" title="${tHtml("添加社交账号")}" aria-label="${tHtml("添加社交账号")}" type="button">
          ${ICON_PLUS}
        </button>
        <button id="fp-split-rail-edit-btn" class="wx-rail-util-btn" title="${tHtml("编辑当前社交账号")}" aria-label="${tHtml("编辑当前社交账号")}" type="button">
          ${ICON_EDIT}
        </button>
        <button id="fp-split-rail-expand-btn" class="wx-rail-util-btn" title="${tHtml("全屏查看社交平台")}" aria-label="${tHtml("全屏查看社交平台")}" type="button">
          ${expandIcon}
        </button>
        ${
          rightVisible
            ? `<button class="wx-rail-util-btn" data-collapse-split-side="right" title="${tHtml("收起右侧内容")}" aria-label="${tHtml("收起右侧内容")}" type="button">${ICON_PANEL_RIGHT_CLOSE}</button>`
            : `<button class="wx-rail-util-btn active" data-expand-split-side="right" title="${tHtml("展开右侧社交内容")}" aria-label="${tHtml("展开右侧社交内容")}" type="button">${ICON_PANEL_RIGHT_OPEN}</button>`
        }
      </div>
    </aside>
  `;
}

function renderDesktopSplitSocialListCol(
  socialExtTab: DesktopExtensionTab,
  splitExtCtx: DesktopExtensionContext
): string {
  if (!computeDesktopSplitLayout().effectiveListVisible) return "";
  const listHtml = socialExtTab.renderList({
    ...splitExtCtx,
    searchQuery: desktopSplitSocialSearchQuery,
  });
  return `
    <section class="wx-split-social-list-col">
      <div class="wx-search-bar" data-wx-drag="1">
        <div class="wx-search-box">
          <span class="wx-search-icon">${ICON_SEARCH}</span>
          <input id="fp-split-list-search" class="wx-search-input" type="text" placeholder="${tHtml("搜索社交账号...")}" value="${escapeHtml(desktopSplitSocialSearchQuery)}" autocomplete="off" />
          ${desktopSplitSocialSearchQuery ? `<button id="fp-split-list-search-clear" class="wx-search-clear" title="${tHtml("清除搜索")}" type="button">×</button>` : ""}
        </div>
        <button id="fp-split-list-plus-btn" class="wx-plus-btn" title="${escapeHtml(socialExtTab.plusTitle(splitExtCtx))}" type="button">${ICON_PLUS}</button>
      </div>
      <div class="wx-list-scroll account-list">
        ${listHtml}
      </div>
    </section>
  `;
}

function revealConversation(): void {
  changeDesktopTab("chats");
  if (chatPlatformFilter !== "all") setChatPlatformFilter("all");
  desktopSearchQuery = "";
  if (desktopSplitViewMode === "right") {
    desktopSplitViewMode = "both";
    saveDesktopSplitSocialState();
  }
}

function selectWorkspaceTab(next: DesktopTab): void {
  if (desktopTab !== next) desktopSearchQuery = "";
  if ((next === "contacts" || next === "chats") && !desktopSidebarLayout.listVisible) {
    desktopSidebarLayout.listVisible = true;
    saveDesktopSidebarLayout();
  }
  changeDesktopTab(next);
  const splitTab = findSplitExtensionTab();
  if ((!splitTab || next !== splitTab.id) && desktopSplitViewMode === "right") {
    desktopSplitViewMode = "both";
    saveDesktopSplitSocialState();
  }
  desktopRailAiPage = 0;
  desktopQuickMenuOpen = false;
  const extTab = findDesktopExtensionTab(next);
  if (extTab && snapshot) {
    extTab.onSelect?.(buildDesktopExtensionContext(snapshot));
  }
  rerenderPreservingScroll();
  syncDesktopLeftPaneWidthToBackend(true);
}

function mcpServiceRow({ id, name, enabled, transport, url }: McpServerConfig) {
  // The path, credentials and query may contain secrets. Only expose the HTTP origin.
  let endpoint: URL | null = null;
  if (transport === "http") {
    try { endpoint = new URL(url); } catch { /* Invalid configuration still has a visible service row. */ }
  }
  const http = endpoint && ["http:", "https:"].includes(endpoint.protocol) ? endpoint : null;
  return {
    id, name, enabled,
    origin: http?.origin ?? "",
    port: http ? http.port || (http.protocol === "https:" ? "443" : "80") : transport,
  };
}

function workspaceBar(state: ManagerSnapshot) {
  const extCtx = buildDesktopExtensionContext(state);
  const extTabs = getDesktopExtensionTabs();
  const splitExtTab = findSplitExtensionTab();
  const activeExtTab = findDesktopExtensionTab(desktopTab);
  const splitModeControlHtml = desktopTab === "agents" || !splitExtTab || activeExtTab?.fullWidthStage
    ? ""
    : desktopTab === splitExtTab.id
      ? `<button class="lg-topbar-chip" data-split-view-mode="both" title="${tHtml("回到左右分屏")}" type="button">${tHtml("分屏")}</button>`
      : `
        <div class="glass-seg-pill wx-split-mode-seg" role="group" aria-label="${tHtml("分屏布局")}">
          <button class="glass-seg-btn ${desktopSplitViewMode === "left" ? "active" : ""}" data-split-view-mode="left" title="${tHtml("仅看左侧 AI（收起右侧）")}" type="button">${tHtml("助手")}</button>
          <button class="glass-seg-btn ${desktopSplitViewMode === "both" ? "active" : ""}" data-split-view-mode="both" title="${tHtml("左右分屏并行")}" type="button">${tHtml("分屏")}</button>
          <button class="glass-seg-btn ${desktopSplitViewMode === "right" ? "active" : ""}" data-split-view-mode="right" title="${tHtml("仅看右侧内容（收起左侧）")}" type="button">${escapeHtml(splitExtTab.railLabel?.(extCtx) ?? splitExtTab.label(extCtx))}</button>
        </div>
      `;
  return {
    platform: state.platform, logo: renderAppLogo("glass-topbar-brand-img"),
    tab: desktopTab, split: splitModeControlHtml,
    mcp: {
      servers: (state.settings.mcpServers ?? []).map(mcpServiceRow),
      onSettings: () => void openBrainModal("mcp"),
    },
    remoteCount: state.remoteHosts?.length ?? 0, onTab: selectWorkspaceTab,
    tabs: extTabs.map(tab => ({ id: tab.id, label: tab.label(extCtx) })),
    rail: workspaceRail(state),
    listVisible: desktopSidebarLayout.listVisible,
    listToggle: !hideEmptyPlatformList(state) && !isLibraryTab() && !activeExtTab?.fullWidthStage && isDesktopSplitLeftVisible(),
    expandLeft: !isDesktopSplitLeftVisible(),
    update: Boolean(updateState.result?.hasUpdate),
  };
}

function renderDesktopPaneToggleGroup(): string {
  return "";
}

function quickAddProviders(providers: ProviderInfo[]): ProviderInfo[] {
  const enabled = providers.filter((p) => !isUnsupportedProvider(p));
  if (!enabled.some((p) => p.id === "gemini")) return enabled;
  // Keep legacy accounts accessible from their own site, but offer one Gemini shortcut.
  return enabled.filter((p) => !p.isCustom || !/^https:\/\/gemini\.google\.com(?::443)?(?:[/?#]|$)/i.test(p.entryUrl));
}

function renderDesktopQuickMenu(state: ManagerSnapshot): string {
  if (!desktopQuickMenuOpen) return "";
  const enabledProviders = quickAddProviders(state.providers);
  return `
    <div id="desktop-quick-backdrop" class="wx-plus-backdrop"></div>
    <div class="wx-plus-menu" role="menu">
      ${enabledProviders
        .map((p) => {
          return `
        <button class="wx-plus-item" data-desktop-quick-add="${escapeHtml(p.id)}" type="button">
          <span class="wx-plus-icon">${renderProviderLogo(p, "wx-plus-logo")}</span>
          <span>${tHtml("新增 {0} 账号", escapeHtml(localizeProviderShortName(p)))}</span>
        </button>
      `;
        })
        .join("")}
      <div class="wx-plus-divider"></div>
      <button class="wx-plus-item" data-desktop-quick-action="custom-provider" type="button">
        <span class="wx-plus-icon">${ICON_PLUS}</span>
        <span>${tHtml("添加自定义 AI 站点")}</span>
      </button>
      <button class="wx-plus-item" data-desktop-quick-action="external" type="button">
        <span class="wx-plus-icon">${ICON_CONTACTS}</span>
        <span>${tHtml("管理 API / CLI 成员")}</span>
      </button>
    </div>
  `;
}

type ChatFilterPill = {
  id: string;
  label: string;
  count: number;
  hasUnread: boolean;
  hasAlert: boolean;
};

function bindFilterOrder(list: HTMLElement) {
  const options = { signal: workspaceBindings.signal };
  const rows = () => Array.from(list.querySelectorAll<HTMLElement>("[data-filter-id]"));
  function move(row: HTMLElement, before: Element | null) {
    if (modal.kind !== "chat-filter-config" || before === row || before === row.nextElementSibling) return;
    list.insertBefore(row, before);
    modal.orderDraft = rows().map(item => item.dataset.filterId!);
  }

  for (const row of rows()) {
    const grip = row.querySelector<HTMLButtonElement>(".filter-grip")!;
    grip.addEventListener("keydown", ev => {
      if (!ev.altKey || (ev.key !== "ArrowUp" && ev.key !== "ArrowDown")) return;
      ev.preventDefault();
      const up = ev.key === "ArrowUp";
      const neighbor = up ? row.previousElementSibling : row.nextElementSibling;
      if (!neighbor) return;
      move(row, up ? neighbor : neighbor.nextElementSibling);
      grip.focus();
      row.scrollIntoView({ block: "nearest" });
    }, options);
    row.addEventListener("pointerdown", start => {
      const target = start.target as Element;
      if (!start.isPrimary || start.button !== 0 || target.closest("input")) return;
      if (start.pointerType !== "mouse" && !grip.contains(target)) return;
      target.setPointerCapture(start.pointerId);
      let marker: HTMLElement | undefined;
      let below = false;
      function track(ev: PointerEvent) {
        if (ev.pointerId !== start.pointerId) return;
        if (!marker && Math.abs(ev.clientY - start.clientY) < 5) return;
        row.setPointerCapture(ev.pointerId);
        row.classList.add("dragging");
        const bounds = list.getBoundingClientRect();
        if (ev.clientY < bounds.top + 20) list.scrollTop -= 10;
        if (ev.clientY > bounds.bottom - 20) list.scrollTop += 10;
        marker?.classList.remove("drag-over-top", "drag-over-bottom");
        marker = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>("[data-filter-id]") ?? undefined;
        if (!marker || marker === row) return;
        below = ev.clientY >= marker.getBoundingClientRect().top + marker.offsetHeight / 2;
        marker.classList.add(below ? "drag-over-bottom" : "drag-over-top");
      }
      function finish(ev: PointerEvent) {
        if (ev.pointerId !== start.pointerId) return;
        row.removeEventListener("pointermove", track);
        row.removeEventListener("pointerup", finish);
        row.removeEventListener("pointercancel", finish);
        row.classList.remove("dragging");
        marker?.classList.remove("drag-over-top", "drag-over-bottom");
        if (ev.type === "pointerup" && marker && marker !== row) {
          move(row, below ? marker.nextElementSibling : marker);
        }
      }
      row.addEventListener("pointermove", track);
      row.addEventListener("pointerup", finish);
      row.addEventListener("pointercancel", finish);
    }, options);
  }
}

function buildDefaultChatPlatformFilterPills(state: ManagerSnapshot): ChatFilterPill[] {
  const pills: ChatFilterPill[] = [
    { id: "all", label: t("全部"), count: 0, hasUnread: false, hasAlert: false },
  ];
  const byProvider = new Map<string, AccountRecord[]>();
  for (const acc of state.accounts) {
    const arr = byProvider.get(acc.providerId);
    if (arr) arr.push(acc);
    else byProvider.set(acc.providerId, [acc]);
  }
  for (const prov of state.providers) {
    if (isUnsupportedProvider(prov)) continue;
    const accs = byProvider.get(prov.id) ?? [];
    if (prov.isCustom && accs.length === 0) continue;
    pills.push({
      id: prov.id,
      label: localizeProviderShortName(prov),
      count: accs.length,
      hasUnread: accs.some((a) => getUnreadCount(unreadKeyForAccount(a.providerId, a.uuid)) > 0),
      hasAlert: accs.some((a) => {
        const p = resolveAccountPresence(state, a);
        return p.state === "offline" || p.state === "limited";
      }),
    });
  }
  const exts = state.externalAgents ?? [];
  if (exts.length > 0) {
    pills.push({
      id: "external",
      label: "API/CLI",
      count: exts.length,
      hasUnread: exts.some((e) =>
        getUnreadCount(unreadKeyForAccount(e.kind === "openai_api" ? "api" : "cli", e.id)) > 0
      ),
      hasAlert: false,
    });
  }
  return pills;
}

function buildAllChatPlatformFilterPills(state: ManagerSnapshot): ChatFilterPill[] {
  const defaults = buildDefaultChatPlatformFilterPills(state);
  if (chatFilterPrefs.order.length === 0) return defaults;
  const allPill = defaults[0];
  const rest = defaults.slice(1);
  const rankMap = new Map<string, number>();
  chatFilterPrefs.order.forEach((id, idx) => {
    if (!rankMap.has(id)) rankMap.set(id, idx);
  });
  const sorted = [...rest].sort((a, b) => {
    const ra = rankMap.get(a.id);
    const rb = rankMap.get(b.id);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return 0;
  });
  return [allPill, ...sorted];
}

function buildChatPlatformFilterPills(state: ManagerSnapshot): ChatFilterPill[] {
  const hiddenSet = new Set(chatFilterPrefs.hidden);
  return buildAllChatPlatformFilterPills(state).filter(
    (p) => p.id === "all" || (p.id === "group" && !isMobilePlatform(state.platform)) || !hiddenSet.has(p.id)
  );
}

function resolveEffectiveChatFilter(pills: ChatFilterPill[]): string {
  if (isUnsupportedProviderId(chatPlatformFilter, snapshot)) return "all";
  return pills.some((p) => p.id === chatPlatformFilter) ? chatPlatformFilter : "all";
}

function renderChatPlatformFilterBar(state: ManagerSnapshot, variant: "desktop" | "mobile"): string {
  const allPills = buildAllChatPlatformFilterPills(state);
  if (allPills.length <= 2) return "";
  const pills = buildChatPlatformFilterPills(state);
  const activeId = resolveEffectiveChatFilter(pills);
  return `
    <div class="wx-chat-filter-bar ${variant === "mobile" ? "is-mobile" : ""}" role="tablist">
      ${pills
        .map((p) => {
          const active = p.id === activeId;
          const dotHtml =
            !active && p.hasUnread
              ? `<span class="wx-filter-dot unread"></span>`
              : !active && p.hasAlert
                ? `<span class="wx-filter-dot alert"></span>`
                : "";
          return `<button class="wx-chat-filter-pill ${active ? "active" : ""}" data-chat-filter="${escapeHtml(p.id)}" role="tab" aria-selected="${active}" type="button">${escapeHtml(p.label)}${dotHtml}</button>`;
        })
        .join("")}
      <button id="chat-filter-config-btn" class="wx-chat-filter-config-btn" type="button" title="${tHtml("自定义显示与排序")}" aria-label="${tHtml("自定义显示与排序")}">${ICON_SETTINGS}</button>
    </div>
  `;
}

function topicBusy(chat?: CueDirectChatRecord) {
  return chat?.messages.some(m => m.status === "sending" || m.status === "streaming" ||
    m.status === "queued" || m.status === "waiting_approval");
}

function renderDesktopChatsTab(state: ManagerSnapshot, query: string) {
  const providerMap = new Map(state.providers.map((p) => [p.id, p]));
  const directChatMap = new Map<string, CueDirectChatRecord>();
  for (const dc of state.cueDirectChats ?? []) {
    directChatMap.set(`${dc.providerId ?? "cue"}:${dc.accountUuid}`, dc);
  }
  const q = query.trim().toLowerCase();
  const effectiveFilter = resolveEffectiveChatFilter(buildChatPlatformFilterPills(state));

  type ChatEntry = {
    id: string;
    pinned: boolean;
    active: boolean;
    orderRank: number;
    timeMs: number;
    activityMs: number;
    html: string;
  };

  const entries: ChatEntry[] = [];
  const canDragChatRow = (isPinned: boolean) =>
    !q && (isPinned || desktopChatSortMode === "manual");

  for (const acc of state.accounts) {
    if (effectiveFilter !== "all" && effectiveFilter !== acc.providerId) continue;
    const prov = providerMap.get(acc.providerId);
    if (!prov || isUnsupportedProvider(prov)) continue;
    const directChat = directChatMap.get(`${acc.providerId}:${acc.uuid}`);
    const lastDirect = directChat?.messages[directChat.messages.length - 1];
    const pageError = findAccountPageError(state, acc);
    const quotaState = resolveQuotaState(acc);
    if (
      q &&
      !acc.alias.toLowerCase().includes(q) &&
      !prov.name.toLowerCase().includes(q) &&
      !prov.shortName.toLowerCase().includes(q) &&
      !(acc.proxyUrl ?? "").toLowerCase().includes(q)
    ) {
      continue;
    }
    const active = viewMode === "provider" && isSameKey(state.activeAccount, acc);
    const switching = isSameKey(effectiveSwitchingKey(state), acc);
    const lightweight = usesNativeDirectStage(acc);
    const presence = resolveAccountPresence(state, acc);
    const sidebarQuota = buildSidebarQuotaSummary(acc, presence, quotaState);
    const id = `acc:${acc.providerId}:${acc.uuid}`;
    const pinned = desktopPinnedIds.has(id);
    const isAlertSub = presence.state === "offline" || presence.state === "limited";
    let preview = lightweight ? t("⚡ 轻量原生对话") : t("网页隔离会话");
    if (presence.state === "offline") {
      preview = pageError ? tBackend(pageError) : t("登录态失效，请重登");
    } else if (presence.state === "limited" && !lastDirect) {
      preview = t("已限额{0}", presence.resetText ? ` · ${presence.resetText}` : "");
    } else if (lastDirect) {
      preview = lastDirect.content.trim()
        ? `${lastDirect.role === "user" ? t("我: ") : ""}${lastDirect.content.trim()}`
        : t("[附件 {0}]", lastDirect.media?.length ?? 1);
    } else if (!sidebarQuota && acc.quotaText) {
      preview = tBackend(acc.quotaText);
    } else if (sidebarQuota) {
      preview = lightweight ? t("开始对话") : t("打开会话");
    }
    const timeMs = lastDirect?.createdAtMs ?? acc.createdAtMs;
    const timeText = lastDirect ? formatShortTime(lastDirect.createdAtMs) : "";
    const unread = getUnreadCount(unreadKeyForAccount(acc.providerId, acc.uuid));
    const activityMs = lastDirect?.createdAtMs ?? 0;
    const isWorking = Boolean(
      directChat?.messages.some(
        (m) => m.role !== "user" && (m.status === "sending" || m.status === "streaming" || m.status === "queued")
      )
    );

    entries.push({
      id,
      pinned,
      active,
      orderRank: 1,
      timeMs,
      activityMs,
      html: `
        <div class="wx-chat-row ${active ? "active" : ""} ${switching ? "switching" : ""} ${pinned ? "pinned" : ""} ${presence.state === "limited" ? "is-limited" : ""}" data-provider-id="${escapeHtml(acc.providerId)}" data-switch-uuid="${escapeHtml(acc.uuid)}" data-chat-entry-id="${escapeHtml(id)}" data-chat-pinned="${pinned ? "1" : "0"}" ${canDragChatRow(pinned) ? `draggable="true"` : ""}>
          <div class="wx-chat-avatar wx-provider-avatar ${isAlertSub ? "warn" : ""} ${isWorking ? "is-working" : ""}">
            ${renderAccountAvatarContent(acc, prov, isWorking)}
            ${isWorking ? `<span class="wx-avatar-work-chip" aria-hidden="true">${ICON_AVATAR_LAPTOP_WORK}</span>` : ""}
            ${unread > 0 ? renderUnreadBadgeHtml(unread) : renderPresencePip(presence)}
          </div>
          <div class="wx-chat-body">
            <div class="wx-chat-top">
              <button type="button" class="wx-chat-name" title="${escapeHtml(localizeAccountAlias(acc.alias))}">${escapeHtml(localizeAccountAlias(acc.alias))}</button>
              <span class="wx-brand-tag ${lightweight ? "proto" : "web"}">${escapeHtml(localizeProviderShortName(prov))}${lightweight ? t(" ⚡协议") : t(" · 网页")}</span>
              ${timeText ? `<span class="wx-chat-time">${escapeHtml(timeText)}</span>` : ""}
            </div>
            <div class="wx-chat-sub">
              <span class="wx-chat-preview ${presence.state === "limited" ? "limited" : isAlertSub ? "warn" : ""}">${escapeHtml(preview)}</span>
            </div>
            ${renderSidebarQuotaStrip(acc, sidebarQuota)}
          </div>
        </div>
      `,
    });
  }

  for (const ext of getDirectListExternalAgents(state)) {
    if (effectiveFilter !== "all" && effectiveFilter !== "external") continue;
    const pid: ProviderId = ext.kind === "openai_api" ? "api" : "cli";
    if (
      q &&
      !ext.name.toLowerCase().includes(q) &&
      !(ext.model || "").toLowerCase().includes(q) &&
      !(ext.command || "").toLowerCase().includes(q)
    ) {
      continue;
    }
    const directChat = directChatMap.get(`${pid}:${ext.id}`);
    const lastDirect = directChat?.messages[directChat.messages.length - 1];
    const active =
      viewMode === "provider" &&
      state.activeAccount?.providerId === pid &&
      state.activeAccount?.uuid === ext.id;
    const id = `ext:${ext.id}`;
    const pinned = desktopPinnedIds.has(id);
    const preview = lastDirect?.content.trim()
      ? `${lastDirect.role === "user" ? t("我: ") : ""}${lastDirect.content.trim()}`
      : ext.kind === "openai_api"
        ? ext.model || ext.baseUrl || "OpenAI API"
        : [ext.command, ...ext.args].join(" ") || t("本地 CLI");
    const timeMs = lastDirect?.createdAtMs ?? ext.createdAtMs;
    const timeText = lastDirect ? formatShortTime(lastDirect.createdAtMs) : "";
    const activityMs = lastDirect?.createdAtMs ?? 0;
    const unread = getUnreadCount(unreadKeyForAccount(pid, ext.id));
    const localBrain = ext.id === getLocalBrainChannelId(state) && !getRemoteHostStatus(state, ext).isRemote;
    const target = localBrain ? getLocalBrainPrimaryTarget(state) : null;
    const provider = target?.kind === "account" ? state.providers.find((p) => p.id === target.providerId) : null;
    const mode = !target ? t("暂无可用账号")
      : provider?.id === "muse" ? t("Muse 旁聊") : provider ? t("协议直连") : target.tag;
    const extWorking = Boolean(
      directChat?.messages.some(
        (m) => m.role !== "user" && (m.status === "sending" || m.status === "streaming" || m.status === "queued")
      )
    );

    entries.push({
      id,
      pinned,
      active,
      orderRank: 2,
      timeMs,
      activityMs,
      html: `
        <div class="wx-chat-row ${localBrain ? "brain-heading" : ""} ${active ? "active" : ""} ${pinned ? "pinned" : ""}" data-desktop-ext-id="${escapeHtml(ext.id)}" data-chat-entry-id="${escapeHtml(id)}" data-chat-pinned="${pinned ? "1" : "0"}" ${canDragChatRow(pinned) ? `draggable="true"` : ""}>
          <div class="wx-chat-avatar wx-ext-avatar ${localBrain ? "wx-brain-avatar" : "wx-brand-ext-avatar"} ${extWorking ? "is-working" : ""}">
            ${localBrain
              ? `<img src="/logos/brain.svg" alt="${tHtml("本机大脑")}" draggable="false" />`
              : renderBrandLogo(detectCliBrand(ext), 22)}
            ${extWorking ? `<span class="wx-avatar-work-chip" aria-hidden="true">${ICON_AVATAR_LAPTOP_WORK}</span>` : ""}
            ${active ? `<span class="wx-online-pip"></span>` : ""}
            ${renderUnreadBadgeHtml(unread)}
          </div>
          <div class="wx-chat-body">
            <div class="wx-chat-top">
              <button type="button" class="wx-chat-name" title="${escapeHtml(ext.name)}">${escapeHtml(ext.name)}</button>
              ${localBrain
                ? `<span class="wx-brain-route" role="img" aria-label="${escapeHtml(mode)}" title="${escapeHtml(mode)}">${provider ? renderProviderLogo(provider) : ICON_PROXY_STATUS}</span>`
                : `<span class="wx-brand-tag ext">${ext.kind === "openai_api" ? "API" : "CLI"}</span>${renderExternalAgentLocationBadges(state, ext)}`}
              ${!localBrain && timeText ? `<span class="wx-chat-time">${escapeHtml(timeText)}</span>` : ""}
            </div>
            <div class="wx-chat-sub">
              <span class="wx-chat-preview">${escapeHtml(localBrain && !lastDirect ? getConfiguredLocalBrainSummary(state) || mode : preview)}</span>
            </div>
          </div>
        </div>
      `,
    });
  }

  sortChatEntries(entries);

  const searchHits = q
    ? searchAllMessages(state, query, effectiveFilter)
    : [];
  const hitsHtml =
    searchHits.length > 0
      ? `
        <div class="wx-search-hits-section">
          <div class="wx-search-hits-title">${tHtml("聊天记录 ({0})", searchHits.length)}</div>
          ${searchHits
            .map((h) => {
              const attrs =
                h.kind === "group"
                  ? `data-jump-hit-group="${escapeHtml(h.groupId!)}" data-jump-msg-id="${escapeHtml(h.msgId)}"`
                  : `data-jump-hit-provider="${escapeHtml(h.providerId!)}" data-jump-hit-uuid="${escapeHtml(h.accountUuid!)}" data-jump-hit-topic="${escapeHtml(h.topicId ?? "")}" data-jump-msg-id="${escapeHtml(h.msgId)}"`;
              return `
                <button class="wx-search-hit-row" ${attrs} type="button">
                  <div class="wx-search-hit-top">
                    <span class="wx-search-hit-name">${escapeHtml(h.title)}</span>
                    <span class="wx-brand-tag">${escapeHtml(h.badge)}</span>
                    <span class="wx-chat-time">${escapeHtml(formatShortTime(h.createdAtMs))}</span>
                  </div>
                  <div class="wx-search-hit-snippet">${escapeHtml(h.snippet)}</div>
                </button>
              `;
            })
            .join("")}
        </div>
      `
      : "";

  if (entries.length === 0 && searchHits.length === 0) {
    if (effectiveFilter !== "all") {
      const filterProv = providerMap.get(effectiveFilter);
      return `
        <div class="wx-empty-col">
          <div class="wx-empty-text">${tHtml("该分类下没有匹配的会话")}</div>
          <div class="wx-empty-actions">
            ${filterProv && filterProv.enabled && !isUnsupportedProvider(filterProv) ? `<button class="wx-pill-btn primary" data-desktop-quick-add="${escapeHtml(filterProv.id)}" type="button">${ICON_PLUS}${tHtml("新增 {0} 账号", escapeHtml(localizeProviderShortName(filterProv)))}</button>` : ""}
            <button class="wx-pill-btn ${filterProv && filterProv.enabled && !isUnsupportedProvider(filterProv) ? "" : "primary"}" data-chat-filter="all" type="button">${btnLabel(uiIcons.ICON_CHAT_BUBBLE, "查看全部会话")}</button>
          </div>
        </div>
      `;
    }
    return `
      <div class="wx-empty-col">
        <div class="wx-empty-text">${q ? t("未找到匹配的会话或聊天记录") : t("暂无账号")}</div>
        <div class="wx-empty-actions">
          <button class="wx-pill-btn" data-desktop-quick-add="cue" type="button">${btnLabel(uiIcons.ICON_USER_PLUS, "添加账号")}</button>
        </div>
      </div>
    `;
  }

  return { entries, hitsHtml };
}

function renderDesktopContactsTab(
  state: ManagerSnapshot,
  provider: ProviderInfo,
  query: string
): string {
  const q = query.trim().toLowerCase();
  const enabledProviders = state.providers.filter((p) => !isUnsupportedProvider(p));
  const canReorder =
    modal.kind === "none" && state.conflicts.length === 0 && !busy;

  const sectionsHtml = enabledProviders
    .map((p) => {
      const pAccounts = state.accounts.filter((a) => a.providerId === p.id);
      const filtered = q
        ? pAccounts.filter(
            (a) =>
              a.alias.toLowerCase().includes(q) ||
              p.name.toLowerCase().includes(q) ||
              p.shortName.toLowerCase().includes(q) ||
              (a.proxyUrl ?? "").toLowerCase().includes(q)
          )
        : pAccounts;
      if (q && filtered.length === 0 && !p.name.toLowerCase().includes(q)) {
        return "";
      }
      const groupKey = `provider:${p.id}`;
      const collapsed = !q && desktopCollapsedGroups.has(groupKey);
      const isSelectedProv = p.id === provider.id;
      const canReorderProv = !q && canReorder && enabledProviders.length > 1;
      const canReorderAccs = !q && canReorder && filtered.length > 1;

      return `
        <div class="wx-contact-section ${isSelectedProv ? "current-prov" : ""}">
          <div class="wx-group-head" data-toggle-desktop-group="${escapeHtml(groupKey)}" ${canReorderProv ? `draggable="true" data-sort-provider="${escapeHtml(p.id)}"` : ""}>
            <span class="wx-chevron">${collapsed ? ICON_CHEVRON_RIGHT : ICON_CHEVRON_DOWN}</span>
            <span class="wx-group-logo-wrap">${renderProviderLogo(p, "wx-group-logo")}</span>
            <span class="wx-group-title">${escapeHtml(localizeProviderName(p))}</span>
            <span class="wx-group-count">${filtered.length}</span>
            ${p.isCustom ? `<button class="wx-group-add-btn danger" data-delete-custom-provider="${escapeHtml(p.id)}" title="${tHtml("删除自定义站点「{0}」", escapeHtml(localizeProviderName(p)))}" type="button">${ICON_TRASH}</button>` : ""}
            <button class="wx-group-add-btn" data-desktop-add-provider="${escapeHtml(p.id)}" title="${tHtml("新增 {0} 账号", escapeHtml(localizeProviderShortName(p)))}" type="button">${ICON_PLUS}</button>
          </div>
          ${
            collapsed
              ? ""
              : `<div class="wx-contact-items">
                  ${
                    filtered.length === 0
                      ? `<div class="wx-contact-empty" data-desktop-add-provider="${escapeHtml(p.id)}">${tHtml("新增 {0} 账号", escapeHtml(localizeProviderShortName(p)))}</div>`
                      : filtered
                          .map((acc) => {
                            const active = viewMode === "provider" && isSameKey(state.activeAccount, acc);
                            const switching = isSameKey(effectiveSwitchingKey(state), acc);
                            const quotaState = resolveQuotaState(acc);
                            const pageError = findAccountPageError(state, acc);
                            const presence = resolveAccountPresence(state, acc);
                            const sidebarQuota = buildSidebarQuotaSummary(acc, presence, quotaState);
                            const isAlertSub = presence.state === "offline" || presence.state === "limited";
                            const poolSummary = resolveAccountPoolSummary(state, acc);
                            const poolRouteText = poolSummary
                              ? poolSummary.pinnedNodeName
                                ? t("池:{0}·{1}", poolSummary.poolName, poolSummary.pinnedNodeName)
                                : t("池:{0}", poolSummary.poolName)
                              : acc.proxyUrl
                                ? t("独立代理")
                                : "";
                            const statusSub =
                              presence.state === "offline"
                                ? (pageError ? tBackend(pageError) : t("需重登"))
                                : !sidebarQuota
                                  ? presence.state === "limited"
                                    ? t("已限额{0}", presence.resetText ? ` · ${presence.resetText}` : "")
                                    : acc.quotaText ? tBackend(acc.quotaText) : ""
                                  : "";
                            const subParts = [
                              statusSub,
                              poolRouteText,
                              usesNativeDirectStage(acc) ? t("⚡协议") : t("网页"),
                            ].filter(Boolean);
                            return `
                              <div class="wx-contact-row account-row ${active ? "active" : ""} ${switching ? "switching" : ""} ${presence.state === "limited" ? "is-limited" : ""}" data-provider-id="${escapeHtml(acc.providerId)}" data-switch-uuid="${escapeHtml(acc.uuid)}" ${canReorderAccs ? `draggable="true"` : ""}>
                                <div class="wx-contact-avatar wx-provider-avatar ${isAlertSub ? "warn" : ""}">
                                  ${renderAccountAvatarContent(acc, p)}
                                  ${renderPresencePip(presence)}
                                </div>
                                <div class="wx-contact-meta">
                                  <div class="wx-contact-name-row">
                                    <span class="wx-contact-name">${escapeHtml(localizeAccountAlias(acc.alias))}</span>
                                  </div>
                                  <div class="wx-contact-sub ${presence.state === "limited" ? "limited" : isAlertSub ? "warn" : ""}">${escapeHtml(subParts.join(" · ") || t("打开会话"))}</div>
                                  ${renderSidebarQuotaStrip(acc, sidebarQuota)}
                                </div>
                                <div class="wx-row-ops row-ops">
                                  <button class="wx-row-op-btn" data-provider-id="${escapeHtml(acc.providerId)}" data-rename-uuid="${escapeHtml(acc.uuid)}" title="${tHtml("编辑")}" type="button">${ICON_EDIT}</button>
                                  <button class="wx-row-op-btn danger" data-provider-id="${escapeHtml(acc.providerId)}" data-remove-uuid="${escapeHtml(acc.uuid)}" title="${tHtml("移除")}" type="button">${ICON_TRASH}</button>
                                </div>
                              </div>
                            `;
                          })
                          .join("")
                  }
                </div>`
          }
        </div>
      `;
    })
    .join("");

  const extAgents = getDirectListExternalAgents(state).filter(
    (e) =>
      !q ||
      e.name.toLowerCase().includes(q) ||
      (e.model || "").toLowerCase().includes(q) ||
      (e.command || "").toLowerCase().includes(q)
  );
  const extCollapsed = !q && desktopCollapsedGroups.has("ext:all");
  const extSectionHtml = `
    <div class="wx-contact-section">
      <div class="wx-group-head" data-toggle-desktop-group="ext:all">
        <span class="wx-chevron">${extCollapsed ? ICON_CHEVRON_RIGHT : ICON_CHEVRON_DOWN}</span>
        <span class="wx-group-icon-pill ext"><img src="/logos/brain.svg" width="18" height="18" alt="" draggable="false" /></span>
        <span class="wx-group-title">${tHtml("自动调度 · API / CLI")}</span>
        <span class="wx-group-count">${extAgents.length}</span>
        <button class="wx-group-add-btn" data-desktop-quick-action="external" title="${tHtml("管理 API / CLI")}" type="button">${ICON_EDIT}</button>
      </div>
      ${
        extCollapsed
          ? ""
          : `<div class="wx-contact-items">
              ${
                extAgents.length === 0
                  ? `<div class="wx-contact-empty" data-desktop-quick-action="external">${tHtml("添加 API 或 CLI 成员")}</div>`
                  : extAgents
                      .map((e) => {
                        const pid: ProviderId = e.kind === "openai_api" ? "api" : "cli";
                        const active =
                          viewMode === "provider" &&
                          state.activeAccount?.providerId === pid &&
                          state.activeAccount?.uuid === e.id;
                        return `
                          <div class="wx-contact-row ${active ? "active" : ""}" data-desktop-ext-id="${escapeHtml(e.id)}">
                            <div class="wx-contact-avatar wx-ext-avatar">
                              <span>${escapeHtml(Array.from(e.name.trim())[0] || "A")}</span>
                              ${active ? `<span class="wx-online-pip"></span>` : ""}
                            </div>
                            <div class="wx-contact-meta">
                              <div class="wx-contact-name-row">
                                <span class="wx-contact-name">${escapeHtml(e.name)}</span>
                                <span class="wx-brand-tag ext">${e.kind === "openai_api" ? "API" : "CLI"}</span>
                                ${renderExternalAgentLocationBadges(state, e)}
                              </div>
                              <div class="wx-contact-sub">${escapeHtml(e.kind === "openai_api" ? e.model || e.baseUrl : [e.command, ...e.args].join(" "))}</div>
                            </div>
                          </div>
                        `;
                      })
                      .join("")
              }
            </div>`
      }
    </div>
  `;

  const alertCount = collectDashboardAlertItems(state).length;
  return `
    <div class="wx-contacts-toolbar">
      <button id="smart-switch-btn" class="wx-tool-chip" title="${tHtml("切换到 {0} 剩余额度最多的账号", escapeHtml(localizeProviderShortName(provider)))}" type="button">${ICON_BOLT}<span>${tHtml("按额度切换")}</span></button>
      <button id="sort-quota-btn" class="wx-tool-chip" title="${tHtml("按剩余额度降序排列 {0}", escapeHtml(localizeProviderShortName(provider)))}" type="button"><span>${tHtml("额度排序")}</span></button>
      <button id="sync-all-btn" class="wx-tool-chip" title="${tHtml("刷新全平台可用额度")}" type="button">${ICON_REFRESH}<span>${tHtml("刷额度")}</span></button>
      <button id="open-dashboard-btn" class="wx-tool-chip ${alertCount > 0 ? "has-alert" : ""}" title="${tHtml("额度与登录态总览看板")}" type="button"><span>${tHtml("总览")}</span>${alertCount > 0 ? `<span class="wx-tool-alert-dot">${alertCount > 99 ? "99+" : alertCount}</span>` : ""}</button>
      <button class="wx-tool-chip" data-desktop-quick-action="custom-provider" title="${tHtml("添加自定义隔离网页站点")}" type="button"><span>${tHtml("自定义站点")}</span></button>
    </div>
    <div class="wx-contacts-scroll-body">
      ${extSectionHtml}
      ${sectionsHtml}
    </div>
  `;
}

const settingsPoolDrafts = new WeakMap<Extract<ModalMode, { kind: "settings" }>, Extract<ModalMode, { kind: "proxy-pool" }>>();

function poolFields(pool: Extract<ModalMode, { kind: "proxy-pool" }>) {
  return JSON.stringify([
    pool.nameDraft, pool.proxiesDraft, pool.timezoneDraft, pool.bypassTunDraft, pool.dynamicRotatingDraft,
    pool.selectedAccounts, pool.subUrlDraft, pool.subFilterDraft, pool.subNodes,
  ]);
}

function poolMatches(pool: ProxyPool, query: string) {
  return !query || [pool.name, pool.timezone, pool.subscriptionUrl, ...pool.proxies,
    ...(pool.subscriptionNodes ?? []).map(node => node.name)]
    .some(value => value?.toLowerCase().includes(query));
}

function editNote(note?: NonNullable<ManagerSnapshot["notes"]>[number]): void {
  void setModal({
    kind: "note-editor",
    noteId: note?.id ?? null,
    titleDraft: note?.title ?? "",
    contentDraft: note?.content ?? "",
    tagsDraft: (note?.tags ?? []).join(", "),
    pinnedDraft: note?.pinned ?? false,
    sourceLabelDraft: note?.sourceLabel ?? null,
    previewMode: Boolean(note),
  });
}

function editChatAccount(acc: AccountRecord) {
  return setModal({
    kind: "rename",
    account: acc,
    draft: acc.autoAlias ? "" : acc.alias,
    proxyDraft: acc.proxyUrl ?? "",
    proxyViaRelayDraft: Boolean(acc.proxyViaRelay),
    proxyPoolIdDraft: acc.proxyPoolId ?? "",
    proxyPoolNodeIdDraft: acc.proxyPoolNodeId ?? "",
    timezoneDraft: acc.timezone ?? "",
    cookieDraft: "",
    lightweightChat: Boolean(acc.lightweightChat),
  });
}

async function deleteDirectTopic(activeDirectPid: ProviderId, activeCueUuid: string, topicId: string) {
  const activeDraftKey = `${activeDirectPid}:${activeCueUuid}`;
  if (switchingTopicKey) return;
  const clearing = topicId === "__current__";
  if (clearing && loadingDirectAttachments.has(activeDraftKey)) {
    throw new Error(t("正在读取附件，请稍后再试。"));
  }
  if (clearing && (cueDirectDrafts[activeDraftKey]?.trim() || directAttachedFiles[activeDraftKey]?.length)) {
    throw new Error(t("当前新对话有未发送的内容，请先发送或清空后再切换话题。"));
  }
  const generation = navSwitchGen;
  const searchRevision = directSearchRevision;
  switchingTopicKey = activeDraftKey;
  try {
    rerenderPreservingScroll();
    const next = await invoke<ManagerSnapshot>("delete_direct_chat_topic", {
      providerId: activeDirectPid,
      uuid: activeCueUuid,
      topicId,
    });

    if (generation !== navSwitchGen) return;
    snapshot = next;
    if (clearing && next.activeAccount?.providerId === activeDirectPid && next.activeAccount.uuid === activeCueUuid) {
      if (searchRevision === directSearchRevision) {
        directSearchOpen = false;
        directSearchQuery = "";
      }
      directTopicsOpen = false;
    }
  } finally {
    switchingTopicKey = null;
  }
}

function chatRowActions(state: ManagerSnapshot, row: DOMStringMap): ChatAction[] {
  const actions: ChatAction[] = [];
  const add = (icon: ChatAction["icon"], label: string, run: ChatAction["run"], divider = false, danger = false) =>
    actions.push({ icon, label: t(label), divider, danger, run: async () => {
      try { await run(); } catch (error) { showInlineNotice(String(error)); }
    } });
  const account = state.accounts.find(a => a.providerId === row.providerId && a.uuid === row.switchUuid);
  const ext = findDirectExternalAgentById(state, row.desktopExtId);
  if (!account && !ext) return actions;
  const providerId: ProviderId = account?.providerId ?? (ext?.kind === "openai_api" ? "api" : "cli");
  const uuid = account?.uuid ?? ext?.id ?? "";
  const key = { providerId, uuid };
  const select = async () => {
    const current = () => snapshot?.activeAccount?.providerId === providerId && snapshot.activeAccount.uuid === uuid;
    viewMode = "provider";
    if (!current()) {
      const ok = await callCommand("switch_account", key);
      if (!ok || !current()) return false;
    }
    return true;
  };
  const details = async () => {
    if (!await select()) return;
    await setDesktopDrawerOpen(true);
    if (!canShowDesktopDrawer()) showInlineNotice(t("请加宽窗口以查看详情"));
  };
  const name = account ? localizeAccountAlias(account.alias) : ext!.name;
  const native = !account || usesNativeDirectStage(account);
  const chat = native ? state.cueDirectChats?.find(c => (c.providerId ?? "cue") === providerId && c.accountUuid === uuid) : undefined;
  if (chat && (chat.messages.length || chat.threadUrl)) {
    add("new", "新建对话", async () => {
      if (!await select() || !snapshot) return;
      directTopicsOpen = false;
      if (await changeDirectTopic(snapshot, providerId, uuid)) rerenderPreservingScroll();
    });
  }
  add("details", account ? "查看详情与额度" : "查看详情", () => details());
  if (account) {
    const geminiQuota = providerId === "gemini" && account.authState === "authenticated";
    add("refresh", geminiQuota ? "刷新账号额度" : native ? "刷新账号状态" : "刷新账号页面", async () => {
      if (geminiQuota) {
        const quota = await readGeminiDrawerQuota(uuid, true);
        showInlineNotice(t(quota ? "「{0}」额度已更新" : "「{0}」额度暂不可用", name));
      } else if (native || await select()) {
        await callCommand("reload_account", key);
      }
    });
    if (providerId === "xiaodou" || (supportsWebProtocolSwitch(providerId) &&
      (account.authState === "authenticated" || account.lightweightChat))) {
      add("mode", native ? "切换网页隔离模式" : "切换轻量原生对话", () => {
        cueStageError = "";
        return callCommand("set_account_lightweight_chat", { ...key, enabled: !native });
      });
    }
    add("edit", "编辑账号", () => editChatAccount(account), true);
  } else if (ext && state.externalAgents?.some(a => a.id === uuid)) {
    add("edit", "编辑直连配置", () => openExternalAgentsModal(ext), true);
  }
  add("copy", account ? "复制账号名称" : "复制名称", async () => {
    await navigator.clipboard.writeText(name);
    showInlineNotice(t("已复制"));
  });
  if (chat?.messages.length) {
    add("export", "导出聊天记录 (MD)", () => exportConversationMarkdown(
      t("{0}-对话记录.md", name), t("{0} 单聊记录", name), chat.messages,
      `direct:${providerId}:${uuid}:${chat.activeTopicId ?? ""}`), true);
    add("clear", "清空当前对话记录", async () => {
      if (topicBusy(chat) || cueDirectSending) return showInlineNotice(t("发送中…"));
      if (!window.confirm(t("确定清空「{0}」当前对话的本地记录？历史话题会保留，此操作无法撤销。", name))) return;
      await deleteDirectTopic(providerId, uuid, "__current__");
      rerenderPreservingScroll();
    }, true, true);
  }
  if (account) add("remove", "移除该账号", () => setModal({ kind: "remove", account }), !chat?.messages.length, true);
  return actions;
}

function desktopColumn(state: ManagerSnapshot, provider: ProviderInfo) {
  const extTab = findDesktopExtensionTab(desktopTab);
  const extCtx = extTab ? buildDesktopExtensionContext(state) : null;
  let bodyHtml: ReturnType<typeof renderDesktopChatsTab>;
  if (extTab && extCtx) {
    bodyHtml = extTab.renderList(extCtx);
  } else if (desktopTab === "chats") {
    bodyHtml = renderDesktopChatsTab(state, desktopSearchQuery);
  } else {
    bodyHtml = renderDesktopContactsTab(state, provider, desktopSearchQuery);
  }
  const placeholder =
    extTab && extCtx
      ? extTab.searchPlaceholder(extCtx)
      : desktopTab === "chats"
        ? t("搜索会话或账号")
        : desktopTab === "contacts"
          ? t("搜索平台、账号或代理")
          : t("搜索标题、正文或标签");

  let plusTitle = t("快速新建");
  if (extTab && extCtx) {
    plusTitle = extTab.plusTitle(extCtx);
  } else if (desktopTab === "notes") {
    plusTitle = t("新建笔记");
  } else if (desktopTab === "chats") {
    const effective = resolveEffectiveChatFilter(buildChatPlatformFilterPills(state));
    if (effective === "external") {
      plusTitle = t("管理 API / CLI 成员");
    } else if (effective !== "all") {
      const targetProv = state.providers.find((p) => p.id === effective);
      plusTitle = targetProv
        ? t("新增 {0} 账号", localizeProviderShortName(targetProv))
        : t("新增账号");
    }
  }

  return {
    library: isLibraryTab(), chat: desktopTab === "chats", recent: desktopChatSortMode === "recent",
    menuOpen: desktopQuickMenuOpen, plusTitle, query: desktopSearchQuery, placeholder,
    onPin(id: string) {
      toggleDesktopPin(id);
      rerenderPreservingScroll();
    },
    actionsFor: (row: DOMStringMap) => chatRowActions(snapshot ?? state, row),
    menu: renderDesktopQuickMenu(state) + renderConflictsHtml(state), body: bodyHtml,
  };
}

function renderDesktopDetailDrawer(
  state: ManagerSnapshot,
  _provider: ProviderInfo,
): string {
  const closeHeader = `
    <div class="wx-drawer-header">
      <span>${tHtml("详情信息")}</span>
      <button id="desktop-drawer-close-btn" class="wx-drawer-close" title="${tHtml("收起详情")}" type="button">×</button>
    </div>
  `;

  if (!state.activeAccount) return "";
  if (isExternalProviderId(state.activeAccount.providerId)) {
    const ext = findExternalAgent(state, state.activeAccount);
    if (!ext) return "";
    const pinId = `ext:${ext.id}`;
    return `
      <aside class="wx-detail-drawer">
        ${closeHeader}
        <div class="wx-drawer-body">
          <div class="wx-drawer-card">
            <div class="wx-drawer-title-row">
              <span class="wx-drawer-name">${escapeHtml(ext.name)}</span>
              <span class="wx-brand-tag ext">${ext.kind === "openai_api" ? "OpenAI API" : t("本地 CLI")}</span>
            </div>
            ${
              ext.kind === "openai_api"
                ? `<div class="wx-drawer-kv"><span>${tHtml("模型")}</span><strong>${escapeHtml(ext.model || "-")}</strong></div>
                   <div class="wx-drawer-kv"><span>${tHtml("接口地址")}</span><strong>${escapeHtml(ext.baseUrl || "-")}</strong></div>`
                : `<div class="wx-drawer-kv"><span>${tHtml("命令")}</span><strong>${escapeHtml(ext.command)}</strong></div>
                   <div class="wx-drawer-kv"><span>${tHtml("工作目录")}</span><strong>${escapeHtml(ext.workdir || t("默认"))}</strong></div>`
            }
          </div>
          <div class="wx-drawer-section-title">${tHtml("智能体操作")}</div>
          <div class="wx-drawer-actions">
            <button class="wx-drawer-btn" data-desktop-pin-id="${escapeHtml(pinId)}" type="button">${desktopPinnedIds.has(pinId) ? uiIcons.ICON_UNPIN + t("取消置顶") : ICON_THUMBTACK + t("置顶会话")}</button>
            <button id="drawer-ext-edit-btn" class="wx-drawer-btn" type="button">${ICON_EDIT}${tHtml("编辑直连配置")}</button>
            <button class="wx-drawer-btn" data-desktop-quick-action="external" type="button">${ICON_SETTINGS}${tHtml("管理全部 API / CLI")}</button>
          </div>
        </div>
      </aside>
    `;
  }

  const acc = findAccountRecord(state, state.activeAccount);
  if (!acc) return "";
  const prov = state.providers.find((p) => p.id === acc.providerId);
  const quotaState = resolveQuotaState(acc);
  const cookieExp = formatCookieExpiry(acc);
  const poolSummary = resolveAccountPoolSummary(state, acc);
  const drawerHealth = proxyHealthMap.get(proxyHealthKey(acc.providerId, acc.uuid));
  const drawerProxyText = poolSummary
    ? drawerHealth?.routeLabel
      ? drawerHealth.routeLabel
      : poolSummary.pinnedNodeName
        ? t("池 · {0} · {1} (固定)", poolSummary.poolName, poolSummary.pinnedNodeName)
        : t("池 · {0} (自动)", poolSummary.poolName)
    : acc.proxyUrl || t("直连网络");
  const pinId = `acc:${acc.providerId}:${acc.uuid}`;
  const lightweight = usesNativeDirectStage(acc);
  const presence = resolveAccountPresence(state, acc);
  const canToggleLightweight =
    !isMobilePlatform(state.platform)
      ? acc.providerId === "xiaodou" ||
        (supportsWebProtocolSwitch(acc.providerId) &&
          (acc.authState === "authenticated" || Boolean(acc.lightweightChat)))
      : (acc.providerId === "hark" || acc.providerId === "muse") &&
        (acc.authState === "authenticated" || Boolean(acc.lightweightChat));

  return `
    <aside class="wx-detail-drawer">
      ${closeHeader}
      <div class="wx-drawer-body">
        <div class="wx-drawer-card">
          <div class="wx-drawer-title-row">
            <span class="wx-drawer-name" title="${escapeHtml(localizeAccountAlias(acc.alias))}">${escapeHtml(localizeAccountAlias(acc.alias))}</span>
            <span class="wx-brand-tag">${escapeHtml(prov ? localizeProviderShortName(prov) : acc.providerId)}</span>
          </div>
          <div class="wx-drawer-kv"><span>${tHtml("运行模式")}</span><strong>${acc.providerId === "cue" || acc.providerId === "dot" ? t("⚡ 纯原生协议") : lightweight ? t("⚡ 轻量原生协议") : t("网页隔离模式")}</strong></div>
          <div class="wx-drawer-kv"><span>${tHtml("账号状态")}</span><strong class="${presence.state === "offline" || presence.state === "limited" ? "text-warn" : ""}" title="${escapeHtml(`${presence.label}${presence.resetText ? ` (${presence.resetText})` : ""}`)}">${escapeHtml(presence.label)}${presence.resetText ? ` (${escapeHtml(presence.resetText)})` : ""}</strong></div>
          ${cookieExp ? `<div class="wx-drawer-kv"><span>Cookie</span><strong class="${cookieExp.tone === "critical" || cookieExp.tone === "expired" ? "text-warn" : ""}" title="${escapeHtml(cookieExp.tooltip)}">${escapeHtml(cookieExp.shortText)}</strong></div>` : ""}
        </div>

        ${
          acc.providerId === "gemini" && acc.authState === "authenticated"
            ? `<div class="wx-drawer-section-title">${tHtml("可用额度")}</div>
               <div class="wx-drawer-card gem-drawer-quota" data-gem-quota="${escapeHtml(acc.uuid)}" aria-live="polite">${tHtml("加载中…")}</div>`
            : acc.quotaDetail
            ? `<div class="wx-drawer-section-title">${tHtml("额度与套餐")}</div>
               <div class="wx-drawer-card">${renderQuotaDetailPanel(acc.quotaDetail, quotaState.status, quotaState.extraDepleted, "drawer")}</div>`
            : acc.quotaText
              ? `<div class="wx-drawer-section-title">${tHtml("可用额度")}</div>
                 <div class="wx-drawer-card"><div class="wx-drawer-kv"><span>${tHtml("状态")}</span><strong title="${escapeHtml(tBackend(acc.quotaText))}">${escapeHtml(tBackend(acc.quotaText))}</strong></div></div>`
              : ""
        }

        <div class="wx-drawer-section-title">${tHtml("网络与环境隔离")}</div>
        <div class="wx-drawer-card">
          <div class="wx-drawer-kv"><span>${tHtml("代理路由")}</span><strong title="${escapeHtml(drawerProxyText)}">${escapeHtml(drawerProxyText)}</strong></div>
          <div class="wx-drawer-kv"><span>${tHtml("伪装时区")}</span><strong title="${escapeHtml(acc.timezone || t("跟随系统"))}">${escapeHtml(acc.timezone || t("跟随系统"))}</strong></div>
        </div>

        <div class="wx-drawer-section-title">${tHtml("快捷操作")}</div>
        <div class="wx-drawer-actions">
          <button class="wx-drawer-btn" data-desktop-pin-id="${escapeHtml(pinId)}" type="button">${desktopPinnedIds.has(pinId) ? uiIcons.ICON_UNPIN + t("取消置顶") : ICON_THUMBTACK + t("置顶该账号")}</button>
          <button class="wx-drawer-btn" data-provider-id="${escapeHtml(acc.providerId)}" data-rename-uuid="${escapeHtml(acc.uuid)}" type="button">${ICON_EDIT}${tHtml("编辑名称 / 代理 / Cookie")}</button>
          ${
            canToggleLightweight
              ? `<button class="wx-drawer-btn" data-provider-id="${escapeHtml(acc.providerId)}" data-toggle-lightweight-uuid="${escapeHtml(acc.uuid)}" data-lightweight-enabled="${lightweight ? "1" : "0"}" type="button">${lightweight ? ICON_THEME_SYSTEM : ICON_BOLT}${lightweight ? t("切换网页隔离模式") : t("切换轻量原生对话")}</button>`
              : ""
          }
          ${
            acc.providerId !== "cue" &&
            (supportsAccountProxy(state.platform) || isMobilePlatform(state.platform))
              ? `<button class="wx-drawer-btn" data-provider-id="${escapeHtml(acc.providerId)}" data-copy-cookie-uuid="${escapeHtml(acc.uuid)}" type="button">${ICON_COPY}${tHtml("复制 Cookie")}</button>`
              : ""
          }
          <button class="wx-drawer-btn" data-provider-id="${escapeHtml(acc.providerId)}" data-reload-uuid="${escapeHtml(acc.uuid)}" type="button">${ICON_REFRESH}${tHtml("刷新账号页面")}</button>
          <button class="wx-drawer-btn" data-provider-id="${escapeHtml(acc.providerId)}" data-relogin-uuid="${escapeHtml(acc.uuid)}" type="button">${uiIcons.ICON_LOGIN}${tHtml("清理会话并重登")}</button>
          ${
            acc.providerId === "cue"
              ? `<button id="cue-browser-login-btn" class="wx-drawer-btn" type="button" ${cueStageBusy ? "disabled" : ""}>${uiIcons.ICON_LOGIN}${tHtml("重新授权登录")}</button>
                 <button id="cue-toggle-paste-btn" class="wx-drawer-btn" type="button">${uiIcons.ICON_PASTE}${tHtml("粘贴 Token / Cookie")}</button>
                 <button id="cue-logout-btn" class="wx-drawer-btn danger" type="button" ${cueStageBusy ? "disabled" : ""}>${uiIcons.ICON_LOGOUT}${tHtml("退出当前账号")}</button>`
              : ""
          }
          ${
            acc.providerId === "xiaodou"
              ? `<button id="xiaodou-logout-btn" class="wx-drawer-btn danger" type="button" ${cueStageBusy ? "disabled" : ""}>${uiIcons.ICON_LOGOUT}${tHtml("退出当前账号")}</button>`
              : ""
          }
          ${
            acc.providerId === "dot"
              ? `<button id="dot-browser-login-btn" class="wx-drawer-btn" type="button" ${cueStageBusy ? "disabled" : ""}>${uiIcons.ICON_LOGIN}${tHtml("重新授权登录")}</button>
                 <button id="dot-toggle-paste-btn" class="wx-drawer-btn" type="button">${uiIcons.ICON_PASTE}${tHtml("粘贴回调 / Token")}</button>
                 <button id="dot-logout-btn" class="wx-drawer-btn danger" type="button" ${cueStageBusy ? "disabled" : ""}>${uiIcons.ICON_LOGOUT}${tHtml("退出当前账号")}</button>`
              : ""
          }
          <button class="wx-drawer-btn danger" data-provider-id="${escapeHtml(acc.providerId)}" data-remove-uuid="${escapeHtml(acc.uuid)}" type="button">${uiIcons.ICON_REMOVE_ACCOUNT}${tHtml("移除该账号")}</button>
        </div>
      </div>
    </aside>
  `;
}

function renderDesktopLeftStageSplitBtn(): string {
  if (!isDesktopSplitWorkspaceActive()) return "";
  if (desktopSplitViewMode === "both") {
    return `<button class="wx-hdr-btn icon-only" data-collapse-split-side="left" title="${tHtml("收起左侧内容")}" aria-label="${tHtml("收起左侧内容")}" type="button">${ICON_PANEL_LEFT_CLOSE}</button>`;
  }
  if (desktopSplitViewMode === "left") {
    return `<button class="wx-hdr-btn icon-only" data-expand-split-side="right" title="${tHtml("展开右侧社交")}" aria-label="${tHtml("展开右侧社交")}" type="button">${ICON_PANEL_RIGHT_OPEN}</button>`;
  }
  return "";
}

type GeminiMode = "chat" | "task";
type GeminiModeInfo = { modes: Record<GeminiMode, boolean>; preferred: GeminiMode };
type GeminiModeResponse = { modes: Record<GeminiMode, boolean> | null; preferred: GeminiMode; cached?: boolean };
const geminiModeCache = new Map<string, GeminiModeInfo>();
let geminiModeProbeTimer: number | null = null;
let geminiModeRequest: {
  uuid: string;
  navigation: number;
  topicId?: string | null;
  result: Promise<GeminiModeInfo>;
} | undefined;

function bindGeminiModes(signal: AbortSignal): void {
  if (geminiModeProbeTimer !== null) {
    window.clearTimeout(geminiModeProbeTimer);
    geminiModeProbeTimer = null;
  }
  const host = document.querySelector<HTMLElement>("[data-gemini-modes]");
  const uuid = host?.dataset.geminiModes;
  if (!host || !uuid) {
    geminiModeRequest = undefined;
    return;
  }
  const account = snapshot?.accounts.find(item => item.providerId === "gemini" && item.uuid === uuid);
  if (account && account.authState !== "authenticated") {
    geminiModeCache.delete(uuid);
  }
  const chat = snapshot?.cueDirectChats?.find(item => item.providerId === "gemini" && item.accountUuid === uuid);
  const topicId = chat?.activeTopicId;
  const detecting = () => {
    host.innerHTML = segments("wx-mode-opt", [{ label: t("检测中"), selected: false, disabled: true }]);
  };
  const runInvoke = (select: GeminiMode | null, allowProbe: boolean, forceRefresh: boolean) =>
    invoke<GeminiModeResponse>("gemini_account_modes", { uuid, select, allowProbe, forceRefresh });
  const request = (select?: GeminiMode, forceRefresh = false) => {
    const result = runInvoke(select ?? null, true, forceRefresh).then((res) => {
      if (!res.modes) throw new Error("modes_unavailable");
      const info: GeminiModeInfo = { modes: res.modes, preferred: res.preferred };
      geminiModeCache.set(uuid, info);
      return info;
    });
    const entry = { uuid, navigation: navSwitchGen, topicId, result };
    geminiModeRequest = entry;
    void result.finally(() => {
      if (geminiModeRequest === entry) geminiModeRequest = undefined;
    });
    return result;
  };
  const draw = (info: GeminiModeInfo) => {
    if (signal.aborted || !host.isConnected) return;
    const busy = topicBusy(chat);
    const labels = { chat: t("对话"), task: t("任务") };
    const available = (Object.keys(labels) as GeminiMode[]).filter(mode => info.modes[mode]);
    host.innerHTML = segments("wx-mode-opt", available.map(mode => ({
      label: labels[mode], selected: info.preferred === mode,
      disabled: info.preferred === mode || cueDirectSending || busy,
      title: t("切换此账号的协议发送模式"),
      data: { "gemini-select": mode },
    })));
  };
  const failed = () => {
    if (!signal.aborted) host.innerHTML = segments("wx-mode-opt", [
      { label: t("重新检测模式"), selected: false, title: t("未能读取 Gemini 权限，点击重试") },
    ]);
  };
  signal.addEventListener("abort", () => {
    if (geminiModeProbeTimer !== null) {
      window.clearTimeout(geminiModeProbeTimer);
      geminiModeProbeTimer = null;
    }
  }, { once: true });

  const inFlight = geminiModeRequest?.uuid === uuid &&
    geminiModeRequest.navigation === navSwitchGen &&
    geminiModeRequest.topicId === topicId
    ? geminiModeRequest.result
    : undefined;
  const cached = geminiModeCache.get(uuid);
  if (inFlight) {
    if (cached) draw(cached);
    else detecting();
    void inFlight.then(draw).catch(failed);
  } else if (cached) {
    draw(cached);
  } else {
    detecting();
    void runInvoke(null, false, false).then((res) => {
      if (signal.aborted || !host.isConnected) return;
      if (res.modes) {
        const info: GeminiModeInfo = { modes: res.modes, preferred: res.preferred };
        geminiModeCache.set(uuid, info);
        draw(info);
        return;
      }
      geminiModeProbeTimer = window.setTimeout(() => {
        geminiModeProbeTimer = null;
        if (signal.aborted || !host.isConnected) return;
        void request().then(draw).catch(failed);
      }, 1500);
    }).catch(() => {
      if (signal.aborted || !host.isConnected) return;
      geminiModeProbeTimer = window.setTimeout(() => {
        geminiModeProbeTimer = null;
        if (signal.aborted || !host.isConnected) return;
        void request().then(draw).catch(failed);
      }, 1500);
    });
  }
  host.addEventListener("click", async event => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button");
    if (!button || button.disabled || cueDirectSending || host.hasAttribute("aria-busy")) return;
    if (geminiModeProbeTimer !== null) {
      window.clearTimeout(geminiModeProbeTimer);
      geminiModeProbeTimer = null;
    }
    const mode = button.dataset.geminiSelect as GeminiMode | undefined;
    host.setAttribute("aria-busy", "true");
    detecting();
    try {
      draw(await request(mode, !mode));
    } catch {
      failed();
      if (!signal.aborted) showInlineNotice(t("Gemini 模式不可用，请检查登录状态后重试"));
    } finally {
      host.removeAttribute("aria-busy");
    }
  }, { signal });
}

function renderModeSwitch(account: AccountRecord, protocol: boolean): string {
  const buttons = segments("wx-mode-opt", [
    { label: t("协议"), selected: protocol, disabled: protocol,
      title: protocol ? undefined : t("切换到轻量原生协议对话"),
      data: protocol ? undefined : { "provider-id": account.providerId, "toggle-lightweight-uuid": account.uuid, "lightweight-enabled": "0" } },
    { label: t("网页"), selected: !protocol, disabled: !protocol || cueStageBusy,
      title: protocol ? t("切换为网页隔离模式") : undefined,
      id: protocol ? "direct-switch-webview-btn" : undefined },
  ]);
  return `<div class="wx-mode-seg" role="group" aria-label="${tHtml("对话模式切换")}">${buttons}</div>`;
}

function renderDesktopStageArea(
  state: ManagerSnapshot,
  provider: ProviderInfo,
  isGroupsView: boolean
): string {
  const extTab = findDesktopExtensionTab(desktopTab);
  if (extTab) {
    const extCtx = buildDesktopExtensionContext(state);
    return `
      <main class="wx-stage">
        <div class="wx-stage-split">
          <div class="wx-stage-primary">
            ${extTab.renderStage(extCtx)}
          </div>
        </div>
      </main>
    `;
  }
  const drawerOpen = canShowDesktopDrawer();
  const activeAcc = !isGroupsView ? findAccountRecord(state, state.activeAccount) : undefined;
  const activeExt = !isGroupsView ? findExternalAgent(state, state.activeAccount) : undefined;
  const isWebViewStage =
    !isGroupsView &&
    Boolean(activeAcc) &&
    !usesNativeDirectStage(activeAcc) &&
    !effectiveSwitchingKey(state) &&
    state.conflicts.length === 0;
  lastRenderedIsWebViewStage = isWebViewStage;
  const winControls = "";

  if (isWebViewStage && activeAcc) {
    const prov = state.providers.find((p) => p.id === activeAcc.providerId) ?? provider;
    const quotaState = resolveQuotaState(activeAcc);
    const presence = resolveAccountPresence(state, activeAcc);
    const poolSummary = resolveAccountPoolSummary(state, activeAcc);
    const routeLabel = poolSummary
      ? poolSummary.pinnedNodeName
        ? t("代理池: {0} · {1}", poolSummary.poolName, poolSummary.pinnedNodeName)
        : t("代理池: {0}", poolSummary.poolName)
      : activeAcc.proxyUrl
        ? t("独立代理")
        : "";
    const supportsLightweight =
      activeAcc.providerId === "xiaodou" ||
      (supportsWebProtocolSwitch(activeAcc.providerId) &&
        (activeAcc.authState === "authenticated" || Boolean(activeAcc.lightweightChat)));
    const modeHtml = supportsLightweight
      ? renderModeSwitch(activeAcc, false)
      : stagePill("mode", t("网页隔离"), "webview");
    return `
      <main class="wx-stage wx-stage-webview">
        <header class="wx-stage-header" data-wx-drag="1">
          <div class="wx-stage-title-wrap" data-wx-drag="1">
            ${renderDesktopPaneToggleGroup()}
            <span class="wx-hdr-presence ${presence.state}" title="${escapeHtml(presence.label)}"></span>
            <span class="wx-stage-title">${escapeHtml(localizeAccountAlias(activeAcc.alias))}</span>
            <span class="wx-brand-tag">${escapeHtml(localizeProviderShortName(prov))}</span>
            ${modeHtml}
            ${
              presence.state === "limited"
                ? `<button class="wx-limit-switch-btn" data-smart-switch-provider="${escapeHtml(activeAcc.providerId)}" type="button" title="${tHtml("当前账号已达限额，点击智能切到有余量的账号")}">${tHtml("已限额{0} · 智能切号", presence.resetText ? ` · ${escapeHtml(presence.resetText)}` : "")}</button>`
                : activeAcc.quotaText
                  ? stagePill("quota", tBackend(activeAcc.quotaText), quotaState.status)
                  : ""
            }
            ${routeLabel ? stagePill("route", routeLabel) : ""}
          </div>
          ${renderHeaderCenterAvatarHtml(
            renderAccountAvatarContent(activeAcc, prov),
            localizeAccountAlias(activeAcc.alias)
          )}
          <div class="wx-stage-actions">
            ${
              presence.state === "offline"
                ? `<button class="wx-hdr-btn icon-only danger" data-provider-id="${escapeHtml(activeAcc.providerId)}" data-remove-uuid="${escapeHtml(activeAcc.uuid)}" type="button" title="${tHtml("移除该账号")}">${ICON_TRASH}</button>`
                : ""
            }
            <button class="wx-hdr-btn icon-only" data-provider-id="${escapeHtml(activeAcc.providerId)}" data-reload-uuid="${escapeHtml(activeAcc.uuid)}" type="button" title="${tHtml("刷新网页")}">${ICON_REFRESH}</button>
            <button id="desktop-drawer-toggle-btn" aria-expanded="${drawerOpen}" aria-label="${drawerOpen ? tHtml("收起详情面板") : tHtml("展开详情面板")}" class="wx-hdr-btn icon-only ${drawerOpen ? "active" : ""}" type="button" title="${drawerOpen ? t("收起详情面板") : t("展开详情面板")}">${drawerOpen ? ICON_PANEL_RIGHT_CLOSE : ICON_PANEL_RIGHT_OPEN}</button>
            ${renderDesktopLeftStageSplitBtn()}
            ${winControls}
          </div>
        </header>
        <div class="wx-stage-split">
          <div class="wx-webview-mount-hole"></div>
          ${drawerOpen ? renderDesktopDetailDrawer(state, provider) : ""}
        </div>
      </main>
    `;
  }

  const hasTarget = Boolean(activeAcc || activeExt);
  const stageBodyHtml = renderRightStage(state, provider);
  const splitCornerBtn = renderDesktopLeftStageSplitBtn();
  const drawerCornerBtn =
    hasTarget && state.conflicts.length === 0
      ? `<button id="desktop-drawer-toggle-btn" aria-expanded="${drawerOpen}" class="wx-drawer-corner-btn ${drawerOpen ? "active" : ""}" type="button" title="${drawerOpen ? t("收起详情面板") : t("展开详情面板")}">${drawerOpen ? ICON_PANEL_RIGHT_CLOSE : ICON_PANEL_RIGHT_OPEN}</button>`
      : "";
  const cornerActionsHtml =
    drawerCornerBtn || splitCornerBtn
      ? `<div class="wx-stage-corner-actions">${drawerCornerBtn}${splitCornerBtn}</div>`
      : "";
  return `
    <main class="wx-stage">
      <div class="wx-stage-split">
        <div class="wx-stage-primary ${drawerCornerBtn && splitCornerBtn ? "has-split-corner-btn" : ""}">
          ${stageBodyHtml}
          ${winControls}
          ${cornerActionsHtml}
        </div>
        ${drawerOpen && hasTarget && state.conflicts.length === 0 ? renderDesktopDetailDrawer(state, provider) : ""}
      </div>
    </main>
  `;
}

function isSameKey(a: AccountKey | null, b: AccountRecord): boolean {
  return Boolean(a && a.providerId === b.providerId && a.uuid === b.uuid);
}

function sameAccountKey(a: AccountKey, b: AccountKey): boolean {
  return a.providerId === b.providerId && a.uuid === b.uuid;
}

function isMobilePlatform(platform: ManagerSnapshot["platform"] | undefined): boolean {
  return platform === "android" || platform === "ios";
}

function syncViewModeFromSnapshot(state: ManagerSnapshot | null): void {
  if (!state) return;
  if (state.activeGroupId) {
    viewMode = "groups";
  } else if (state.activeAccount || state.switchingAccount) {
    viewMode = "provider";
  }
}

function parseCueRoleUuid(rawUuid: string): { baseUuid: string; roleUid: string | null } {
  const trimmed = (rawUuid ?? "").trim();
  const idx = trimmed.indexOf("#");
  if (idx > 0) {
    const baseUuid = trimmed.slice(0, idx).trim();
    const roleUid = trimmed.slice(idx + 1).trim();
    return { baseUuid, roleUid: roleUid || null };
  }
  return { baseUuid: trimmed, roleUid: null };
}

function baseMemberKey(key: AccountKey): AccountKey {
  if (key.providerId === "cue") {
    const { baseUuid } = parseCueRoleUuid(key.uuid);
    return { providerId: key.providerId, uuid: baseUuid };
  }
  return key;
}

function findAccountPageError(
  state: ManagerSnapshot | null,
  key: AccountKey
): string | null {
  if (!state?.accountErrors) return null;
  const bk = baseMemberKey(key);
  const hit = state.accountErrors.find(
    (e) => e.providerId === bk.providerId && e.uuid === bk.uuid
  );
  return hit && hit.message.trim() ? hit.message.trim() : null;
}

function formatShortTime(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatChatDividerTime(ms: number): string {
  const d = new Date(ms);
  const now = new Date();
  const timeStr = formatShortTime(ms);
  const sameYear = d.getFullYear() === now.getFullYear();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const targetStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((todayStart - targetStart) / 86_400_000);
  if (diffDays === 0) return timeStr;
  if (diffDays === 1) return t("昨天 {0}", timeStr);
  if (sameYear) return t("{0}月{1}日 {2}", d.getMonth() + 1, d.getDate(), timeStr);
  return t("{0}年{1}月{2}日 {3}", d.getFullYear(), d.getMonth() + 1, d.getDate(), timeStr);
}

function shouldShowChatTimeDivider(prevMs: number | null, currMs: number): boolean {
  if (prevMs === null) return true;
  if (currMs - prevMs >= 5 * 60 * 1000) return true;
  const p = new Date(prevMs);
  const c = new Date(currMs);
  return (
    p.getFullYear() !== c.getFullYear() ||
    p.getMonth() !== c.getMonth() ||
    p.getDate() !== c.getDate()
  );
}

function renderUserAvatarHtml(): string {
  return `<div class="chat-user-avatar" aria-hidden="true">${ICON_ME}</div>`;
}

function isExternalProviderId(providerId: ProviderId): boolean {
  return providerId === "api" || providerId === "cli";
}

function isLocalhostApiUrl(rawUrl: string): boolean {
  const clean = rawUrl.trim();
  if (!clean) return false;
  try {
    const u = new URL(clean.includes("://") ? clean : `https://${clean}`);
    const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (
      h === "localhost" ||
      h === "::1" ||
      h === "0.0.0.0" ||
      h.endsWith(".local") ||
      h.endsWith(".localhost")
    ) {
      return true;
    }
    if (/^\d+\.\d+\.\d+\.\d+$/.test(h) && /^(10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(h)) {
      return true;
    }
  } catch {}
  return false;
}

function isRemoteHostedAgent(state: ManagerSnapshot, ext: ExternalAgentRecord): boolean {
  const hostId = ext.hostDeviceId?.trim();
  if (!hostId) return false;
  const localId = state.localDeviceId?.trim();
  if (localId) return hostId !== localId;
  return isMobilePlatform(state.platform);
}

function getRemoteHostStatus(
  state: ManagerSnapshot,
  ext: ExternalAgentRecord
):
  | { isRemote: false }
  | { isRemote: true; allowed: boolean; hostName: string; online: boolean; remoteControlEnabled: boolean } {
  if (!isRemoteHostedAgent(state, ext)) return { isRemote: false };
  const allowed = Boolean(state.remoteControlSyncAllowed);
  const host = allowed ? (state.remoteHosts ?? []).find((h) => h.deviceId === ext.hostDeviceId) : undefined;
  const online = Boolean(allowed && host && Date.now() - host.lastSeenMs <= 120_000);
  const remoteControlEnabled = Boolean(allowed && host?.remoteControlEnabled);
  const hostName = ext.hostDeviceName || host?.deviceName || t("远程电脑");
  return { isRemote: true, allowed, hostName, online, remoteControlEnabled };
}

const BRAIN_PROTOCOL_PROVIDERS: ReadonlySet<ProviderId> = new Set([
  "muse",
  "hark",
  "cue",
  "xiaodou",
  "dot",
]);

function getBrainProviderShortLabel(providerId: ProviderId, state?: ManagerSnapshot): string {
  if (providerId === "muse") return "Muse";
  if (providerId === "hark") return "Hark";
  if (providerId === "cue") return "Cue";
  if (providerId === "xiaodou") return t("小豆");
  if (providerId === "dot") return "Dot";
  const prov = state?.providers.find((p) => p.id === providerId);
  return prov ? localizeProviderShortName(prov) : providerId;
}

function makeBrainKeyForAccount(providerId: ProviderId, uuid: string): string {
  return `${providerId}:${uuid}`;
}

function makeBrainKeyForExternalAgent(ext: ExternalAgentRecord): string {
  return `${ext.kind === "local_cli" ? "cli" : "api"}:${ext.id}`;
}

function supportsBrainAccount(state: ManagerSnapshot, acc: AccountRecord): boolean {
  return BRAIN_PROTOCOL_PROVIDERS.has(acc.providerId) ||
    (acc.providerId === "gemini" && !isMobilePlatform(state.platform));
}

function isBrainExternalCandidate(state: ManagerSnapshot, ext: ExternalAgentRecord): boolean {
  if (ext.hostDeviceId?.trim() && ext.hostDeviceId.trim() !== state.localDeviceId?.trim()) return false;
  return !isMobilePlatform(state.platform) ||
    (ext.kind === "openai_api" && !isLocalhostApiUrl(ext.baseUrl));
}

function selectedBrainKeys(state: ManagerSnapshot): string[] {
  const cu = state.settings.computerUse;
  if (cu?.localBrainStrategy || cu?.localBrainAgentKeys?.length) return [...(cu.localBrainAgentKeys ?? [])];
  const id = cu?.localBrainAgentId || getLocalBrainChannelId(state);
  return state.externalAgents?.some(e => e.id === id && e.kind === "openai_api") ? [`api:${id}`] : [];
}

function resolveLocalBrainTarget(
  state: ManagerSnapshot,
  rawKey: string
):
  | {
      kind: "account";
      key: string;
      providerId: ProviderId;
      uuid: string;
      tag: string;
      label: string;
    }
  | {
      kind: "external";
      key: string;
      providerId: "api" | "cli";
      uuid: string;
      tag: string;
      label: string;
    }
  | null {
  const idx = rawKey.indexOf(":");
  if (idx <= 0) return null;
  const prefix = rawKey.slice(0, idx).trim();
  const id = rawKey.slice(idx + 1).trim();
  if (!id) return null;
  if (prefix === "api" || prefix === "cli") {
    const ext = (state.externalAgents ?? []).find((e) => e.id === id);
    if (!ext) return null;
    if (!isBrainExternalCandidate(state, ext) || makeBrainKeyForExternalAgent(ext) !== rawKey) return null;
    const providerId = ext.kind === "local_cli" ? "cli" : "api";
    return {
      kind: "external",
      key: makeBrainKeyForExternalAgent(ext),
      providerId,
      uuid: ext.id,
      tag: providerId === "cli" ? "CLI" : "API",
      label: ext.name,
    };
  }
  const acc = state.accounts.find(
    (a) => a.providerId === prefix && a.uuid === id
  );
  if (!acc || acc.authState !== "authenticated" || !supportsBrainAccount(state, acc)) return null;
  return {
    kind: "account",
    key: makeBrainKeyForAccount(acc.providerId, acc.uuid),
    providerId: acc.providerId,
    uuid: acc.uuid,
    tag: getBrainProviderShortLabel(acc.providerId, state),
    label: localizeAccountAlias(acc.alias),
  };
}

function getConfiguredLocalBrainKeys(state: ManagerSnapshot): string[] {
  const raw = selectedBrainKeys(state);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const k of raw) {
    const resolved = resolveLocalBrainTarget(state, k);
    if (resolved && !seen.has(resolved.key)) {
      seen.add(resolved.key);
      out.push(resolved.key);
    }
  }
  return out;
}

function getConfiguredLocalBrainSummary(state: ManagerSnapshot): string {
  const keys = getConfiguredLocalBrainKeys(state);
  if (!keys.length) return "";
  const first = resolveLocalBrainTarget(state, keys[0])!;
  if (keys.length === 1) return `${first.tag} · ${first.label}`;
  return state.settings.computerUse?.localBrainStrategy === "round_robin"
    ? t("轮询 · {0} 个账号", keys.length)
    : t("主账号 {0} · 备用 {1} 个", first.label, keys.length - 1);
}

function getLocalBrainChannelId(state: ManagerSnapshot): string {
  return isMobilePlatform(state.platform) ? MOBILE_BRAIN_AGENT_ID : BUILTIN_BRAIN_AGENT_ID;
}

function getLocalBrainPrimaryTarget(state: ManagerSnapshot) {
  const keys = getConfiguredLocalBrainKeys(state);
  return keys
    .map((k) => resolveLocalBrainTarget(state, k))
    .find((x): x is NonNullable<typeof x> => Boolean(x)) ?? null;
}

function buildVirtualLocalBrainAgent(state: ManagerSnapshot): ExternalAgentRecord | null {
  if (!isMobilePlatform(state.platform)) return null;
  const channelId = getLocalBrainChannelId(state);
  if ((state.externalAgents ?? []).some((e) => e.id === channelId)) {
    return null;
  }
  const keys = getConfiguredLocalBrainKeys(state);
  if (keys.length === 0) return null;
  const targets = keys
    .map((k) => resolveLocalBrainTarget(state, k))
    .filter((x): x is NonNullable<typeof x> => Boolean(x));
  if (targets.length === 0) return null;
  const isMobile = isMobilePlatform(state.platform);
  const first = targets[0];
  const modelText =
    first.kind === "account" && first.providerId === "muse"
      ? t("Muse 旁聊 · {0}", first.label)
      : targets.length > 1
        ? t("已选 {0} 个 Agent（{1} 等）", targets.length, first.label)
        : `${first.tag} · ${first.label}`;
  return {
    id: channelId,
    kind: "openai_api",
    name: isMobile ? t("本机内置大脑") : t("自动调度"),
    baseUrl: "",
    apiKey: "",
    model: modelText,
    command: "",
    args: [],
    workdir: null,
    createdAtMs: 0,
    providerPreset: "brain-channel",
    supportsVision: true,
    enableComputerUse: !isMobile && Boolean(state.settings.computerUse?.enabled),
    hostDeviceId: state.localDeviceId || null,
    hostDeviceName: null,
  };
}

function getDirectListExternalAgents(state: ManagerSnapshot): ExternalAgentRecord[] {
  const isDesktop = !isMobilePlatform(state.platform);
  const list = (state.externalAgents ?? []).filter((ext) =>
    !(isDesktop && ext.id === BUILTIN_BRAIN_AGENT_ID && !getRemoteHostStatus(state, ext).isRemote)
  );
  const virtualBrain = buildVirtualLocalBrainAgent(state);
  if (virtualBrain) {
    list.unshift(virtualBrain);
  }
  return list;
}

function findDirectExternalAgentById(
  state: ManagerSnapshot,
  id: string | undefined | null
): ExternalAgentRecord | undefined {
  if (!id) return undefined;
  const exact = (state.externalAgents ?? []).find((e) => e.id === id);
  if (exact) return exact;
  const virtualBrain = buildVirtualLocalBrainAgent(state);
  return virtualBrain && virtualBrain.id === id ? virtualBrain : undefined;
}

function renderExternalAgentLocationBadges(
  state: ManagerSnapshot,
  ext: ExternalAgentRecord
): string {
  const remote = getRemoteHostStatus(state, ext);
  if (remote.isRemote) {
    const cls = remote.online
      ? remote.remoteControlEnabled
        ? "ok"
        : "warn"
      : "offline";
    const statusText = remote.online
      ? remote.remoteControlEnabled
        ? t("远程在线")
        : t("未开远程权限")
      : t("离线");
    return `<span class="ext-host-tag">💻 ${escapeHtml(remote.hostName)}</span><span class="ext-remote-pill ${cls}">${escapeHtml(statusText)}</span>`;
  }
  const isMobile = isMobilePlatform(state.platform);
  const localChannelId = getLocalBrainChannelId(state);
  const brainKeys = getConfiguredLocalBrainKeys(state);
  const primaryTarget = getLocalBrainPrimaryTarget(state);
  if (ext.id === localChannelId) {
    const modePill =
      primaryTarget?.kind === "account" && primaryTarget.providerId === "muse"
        ? `<span class="ext-remote-pill ok">${tHtml("Muse 旁聊")}</span>`
        : primaryTarget?.kind === "account"
          ? `<span class="ext-remote-pill ok">${tHtml("协议直连")}</span>`
          : "";
    return `<span class="ext-local-pill">${tHtml("本机大脑")}</span>${modePill}`;
  }
  if (isMobile && ext.id === BUILTIN_BRAIN_AGENT_ID) {
    return `<span class="ext-host-tag">💻 ${tHtml("电脑端大脑")}</span>`;
  }
  if (!isMobile && ext.id === MOBILE_BRAIN_AGENT_ID) {
    return `<span class="ext-host-tag">📱 ${tHtml("手机端大脑")}</span>`;
  }
  if (brainKeys.includes(makeBrainKeyForExternalAgent(ext))) {
    return `<span class="ext-local-pill">${tHtml("本机大脑")}</span>`;
  }
  if (ext.hostDeviceId && state.localDeviceId && ext.hostDeviceId === state.localDeviceId) {
    return `<span class="ext-local-pill">${tHtml("本机")}</span>`;
  }
  return "";
}

function findAccountRecord(state: ManagerSnapshot, key: AccountKey | null): AccountRecord | undefined {
  if (!key || isExternalProviderId(key.providerId)) return undefined;
  const bk = baseMemberKey(key);
  return state.accounts.find((a) => a.providerId === bk.providerId && a.uuid === bk.uuid);
}

function findExternalAgent(state: ManagerSnapshot, key: AccountKey | null): ExternalAgentRecord | undefined {
  if (!key || !isExternalProviderId(key.providerId)) return undefined;
  return (state.externalAgents ?? []).find((e) => e.id === key.uuid);
}

function resolveMemberMeta(
  state: ManagerSnapshot,
  key: AccountKey
): {
  key: AccountKey;
  isExternal: boolean;
  acc?: AccountRecord;
  ext?: ExternalAgentRecord;
  alias: string;
  providerShort: string;
  loggedOut: boolean;
  pageError: string | null;
  warm: boolean;
} {
  if (isExternalProviderId(key.providerId)) {
    const ext = findExternalAgent(state, key);
    return {
      key,
      isExternal: true,
      ext,
      alias: ext?.name ?? key.uuid.slice(0, 6),
      providerShort: key.providerId === "api" ? "API" : "CLI",
      loggedOut: !ext,
      pageError: null,
      warm: Boolean(ext),
    };
  }
  const acc = findAccountRecord(state, key);
  const pInfo = state.providers.find((p) => p.id === key.providerId);
  const loggedOut = !acc || (!isCustomProviderId(key.providerId) && acc.authState === "logged_out");
  const { roleUid } = key.providerId === "cue" ? parseCueRoleUuid(key.uuid) : { roleUid: null };
  const cueRole = roleUid ? (acc?.cueAgents ?? []).find((p) => p.agentUid === roleUid) : undefined;
  const baseAlias = acc?.alias ?? key.uuid.slice(0, 6);
  const displayAlias = cueRole?.name ? `${cueRole.name}·${baseAlias}` : baseAlias;
  return {
    key,
    isExternal: false,
    acc,
    alias: displayAlias,
    providerShort: pInfo?.shortName ?? key.providerId.toUpperCase(),
    loggedOut,
    pageError: loggedOut ? null : findAccountPageError(state, key),
    warm: state.warmAccounts.some((w) => sameAccountKey(w, baseMemberKey(key))),
  };
}

function resolveAccountAvatarUrl(
  acc?: { providerId?: string; avatarUrl?: string | null } | null
): string | undefined {
  if (acc?.avatarUrl) return acc.avatarUrl;
  if (acc?.providerId === "dot" || acc?.providerId === "gemini") return PROVIDER_LOGOS[acc.providerId].src;
  return undefined;
}

type AvatarAccount = AccountKey & {
  avatarUrl?: string | null;
  avatarMotionCacheFile?: string | null;
  avatarWorkingMotionCacheFile?: string | null;
};

const ICON_AVATAR_LAPTOP_WORK = `<svg class="wx-laptop-work-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M2 20h20"/><path d="M9 10h2m2 0h2"/></svg>`;

function renderAccountAvatarContent(
  account: AvatarAccount,
  provider: ProviderInfo | undefined,
  working = false
): string {
  const motionFile =
    (working ? normalizeAvatarMotionCacheFile(account.avatarWorkingMotionCacheFile) : null) ??
    normalizeAvatarMotionCacheFile(account.avatarMotionCacheFile);
  const prefersReducedMotion =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (motionFile && !prefersReducedMotion) {
    const readySrc = mediaObjectUrlCache.get(motionFile);
    const posterUrl = account.avatarUrl?.trim() || "";
    const srcAttr = readySrc ? ` src="${escapeHtml(readySrc)}"` : "";
    const posterAttr = posterUrl ? ` poster="${escapeHtml(posterUrl)}"` : "";
    return `<video class="wx-chat-logo wx-avatar-video" data-cache-file="${escapeHtml(motionFile)}" data-avatar-video="1"${srcAttr}${posterAttr} autoplay loop muted playsinline disablepictureinpicture disableremoteplayback controlslist="nodownload noplaybackrate noremoteplayback" draggable="false"></video>`;
  }
  const url = account.avatarUrl?.trim();
  if (url) {
    return `<img src="${escapeHtml(url)}" class="wx-chat-logo" alt="" draggable="false" />`;
  }
  return provider ? renderProviderLogo(provider, "wx-chat-logo") : "";
}

const ICON_HEADER_WORKING = `<svg class="wx-header-work-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>`;

function renderHeaderStatusCapsuleHtml(
  name: string,
  status?: { busy: boolean; label: string },
  compact = false
): string {
  if (!status) return "";
  if (compact) {
    return `
      <div class="wx-header-status-pill is-compact ${status.busy ? "is-busy" : "is-idle"}">
        <div class="wx-header-status-line">
          ${status.busy ? ICON_HEADER_WORKING : `<span class="wx-header-idle-dot" aria-hidden="true"></span>`}
          <span>${escapeHtml(status.label)}</span>
        </div>
      </div>
    `;
  }
  return `
    <div class="wx-header-status-pill ${status.busy ? "is-busy" : "is-idle"}">
      <div class="wx-header-status-name">${escapeHtml(name)}</div>
      <div class="wx-header-status-line">
        ${status.busy ? ICON_HEADER_WORKING : `<span class="wx-header-idle-dot" aria-hidden="true"></span>`}
        <span>${escapeHtml(status.label)}</span>
      </div>
    </div>
  `;
}

function renderHeaderCenterAvatarHtml(
  innerHtml: string,
  title: string,
  extraClass = "",
  status?: { busy: boolean; label: string }
): string {
  if (!innerHtml) return "";
  if (status) {
    const workingCls = status.busy ? "is-working" : "";
    return `
      <div class="wx-header-center-badge ${extraClass} ${workingCls}" data-wx-drag="1" title="${escapeHtml(title)}" aria-hidden="true">
        <div class="wx-header-center-avatar-wrap ${workingCls}">
          <div class="wx-header-center-avatar ${workingCls}">${innerHtml}</div>
          ${status.busy ? `<span class="wx-header-work-chip" aria-hidden="true">${ICON_AVATAR_LAPTOP_WORK}</span>` : ""}
        </div>
        ${renderHeaderStatusCapsuleHtml(title, status)}
      </div>
    `;
  }
  return `<div class="wx-header-center-avatar ${extraClass}" data-wx-drag="1" title="${escapeHtml(title)}" aria-hidden="true">${innerHtml}</div>`;
}

function renderMemberAvatarContent(
  state: ManagerSnapshot,
  member: AvatarAccount,
  working = false
): string {
  return renderAccountAvatarContent(
    member,
    state.providers.find((p) => p.id === member.providerId),
    working
  );
}

function renderMemberAvatarNode(
  state: ManagerSnapshot,
  key: AvatarAccount | null | undefined,
  fallbackName: string,
  extraClass = "",
  externalKind?: ExternalAgentKind
): string {
  if (externalKind) {
    const ext = key ? (state.externalAgents ?? []).find((e) => e.id === key.uuid) : undefined;
    const brand = detectCliBrand(ext ?? { command: "", name: fallbackName, providerPreset: "", model: "" });
    return `<div class="avatar ext-brand-avatar ${escapeHtml(extraClass)}">${renderBrandLogo(brand, 18)}</div>`;
  }
  const avatar = key ? renderMemberAvatarContent(state, key) : "";
  const initial = Array.from(fallbackName.trim())[0]?.toUpperCase() || "#";
  return `<div class="avatar ${avatar ? "wx-provider-avatar" : "custom"} ${escapeHtml(extraClass)}">${avatar || escapeHtml(initial)}</div>`;
}

function effectiveSwitchingKey(state: ManagerSnapshot): AccountKey | null {
  return state.switchingAccount ?? optimisticSwitching;
}

function renderProviderLogo(provider: ProviderInfo, extraClass = ""): string {
  const unsupportedCls = isUnsupportedProvider(provider) ? "icon-unsupported" : "";
  const cfg = PROVIDER_LOGOS[provider.id];
  if (cfg) {
    const cls = `${extraClass} ${cfg.fullBleed ? "full-bleed" : ""} ${cfg.monoDark ? "mono-dark-logo" : ""} ${unsupportedCls}`.trim();
    return `<img src="${cfg.src}" alt="${escapeHtml(provider.shortName)}" class="${cls}" draggable="false" />`;
  }
  const initial = Array.from(provider.shortName.trim())[0]?.toUpperCase() || "A";
  const color = provider.isCustom ? customProviderBadgeColor(provider.id) : "";
  const styleAttr = color ? ` style="background:${color};color:#fff"` : "";
  const tagCls = `group-provider-tag ${extraClass} ${unsupportedCls}`.trim();
  return `<span class="${escapeHtml(tagCls)}"${styleAttr}>${escapeHtml(initial)}</span>`;
}

function renderCategoryIcon(
  state: ManagerSnapshot,
  cat: { id: string; label: string }
): string {
  if (cat.id === "api") {
    return `<span class="cat-ext-icon ext-api" aria-hidden="true">API</span>`;
  }
  if (cat.id === "cli") {
    return `<span class="cat-ext-icon ext-cli" aria-hidden="true">&gt;_</span>`;
  }
  const provider = state.providers.find((p) => p.id === cat.id);
  if (provider) {
    return renderProviderLogo(provider, "cat-logo-img");
  }
  const initial = Array.from(cat.label.trim())[0]?.toUpperCase() || "A";
  return `<span class="group-provider-tag">${escapeHtml(initial)}</span>`;
}

function splitQuotaValue(raw: string): { main: string; note: string | null } {
  const m = raw.trim().match(/^(.*?)\s*[（(]([^）)]+)[）)]\s*$/);
  if (m && m[1].trim()) {
    return { main: m[1].trim(), note: m[2].trim() };
  }
  return { main: raw.trim(), note: null };
}

type QuotaStatus = "normal" | "extra" | "low" | "critical";

function resolveQuotaState(acc: AccountRecord): {
  status: QuotaStatus;
  label: string;
  extraDepleted: boolean;
} {
  if (acc.quotaDetail) {
    const d = acc.quotaDetail;
    const planUsed = d.planUsedPercent;
    const planVal = d.planValue || "";
    const planDepleted =
      (planUsed !== null && planUsed >= 100) ||
      planVal.includes("用尽") ||
      planVal.includes("DEPLETED");
    const planLow =
      !planDepleted &&
      ((planUsed !== null && planUsed >= 85) ||
        planVal.includes("偏低") ||
        planVal.includes("LOW"));
    const hasExtra = Boolean(
      d.extraLabel || d.extraValue || d.extraUsedPercent !== null
    );
    const extraUsed = d.extraUsedPercent;
    const extraVal = d.extraValue || "";
    const extraDepleted =
      hasExtra &&
      ((extraUsed !== null && extraUsed >= 100) ||
        extraVal.includes("用尽") ||
        extraVal.includes("耗尽") ||
        extraVal.includes("DEPLETED") ||
        /剩余\s*0(\s|个|口|$)/.test(extraVal));
    const extraLow =
      hasExtra &&
      !extraDepleted &&
      ((extraUsed !== null && extraUsed >= 85) ||
        extraVal.includes("偏低") ||
        extraVal.includes("LOW"));
    const extraIsCap = Boolean(d.extraLabel && /月|周|monthly|weekly/i.test(d.extraLabel));

    if (extraIsCap) {
      if (planDepleted) {
        return {
          status: "critical",
          label: /5小时|5h/i.test(d.planLabel) ? t("已限额") : t("日满"),
          extraDepleted,
        };
      }
      if (extraDepleted) {
        return {
          status: "critical",
          label: d.extraLabel && /周|weekly/i.test(d.extraLabel) ? t("周满") : t("月满"),
          extraDepleted,
        };
      }
      if (planLow || extraLow) {
        return { status: "low", label: t("偏低"), extraDepleted };
      }
      return { status: "normal", label: "", extraDepleted };
    }

    if (planDepleted) {
      if (!hasExtra || extraDepleted) {
        return { status: "critical", label: t("用尽"), extraDepleted };
      }
      if (extraLow) {
        return { status: "low", label: t("偏低"), extraDepleted };
      }
      return { status: "extra", label: t("用额外"), extraDepleted };
    }
    if (planLow) {
      if (!hasExtra || extraDepleted) {
        return { status: "low", label: t("偏低"), extraDepleted };
      }
      return { status: "normal", label: "", extraDepleted };
    }
    return { status: "normal", label: "", extraDepleted };
  }

  if (acc.quotaPercent === 0 || Boolean(acc.quotaText?.includes("用尽"))) {
    return { status: "critical", label: t("用尽"), extraDepleted: false };
  }
  if (
    (typeof acc.quotaPercent === "number" && acc.quotaPercent <= 15) ||
    Boolean(acc.quotaText?.includes("偏低"))
  ) {
    return { status: "low", label: t("偏低"), extraDepleted: false };
  }
  return { status: "normal", label: "", extraDepleted: false };
}

function scoreAccountAvailability(
  acc: AccountRecord,
  pageError?: string | null
): {
  tier: number;
  score: number;
  available: boolean;
} {
  if (acc.authState === "logged_out" || pageError) {
    return { tier: 0, score: -1, available: false };
  }
  const q = resolveQuotaState(acc);
  if (q.status === "critical") {
    return { tier: 1, score: 0, available: false };
  }
  const d = acc.quotaDetail;
  if (d) {
    if (d.planUsedPercent === null && /无限|UNLIMITED/i.test(d.planValue)) {
      return { tier: 6, score: 100, available: true };
    }
    const extraIsCap = Boolean(d.extraLabel && /月|周|monthly|weekly/i.test(d.extraLabel));
    if (q.status === "extra") {
      const extraRem =
        typeof d.extraUsedPercent === "number" ? Math.max(0, 100 - d.extraUsedPercent) : 50;
      return { tier: 2, score: 200 + extraRem, available: true };
    }
    let rem =
      typeof d.planUsedPercent === "number"
        ? Math.max(0, 100 - d.planUsedPercent)
        : typeof acc.quotaPercent === "number"
          ? acc.quotaPercent
          : 50;
    if (extraIsCap && typeof d.extraUsedPercent === "number") {
      rem = Math.min(rem, Math.max(0, 100 - d.extraUsedPercent));
    }
    return { tier: q.status === "low" ? 3 : 5, score: rem, available: true };
  }
  if (typeof acc.quotaPercent === "number") {
    return { tier: q.status === "low" ? 3 : 5, score: acc.quotaPercent, available: true };
  }
  if (acc.authState === "authenticated") {
    return { tier: 4, score: 50, available: true };
  }
  return { tier: 2, score: 50, available: true };
}

function compareAccountAvailability(
  a: AccountRecord,
  b: AccountRecord,
  state?: ManagerSnapshot | null
): number {
  const sa = scoreAccountAvailability(a, state ? findAccountPageError(state, a) : null);
  const sb = scoreAccountAvailability(b, state ? findAccountPageError(state, b) : null);
  if (sb.tier !== sa.tier) return sb.tier - sa.tier;
  return sb.score - sa.score;
}

function formatShortResetText(raw: string | null): string {
  const clean = (raw ?? "").trim();
  if (!clean) return "";
  const m = clean.match(/^(?:每周限额将在|周限额重置时间[:：]?|将在)\s*(.+?)\s*$/);
  if (m && m[1]) {
    const inner = m[1].trim();
    const zhReset = inner.endsWith("重置") ? inner : t("{0}重置", inner);
    return tBackend(zhReset);
  }
  return tBackend(clean);
}

function extraQuotaLabel(detail: QuotaDetail): string {
  if (/月|monthly/i.test(detail.extraLabel ?? "")) return t("月");
  if (/周|weekly/i.test(detail.extraLabel ?? "")) return t("周");
  return t("额外");
}

function formatShortExtraText(
  detail: QuotaDetail,
  extraDepleted: boolean
): string | null {
  if (
    !detail.extraLabel &&
    !detail.extraValue &&
    detail.extraUsedPercent === null
  ) {
    return null;
  }
  const prefix = extraQuotaLabel(detail);
  if (extraDepleted) {
    return t("{0} 100% · 已耗尽", prefix);
  }
  const parsed = splitQuotaValue(detail.extraValue ?? "");
  const pctPart =
    typeof detail.extraUsedPercent === "number"
      ? `${detail.extraUsedPercent}%`
      : tBackend(parsed.main.replace(/^已使用\s*/, "").trim());
  const rawNote = parsed.note
    ? parsed.note
        .replace(/个?口令$/, "")
        .replace(/\s*tokens?$/i, "")
        .trim()
    : "";
  const remMatch = rawNote.match(/^剩余\s*(.+)$/);
  const notePart = remMatch ? t("余 {0}", remMatch[1].trim()) : tBackend(rawNote);
  if (pctPart && notePart) {
    return `${prefix} ${pctPart} · ${notePart}`;
  }
  if (notePart) {
    return `${prefix} · ${notePart}`;
  }
  if (pctPart) {
    return `${prefix} ${pctPart}`;
  }
  return detail.extraLabel ? tBackend(detail.extraLabel) : t("额外额度");
}

type CookieExpiryTone = "normal" | "warn" | "critical" | "expired" | "session";

interface CookieExpiryDisplay {
  tone: CookieExpiryTone;
  shortText: string;
  detailText: string;
  tooltip: string;
}

function formatLocalDateTime(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatCookieExpiry(acc: AccountRecord): CookieExpiryDisplay | null {
  if (isCustomProviderId(acc.providerId) || acc.authState === "logged_out") return null;

  if (typeof acc.cookieExpiresAtMs === "number") {
    const diffMs = acc.cookieExpiresAtMs - Date.now();
    const absStr = formatLocalDateTime(acc.cookieExpiresAtMs);
    if (diffMs <= 0) {
      return {
        tone: "expired",
        shortText: t("Cookie 已过期"),
        detailText: t("Cookie 已于 {0} 过期（需重新登录或刷新）", absStr),
        tooltip: t("Cookie 过期时间：{0}", absStr),
      };
    }

    const days = Math.floor(diffMs / 86_400_000);
    const hours = Math.floor((diffMs % 86_400_000) / 3_600_000);
    const mins = Math.max(1, Math.floor((diffMs % 3_600_000) / 60_000));

    const shortText =
      days >= 365
        ? t("Cookie 约 {0} 年", (days / 365).toFixed(1).replace(/\.0$/, ""))
        : days >= 1
          ? t("Cookie 剩 {0} 天", days)
          : hours >= 1
            ? t("Cookie 剩 {0} 小时", hours)
            : t("Cookie 剩 {0} 分钟", mins);

    const fullRem =
      days >= 1 && hours > 0
        ? t("{0} 天 {1} 小时", days, hours)
        : days >= 1
          ? t("{0} 天", days)
          : hours >= 1
            ? t("{0} 小时 {1} 分钟", hours, mins)
            : t("{0} 分钟", mins);

    const tone: CookieExpiryTone =
      diffMs <= 24 * 3_600_000
        ? "critical"
        : diffMs <= 7 * 86_400_000
          ? "warn"
          : "normal";

    return {
      tone,
      shortText,
      detailText: t("Cookie 有效期至 {0}（剩余 {1}）", absStr, fullRem),
      tooltip: t("Cookie 有效期至 {0}", absStr),
    };
  }

  if (acc.cookieSessionOnly) {
    return {
      tone: "session",
      shortText: t("仅本次会话有效"),
      detailText: t("会话级 Cookie（关闭应用后可能需重新登录）"),
      tooltip: t("浏览器会话级 Cookie，未设置固定过期时间"),
    };
  }

  return null;
}

function quotaProgress(percent: number, status: QuotaStatus): string {
  const value = Math.max(0, Math.min(100, percent));
  return `<div class="quota-bar-track ${status}"><div class="quota-bar-fill ${status} ${value > 0 ? "has-fill" : ""}" style="width:${value}%"></div></div>`;
}

function renderQuotaDetailPanel(
  detail: QuotaDetail,
  status: QuotaStatus,
  extraDepleted: boolean,
  layout: "compact" | "drawer" = "compact"
): string {
  const shortVal =
    typeof detail.planUsedPercent === "number"
      ? `${detail.planUsedPercent}%`
      : tBackend(splitQuotaValue(detail.planValue).main);
  const barHtml =
    typeof detail.planUsedPercent === "number"
      ? quotaProgress(detail.planUsedPercent, status)
      : `<div class="quota-compact-spacer"></div>`;

  const rawReset = tBackend(detail.planSubtext ?? "");
  const shortReset = formatShortResetText(detail.planSubtext ?? null);
  const shortExtra = formatShortExtraText(detail, extraDepleted);
  const fullExtraTitle = [
    detail.extraLabel ? tBackend(detail.extraLabel) : "",
    detail.extraValue ? tBackend(detail.extraValue) : "",
    detail.extraSubtext ? tBackend(detail.extraSubtext) : "",
  ]
    .filter(Boolean)
    .join(" · ");

  let metaHtml = "";
  if (layout === "drawer" && typeof detail.extraUsedPercent === "number") {
    const used = extraDepleted ? 100 : Math.max(0, Math.min(100, detail.extraUsedPercent));
    const note = extraDepleted
      ? shortExtra
      : tBackend(splitQuotaValue(detail.extraValue ?? "").note || detail.extraSubtext || "");
    metaHtml = `
        ${shortReset ? `<span class="quota-sub-text" title="${escapeHtml(rawReset)}">${escapeHtml(shortReset)}</span>` : ""}
        <div class="quota-compact-main" title="${escapeHtml(fullExtraTitle)}">
          <span class="quota-plan-label">${escapeHtml(extraQuotaLabel(detail))}</span>
          ${quotaProgress(used, extraDepleted ? "critical" : "extra")}
          <span class="quota-val">${used}%</span>
        </div>
        ${note ? `<span class="quota-sub-text" title="${escapeHtml(fullExtraTitle)}">${escapeHtml(note)}</span>` : ""}
      `;
  } else if (shortReset || shortExtra) {
    metaHtml = `
        <div class="quota-compact-meta">
          <span class="quota-sub-text" title="${escapeHtml(rawReset)}">${escapeHtml(shortReset)}</span>
          ${shortExtra ? `<span class="quota-extra-pill ${status}" title="${escapeHtml(fullExtraTitle)}">${escapeHtml(shortExtra)}</span>` : ""}
        </div>
      `;
  }

  return `
    <div class="quota-compact-main">
      <span class="quota-plan-label ${status}">${escapeHtml(tBackend(detail.planLabel))}</span>
      ${barHtml}
      <span class="quota-val ${status}">${escapeHtml(shortVal)}</span>
    </div>
    ${metaHtml}
  `;
}

function setChatScrollTopProgrammatically(
  msgEl: HTMLElement,
  targetTop: number,
  atBottom: boolean
): void {
  const key = msgEl.dataset.chatScrollKey;
  delete msgEl.dataset.userInteracted;
  msgEl.scrollTop = targetTop;
  msgEl.dataset.progScrollExpected = String(msgEl.scrollTop);
  if (key && msgEl.clientHeight > 0) {
    chatScrollStates[key] = {
      scrollTop: atBottom ? msgEl.scrollTop : targetTop,
      atBottom,
    };
  }
}

function reconcileChatScrollAfterMediaLoad(imgEl: HTMLElement): void {
  const msgEl = imgEl.closest<HTMLElement>(".group-messages[data-chat-scroll-key]");
  if (!msgEl || msgEl.clientHeight <= 0) return;
  const key = msgEl.dataset.chatScrollKey;
  if (!key) return;
  const saved = chatScrollStates[key];
  const forceBottom = forceChatScrollBottomKeys.has(key);
  if (forceBottom || !saved || saved.atBottom) {
    setChatScrollTopProgrammatically(msgEl, msgEl.scrollHeight, true);
  } else if (msgEl.dataset.userScrolled !== "1") {
    setChatScrollTopProgrammatically(msgEl, saved.scrollTop, false);
  }
}

const pendingStreamScrolls = new WeakSet<HTMLElement>();

function followStreamingText(container: HTMLElement, key: string): void {
  if (chatScrollStates[key]?.atBottom === false || pendingStreamScrolls.has(container)) return;
  pendingStreamScrolls.add(container);
  requestAnimationFrame(() => {
    pendingStreamScrolls.delete(container);
    if (!container.isConnected || container.dataset.chatScrollKey !== key || chatScrollStates[key]?.atBottom === false) return;
    setChatScrollTopProgrammatically(container, container.scrollHeight, true);
  });
}

function bindChatMessageScrollTracking(): void {
  const options = scrollBindings.renew();
  document.querySelectorAll<HTMLElement>(".group-messages[data-chat-scroll-key]").forEach((msgEl) => {
    const key = msgEl.dataset.chatScrollKey;
    if (!key) return;
    const markUserIntent = () => {
      msgEl.dataset.userInteracted = "1";
    };
    msgEl.addEventListener("wheel", markUserIntent, { ...options, passive: true });
    msgEl.addEventListener("touchstart", markUserIntent, { ...options, passive: true });
    msgEl.addEventListener("pointerdown", markUserIntent, { ...options, passive: true });
    msgEl.addEventListener("scroll", () => {
      const expectedRaw = msgEl.dataset.progScrollExpected;
      if (
        msgEl.dataset.userInteracted !== "1" &&
        expectedRaw !== undefined &&
        Math.abs(msgEl.scrollTop - Number(expectedRaw)) <= 2
      ) {
        delete msgEl.dataset.progScrollExpected;
        return;
      }
      delete msgEl.dataset.progScrollExpected;
      if (msgEl.dataset.userInteracted !== "1") {
        return;
      }
      msgEl.dataset.userScrolled = "1";
      const atBottom = msgEl.scrollHeight - msgEl.scrollTop - msgEl.clientHeight <= 96;
      chatScrollStates[key] = {
        scrollTop: msgEl.scrollTop,
        atBottom,
      };
      if (!atBottom) {
        forceChatScrollBottomKeys.delete(key);
      }
    }, options);
  });

  document.querySelectorAll<HTMLImageElement>(".group-messages img.group-media-img").forEach((img) => {
    const recordDimAndReconcile = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        const size = computeMediaImgDisplaySize(img.naturalWidth, img.naturalHeight);
        const dimKey = img.dataset.dimKey;
        if (dimKey) {
          mediaImageDimensions.set(dimKey, size);
        }
        if (!img.style.width || !img.style.height) {
          img.style.width = `${size.width}px`;
          img.style.height = `${size.height}px`;
        }
        reconcileChatScrollAfterMediaLoad(img);
      }
    };
    if (img.complete && img.naturalWidth > 0) {
      recordDimAndReconcile();
    }
    img.addEventListener("load", recordDimAndReconcile, options);
  });

  document.querySelectorAll<HTMLVideoElement>(".group-messages video.group-media-video").forEach((video) => {
    const onVideoMeta = () => reconcileChatScrollAfterMediaLoad(video);
    if (video.readyState >= 1) {
      onVideoMeta();
    }
    video.addEventListener("loadedmetadata", onVideoMeta, options);
  });
}

function saveChatMessageScrollPositions(): void {
  document.querySelectorAll<HTMLElement>(".group-messages[data-chat-scroll-key]").forEach((msgEl) => {
    const key = msgEl.dataset.chatScrollKey;
    if (!key || msgEl.clientHeight <= 0) return;
    const saved = chatScrollStates[key];
    if (saved && msgEl.dataset.userScrolled !== "1") return;
    // Text can grow between a stream event and the next animation frame.
    if (saved?.atBottom && pendingStreamScrolls.has(msgEl) && msgEl.scrollTop >= saved.scrollTop - 2) return;
    const atBottom = msgEl.scrollHeight - msgEl.scrollTop - msgEl.clientHeight <= 96;
    chatScrollStates[key] = {
      scrollTop: msgEl.scrollTop,
      atBottom,
    };
  });
}

function restoreChatMessageScrollPositions(): void {
  document.querySelectorAll<HTMLElement>(".group-messages[data-chat-scroll-key]").forEach((msgEl) => {
    const key = msgEl.dataset.chatScrollKey;
    if (!key) return;
    const saved = chatScrollStates[key];
    const forceBottom = forceChatScrollBottomKeys.has(key);
    if (forceBottom || !saved || saved.atBottom) {
      setChatScrollTopProgrammatically(msgEl, msgEl.scrollHeight, true);
      if (forceBottom && msgEl.clientHeight > 0) {
        forceChatScrollBottomKeys.delete(key);
      }
      if (msgEl.clientHeight > 0) {
        requestAnimationFrame(() => {
          if (
            msgEl.isConnected &&
            msgEl.dataset.userScrolled !== "1" &&
            (chatScrollStates[key]?.atBottom ?? true) &&
            msgEl.scrollHeight - msgEl.scrollTop - msgEl.clientHeight > 2
          ) {
            setChatScrollTopProgrammatically(msgEl, msgEl.scrollHeight, true);
          }
        });
      }
    } else {
      setChatScrollTopProgrammatically(msgEl, saved.scrollTop, false);
    }
  });
  if (pendingScrollMessageId) {
    const targetId = pendingScrollMessageId;
    const hitEl = document.querySelector<HTMLElement>(`.group-msg[data-msg-id="${CSS.escape(targetId)}"]`);
    if (hitEl) {
      pendingScrollMessageId = null;
      hitEl.scrollIntoView({ behavior: isMobilePlatform(snapshot?.platform) && !appearanceConfig.reduceMotion ? "smooth" : "auto", block: "center" });
      hitEl.classList.add("is-search-hit");
      window.setTimeout(() => {
        hitEl.classList.remove("is-search-hit");
      }, 2200);
    }
  }
}

function saveScrollPosition(preserveModalScroll = true): void {
  if (!snapshot) return;
  const listEl = document.querySelector<HTMLElement>(".account-list");
  if (listEl) {
    if (viewMode === "groups") {
      lastGroupListScroll = listEl.scrollTop;
    } else {
      scrollOffsets[snapshot.selectedProviderId] = listEl.scrollTop;
    }
  }
  const mobileScrollEl = document.querySelector<HTMLElement>(".mobile-im-scroll");
  if (mobileScrollEl) {
    scrollOffsets[`mobile:${mobileTab}`] = mobileScrollEl.scrollTop;
  }
  const desktopScrollEl = document.querySelector<HTMLElement>(".wx-list-scroll");
  if (desktopScrollEl) {
    const owner = desktopScrollEl.closest<HTMLElement>("[data-workspace-tab]")?.dataset.workspaceTab;
    scrollOffsets[`desktop:${owner ?? desktopTab}`] = desktopScrollEl.scrollTop;
  }
  const chatFilterBarEl = document.querySelector<HTMLElement>(".wx-chat-filter-bar");
  if (chatFilterBarEl) {
    lastChatFilterBarScrollLeft = chatFilterBarEl.scrollLeft;
  }
  saveChatMessageScrollPositions();
  if (preserveModalScroll) {
    const modalOverlayEl = document.querySelector<HTMLElement>(".inline-modal");
    if (modalOverlayEl) {
      modalOverlayScrollTop = modalOverlayEl.scrollTop;
    }
    const pickerEl = document.querySelector<HTMLElement>(".group-member-picker");
    if (pickerEl) {
      groupMemberPickerScrollTop = pickerEl.scrollTop;
    }
    const modalCardEl = document.querySelector<HTMLElement>(".modal-card");
    if (modalCardEl) {
      modalCardScrollTop = modalCardEl.scrollTop;
    }
    const nextInner: Record<string, number> = {};
    for (const sel of MODAL_INNER_SCROLL_SELECTORS) {
      const el = document.querySelector<HTMLElement>(sel);
      if (el) {
        nextInner[sel] = el.scrollTop;
      }
    }
    modalInnerScrollTops = nextInner;
  } else {
    modalOverlayScrollTop = 0;
    groupMemberPickerScrollTop = 0;
    modalCardScrollTop = 0;
    modalInnerScrollTops = {};
  }
}

function restoreScrollPosition(): void {
  if (!snapshot) return;
  suppressQuotaScrollHideUntil = Date.now() + 180;
  const listEl = document.querySelector<HTMLElement>(".account-list");
  if (listEl) {
    listEl.scrollTop =
      viewMode === "groups"
        ? lastGroupListScroll
        : (scrollOffsets[snapshot.selectedProviderId] ?? 0);
  }
  const mobileScrollEl = document.querySelector<HTMLElement>(".mobile-im-scroll");
  if (mobileScrollEl) {
    mobileScrollEl.scrollTop = scrollOffsets[`mobile:${mobileTab}`] ?? 0;
  }
  const desktopScrollEl = document.querySelector<HTMLElement>(".wx-list-scroll");
  if (desktopScrollEl) {
    desktopScrollEl.scrollTop = scrollOffsets[`desktop:${desktopTab}`] ?? 0;
  }
  const chatFilterBarEl = document.querySelector<HTMLElement>(".wx-chat-filter-bar");
  if (chatFilterBarEl) {
    chatFilterBarEl.scrollLeft = lastChatFilterBarScrollLeft;
  }
  restoreChatMessageScrollPositions();
  if (modal.kind !== "none") {
    const modalOverlayEl = document.querySelector<HTMLElement>(".inline-modal");
    if (modalOverlayEl) {
      modalOverlayEl.scrollTop = modalOverlayScrollTop;
    }
    const pickerEl = document.querySelector<HTMLElement>(".group-member-picker");
    if (pickerEl) {
      pickerEl.scrollTop = groupMemberPickerScrollTop;
    }
    const modalCardEl = document.querySelector<HTMLElement>(".modal-card");
    if (modalCardEl) {
      modalCardEl.scrollTop = modalCardScrollTop;
    }
    for (const sel of MODAL_INNER_SCROLL_SELECTORS) {
      const saved = modalInnerScrollTops[sel];
      if (typeof saved === "number") {
        const el = document.querySelector<HTMLElement>(sel);
        if (el) {
          el.scrollTop = saved;
        }
      }
    }
  }
}

function rerenderPreservingScroll(): void {
  render();
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return idx === 0 ? `${Math.round(val)} B` : `${val.toFixed(1)} ${units[idx]}`;
}

function formatProgressSummary(evt: UpdateProgressEvent): string {
  if (evt.stage === "verifying") return t("校验中");
  if (evt.stage === "installing") return t("正在替换");
  if (evt.stage === "ready") return t("完成");
  if (evt.stage === "needs_permission") return t("待授权");
  const pct = typeof evt.percent === "number" ? `${evt.percent}%` : "";
  const transferred = evt.total
    ? `${formatBytes(evt.downloaded)} / ${formatBytes(evt.total)}`
    : evt.downloaded > 0
      ? formatBytes(evt.downloaded)
      : "";
  if (pct && transferred) return `${pct} · ${transferred}`;
  return pct || transferred;
}

function currentSettingsDraft(m: ModalMode) {
  return m.kind === "settings" ? m : m.kind === "sync" || m.kind === "proxy-pool" ? m.settingsDraft : undefined;
}

const projectUrl = "https://github.com/Acefake/Strata";
const upstreamUrl = "https://github.com/ldjx7/multi-agent-account-manager";
const downloadKey = "diehao.update.autoDownload";
const changelogKey = "diehao.update.showChangelog";
const versionKey = "diehao.update.lastVersion";
const notesKey = "diehao.update.notes.";

function readUpdateSetting(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

function saveUpdateSetting(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch { return false; }
}

function showUpgradeNotes(): void {
  const previous = readUpdateSetting(versionKey);
  if (previous === appVersion) return;
  const upgraded = previous && isUpgrade(previous, appVersion);
  if (upgraded && readUpdateSetting(changelogKey) !== "false") {
    if (modal.kind !== "none" || hasActiveExtensionModal()) {
      window.setTimeout(showUpgradeNotes, 1000);
      return;
    }
    void setModal({ kind: "update", changelog: true });
  }
  saveUpdateSetting(versionKey, appVersion);
}

function updatePageVisible(m: ModalMode): boolean {
  return m.kind === "update" || (m.kind === "settings" && m.tab === "update");
}

async function checkUpdateIfStale(): Promise<void> {
  if (!updateState.result || (!updateState.result.hasUpdate && Date.now() - updateState.lastCheckedAt > 300_000)) {
    await runCheckForUpdates(false);
  }
}

function supportsUpdateCache(): boolean {
  return snapshot?.platform === "windows" || snapshot?.platform === "macos";
}

function shouldDownloadUpdate(res: UpdateCheckResult | null): boolean {
  return import.meta.env.PROD && supportsUpdateCache() &&
    readUpdateSetting(downloadKey) !== "false" && Boolean(res?.hasUpdate && res.downloadUrl && res.sha256) &&
    updateState.outcomeStatus !== "cached";
}

async function runCheckForUpdates(silent: boolean): Promise<void> {
  if (updateState.checking || updateState.prefetching || updateState.installing) return;
  updateState.checking = true;
  let prefetch = false;
  if (!silent) {
    updateState.error = null;
    updateState.outcomeStatus = null;
    updateState.outcomeMessage = null;
    if (updatePageVisible(modal)) {
      rerenderPreservingScroll();
    }
  }
  try {
    const res = await invoke<UpdateCheckResult>("check_for_updates");
    if (res.latestVersion !== updateState.result?.latestVersion || res.sha256 !== updateState.result?.sha256) {
      updateState.outcomeStatus = null;
      updateState.outcomeMessage = null;
      updateState.progress = null;
    }
    updateState.result = res;
    if (res.hasUpdate && res.releaseNotes.trim()) {
      saveUpdateSetting(notesKey + res.latestVersion, res.releaseNotes.trim().slice(0, 50000));
    }
    prefetch = shouldDownloadUpdate(res);
    updateState.error = null;
    updateState.lastCheckedAt = Date.now();
    updateState.lastFailedAt = 0;
  } catch (err) {
    updateState.lastFailedAt = Date.now();
    if (!silent || updatePageVisible(modal)) {
      updateState.error = String(err);
    }
  } finally {
    updateState.checking = false;
    if (!silent || updateState.result?.hasUpdate || updatePageVisible(modal)) {
      rerenderPreservingScroll();
    }
  }
  if (prefetch) await prefetchDesktopUpdate();
}

function updateRequest(res: UpdateCheckResult) {
  return { version: res.latestVersion, downloadUrl: res.downloadUrl, sha256: res.sha256, filename: res.filename };
}

async function prefetchDesktopUpdate(): Promise<void> {
  const res = updateState.result;
  if (!res?.downloadUrl || updateState.checking || updateState.prefetching || updateState.installing) return;
  updateState.prefetching = true;
  updateState.error = null;
  updateState.progress = null;
  if (updatePageVisible(modal)) rerenderPreservingScroll();
  try {
    await invoke("prefetch_update", { request: updateRequest(res) });
    updateState.outcomeStatus = "cached";
    updateState.outcomeMessage = t("更新包已下载并校验，确认后安装。");
  } catch (err) {
    updateState.error = String(err);
  } finally {
    updateState.prefetching = false;
    if (updatePageVisible(modal)) rerenderPreservingScroll();
  }
}

async function maybeAutoCheckForUpdates(): Promise<void> {
  if (updateState.checking || updateState.prefetching || updateState.installing) return;
  const now = Date.now();
  if (updateState.lastCheckedAt === 0) {
    if (updateState.lastFailedAt === 0 || now - updateState.lastFailedAt >= 2 * 60 * 1000) {
      await runCheckForUpdates(true);
    }
    return;
  }
  const interval = updateState.result?.hasUpdate ? 2 * 60 * 60 * 1000 : 30 * 60 * 1000;
  if (now - updateState.lastCheckedAt >= interval) {
    await runCheckForUpdates(true);
  }
}

async function runDownloadAndInstall(): Promise<void> {
  const res = updateState.result;
  if (supportsUpdateCache() && updateState.outcomeStatus !== "cached") return;
  if (!res?.downloadUrl || updateState.checking || updateState.prefetching || updateState.installing) return;
  updateState.installing = true;
  updateState.error = null;
  updateState.outcomeStatus = null;
  updateState.outcomeMessage = null;
  lastRenderedUpdateStage = "downloading";
  updateState.progress = {
    stage: "downloading",
    downloaded: 0,
    total: res.size,
    percent: 0,
    message: t("正在准备下载..."),
  };
  rerenderPreservingScroll();
  try {
    const outcome = await invoke<InstallUpdateOutcome>("download_and_install_update", {
      request: updateRequest(res),
    });
    updateState.outcomeStatus = outcome.status;
    updateState.outcomeMessage = outcome.message;
  } catch (err) {
    updateState.error = String(err);
  } finally {
    updateState.installing = false;
    rerenderPreservingScroll();
  }
}

function isModalCloseBlocked(m: ModalMode): boolean {
  if (m.kind === "proxy-pool") {
    return Boolean(m.saving || m.testing || m.subFetching || m.relaySaving || m.assigningFastest);
  }
  if (m.kind === "none") return false;
  if (updatePageVisible(m) && updateState.installing) return true;
  if (m.kind === "add" || m.kind === "rename") {
    return Boolean(m.saving || m.proxyPickingFastest);
  }
  if (
    m.kind === "group" ||
    m.kind === "group-knowledge" ||
    m.kind === "brain" ||
    m.kind === "external-agents" ||
    m.kind === "custom-provider" ||
    m.kind === "prompt-templates" ||
    m.kind === "note-editor"
  ) {
    return Boolean(m.saving);
  }
  if (m.kind === "settings") {
    return Boolean(m.saving || m.bridgeSaving || m.imSaving);
  }
  if (m.kind === "sync") {
    return Boolean(
      m.lanShareBusy ||
        m.lanPullBusy ||
        m.lanScanBusy ||
        m.webdavTestBusy ||
        m.webdavPushBusy ||
        m.webdavPullBusy ||
        m.webdavAutoSaving ||
        m.selfHostedAuthBusy ||
        m.selfHostedPullEventsBusy ||
        m.selfHostedDevicesBusy ||
        m.selfHostedLogoutBusy ||
        m.selfHostedRevokingId ||
        m.cloudConfigQrBusy ||
        m.cloudConfigImportBusy ||
        m.fileExportBusy ||
        m.fileImportBusy
    );
  }
  return false;
}

async function closeCurrentModal(): Promise<void> {
  const prev = modalReturnStack.pop();
  if (prev) {
    await setModal(prev, { preserveReturnStack: true });
    return;
  }
  await setModal({ kind: "none" });
}

async function setModal(
  next: ModalMode,
  opts?: { preserveReturnStack?: boolean }
): Promise<void> {
  if (modal.kind === "sync" && next.kind !== "sync" && modal.lanShareInfo) {
    void invoke("stop_lan_sync_share").catch(() => {});
  }
  if (!opts?.preserveReturnStack) {
    const isParentModal = modal.kind === "cue-auth" || modal.kind === "notes-mobile";
    const isChildModal =
      next.kind === "media-preview" ||
      next.kind === "note-picker" ||
      next.kind === "note-editor";
    if ((isParentModal && isChildModal) || (modal.kind === "settings" && next.kind === "brain")) {
      modalReturnStack.push(modal);
    } else if (next.kind === "none") {
      modalReturnStack = [];
    }
  }
  const prevKind = modal.kind;
  const wasActive = prevKind !== "none";
  const isActive = next.kind !== "none";
  if (isActive) {
    hideQuotaHoverPopover();
  }
  if (prevKind === "cue-auth" && next.kind !== "cue-auth") {
    cueStageBusy = false;
    cueDirectSending = false;
  }
  if (next.kind !== prevKind) {
    if (prevKind === "settings" && modal.kind === "settings" && next.kind !== "settings") {
      imQrPollSeq += 1;
      stopImStatusPolling();
    }
    const draft = currentSettingsDraft(modal);
    if (draft && draft !== currentSettingsDraft(next)) {
      const savedZoom = clampUiZoomPercent(snapshot?.settings?.uiZoomPercent);
      if (draft.uiZoomPercent !== savedZoom) {
        void applyFrontendUiZoom(savedZoom, false);
      }
    }
    shouldAnimateModal = isActive && isMobilePlatform(snapshot?.platform) && !appearanceConfig.reduceMotion;
    modalOverlayScrollTop = 0;
    groupMemberPickerScrollTop = 0;
    modalCardScrollTop = 0;
    modalInnerScrollTops = {};
  }
  const wasOverlay = wasActive;
  const nextOverlay = isActive || Boolean(snapshot && !isMobilePlatform(snapshot.platform) && workspaceHidesWebview(snapshot));
  modal = next;
  // Desktop render measures the restored stage before revealing native views.
  if (wasOverlay !== nextOverlay && (nextOverlay || !snapshot || isMobilePlatform(snapshot.platform))) {
    lastSyncedDesktopOverlayActive = nextOverlay;
    suppressStateChangedRenderDuringSetModal = true;
    try {
      snapshot = await invoke<ManagerSnapshot>("set_modal_active", {
        active: nextOverlay,
      });
    } catch (err) {
      if (snapshot) {
        snapshot = { ...snapshot, notice: String(err) };
      }
    } finally {
      suppressStateChangedRenderDuringSetModal = false;
    }
  }
  render();
  if (next.kind === "add" || next.kind === "rename") {
    const input = document.querySelector<HTMLInputElement>("#modal-alias-input");
    if (input) {
      input.focus();
      input.select();
    }
  } else if (next.kind === "group") {
    const input = document.querySelector<HTMLInputElement>("#modal-group-name-input");
    if (input) {
      input.focus();
      input.select();
    }
  } else if (next.kind === "group-knowledge") {
    document.querySelector<HTMLTextAreaElement>("#modal-group-context-input")?.focus();
  } else if (next.kind === "settings") {
    document.querySelector<HTMLButtonElement>(".settings-nav-item.active")?.focus({ preventScroll: true });
  } else if (next.kind === "remove" || next.kind === "delete-group") {
    document.querySelector<HTMLButtonElement>("#modal-confirm-btn")?.focus();
  }
}

let navSwitchGen = 0;
let pendingFilterSwitch: { generation: number; button: HTMLElement } | null = null;

function fastContentHash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function messagesUiSignature(msgs: GroupChatMessage[], detailed: boolean): string {
  if (!msgs.length) return "0";
  const last = msgs[msgs.length - 1];
  let out = `${msgs.length}:${last.id}:${last.status}:${last.stageLabel ?? ""}:${last.content.length}:${last.error ?? ""}`;
  if (detailed) {
    for (let i = 0; i < msgs.length; i++) {
      const m = msgs[i];
      if (m.status !== "done" || i === msgs.length - 1) {
        out += `~${m.id}:${m.status}:${m.stageLabel ?? ""}:${m.toolActivity?.length ?? 0}:${m.content.length}:${fastContentHash(m.content)}:${m.error ?? ""}`;
      }
    }
  }
  return out;
}

function snapshotUiSignature(s: ManagerSnapshot | null): string {
  if (!s) return "";
  const aa = s.activeAccount ? `${s.activeAccount.providerId}:${s.activeAccount.uuid}` : "";
  const sa = s.switchingAccount ? `${s.switchingAccount.providerId}:${s.switchingAccount.uuid}` : "";
  const accSig = s.accounts
    .map(
      (a) =>
        `${a.providerId}:${a.uuid}:${a.authState}:${a.lightweightChat ? 1 : 0}:${a.alias}:${a.quotaText ?? ""}:${a.quotaPercent ?? ""}`
    )
    .join(";");
  const errSig = (s.accountErrors ?? []).map((e) => `${e.providerId}:${e.uuid}:${e.message}`).join(";");
  const directSig = (s.cueDirectChats ?? [])
    .map((c) => {
      const active = Boolean(
        s.activeAccount &&
          (c.providerId ?? "cue") === s.activeAccount.providerId &&
          c.accountUuid === s.activeAccount.uuid
      );
      return `${c.providerId ?? "cue"}:${c.accountUuid}:${c.activeTopicId ?? ""}:${c.archivedTopics?.length ?? 0}:${messagesUiSignature(c.messages, active)}`;
    })
    .join(";");
  const groupSig = s.groupChats
    .map((g) => {
      const active = s.activeGroupId === g.id;
      const cmd = g.commander ? `${g.commander.providerId}:${g.commander.uuid}` : "";
      return `${g.id}:${g.name}:${g.members.length}:${g.workflowMode ?? ""}:${g.maxRelayHops ?? ""}:${cmd}:${g.crossMemberContext !== false ? 1 : 0}:${messagesUiSignature(g.messages, active)}`;
    })
    .join(";");
  return [
    s.selectedProviderId,
    aa,
    sa,
    s.activeGroupId ?? "",
    s.notice ?? "",
    s.conflicts.length,
    s.modalActive ? 1 : 0,
    s.warmAccounts.length,
    s.notes?.length ?? 0,
    s.externalAgents?.length ?? 0,
    s.promptTemplates?.length ?? 0,
    s.proxyPools?.length ?? 0,
    s.cueBrowserWaitingUuid ?? "",
    s.harkBrowserWaitingUuid ?? "",
    s.dotBrowserWaitingUuid ?? "",
    accSig,
    errSig,
    directSig,
    groupSig,
  ].join("|");
}

function isNativeDirectKey(state: ManagerSnapshot, key: AccountKey | null | undefined): boolean {
  if (!key) return true;
  if (isExternalProviderId(key.providerId)) return true;
  return usesNativeDirectStage(findAccountRecord(state, key));
}

async function callCommand(
  cmd: string,
  args: Record<string, unknown> = {},
  optimisticTarget: AccountKey | null = null
): Promise<boolean> {
  const isNavCmd =
    cmd === "switch_account" || cmd === "select_provider";
  if (isNavCmd) {
    if (cmd === "switch_account" && desktopTab === "chats" && chatPlatformFilter === "group" &&
        snapshot && !isMobilePlatform(snapshot.platform)) {
      revealConversation();
    }
    const myGen = ++navSwitchGen;
    const prevSnap = snapshot;
    saveScrollPosition();
    const isDesktop = Boolean(snapshot && !isMobilePlatform(snapshot.platform));
    if (isDesktop) {
      optimisticSwitching = null;
    }
    let optimisticSig: string | null = null;
    if (isDesktop && prevSnap && modal.kind === "none" && prevSnap.conflicts.length === 0) {
      const currentlyNative =
        Boolean(prevSnap.activeGroupId) || isNativeDirectKey(prevSnap, prevSnap.activeAccount);
      if (cmd === "switch_account") {
        const pid = args.providerId as ProviderId | undefined;
        const uuid = args.uuid as string | undefined;
        if (pid && uuid) {
          const targetKey: AccountKey = { providerId: pid, uuid };
          if (currentlyNative && isNativeDirectKey(prevSnap, targetKey)) {
            viewMode = "provider";
            snapshot = {
              ...prevSnap,
              selectedProviderId: isExternalProviderId(pid) ? prevSnap.selectedProviderId : pid,
              activeAccount: targetKey,
              switchingAccount: null,
              activeGroupId: null,
              notice: null,
            };
            optimisticSig = snapshotUiSignature(snapshot);
            render();
            restoreScrollPosition();
          } else if (prevSnap.switchingAccount && !isNativeDirectKey(prevSnap, targetKey)
            && prevSnap.accounts.some(a => a.providerId === pid && a.uuid === uuid)) {
            // Keep the loading card and its actions on the row the user just selected.
            snapshot = { ...prevSnap, selectedProviderId: pid, switchingAccount: targetKey };
            render();
            restoreScrollPosition();
          } else {
            document.querySelectorAll<HTMLElement>(".wx-chat-row.active, .wx-chat-row.switching").forEach((el) => {
              el.classList.remove("active", "switching");
            });
            document.querySelector<HTMLElement>(`.wx-chat-row[data-switch-uuid="${CSS.escape(uuid)}"]`)?.classList.add("switching");
          }
        }
      }
    }
    // Desktop may already have a ready WebView even when the last snapshot was stale.
    if (optimisticTarget && snapshot && isMobilePlatform(snapshot.platform)) {
      optimisticSwitching = optimisticTarget;
      if (snapshot) {
        snapshot = { ...snapshot, activeAccount: null };
      }
      render();
      restoreScrollPosition();
    }
    let skipFinalRender = false;
    try {
      const nextSnap = await invoke<ManagerSnapshot>(cmd, args);
      if (myGen !== navSwitchGen) return true;
      snapshot = nextSnap;
      syncViewModeFromSnapshot(snapshot);
      if (optimisticSig !== null && snapshotUiSignature(nextSnap) === optimisticSig) {
        skipFinalRender = true;
      }
      return true;
    } catch (err) {
      if (myGen === navSwitchGen && prevSnap) {
        snapshot = { ...prevSnap, notice: String(err) };
        syncViewModeFromSnapshot(snapshot);
      }
      return false;
    } finally {
      if (myGen === navSwitchGen) {
        optimisticSwitching = null;
        if (!skipFinalRender) {
          render();
          restoreScrollPosition();
        }
      }
    }
  }
  if (busy) return false;
  busy = true;
  const startNavGen = navSwitchGen;
  saveScrollPosition();
  if (optimisticTarget && (!snapshot || isMobilePlatform(snapshot.platform))) {
    optimisticSwitching = optimisticTarget;
    if (snapshot) {
      snapshot = { ...snapshot, activeAccount: null };
    }
    render();
    restoreScrollPosition();
  }
  try {
    const nextSnap = await invoke<ManagerSnapshot>(cmd, args);
    if (
      (cmd === "reload_account" || cmd === "set_account_lightweight_chat") &&
      navSwitchGen !== startNavGen
    ) {
      return true;
    }
    snapshot = nextSnap;
    syncViewModeFromSnapshot(snapshot);
    return true;
  } catch (err) {
    if (
      (cmd === "add_account" && modal.kind === "add") ||
      (cmd === "rename_account" && modal.kind === "rename") ||
      (cmd === "clear_account_data" && modal.kind === "rename") ||
      (cmd === "import_account_cookies" && modal.kind === "rename") ||
      ((cmd === "upsert_external_agent" || cmd === "delete_external_agent") &&
        (modal.kind === "external-agents" || modal.kind === "brain")) ||
      ((cmd === "save_proxy_pool" || cmd === "delete_proxy_pool") && modal.kind === "proxy-pool") ||
      (cmd === "update_app_settings" && modal.kind === "settings")
    ) {
      modal.error = String(err);
    } else if (snapshot) {
      snapshot = { ...snapshot, notice: String(err) };
    }
    return false;
  } finally {
    optimisticSwitching = null;
    busy = false;
    render();
    restoreScrollPosition();
  }
}

function currentProvider(state: ManagerSnapshot): ProviderInfo {
  return (
    state.providers.find((p) => p.id === state.selectedProviderId) ??
    state.providers[0]
  );
}

function renderUpdateModal(inSettings = false): string {
  const res = updateState.result;
  const curVer = res?.currentVersion || appVersion;
  const hasUpdate = Boolean(res?.hasUpdate);
  const status = updateState.checking ? t("检查中...")
    : updateState.error ? t("更新失败")
    : res?.hasUpdate ? t("发现新版本 v{0}", res.latestVersion) + (res.size ? " · " + formatBytes(res.size) : "")
    : res?.releaseNotes === "当前仓库尚未发布任何 GitHub Release 版本。" ? t("暂无发布版本")
    : res ? t("已是最新版本") : t("尚未检查更新");
  let bodyHtml = "";
  if (hasUpdate && !res?.downloadUrl) {
    bodyHtml += `<div class="modal-desc">${tHtml("当前发布尚未包含本平台自动安装包。")}</div>`;
  }

  const prog = updateState.progress;
  const showProgress =
    prog &&
    prog.stage !== "error" &&
    (updateState.installing || updateState.prefetching ||
      updateState.outcomeStatus === "restarting" ||
      prog.stage === "ready");
  if (showProgress) {
    lastRenderedUpdateStage = prog.stage;
    const isIndeterminate = prog.percent === null;
    const widthStyle = isIndeterminate ? "" : `style="width:${Math.max(0, Math.min(100, prog.percent!))}%"`;
    bodyHtml += `
      <div class="update-progress-wrap">
        <div class="update-progress-meta">
          <span id="update-progress-text">${escapeHtml(tBackend(prog.message))}</span>
          <span id="update-progress-pct" class="update-progress-pct">${escapeHtml(formatProgressSummary(prog))}</span>
        </div>
        <div class="update-progress-track">
          <div id="update-progress-bar" class="update-progress-fill ${isIndeterminate ? "indeterminate" : ""}" ${widthStyle}></div>
        </div>
      </div>
    `;
  }

  if (updateState.outcomeMessage) {
    bodyHtml += `<div class="update-outcome-box">${escapeHtml(tBackend(updateState.outcomeMessage))}</div>`;
  }
  if (updateState.error) {
    bodyHtml += `<div class="update-error-box">${escapeHtml(tBackend(updateState.error))}</div>`;
  }

  const canInstall = hasUpdate && Boolean(res?.downloadUrl);
  const disablePrimary =
    updateState.prefetching ||
    updateState.checking ||
    updateState.installing ||
    updateState.outcomeStatus === "restarting";
  const needsDownload = supportsUpdateCache() && updateState.outcomeStatus !== "cached";
  const action = needsDownload ? "update-download-btn" : "update-install-btn";
  function actionLabel() {
    if (updateState.prefetching) return t("后台下载中...");
    if (updateState.installing || updateState.outcomeStatus === "restarting") return t("更新中...");
    if (needsDownload) return t("下载更新包");
    if (updateState.outcomeStatus === "cached") return t("立即安装");
    if (updateState.outcomeStatus === "needs_permission") return t("已授权，继续安装");
    return snapshot?.platform === "ios" ? t("前往下载 IPA") : t("立即下载并更新");
  }
  const disabled = disablePrimary ? "disabled" : "";
  const primaryBtn = canInstall
    ? `<button id="${action}" class="btn primary" type="button" ${disabled}>${actionLabel()}</button>`
    : "";
  const checkBtn = `<button id="update-recheck-btn" class="btn primary" type="button" ${disabled}>${ICON_REFRESH}${updateState.checking ? tHtml("检查中...") : tHtml("检查更新")}</button>`;
  const showingChangelog = modal.kind === "update" && modal.changelog;
  const notesVersion = showingChangelog ? curVer : res?.latestVersion || curVer;
  const notes = (res?.latestVersion === notesVersion && tBackend(res.releaseNotes.trim())) || readUpdateSetting(notesKey + notesVersion);
  const preference = (key: string, label: string, supported = true) => `
    <label class="about-option">
      <span>${tHtml(label)}</span>
      <input class="setting-checkbox" type="checkbox" role="switch" data-update-pref="${key}"
        ${supported && readUpdateSetting(key) !== "false" ? "checked" : ""} ${supported ? "" : "disabled"}>
    </label>`;
  const link = (path: string, icon: string, label: string) =>
    `<a href="${projectUrl}${path}">${icon}${tHtml(label)}${uiIcons.ICON_EXTERNAL}</a>`;
  const html = `
    <div class="about-page">
      <h3 class="settings-group-title">${tHtml("软件更新")}</h3>
      <div class="about-card about-version">
        <div class="about-product">
          ${renderAppLogo("about-logo")}
          <div class="about-identity">
            <div><strong>${tHtml("群灵 Krew")}</strong> <span>v${escapeHtml(curVer)}</span></div>
            <div role="status">${escapeHtml(status)}</div>
          </div>
          <div class="about-actions">${primaryBtn}${!canInstall || updateState.error ? checkBtn : ""}</div>
        </div>
        ${bodyHtml}
        <div class="about-meta">
          <details class="about-notes" ${showingChangelog || hasUpdate ? "open" : ""}>
            <summary>${tHtml("更新说明")}</summary>
            <div class="about-text">${notes ? escapeHtml(notes) : `<a href="${projectUrl}/releases/tag/v${encodeURIComponent(notesVersion)}">v${escapeHtml(notesVersion)} · ${tHtml("查看发布说明")} ↗</a>`}</div>
          </details>
          <details class="about-build">
            <summary>${tHtml("构建信息")}</summary>
            <div class="about-text">${escapeHtml([snapshot?.platform, import.meta.env.DEV ? t("开发版") : t("正式版"), "v" + curVer].join(" · "))}</div>
          </details>
        </div>
      </div>
      <div class="about-card about-options">
        ${preference(downloadKey, "发现新版本时尝试自动下载更新", supportsUpdateCache())}
        ${preference(changelogKey, "更新版本后的首次启动时显示更新日志")}
      </div>
      <h3 class="settings-group-title">${tHtml("关于群灵")}</h3>
      <div class="about-card about-info">
        <div class="about-links">
          ${link("", uiIcons.ICON_GLOBE, "项目主页")}
          ${link("/releases", ICON_UPDATE, "手动下载")}
          ${link("/issues", uiIcons.ICON_FEEDBACK, "问题反馈")}
          <details class="about-license">
            <summary>${uiIcons.ICON_TEMPLATE}${tHtml("许可协议")}</summary>
            <div class="about-text" tabindex="0">${escapeHtml(licenseText)}</div>
          </details>
        </div>
        <footer>${tHtml("非官方分支，基于")} <a href="${upstreamUrl}">ldjx7 / Multi-Agent Account Manager ↗</a><br>
          ${tHtml("原作者")} ldjx7 · ${tHtml("分支维护者")} Acefake · Apache-2.0
        </footer>
      </div>
    </div>`;
  if (inSettings) return html;
  return `<div class="${modalOverlayClass()}" role="dialog" aria-modal="true">
    <div class="modal-card about-dialog">
      <div class="modal-title">${tHtml("关于与更新")}</div>
      ${html}
      <div class="modal-footer"><button id="modal-cancel-btn" class="btn" type="button" ${updateState.installing ? "disabled" : ""}>${btnLabel(uiIcons.ICON_CLOSE, "关闭")}</button></div>
    </div>
  </div>`;
}

function supportsAccountProxy(platform: ManagerSnapshot["platform"]): boolean {
  return (
    platform === "macos" ||
    platform === "windows" ||
    platform === "ios" ||
    platform === "android"
  );
}

function renderModal(state: ManagerSnapshot, provider: ProviderInfo): string {
  const platform = state.platform;
  if (modal.kind === "none") {
    if (!isMobilePlatform(platform)) {
      const extCtx = buildDesktopExtensionContext(state);
      for (const ext of getDesktopExtensions()) {
        const html = ext.renderModal?.(extCtx);
        if (html) return html;
      }
    }
    return "";
  }
  if (modal.kind === "update") {
    return renderUpdateModal();
  }
  if (modal.kind === "sync") {
    const busyAny = Boolean(
      modal.lanShareBusy ||
        modal.lanPullBusy ||
        modal.lanScanBusy ||
        modal.webdavTestBusy ||
        modal.webdavPushBusy ||
        modal.webdavPullBusy ||
        modal.webdavAutoSaving ||
        modal.selfHostedAuthBusy ||
        modal.selfHostedPullEventsBusy ||
        modal.selfHostedDevicesBusy ||
        modal.selfHostedLogoutBusy ||
        Boolean(modal.selfHostedRevokingId) ||
        modal.cloudConfigQrBusy ||
        modal.cloudConfigImportBusy ||
        modal.fileExportBusy ||
        modal.fileImportBusy
    );
    const shareInfo = modal.lanShareInfo;
    const isRelayActive = shareInfo?.mode === "relay";
    const exportRes = modal.fileExportResult;
    const summary = modal.importSummary;
    const selectedKeySet = new Set(modal.selectedAccountKeys.map((k) => k.toLowerCase()));
    const totalSyncAccounts = state.accounts.length;
    const selectedSyncAccounts = state.accounts.filter((a) =>
      selectedKeySet.has(`${a.providerId}:${a.uuid}`.toLowerCase())
    ).length;
    const syncAccountPickerHtml =
      totalSyncAccounts > 0
        ? `
          <div class="sync-account-picker">
            <div class="sync-account-picker-head">
              <span id="sync-account-picker-count">${tHtml("同步 / 导出账号：{0}", selectedSyncAccounts === totalSyncAccounts ? t("全部 {0} 个", totalSyncAccounts) : t("已选 {0} / {1} 个", selectedSyncAccounts, totalSyncAccounts))}</span>
              <button id="sync-account-picker-toggle" class="mini-btn" type="button" ${busyAny ? "disabled" : ""}>${modal.accountPickerExpanded ? t("收起") : t("选择账号")}</button>
            </div>
            ${
              modal.accountPickerExpanded
                ? `
              <div class="sync-account-picker-actions">
                <button id="sync-account-select-all" class="mini-btn" type="button" ${busyAny ? "disabled" : ""}>${btnLabel(uiIcons.ICON_CHECK_ALL, "全选")}</button>
                <button id="sync-account-select-none" class="mini-btn" type="button" ${busyAny ? "disabled" : ""}>${btnLabel(uiIcons.ICON_CLEAR, "清空")}</button>
              </div>
              <div class="sync-account-picker-list">
                ${state.accounts
                  .map((acc) => {
                    const key = `${acc.providerId}:${acc.uuid}`;
                    const checked = selectedKeySet.has(key.toLowerCase());
                    const provInfo = state.providers.find((p) => p.id === acc.providerId);
                    const providerLabel = provInfo
                      ? localizeProviderShortName(provInfo)
                      : acc.providerId === "muse"
                        ? "Muse"
                        : acc.providerId === "hark"
                          ? "Hark"
                          : acc.providerId === "cue"
                            ? "Cue"
                            : acc.providerId === "xiaodou"
                              ? t("小豆")
                              : acc.providerId === "dot"
                                ? "Dot"
                                : acc.providerId;
                    const isCustom = isCustomProviderId(acc.providerId);
                    const authLabel = isCustom
                      ? t("免校验")
                      : acc.authState === "authenticated"
                        ? t("已登录")
                        : t("未登录");
                    return `
                      <label class="sync-account-pick-item">
                        <input class="sync-account-pick-cb" type="checkbox" data-account-key="${escapeHtml(key)}" ${checked ? "checked" : ""} ${busyAny ? "disabled" : ""} />
                        <span class="sync-account-pick-tag">${escapeHtml(providerLabel)}</span>
                        <span class="sync-account-pick-name">${escapeHtml(localizeAccountAlias(acc.alias))}</span>
                        <span class="sync-account-pick-auth ${isCustom || acc.authState === "authenticated" ? "ok" : ""}">${authLabel}</span>
                      </label>
                    `;
                  })
                  .join("")}
              </div>
            `
                : ""
            }
          </div>
        `
        : "";
    const tabBody =
      modal.tab === "lan"
        ? `
          <div class="sync-section">
            <div class="sync-section-title">${tHtml("发送：临时加密共享")}</div>
            <label class="sync-relay-toggle">
              <input id="sync-relay-toggle" type="checkbox" ${modal.relayEnabled ? "checked" : ""} ${busyAny ? "disabled" : ""} />
              <span>${tHtml("跨网或使用代理时，可启用官网 / Cloudflare 加密中转")}</span>
            </label>
            ${
              modal.relayEnabled
                ? `
              <div class="sync-privacy-note">${tHtml("不收集任何用户数据：每次同步均在本地随机生成一次性 256-bit 密钥进行 AES-256-GCM 端到端加密，密钥仅包含在二维码/同步串中，绝不上传服务端；服务端仅临时暂存纯密文，无法解密，3 分钟或拉取完成后立即销毁。")}</div>
              <div class="sync-inline-row">
                <input id="sync-relay-url" class="modal-input" maxlength="260" placeholder="${tHtml("官网或自建 Cloudflare Worker 地址（https://...）")}" value="${escapeHtml(modal.relayUrlDraft)}" autocomplete="off" spellcheck="false" ${busyAny ? "disabled" : ""} />
                <button id="sync-lan-start-btn" class="btn primary" type="button" ${busyAny ? "disabled" : ""}>${modal.lanShareBusy ? t("上传密文中...") : isRelayActive ? t("重新生成") : t("生成随机加密中转码")}</button>
              </div>
            `
                : `
              <div class="modal-hint">${tHtml("默认仅限局域网。分享满 3 分钟或被获取 3 次后自动关闭。")}</div>
              <div class="sync-inline-row">
                <input id="sync-lan-share-pass" class="modal-input" maxlength="64" placeholder="${tHtml("同步口令（留空生成 6 位数字）")}" value="${escapeHtml(modal.lanSharePassDraft)}" autocomplete="off" spellcheck="false" ${busyAny ? "disabled" : ""} />
                <button id="sync-lan-start-btn" class="btn primary" type="button" ${busyAny ? "disabled" : ""}>${modal.lanShareBusy ? t("开启中...") : shareInfo && !isRelayActive ? t("重新开启") : t("开启共享")}</button>
              </div>
            `
            }
            ${
              shareInfo
                ? `
              <div class="sync-qr-wrap">
                <div class="sync-qr-box">${shareInfo.qrSvg}</div>
                <div class="sync-meta-grid">
                  <span class="sync-meta-label">${isRelayActive ? t("中转通道") : t("局域网地址")}</span>
                  <span class="sync-meta-val">${escapeHtml(shareInfo.address)}</span>
                  <span class="sync-meta-label">${isRelayActive ? t("端到端加密") : t("同步口令")}</span>
                  <span class="sync-meta-val">${escapeHtml(shareInfo.passphrase)}</span>
                  <span class="sync-meta-label">${tHtml("打包内容")}</span>
                  <span>${tHtml("{0} 个账号（含 {1} 个登录态）", shareInfo.accountCount, shareInfo.cookieAccountCount)}</span>
                  <span class="sync-meta-label">${isRelayActive ? t("销毁策略") : t("有效期")}</span>
                  <span>${tHtml("约 3 分钟 / 最多 {0} 次拉取{1}", shareInfo.maxDownloads, isRelayActive ? t("后自动销毁") : "")}</span>
                </div>
                <div class="sync-ops-row">
                  <button id="sync-lan-copy-uri-btn" class="mini-btn" type="button">${btnLabel(uiIcons.ICON_COPY, "复制同步串")}</button>
                  <button id="sync-lan-stop-btn" class="mini-btn danger-btn" type="button">${isRelayActive ? t("立即销毁并停止") : t("停止共享")}</button>
                </div>
              </div>
            `
                : ""
            }
          </div>
          <div class="sync-section">
            <div class="sync-section-title">${tHtml("接收并合并")}</div>
            ${
              isMobilePlatform(state.platform)
                ? `<button id="sync-lan-scan-btn" class="btn primary sync-scan-btn" type="button" ${busyAny ? "disabled" : ""}>${ICON_QR_SCAN}<span>${modal.lanScanBusy ? t("正在识别并同步...") : t("扫码直接同步")}</span></button>`
                : ""
            }
            <input id="sync-lan-pull-addr" class="modal-input" maxlength="512" placeholder="${tHtml("局域网地址、同步串或中转码")}" value="${escapeHtml(modal.lanPullAddrDraft)}" autocomplete="off" spellcheck="false" ${busyAny ? "disabled" : ""} />
            <div class="sync-inline-row">
              <input id="sync-lan-pull-pass" class="modal-input" maxlength="128" placeholder="${tHtml("同步口令或扫码填入的密钥片段")}" value="${escapeHtml(modal.lanPullPassDraft)}" autocomplete="off" spellcheck="false" ${busyAny ? "disabled" : ""} />
              <button id="sync-lan-pull-btn" class="btn primary" type="button" ${busyAny ? "disabled" : ""}>${busyBtnLabel(modal.lanPullBusy, "拉取中...", uiIcons.ICON_UPDATE, "拉取并合并")}</button>
            </div>
          </div>
        `
        : modal.tab === "webdav"
          ? (() => {
              const syncModal = modal;
              const qrDetailsHtml = (summaryText: string, showGen: boolean) => `
          <details class="sync-section sync-collapse-box" ${syncModal.cloudConfigQr ? "open" : ""}>
            <summary class="sync-collapse-summary">${summaryText}</summary>
            <div class="sync-collapse-body">
              <div class="modal-hint">${tHtml("配置码包含当前服务地址、账号凭据与端到端加密口令，仅限本人设备间绑定。")}</div>
              <div class="sync-ops-row">
                ${showGen ? `<button id="sync-cloud-cfg-gen-btn" class="btn" type="button" ${busyAny ? "disabled" : ""}>${busyBtnLabel(syncModal.cloudConfigQrBusy, "生成中...", uiIcons.ICON_QR_SCAN, "生成配置二维码")}</button>` : ""}
                ${
                  isMobilePlatform(state.platform)
                    ? `<button id="sync-cloud-cfg-scan-btn" class="btn primary" type="button" ${busyAny ? "disabled" : ""}>${busyBtnLabel(syncModal.cloudConfigImportBusy, "识别中...", uiIcons.ICON_QR_SCAN, "扫码导入云配置")}</button>`
                    : ""
                }
              </div>
              ${
                syncModal.cloudConfigQr
                  ? `
                <div class="sync-qr-wrap">
                  <div class="sync-qr-box">${syncModal.cloudConfigQr.qrSvg}</div>
                  <div class="sync-ops-row">
                    <button id="sync-cloud-cfg-copy-btn" class="mini-btn" type="button">${btnLabel(uiIcons.ICON_COPY, "复制配置串")}</button>
                  </div>
                </div>
              `
                  : ""
              }
              <div class="sync-inline-row">
                <input id="sync-cloud-cfg-input" class="modal-input" maxlength="8192" placeholder="${tHtml("粘贴另一台设备生成的 maam-cloud-cfg://... 配置串")}" value="${escapeHtml(syncModal.cloudConfigImportDraft)}" autocomplete="off" spellcheck="false" ${busyAny ? "disabled" : ""} />
                <button id="sync-cloud-cfg-import-btn" class="btn primary" type="button" ${busyAny ? "disabled" : ""}>${syncModal.cloudConfigImportBusy ? t("导入中...") : t("导入并拉取同步")}</button>
              </div>
            </div>
          </details>
        `;
              const providerTabsHtml = `
            <div class="cloud-provider-tabs">
              <button class="cloud-provider-tab ${modal.cloudProvider === "self_hosted" ? "active" : ""}" data-cloud-provider="self_hosted" type="button" ${busyAny ? "disabled" : ""}>${tHtml("自建同步服务")}</button>
              <button class="cloud-provider-tab ${modal.cloudProvider === "webdav" ? "active" : ""}" data-cloud-provider="webdav" type="button" ${busyAny ? "disabled" : ""}>WebDAV</button>
            </div>
        `;
              if (modal.cloudProvider === "self_hosted") {
                const shLoggedIn =
                  state.settings.webdav?.provider === "self_hosted" &&
                  Boolean(state.settings.webdav?.authToken);
                const shStatus = state.selfHostedSyncStatus;
                const badgeClass = shStatus?.connected
                  ? "online"
                  : shStatus?.connecting
                    ? "connecting"
                    : "offline";
                const badgeLabel = shStatus?.connected
                  ? t("已实时连接")
                  : shStatus?.connecting
                    ? t("连接中...")
                    : t("未实时连接");
                const seqVal =
                  shStatus?.latestSeq ?? state.settings.webdav?.syncEventsCursor ?? 0;
                const revokingId = modal.selfHostedRevokingId;
                const devicesHtml =
                  modal.selfHostedDevicesOpen && modal.selfHostedDevices
                    ? `<div class="self-hosted-device-list">
                        ${
                          modal.selfHostedDevices.length === 0
                            ? `<div class="modal-hint">${tHtml("暂无其他设备记录")}</div>`
                            : modal.selfHostedDevices
                                .map(
                                  (dev) => `
                              <div class="self-hosted-device-row">
                                <div class="self-hosted-device-meta">
                                  <div class="self-hosted-device-name">${escapeHtml(dev.deviceName)} ${dev.current ? `<span class="self-hosted-badge online">${tHtml("本机")}</span>` : ""}</div>
                                  <div class="self-hosted-device-sub">${escapeHtml(dev.platform)} · ${escapeHtml(formatLocalDateTime(dev.lastSeenMs))}</div>
                                </div>
                                <button class="mini-btn danger" data-revoke-device="${escapeHtml(dev.deviceId)}" type="button" ${busyAny ? "disabled" : ""}>${revokingId === dev.deviceId ? t("处理中...") : t("踢出")}</button>
                              </div>
                            `
                                )
                                .join("")
                        }
                      </div>`
                    : "";
                if (shLoggedIn) {
                  return `
          <div class="sync-section">
            ${providerTabsHtml}
            <div class="self-hosted-status-card">
              <div class="self-hosted-status-head">
                <div>
                  <div class="self-hosted-account-label">${tHtml("已登录：{0}", escapeHtml(state.settings.webdav?.username || "-"))}</div>
                  <div class="self-hosted-server-url">${escapeHtml(state.settings.webdav?.url || "")}</div>
                </div>
                <span class="self-hosted-badge ${badgeClass}">${escapeHtml(badgeLabel)} · seq #${seqVal}</span>
              </div>
              ${
                shStatus?.lastError
                  ? `<div class="modal-hint">${escapeHtml(tBackend(shStatus.lastError))}</div>`
                  : ""
              }
              ${
                state.settings.webdav?.lastSyncStatus
                  ? `<div class="modal-hint">${tHtml("最近同步：{0}{1}", escapeHtml(tBackend(state.settings.webdav.lastSyncStatus)), state.settings.webdav.lastSyncAtMs ? ` (${escapeHtml(formatLocalDateTime(state.settings.webdav.lastSyncAtMs))})` : "")}</div>`
                  : ""
              }
              <div class="sync-ops-row">
                <button id="sync-sh-pull-events-btn" class="btn primary" type="button" ${busyAny ? "disabled" : ""}>${busyBtnLabel(modal.selfHostedPullEventsBusy, "同步中...", uiIcons.ICON_SYNC, "立即同步")}</button>
                <button id="sync-webdav-push-btn" class="btn" type="button" ${busyAny ? "disabled" : ""}>${busyBtnLabel(modal.webdavPushBusy, "上传中...", uiIcons.ICON_EXPORT, "上传快照")}</button>
                <button id="sync-sh-devices-btn" class="btn" type="button" ${busyAny ? "disabled" : ""}>${modal.selfHostedDevicesBusy ? t("加载中...") : t("已登录设备")}</button>
                <button id="sync-sh-logout-btn" class="btn danger" type="button" ${busyAny ? "disabled" : ""}>${busyBtnLabel(modal.selfHostedLogoutBusy, "退出中...", uiIcons.ICON_LOGOUT, "退出账号")}</button>
              </div>
              ${devicesHtml}
            </div>
            ${modal.webdavHint ? `<div class="modal-hint">${escapeHtml(tBackend(modal.webdavHint))}</div>` : ""}
          </div>
          <div class="sync-section">
            <div class="sync-section-title">${tHtml("实时同步与端到端加密设置")}</div>
            <label class="sync-relay-toggle">
              <input id="sync-sh-realtime" type="checkbox" ${modal.selfHostedRealtimeEnabled ? "checked" : ""} ${busyAny ? "disabled" : ""} />
              <span>${tHtml("实时同步消息、笔记、账号和附件")}</span>
            </label>
            <div class="sync-inline-row">
              <input id="sync-webdav-sync-pass" class="modal-input" type="password" maxlength="128" placeholder="${tHtml("端到端加密口令（至少 4 位，本机加密不传服务端）")}" value="${escapeHtml(modal.webdavSyncPassDraft)}" autocomplete="off" ${busyAny ? "disabled" : ""} />
              <button id="sync-webdav-auto-save-btn" class="btn primary" type="button" ${busyAny ? "disabled" : ""}>${busyBtnLabel(modal.webdavAutoSaving, "保存中...", uiIcons.ICON_SAVE, "保存设置")}</button>
            </div>
          </div>
          ${qrDetailsHtml(tHtml("绑定其他设备"), true)}
        `;
                }
                return `
          <div class="sync-section">
            ${providerTabsHtml}
            <div class="modal-hint">${tHtml("连接你自己部署的同步服务端（Docker 或 Cloudflare），基于 WebSocket 实时同步会话、笔记、账号与加密附件，服务端只存密文。")}</div>
            <input id="sync-webdav-url" class="modal-input" maxlength="512" placeholder="${tHtml("自建服务端地址（如 https://hub.example.com 或 http://127.0.0.1:8787）")}" value="${escapeHtml(modal.webdavUrlDraft)}" autocomplete="off" spellcheck="false" ${busyAny ? "disabled" : ""} />
            <div class="self-hosted-auth-card">
              <div class="self-hosted-mode-tabs">
                <button class="cloud-provider-tab ${modal.selfHostedAuthMode === "login" ? "active" : ""}" data-sh-auth-mode="login" type="button" ${busyAny ? "disabled" : ""}>${tHtml("登录已有账号")}</button>
                <button class="cloud-provider-tab ${modal.selfHostedAuthMode === "register" ? "active" : ""}" data-sh-auth-mode="register" type="button" ${busyAny ? "disabled" : ""}>${tHtml("注册新账号")}</button>
              </div>
              <div class="sync-inline-row">
                <input id="sync-webdav-user" class="modal-input" maxlength="64" placeholder="${tHtml("同步用户名（3~64 位）")}" value="${escapeHtml(modal.webdavUserDraft)}" autocomplete="off" spellcheck="false" ${busyAny ? "disabled" : ""} />
                <input id="sync-sh-pass" class="modal-input" type="password" maxlength="256" placeholder="${tHtml("账号登录密码（至少 6 位）")}" value="${escapeHtml(modal.selfHostedPassDraft)}" autocomplete="off" ${busyAny ? "disabled" : ""} />
              </div>
              ${
                modal.selfHostedAuthMode === "register"
                  ? `<input id="sync-sh-invite" class="modal-input" maxlength="128" placeholder="${tHtml("注册邀请码（若服务端未设置 INVITE_CODE 可留空）")}" value="${escapeHtml(modal.selfHostedInviteDraft)}" autocomplete="off" spellcheck="false" ${busyAny ? "disabled" : ""} />`
                  : ""
              }
              <input id="sync-sh-e2ee-pass" class="modal-input" type="password" maxlength="128" placeholder="${tHtml("端到端加密口令（至少 4 位，本机加密不传服务端）")}" value="${escapeHtml(modal.webdavSyncPassDraft)}" autocomplete="off" ${busyAny ? "disabled" : ""} />
              <div class="sync-ops-row">
                <button id="sync-sh-submit-btn" class="btn primary" type="button" ${busyAny ? "disabled" : ""}>${modal.selfHostedAuthBusy ? t("连接中...") : modal.selfHostedAuthMode === "register" ? t("注册并连接同步") : t("登录并连接同步")}</button>
              </div>
            </div>
            ${modal.webdavHint ? `<div class="modal-hint">${escapeHtml(tBackend(modal.webdavHint))}</div>` : ""}
          </div>
          ${qrDetailsHtml(tHtml("扫码或粘贴配置串来绑定设备"), false)}
        `;
              }
              return `
          <div class="sync-section">
            <div class="sync-section-title">${tHtml("WebDAV 私有云配置")}</div>
            <div class="modal-hint">${tHtml("支持坚果云、Nextcloud、AList / OpenList、NAS 等标准 WebDAV，所有数据均在本机 AES-256-GCM 端到端加密后上传。")}</div>
            ${providerTabsHtml}
            <input id="sync-webdav-url" class="modal-input" maxlength="512" placeholder="${tHtml("WebDAV 地址（如 https://dav.jianguoyun.com/dav/diehao/）")}" value="${escapeHtml(modal.webdavUrlDraft)}" autocomplete="off" spellcheck="false" ${busyAny ? "disabled" : ""} />
            <div class="sync-inline-row">
              <input id="sync-webdav-user" class="modal-input" maxlength="128" placeholder="${tHtml("用户名 / 邮箱")}" value="${escapeHtml(modal.webdavUserDraft)}" autocomplete="off" spellcheck="false" ${busyAny ? "disabled" : ""} />
              <input id="sync-webdav-pass" class="modal-input" type="password" maxlength="256" placeholder="${tHtml("应用密码")}" value="${escapeHtml(modal.webdavPassDraft)}" autocomplete="off" ${busyAny ? "disabled" : ""} />
            </div>
            <div class="sync-inline-row">
              <input id="sync-webdav-filename" class="modal-input" maxlength="128" placeholder="${tHtml("同步文件名（默认 maam-sync.maam）")}" value="${escapeHtml(modal.webdavFilenameDraft)}" autocomplete="off" spellcheck="false" ${busyAny ? "disabled" : ""} />
              <button id="sync-webdav-test-btn" class="btn" type="button" ${busyAny ? "disabled" : ""}>${busyBtnLabel(modal.webdavTestBusy, "测试中...", uiIcons.ICON_BOLT, "测试连接")}</button>
            </div>
            ${modal.webdavHint ? `<div class="modal-hint">${escapeHtml(tBackend(modal.webdavHint))}</div>` : ""}
          </div>
          <div class="sync-section">
            <div class="sync-section-title">${tHtml("端到端加密上传与合并")}</div>
            <input id="sync-webdav-sync-pass" class="modal-input" type="password" maxlength="128" placeholder="${tHtml("设置/输入端到端加密口令（至少 4 位，两端需一致）")}" value="${escapeHtml(modal.webdavSyncPassDraft)}" autocomplete="off" ${busyAny ? "disabled" : ""} />
            <div class="sync-ops-row">
              <button id="sync-webdav-push-btn" class="btn primary" type="button" ${busyAny ? "disabled" : ""}>${busyBtnLabel(modal.webdavPushBusy, "加密上传中...", uiIcons.ICON_EXPORT, "加密上传到云端")}</button>
              <button id="sync-webdav-pull-btn" class="btn" type="button" ${busyAny ? "disabled" : ""}>${busyBtnLabel(modal.webdavPullBusy, "拉取解密中...", uiIcons.ICON_UPDATE, "从云端拉取并合并")}</button>
            </div>
          </div>
          <div class="sync-section webdav-auto-box">
            <div class="sync-section-title">${tHtml("WebDAV 定时自动同步")}</div>
            <label class="sync-relay-toggle">
              <input id="sync-webdav-auto-enabled" type="checkbox" ${modal.webdavAutoEnabled ? "checked" : ""} ${busyAny ? "disabled" : ""} />
              <span>${tHtml("开启后台定时自动推送变更")}</span>
            </label>
            <label class="sync-relay-toggle">
              <input id="sync-webdav-auto-pull" type="checkbox" ${modal.webdavAutoPullStartup ? "checked" : ""} ${busyAny ? "disabled" : ""} />
              <span>${tHtml("应用启动时自动从云端拉取并合并")}</span>
            </label>
            <label class="sync-relay-toggle">
              <input id="sync-cloud-auto-push-auth" type="checkbox" ${modal.cloudAutoPushOnAuth ? "checked" : ""} ${busyAny ? "disabled" : ""} />
              <span>${tHtml("账号登录 / 导入 Cookie 后即时自动推送最新登录态")}</span>
            </label>
            <label class="sync-relay-toggle">
              <input id="sync-cloud-auto-pull-resume" type="checkbox" ${modal.cloudAutoPullOnResume ? "checked" : ""} ${busyAny ? "disabled" : ""} />
              <span>${tHtml("切回前台或切到失效账号时自动拉取云端最新登录态恢复")}</span>
            </label>
            <label class="sync-relay-toggle">
              <input id="sync-webdav-auto-proxy" type="checkbox" ${modal.webdavAutoIncludeProxy ? "checked" : ""} ${busyAny ? "disabled" : ""} />
              <span>${tHtml("自动同步中包含代理与代理池配置")}</span>
            </label>
            <div class="sync-inline-row">
              <label class="modal-desc" for="sync-webdav-auto-interval">${tHtml("定时同步间隔（分钟）")}</label>
              <select id="sync-webdav-auto-interval" class="modal-input webdav-interval-select" ${busyAny ? "disabled" : ""}>
                ${(() => {
                  const intervalMins = modal.webdavAutoIntervalMins;
                  return [5, 15, 30, 60]
                    .map(
                      (m) =>
                        `<option value="${m}" ${intervalMins === m ? "selected" : ""}>${tHtml("每 {0} 分钟", m)}</option>`
                    )
                    .join("");
                })()}
              </select>
              <button id="sync-webdav-auto-save-btn" class="btn primary" type="button" ${busyAny ? "disabled" : ""}>${busyBtnLabel(modal.webdavAutoSaving, "保存中...", uiIcons.ICON_SAVE, "保存自动同步设置")}</button>
            </div>
            ${
              state.settings.webdav?.lastSyncStatus
                ? `<div class="modal-hint">${tHtml("最近同步：{0}{1}", escapeHtml(tBackend(state.settings.webdav.lastSyncStatus)), state.settings.webdav.lastSyncAtMs ? ` (${escapeHtml(formatLocalDateTime(state.settings.webdav.lastSyncAtMs))})` : "")}</div>`
                : ""
            }
          </div>
          ${qrDetailsHtml(tHtml("绑定其他设备"), true)}
        `;
            })()
          : `
          <div class="sync-section">
            <div class="sync-section-title">${tHtml("导出加密备份（.maam）")}</div>
            <div class="modal-hint">${tHtml("AES-256-GCM 端到端加密包含所有账号、时区、历史会话与 Cookie 登录态（代理配置按上方开关决定）。")}</div>
            <div class="sync-inline-row">
              <input id="sync-file-export-pass" class="modal-input" type="password" maxlength="128" placeholder="${tHtml("设置加密口令（至少 4 位）")}" value="${escapeHtml(modal.fileExportPassDraft)}" autocomplete="off" ${busyAny ? "disabled" : ""} />
              <button id="sync-file-export-btn" class="btn primary" type="button" ${busyAny ? "disabled" : ""}>${busyBtnLabel(modal.fileExportBusy, "导出中...", uiIcons.ICON_EXPORT, "导出备份")}</button>
            </div>
            ${
              exportRes
                ? `
              <div class="modal-hint">${tHtml("已加密 {0} 个账号（{1} 个含 Cookie）。{2}", exportRes.accountCount, exportRes.cookieAccountCount, exportRes.savedPath ? `<br/>${tHtml("已保存：")}<code>${escapeHtml(exportRes.savedPath)}</code>` : "")}</div>
              <div class="sync-ops-row">
                ${exportRes.downloadId != null ? `<button id="sync-file-reveal-btn" class="mini-btn" type="button">${btnLabel(uiIcons.ICON_OPEN, "打开文件位置")}</button>` : ""}
                ${!exportRes.savedPath ? `<button id="sync-file-download-btn" class="mini-btn" type="button">${btnLabel(uiIcons.ICON_SAVE, "保存 .maam 文件")}</button>` : ""}
                <button id="sync-file-copy-btn" class="mini-btn" type="button">${btnLabel(uiIcons.ICON_COPY, "复制密文")}</button>
              </div>
            `
                : ""
            }
          </div>
          <div class="sync-section">
            <div class="sync-section-title">${tHtml("导入并解密备份")}</div>
            <input id="sync-file-picker" class="sync-file-input" type="file" accept=".maam,.json,application/json,text/plain" ${busyAny ? "disabled" : ""} />
            ${modal.fileImportFileName ? `<div class="modal-hint">${tHtml("已读取文件：{0}", escapeHtml(modal.fileImportFileName))}</div>` : ""}
            <textarea id="sync-file-import-json" class="modal-textarea compact-cookie-textarea" rows="3" placeholder="${tHtml("或直接在此粘贴 .maam 加密备份全文")}" spellcheck="false" ${busyAny ? "disabled" : ""}>${escapeHtml(modal.fileImportJsonDraft)}</textarea>
            <div class="sync-inline-row">
              <input id="sync-file-import-pass" class="modal-input" type="password" maxlength="128" placeholder="${tHtml("输入备份时的解密口令")}" value="${escapeHtml(modal.fileImportPassDraft)}" autocomplete="off" ${busyAny ? "disabled" : ""} />
              <button id="sync-file-import-btn" class="btn primary" type="button" ${busyAny ? "disabled" : ""}>${busyBtnLabel(modal.fileImportBusy, "导入中...", uiIcons.ICON_UPDATE, "解密并导入")}</button>
            </div>
          </div>
        `;
    const syncTab = modal.tab;
    const syncContent = `
          <div class="sync-tabs">
            ${segments("sync-tab-btn", [["lan", "扫码 / 局域网"], ["webdav", "云端自动同步"], ["file", "加密备份文件"]].map(([id, label]) => ({
              id: "sync-tab-" + id, label: t(label), selected: syncTab === id, disabled: busyAny,
            })))}
          </div>
          <label class="sync-relay-toggle">
            <input id="sync-include-proxy-toggle" type="checkbox" ${modal.includeProxy ? "checked" : ""} ${busyAny ? "disabled" : ""} />
            <span>${tHtml("包含账号代理与代理池配置（跨设备建议关闭）")}</span>
          </label>
          ${syncAccountPickerHtml}
          ${tabBody}
          ${
            summary
              ? `<div class="sync-summary-box">${tHtml("同步成功：新增 {0} 个账号，更新 {1} 个账号，写入 {2} 个登录态{3}{4}{5}", summary.addedAccounts, summary.updatedAccounts, summary.importedCookieAccounts, summary.mergedGroups > 0 ? t("，合并 {0} 个历史会话", summary.mergedGroups) : "", (summary.mergedProxyPools ?? 0) > 0 ? t("，合并 {0} 个代理池", summary.mergedProxyPools ?? 0) : "", summary.skippedCookieAccounts > 0 ? t("（{0} 个 Cookie 写入跳过）", summary.skippedCookieAccounts) : "")}</div>`
              : ""
          }
          ${modal.copyHint ? `<div class="modal-hint">${escapeHtml(tBackend(modal.copyHint))}</div>` : ""}
          ${modal.error ? `<div id="modal-error-box" class="update-error-box" role="alert">${escapeHtml(tBackend(modal.error))}</div>` : ""}
    `;
    if (modal.settingsDraft) {
      return renderSettingsPage(modal.settingsDraft, { tab: "sync", html: syncContent, busy: busyAny });
    }
    return `
      <div class="${modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card sync-modal-card">
          <div class="modal-title">${tHtml("多端加密同步")}</div>
          ${syncContent}
          <div class="modal-footer">
            <button id="modal-cancel-btn" class="btn" type="button" ${busyAny ? "disabled" : ""}>${btnLabel(uiIcons.ICON_CLOSE, "关闭")}</button>
          </div>
        </div>
      </div>
    `;
  }
  if (modal.kind === "settings") return renderSettingsPage(modal);

  function renderSettingsPage(modal: Extract<ModalMode, { kind: "settings" }>, embedded?: { tab: "sync" | "pools"; html: string; busy: boolean }): string {
    const saving = isModalCloseBlocked(modal) || Boolean(embedded?.busy);
    const shortcutPresets = [
      { label: t("默认"), val: "CommandOrControl+Shift+M" },
      { label: "Alt+Space", val: "Alt+Space" },
      { label: "Cmd/Ctrl+Alt+A", val: "CommandOrControl+Alt+A" },
      { label: t("禁用"), val: "" },
    ];
    const statusText = state.globalShortcutActive
      ? t("快捷键已生效")
      : state.globalShortcutError
        ? state.globalShortcutError
        : state.settings.globalShortcut
          ? t("未激活")
          : t("已禁用");
    const intervalPresets = [
      { label: t("5 分钟"), val: 5 },
      { label: t("15 分钟"), val: 15 },
      { label: t("30 分钟"), val: 30 },
      { label: t("仅手动"), val: 0 },
    ];
    const maxWarmPresets = [4, 10, 16, 24];
    const idleReclaimPresets = [
      { label: t("不回收"), val: 0 },
      { label: t("15 分钟"), val: 15 },
      { label: t("30 分钟"), val: 30 },
      { label: t("60 分钟"), val: 60 },
    ];
    const mhAccounts = state.accounts.filter(
      (a) => a.providerId === "muse" || a.providerId === "hark"
    );
    const mhLightweightCount = mhAccounts.filter((a) => Boolean(a.lightweightChat)).length;
    const mhWebCount = mhAccounts.length - mhLightweightCount;
    const isMobile = isMobilePlatform(state.platform);
    const supportsProxy = supportsAccountProxy(state.platform);
    const settingsTabs: Array<{ id: SettingsTab; label: string }> = [
      { id: "general", label: t("常规") },
      { id: "appearance", label: t("外观") },
      { id: "automation", label: t("账号与后台") },
      { id: "notifications", label: t("消息提醒") },
      ...(!isMobile ? [{ id: "integrations" as const, label: t("浏览器扩展") }] : []),
      ...(!isMobile && supportsProxy ? [{ id: "pools" as const, label: t("代理池") }] : []),
      ...(supportsProxy || !isMobile ? [{ id: "network" as const, label: t("网络与诊断") }] : []),
    ];
    if (!isMobile) {
      settingsTabs.push({ id: "sync", label: t("多端加密同步") }, { id: "update", label: t("关于与更新") });
    }
    const requestedTab = embedded?.tab ?? modal.tab;
    const activeTab: SettingsTab = settingsTabs.some((tb) => tb.id === requestedTab)
      ? requestedTab
      : "general";

    const settingsGroup = (title: string) => isMobile ? "" :
      `<h3 class="settings-group-title">${tHtml(title)}</h3><div class="settings-group">`;
    const endGroup = isMobile ? "" : "</div>";
    const generalTabHtml = `
      ${settingsGroup("界面与会话")}
      ${isMobile ? `<label class="setting-row" for="modal-language-select">
        <span class="setting-label">${tHtml("界面语言")}</span>
        <select id="modal-language-select" class="modal-input setting-select">
          <option value="zh-CN" lang="zh-CN" ${getLanguage() === "zh-CN" ? "selected" : ""}>简体中文</option>
          <option value="en" lang="en" ${getLanguage() === "en" ? "selected" : ""}>English</option>
        </select>
      </label>` : `<div class="setting-field" role="radiogroup" aria-label="${tHtml("界面语言")}">
        <span class="setting-label">${tHtml("界面语言")}</span>
        <div class="settings-languages">
          <label><input type="radio" name="settings-language" value="en" ${getLanguage() === "en" ? "checked" : ""}>English</label>
          <label><input type="radio" name="settings-language" value="zh-CN" ${getLanguage() === "zh-CN" ? "checked" : ""}>简体中文</label>
        </div>
      </div>`}
      <div class="appearance-section">
        <div class="appearance-row-head">
          <div>
            <div class="appearance-title">${tHtml("会话排序")}</div>
            <div class="appearance-sub">${desktopChatSortMode === "recent" ? tHtml("新消息排在置顶会话之后。") : isMobile ? tHtml("长按拖动会话排序，置顶会话始终在前。") : tHtml("拖动会话排序，置顶会话始终在前。")}</div>
          </div>
          <div class="appearance-seg" role="group">
            ${choices("appearance-seg-btn", "chat-sort-mode", desktopChatSortMode, { manual: "固定顺序", recent: "新消息置前" }, { manual: uiIcons.ICON_GRIP_SIX, recent: uiIcons.ICON_SORT })}
          </div>
        </div>
      </div>
      ${endGroup}
      ${settingsGroup("右键翻译")}
      ${isMobile ? `<div class="appearance-section"><div class="appearance-title">${tHtml("右键翻译")}</div>` : ""}
        <label class="setting-row" for="modal-translation-engine">
          <span class="setting-label">${tHtml("翻译引擎")}</span>
          <select id="modal-translation-engine" class="modal-input setting-select" ${saving ? "disabled" : ""}>
            <option value="free" ${modal.translationEngine === "free" ? "selected" : ""}>${tHtml("免费翻译（免配置）")}</option>
            <option value="muse_side_chat" ${modal.translationEngine === "muse_side_chat" ? "selected" : ""}>${tHtml("AI 账号")}</option>
            <option value="brain" ${modal.translationEngine === "brain" ? "selected" : ""}>${tHtml("内置大脑 / API")}</option>
          </select>
        </label>
        <label class="setting-row" for="modal-translation-lang">
          <span class="setting-label">${tHtml("消息译为")}</span>
          <select id="modal-translation-lang" class="modal-input setting-select" ${saving ? "disabled" : ""}>
            <option value="zh-CN" ${modal.translationTargetLang === "zh-CN" ? "selected" : ""}>简体中文 (zh-CN)</option>
            <option value="en" ${modal.translationTargetLang === "en" ? "selected" : ""}>English (en)</option>
            <option value="ja" ${modal.translationTargetLang === "ja" ? "selected" : ""}>日本語 (ja)</option>
            <option value="ko" ${modal.translationTargetLang === "ko" ? "selected" : ""}>한국어 (ko)</option>
            <option value="es" ${modal.translationTargetLang === "es" ? "selected" : ""}>Español (es)</option>
          </select>
        </label>
        <label class="setting-row" for="modal-translation-secondary-lang">
          <span class="setting-label">${tHtml("同语种消息和输入内容译为")}</span>
          <select id="modal-translation-secondary-lang" class="modal-input setting-select" ${saving ? "disabled" : ""}>
            <option value="en" ${modal.translationSecondaryLang === "en" ? "selected" : ""}>English (en)</option>
            <option value="zh-CN" ${modal.translationSecondaryLang === "zh-CN" ? "selected" : ""}>简体中文 (zh-CN)</option>
            <option value="ja" ${modal.translationSecondaryLang === "ja" ? "selected" : ""}>日本語 (ja)</option>
            <option value="ko" ${modal.translationSecondaryLang === "ko" ? "selected" : ""}>한국어 (ko)</option>
            <option value="es" ${modal.translationSecondaryLang === "es" ? "selected" : ""}>Español (es)</option>
          </select>
        </label>
        ${(() => {
          if (modal.translationEngine !== "muse_side_chat") return "";
          const selectedUuids = modal.translationMuseUuids;
          const protoProviders = new Set(["muse", "hark", "cue", "xiaodou", "dot"]);
          const providerTagMap: Record<string, string> = {
            muse: "Muse",
            hark: "Hark",
            cue: "Cue",
            xiaodou: t("小豆"),
            dot: "Dot",
          };
          const items: Array<{ id: string; tag: string; label: string }> = [];
          for (const a of state.accounts) {
            if (!protoProviders.has(a.providerId)) continue;
            items.push({
              id: a.uuid,
              tag: providerTagMap[a.providerId] ?? a.providerId,
              label: localizeAccountAlias(a.alias),
            });
          }
          for (const ext of state.externalAgents ?? []) {
            if (isMobile && ext.kind === "local_cli") continue;
            items.push({
              id: `ext:${ext.id}`,
              tag: ext.kind === "local_cli" ? "CLI" : "API",
              label: ext.name,
            });
          }
          if (items.length === 0) {
            return `<div class="modal-hint">${tHtml("请先登录 AI 账号或添加 API 成员。")}</div>`;
          }
          return `
            <div class="setting-field">
              <div class="setting-field-head">
                <span class="modal-hint">${tHtml("多选时轮流使用所选账号。不选时使用所有已登录账号和 API 成员。")}</span>
              </div>
              <div class="preset-chips">
                ${(() => {
                  const selectedLower = new Set(selectedUuids.map((s) => s.toLowerCase()));
                  return items
                    .map((item) => {
                      const checked = selectedLower.has(item.id.toLowerCase());
                      return `<label class="preset-chip" style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;">
                        <input type="checkbox" data-translation-muse-uuid="${escapeHtml(item.id)}" ${checked ? "checked" : ""} ${saving ? "disabled" : ""} />
                        <span class="wx-brand-tag">${escapeHtml(item.tag)}</span>
                        <span>${escapeHtml(item.label)}</span>
                      </label>`;
                    })
                    .join("");
                })()}
              </div>
            </div>
          `;
        })()}
      </div>
      ${!isMobile ? `
      ${settingsGroup("窗口与文件")}
      <label class="setting-row" for="modal-tray-checkbox">
        <span class="setting-label">${tHtml("关闭窗口时最小化到托盘")}</span>
        <input id="modal-tray-checkbox" class="setting-checkbox" type="checkbox" ${modal.minimizeToTray ? "checked" : ""} ${saving ? "disabled" : ""} />
      </label>
      <div class="setting-field">
        <div class="setting-field-head">
          <label class="modal-desc" for="modal-download-directory">${tHtml("文件下载位置")}</label>
        </div>
        <input id="modal-download-directory" class="modal-input" readonly value="${escapeHtml(modal.downloadDirectory || t("系统默认下载目录"))}" />
        <div class="preset-chips">
          <button id="modal-pick-download-directory" class="btn mini-test-btn" type="button" ${saving || modal.pickingDownloadDirectory ? "disabled" : ""}>${btnLabel(uiIcons.ICON_FOLDER, "选择文件夹")}</button>
          <button id="modal-reset-download-directory" class="btn mini-test-btn" type="button" ${saving || modal.pickingDownloadDirectory || !modal.downloadDirectory ? "disabled" : ""}>${btnLabel(uiIcons.ICON_REFRESH, "恢复默认")}</button>
        </div>
      </div>
      <div class="setting-field">
        <div class="setting-field-head">
          <label class="modal-desc" for="modal-shortcut-input">${tHtml("显示或隐藏主窗口")}</label>
          <span class="shortcut-status-pill ${state.globalShortcutActive ? "ok" : state.globalShortcutError ? "err" : ""}" title="${escapeHtml(statusText)}">${escapeHtml(state.globalShortcutActive ? t("已生效") : state.globalShortcutError ? t("注册失败") : t("未启用"))}</span>
        </div>
        <input id="modal-shortcut-input" class="modal-input" maxlength="80" placeholder="${tHtml("CommandOrControl+Shift+M")}" value="${escapeHtml(modal.globalShortcut)}" autocomplete="off" spellcheck="false" ${saving ? "disabled" : ""} />
        <div class="preset-chips">
          ${shortcutPresets
            .map(
              (p) =>
                `<button class="preset-chip" data-shortcut-preset="${escapeHtml(p.val)}" type="button" ${saving ? "disabled" : ""}>${escapeHtml(p.label)}</button>`
            )
            .join("")}
        </div>
        ${state.globalShortcutError && !modal.error ? `<div class="modal-hint error-hint">${escapeHtml(tBackend(state.globalShortcutError))}</div>` : `<div class="modal-hint">${tHtml("全局快捷键，留空可停用。")}</div>`}
      </div>
      ` : ""}
    `;

    const automationTabHtml = `
      ${settingsGroup("自动化与权限")}
      <label class="setting-row" for="modal-auto-approve-checkbox">
        <span class="setting-label">${tHtml("自动批准工具请求")}</span>
        <input id="modal-auto-approve-checkbox" class="setting-checkbox" type="checkbox" ${modal.autoApprove ? "checked" : ""} ${saving ? "disabled" : ""} />
      </label>
      <div class="modal-hint">${isMobile ? t("适用于协议单聊。删除、退出、支付等高风险操作不会自动批准。") : t("适用于协议单聊和后台保活的网页。删除、退出、支付等高风险操作不会自动批准。")}</div>
      <label class="setting-row" for="modal-protocol-transport-checkbox">
        <span class="setting-label">${tHtml("优先使用协议直连")}</span>
        <input id="modal-protocol-transport-checkbox" class="setting-checkbox" type="checkbox" ${modal.enableProtocolTransport ? "checked" : ""} ${saving ? "disabled" : ""} />
      </label>
      <div class="modal-hint">${tHtml("Hark、Muse、Cue 和小豆直连失败时会自动切回网页。")}</div>
      <label class="setting-row" for="modal-ai-note-access-checkbox">
        <span class="setting-label">${tHtml("允许 AI 读写全局笔记本")}</span>
        <input id="modal-ai-note-access-checkbox" class="setting-checkbox" type="checkbox" data-ai-note-access-toggle="1" ${state.settings.aiNoteAccessEnabled ? "checked" : ""} ${saving ? "disabled" : ""} />
      </label>
      <div class="modal-hint">${tHtml("所有单聊中的 AI 都能读取、新建和追加笔记。整篇改写或删除仍需你确认。")}</div>
      ${!isMobile ? `
      ${endGroup}
      ${settingsGroup("后台管理")}
      <label class="setting-row" for="modal-isolate-proxy-checkbox">
        <span class="setting-label">${tHtml("共用网络时只保留当前账号")}</span>
        <input id="modal-isolate-proxy-checkbox" class="setting-checkbox" type="checkbox" ${modal.isolateSameProxyKeepAlive ? "checked" : ""} ${saving ? "disabled" : ""} />
      </label>
      <div class="modal-hint">${tHtml("同一平台的账号共用代理或都未设置代理时，切换账号会关闭上一个网页。关闭此选项可让这些网页留在后台。")}</div>
      <div class="setting-field">
        <div class="setting-field-head">
          <label class="modal-desc" for="modal-max-warm-input">${tHtml("后台网页上限")}</label>
        </div>
        <input id="modal-max-warm-input" class="modal-input" type="number" min="2" max="24" step="1" value="${escapeHtml(String(modal.maxWarmDesktopViews))}" ${saving ? "disabled" : ""} />
        <div class="preset-chips">
          ${maxWarmPresets
            .map(
              (p) =>
                `<button class="preset-chip" data-max-warm-preset="${p}" type="button" ${saving ? "disabled" : ""}>${p}</button>`
            )
            .join("")}
        </div>
        <div class="modal-hint">${tHtml("可保留 2–24 个网页。保留越多，占用的内存越大。")}</div>
      </div>
      <div class="setting-field">
        <div class="setting-field-head">
          <label class="modal-desc" for="modal-idle-reclaim-input">${tHtml("关闭空闲网页（分钟）")}</label>
        </div>
        <input id="modal-idle-reclaim-input" class="modal-input" type="number" min="0" max="180" step="1" value="${escapeHtml(String(modal.idleReclaimMins))}" ${saving ? "disabled" : ""} />
        <div class="preset-chips">
          ${idleReclaimPresets
            .map(
              (p) =>
                `<button class="preset-chip" data-idle-reclaim-preset="${p.val}" type="button" ${saving ? "disabled" : ""}>${escapeHtml(p.label)}</button>`
            )
            .join("")}
        </div>
        <div class="modal-hint">${tHtml("到时关闭空闲网页，至少保留上限的一半。设为 0 则不自动关闭。")}</div>
      </div>
      ${
        mhAccounts.length > 0
          ? `
        <div class="setting-field">
          <div class="setting-field-head">
            <span class="modal-desc">${tHtml("Muse 和 Hark 的对话模式")}</span>
            <span class="modal-hint">${tHtml("网页 {0} · 轻量 {1}", mhWebCount, mhLightweightCount)}</span>
          </div>
          <div class="preset-chips">
            <button id="modal-batch-lightweight-on-btn" class="btn mini-test-btn" type="button" ${saving || mhWebCount === 0 ? "disabled" : ""}>${btnLabel(uiIcons.ICON_BOLT, "全部改用轻量模式")}</button>
            <button id="modal-batch-lightweight-off-btn" class="btn mini-test-btn" type="button" ${saving || mhLightweightCount === 0 ? "disabled" : ""}>${btnLabel(uiIcons.ICON_GLOBE, "全部改用网页模式")}</button>
          </div>
          <div class="modal-hint">${tHtml("轻量模式不打开网页，也不占后台名额。需要验证身份时请切回网页模式。")}</div>
        </div>
      `
          : ""
      }
      <div class="setting-field">
        <div class="setting-field-head">
          <label class="modal-desc" for="modal-sync-interval-input">${tHtml("保活与额度检查间隔（分钟）")}</label>
        </div>
        <input id="modal-sync-interval-input" class="modal-input" type="number" min="0" max="120" step="1" value="${escapeHtml(String(modal.silentSyncIntervalMins))}" ${saving ? "disabled" : ""} />
        <div class="preset-chips">
          ${intervalPresets
            .map(
              (p) =>
                `<button class="preset-chip" data-sync-interval-preset="${p.val}" type="button" ${saving ? "disabled" : ""}>${escapeHtml(p.label)}</button>`
            )
            .join("")}
        </div>
        <div class="modal-hint">${tHtml("定时检查和切回窗口时都按此间隔刷新。设为 0 则只手动刷新。")}</div>
      </div>
      ` : ""}
    `;

    const notificationsTabHtml = `
      <div class="setting-field">
        <div class="setting-field-head">
          <span class="modal-desc">${tHtml("收到 AI 回复时")}</span>
          <button id="modal-test-notify-btn" class="btn mini-test-btn" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_BOLT, "测试通知")}</button>
        </div>
        <label class="setting-row" for="modal-reply-notification-checkbox">
          <span class="setting-label">${tHtml("显示系统通知")}</span>
          <input id="modal-reply-notification-checkbox" class="setting-checkbox" type="checkbox" ${modal.replyNotificationEnabled ? "checked" : ""} ${saving ? "disabled" : ""} />
        </label>
        <label class="setting-row" for="modal-reply-sound-checkbox">
          <span class="setting-label">${tHtml("播放提示音")}</span>
          <input id="modal-reply-sound-checkbox" class="setting-checkbox" type="checkbox" ${modal.replySoundEnabled ? "checked" : ""} ${saving ? "disabled" : ""} />
        </label>
        <div class="notify-sound-panel">
          <div class="notify-sound-row">
            <span class="notify-sound-label">${tHtml("提示音音量")}</span>
            <div class="notify-sound-controls">
              <input id="modal-reply-sound-volume" class="notify-volume-slider" type="range" min="10" max="100" step="5" value="${escapeHtml(String(modal.replySoundVolume))}" ${saving ? "disabled" : ""} />
              <span id="modal-reply-sound-volume-pct" class="notify-volume-pct">${escapeHtml(String(modal.replySoundVolume))}%</span>
              <button id="modal-preview-sound-btn" class="btn mini-test-btn" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_AUDIO, "试听")}</button>
            </div>
          </div>
          <div class="notify-sound-row">
            <span class="notify-sound-label">${tHtml("内置音效")}</span>
            <div class="notify-sound-presets">
              ${(() => {
                const currentPreset = modal.replySoundPreset;
                const hasCustomSound = Boolean(modal.replySoundCustomDataUrl);
                return REPLY_SOUND_PRESETS.map((preset) => {
                  const active = !hasCustomSound && currentPreset === preset.id;
                  return `<button class="notify-preset-btn${active ? " active" : ""}" type="button" data-reply-sound-preset="${preset.id}" ${saving ? "disabled" : ""}>${tHtml(preset.label)}</button>`;
                }).join("");
              })()}
            </div>
          </div>
          <div class="notify-sound-row">
            <span class="notify-sound-label">${tHtml("通知音效")}</span>
            ${(() => {
              const soundTitle = modal.replySoundCustomDataUrl
                ? modal.replySoundCustomName || t("自定义通知音")
                : `${t("内置")} · ${t(resolveReplySoundPreset(modal.replySoundPreset).label)}`;
              return `<span class="notify-sound-name" title="${escapeHtml(soundTitle)}">${escapeHtml(soundTitle)}</span>`;
            })()}
            <div class="notify-sound-actions">
              <input id="modal-reply-sound-file" type="file" accept="audio/*,.mp3,.wav,.ogg,.m4a,.aac,.flac,.webm" hidden />
              <button id="modal-pick-sound-btn" class="btn mini-test-btn" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_AUDIO, "选择音频")}</button>
              ${modal.replySoundCustomDataUrl ? `<button id="modal-clear-sound-btn" class="btn mini-test-btn" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_REFRESH, "恢复默认")}</button>` : ""}
            </div>
          </div>
          <div class="modal-hint">${tHtml("支持 MP3、WAV、M4A 和 OGG，文件不超过 2 MB。")}</div>
        </div>
        <label class="setting-row" for="modal-notify-background-only-checkbox">
          <span class="setting-label">${tHtml("仅在窗口位于后台或查看其他会话时提醒")}</span>
          <input id="modal-notify-background-only-checkbox" class="setting-checkbox" type="checkbox" ${modal.notifyOnlyWhenBackground ? "checked" : ""} ${saving ? "disabled" : ""} />
        </label>
        <div class="modal-hint">${tHtml("仅提醒协议单聊的回复，不包括网页模式。")}</div>
      </div>
    `;

    const integrationsTabHtml = !isMobile
      ? `
      <div class="setting-field bridge-settings-card">
        <div class="setting-field-head">
          <span class="modal-desc">${tHtml("Chrome 和 Edge")}</span>
          ${(() => {
            const st = modal.bridgeStatus;
            const badgeCls = st?.running
              ? "ok"
              : st?.lastError
              ? "err"
              : "";
            const badgeTxt = st?.running
              ? t("监听中 · {0} 个扩展已连接", st.connectedClients)
              : st?.lastError
              ? t("启动失败")
              : t("未启用");
            return `<span class="shortcut-status-pill ${badgeCls}" title="${escapeHtml(st?.lastError ?? "")}">${escapeHtml(badgeTxt)}</span>`;
          })()}
        </div>
        <label class="setting-row" for="modal-bridge-enabled-checkbox">
          <span class="setting-label">${tHtml("启用本地连接（仅限 127.0.0.1）")}</span>
          <input id="modal-bridge-enabled-checkbox" class="setting-checkbox" type="checkbox" ${modal.bridgeEnabled ? "checked" : ""} ${saving || modal.bridgeSaving ? "disabled" : ""} />
        </label>
        <div class="bridge-grid">
          <div>
            <label class="bridge-sub-label" for="modal-bridge-port-input">${tHtml("本地端口（1024–65535）")}</label>
            <input id="modal-bridge-port-input" class="modal-input" type="number" min="1024" max="65535" value="${escapeHtml(String(modal.bridgePort))}" ${saving || modal.bridgeSaving ? "disabled" : ""} />
          </div>
          <div>
            <label class="bridge-sub-label" for="modal-bridge-steps-input">${tHtml("每次最多执行的步数（1–30）")}</label>
            <input id="modal-bridge-steps-input" class="modal-input" type="number" min="1" max="30" value="${escapeHtml(String(modal.bridgeMaxSteps))}" ${saving || modal.bridgeSaving ? "disabled" : ""} />
          </div>
        </div>
        <label class="setting-row" for="modal-bridge-approval-checkbox">
          <span class="setting-label">${tHtml("输入密码、付款、删除或提交前需确认")}</span>
          <input id="modal-bridge-approval-checkbox" class="setting-checkbox" type="checkbox" ${modal.bridgeRequireApproval ? "checked" : ""} ${saving || modal.bridgeSaving ? "disabled" : ""} />
        </label>
        <div>
          <span class="bridge-sub-label">${tHtml("配对密钥")}</span>
          <div class="bridge-token-row">
            <input id="modal-bridge-token-input" class="modal-input" type="text" readonly value="${escapeHtml(state.settings.browserBridge?.token ?? "")}" placeholder="${tHtml("启用时自动生成")}" />
            <button id="modal-bridge-copy-token-btn" class="btn mini-test-btn" type="button" ${!(state.settings.browserBridge?.token ?? "").trim() ? "disabled" : ""}>${btnLabel(uiIcons.ICON_COPY, "复制密钥")}</button>
            <button id="modal-bridge-regen-token-btn" class="btn mini-test-btn" type="button" ${saving || modal.bridgeSaving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_KEY, "重置密钥")}</button>
          </div>
        </div>
        <div class="bridge-actions-row">
          <button id="modal-bridge-apply-btn" class="btn mini-test-btn primary" type="button" ${saving || modal.bridgeSaving ? "disabled" : ""}>${busyBtnLabel(modal.bridgeSaving, "处理中...", uiIcons.ICON_SAVE, modal.bridgeEnabled ? "应用并启用" : "保存配置")}</button>
          <button id="modal-bridge-open-ext-btn" class="btn mini-test-btn" type="button" ${saving || modal.bridgeSaving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_OPEN, "打开扩展文件夹")}</button>
          <button id="modal-bridge-copy-chrome-url-btn" class="btn mini-test-btn" type="button">${btnLabel(uiIcons.ICON_COPY, "复制 chrome://extensions")}</button>
        </div>
        ${modal.bridgeStatus?.lastError ? `<div class="modal-hint error-hint">${escapeHtml(tBackend(modal.bridgeStatus.lastError))}</div>` : ""}
        ${modal.bridgeMessage ? `<div class="modal-hint ok-hint">${escapeHtml(modal.bridgeMessage)}</div>` : ""}
        <div class="modal-hint">${tHtml(
          "在 Chrome 或 Edge 打开 chrome://extensions，开启开发者模式。将选中的 {0} 文件夹拖入页面，再在扩展中填写端口和配对密钥。",
          "<code>browser-extension</code>"
        )}</div>
      </div>
      ${renderImChannelsSettingsCard(modal, state)}
      ${(() => {
        const extCtx = buildDesktopExtensionContext(state);
        return getDesktopExtensions()
          .map((ext) => ext.renderSettingsSection?.(extCtx) ?? "")
          .join("");
      })()}
      `
      : "";

    const networkTabHtml = `
      ${isMobile && supportsProxy ? `
      <div class="setting-field">
        <div class="setting-field-head">
          <span class="modal-desc">${tHtml("代理池")}</span>
          <button id="settings-open-proxy-pool-btn" class="btn mini-test-btn" type="button" ${saving ? "disabled" : ""}>${uiIcons.ICON_PROXY_STATUS}<span class="btn-text">${tHtml("管理代理池（{0}）", (state.proxyPools ?? []).length)}</span></button>
        </div>
        <div class="modal-hint">${tHtml("支持 HTTP 和 SOCKS5，可设置账号密码和故障自动切换。")}</div>
      </div>
      ` : ""}
      ${!isMobile ? `
      <div class="setting-field">
        <label class="setting-row" for="modal-proto-capture-checkbox">
          <span class="setting-label">${tHtml("记录协议请求")}</span>
          <input id="modal-proto-capture-checkbox" class="setting-checkbox" type="checkbox" ${state.protocolCaptureEnabled ? "checked" : ""} ${saving ? "disabled" : ""} />
        </label>
        <div class="setting-field-head">
          <span class="modal-hint">${tHtml("开启后，在账号页重新操作一次授权或上传，再导出记录。导出时会隐藏 Cookie 和密钥。")}</span>
          <button id="modal-export-proto-capture-btn" class="btn mini-test-btn" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_EXPORT, "导出记录")}</button>
        </div>
      </div>
      ` : ""}
    `;

    const appearanceTabHtml = `
      <div class="appearance-section">
        <div class="appearance-row-head">
          <div>
            <div class="appearance-title">${tHtml("主题")}</div>
          </div>
          <div class="appearance-seg" role="group">
            ${choices("appearance-seg-btn", "appearance-theme", themeMode, { light: "白天", dark: "夜晚", system: "跟随系统" }, { light: uiIcons.ICON_THEME_LIGHT, dark: uiIcons.ICON_THEME_DARK, system: uiIcons.ICON_THEME_SYSTEM })}
          </div>
        </div>
      </div>
      <div class="appearance-section">
        <div>
          <div class="appearance-title">${tHtml("强调色")}</div>
          <div class="appearance-sub">${tHtml("用于按钮、气泡和选中项。")}</div>
        </div>
        <div class="appearance-swatches">
          <button class="appearance-swatch theme-accent" title="${tHtml("跟随")}" aria-label="${tHtml("跟随")}" aria-pressed="${appearanceConfig.accent === "auto"}" data-appearance-accent="auto" type="button">${appearanceConfig.accent === "auto" ? "✓" : ""}</button>
          ${ACCENT_PRESETS.map(
            (p) =>
              `<button class="appearance-swatch ${appearanceConfig.accent.toLowerCase() === p.color.toLowerCase() ? "active" : ""}" style="background:${p.color};" title="${escapeHtml(t(p.label))}" data-appearance-accent="${p.color}" type="button">${appearanceConfig.accent.toLowerCase() === p.color.toLowerCase() ? "✓" : ""}</button>`
          ).join("")}
          <label class="appearance-custom-color-label" title="${tHtml("自定义强调色")}">
            <input id="appearance-custom-accent" class="appearance-custom-color-input" type="color" value="${appearanceConfig.accent === "auto" ? (effectiveTheme() === "dark" ? "#c4d489" : "#171718") : escapeHtml(appearanceConfig.accent)}" />
          </label>
        </div>
      </div>
      <div class="appearance-section">
        <div class="notify-sound-row">
          <span class="notify-sound-label">${tHtml("界面缩放")}</span>
          <div class="notify-sound-controls">
            <input id="modal-ui-zoom-slider" class="notify-volume-slider" type="range" min="${UI_ZOOM_MIN}" max="${UI_ZOOM_MAX}" step="${UI_ZOOM_STEP}" value="${escapeHtml(String(modal.uiZoomPercent))}" ${saving ? "disabled" : ""} />
            <span id="modal-ui-zoom-pct" class="notify-volume-pct">${escapeHtml(String(modal.uiZoomPercent))}%</span>
            <button id="modal-ui-zoom-reset-btn" class="btn mini-test-btn" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_REFRESH, "重置")}</button>
          </div>
        </div>
        <div class="notify-sound-row">
          <span class="notify-sound-label">${tHtml("常用档位")}</span>
          <div class="notify-sound-presets">
            ${(() => {
              const currentZoom = modal.uiZoomPercent;
              return UI_ZOOM_PRESETS.map((pct) => {
                const active = currentZoom === pct;
                return `<button class="notify-preset-btn${active ? " active" : ""}" type="button" data-ui-zoom-preset="${pct}" ${saving ? "disabled" : ""}>${pct}%</button>`;
              }).join("");
            })()}
          </div>
        </div>
      </div>
      <div class="appearance-section">
        <label class="setting-row" style="padding:0;" for="appearance-perf-mode">
          <div>
            <div class="appearance-title">${tHtml("性能模式")}</div>
            <div class="appearance-sub">${tHtml("关闭背景模糊和光晕，降低显卡占用。")}</div>
          </div>
          <input id="appearance-perf-mode" class="setting-checkbox" type="checkbox" ${appearanceConfig.performanceMode ? "checked" : ""} />
        </label>
      </div>
    `;

    const activeTabObj = settingsTabs.find((tb) => tb.id === activeTab) ?? settingsTabs[0];
    const panels = {
      general: generalTabHtml + endGroup,
      automation: automationTabHtml + endGroup,
      appearance: appearanceTabHtml,
      notifications: notificationsTabHtml,
      integrations: integrationsTabHtml,
      network: networkTabHtml,
      pools: embedded?.tab === "pools" ? `<div class="settings-pools">${embedded.html}</div>` : "",
      sync: embedded?.tab === "sync" ? `<div class="sync-modal-card settings-sync">${embedded.html}</div>` : "",
      update: activeTab === "update" ? renderUpdateModal(true) : "",
    };
    const tabBodyHtml = panels[activeTab];

    if (!isMobile) {
      return `
        <div class="${modalOverlayClass()}" role="dialog" aria-modal="true">
          <div class="modal-card settings-modal-card is-two-col">
            <div class="settings-shell">
              <aside class="settings-nav-col">
                <div class="settings-nav-title">${tHtml("设置")}</div>
                <label class="settings-search">${ICON_SEARCH}
                  <input id="settings-search" type="search" autocomplete="off" value="${escapeHtml(modal.searchQuery ?? "")}" placeholder="${tHtml("搜索设置")}" aria-label="${tHtml("搜索设置")}" />

                </label>
                <div class="settings-categories" role="tablist" aria-label="${tHtml("设置分类")}">
                ${settingsTabs
                  .map(
                    (tb) => `
                      <button class="settings-nav-item${activeTab === tb.id ? " active" : ""}" type="button" role="tab" aria-label="${escapeHtml(tb.label)}" title="${escapeHtml(tb.label)}" aria-selected="${activeTab === tb.id ? "true" : "false"}" data-settings-tab="${tb.id}" ${saving ? "disabled" : ""}>
                        <span class="settings-nav-icon" aria-hidden="true">${tb.id === "update" ? ICON_UPDATE : tb.id === "sync" ? ICON_SYNC : uiIcons[tb.id]}</span>
                        <span>${escapeHtml(tb.label)}</span>
                        ${tb.id === "update" && updateState.result?.hasUpdate ? '<span class="settings-update-dot" aria-hidden="true"></span>' : ""}
                        <span hidden class="settings-keywords">${escapeHtml(settingsKeywords(tb.id, t))} ${escapeHtml(Array.from(panels[tb.id].matchAll(/class="(?:setting-label|appearance-title|settings-group-title|modal-desc|modal-hint|appearance-sub)"[^>]*>([^<]+)/g), m => m[1]).join(" "))}</span>
                      </button>
                    `
                  )
                  .join("")}
                <button type="button" class="settings-nav-item" id="settings-agent-btn" ${saving ? "disabled" : ""}>
                  <span class="settings-nav-icon" aria-hidden="true">${ICON_SETTINGS}</span>${tHtml("模型与调度")}
                  <span hidden>内置大脑 Agent MCP API 电脑控制 网关</span>
                </button>
                </div>
                <div class="settings-empty" role="status" hidden>${tHtml("暂无匹配设置")}</div>
              </aside>
              <div class="settings-content-col">
                <div class="settings-content-head">
                  <strong>${escapeHtml(activeTabObj.label)}</strong>
                  ${activeTab === "update" || embedded ? "" : `<button id="modal-confirm-btn" class="btn primary" type="button" ${saving ? "disabled" : ""}>${saving ? `${ICON_SPIN}<span class="btn-text">${tHtml("保存中...")}</span>` : btnLabel(uiIcons.ICON_SAVE, "保存")}</button>`}
                  <button id="modal-cancel-btn" class="btn" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_CLOSE, "关闭")}</button>
                </div>
                <div class="settings-tab-body" role="tabpanel">
                  ${activeTab === "pools" || activeTab === "general" || activeTab === "automation" || activeTab === "update" ? tabBodyHtml :
                    `<div class="settings-group">${tabBodyHtml}</div>`}
                </div>
                ${!embedded && modal.error ? `<div id="modal-error-box" class="update-error-box" role="alert">${escapeHtml(tBackend(modal.error))}</div>` : ""}
              </div>
            </div>
          </div>
        </div>
      `;
    }

    return `
      <div class="${modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card settings-modal-card">
          <div class="modal-title">${t("应用设置")}</div>
          <div class="settings-tabs" role="tablist">
            ${settingsTabs
              .map(
                (tb) =>
                  `<button class="settings-tab-btn${activeTab === tb.id ? " active" : ""}" type="button" role="tab" aria-selected="${activeTab === tb.id ? "true" : "false"}" data-settings-tab="${tb.id}" ${saving ? "disabled" : ""}>${escapeHtml(tb.label)}</button>`
              )
              .join("")}
          </div>
          <div class="settings-tab-body" role="tabpanel">
            ${activeTab === "appearance" ? `<div class="modal-hint">${tHtml("主题和强调色自动保存。")}</div>` : ""}
            ${tabBodyHtml}
          </div>
          ${modal.error ? `<div id="modal-error-box" class="update-error-box" role="alert">${escapeHtml(tBackend(modal.error))}</div>` : ""}
          <div class="modal-footer">
            <button id="modal-cancel-btn" class="btn" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_CLOSE, "取消")}</button>
            <button id="modal-confirm-btn" class="btn primary" type="button" ${saving ? "disabled" : ""}>${busyBtnLabel(saving, "保存中...", uiIcons.ICON_SAVE, "保存")}</button>
          </div>
        </div>
      </div>
    `;
  }
  if (modal.kind === "add" || modal.kind === "rename") {
    const creating = modal.kind === "add";
    const saving = Boolean(modal.saving);
    const proxyTesting = Boolean(modal.proxyTesting);
    const supportsProxy = supportsAccountProxy(platform);
    const targetProviderId = modal.kind === "add" ? modal.providerId : null;
    const targetProvider = targetProviderId
      ? (state.providers.find((p) => p.id === targetProviderId) ?? provider)
      : provider;
    const title = creating
      ? t("新增 {0} 账号", escapeHtml(localizeProviderShortName(targetProvider)))
      : t("账号设置");
    const aliasPlaceholder = creating
      ? t("默认使用登录邮箱")
      : t("备注名称（留空保留原备注）");
    const testRes = modal.proxyTestResult;
    const proxyRotating = Boolean(modal.proxyRotating);
    const renameAcc = modal.kind === "rename" ? modal.account : null;
    const currentAcc = renameAcc
      ? (state.accounts.find(
          (a) => a.providerId === renameAcc.providerId && a.uuid === renameAcc.uuid
        ) ?? renameAcc)
      : null;
    const cookieInfo = currentAcc ? formatCookieExpiry(currentAcc) : null;
    const accountModal = modal;
    const isBatch = hasProExtensions() && creating && Boolean(accountModal.batchMode);
    const batchItems = isBatch
      ? parseBatchCookieItems(accountModal.batchTextDraft ?? "", accountModal.batchFiles ?? [])
      : [];
    const pools = state.proxyPools ?? [];
    const selectedPool = accountModal.proxyPoolIdDraft
      ? pools.find((pl) => pl.id === accountModal.proxyPoolIdDraft) ?? null
      : null;
    const hasSessionTemplate = selectedPool
      ? selectedPool.proxies.some((p) => /\{session\}|%7bsession%7d/i.test(p))
      : /\{session\}|%7bsession%7d/i.test(modal.proxyDraft);
    const poolNodeOptions = selectedPool
      ? [
          ...(selectedPool.subscriptionNodes ?? [])
            .filter((n) => n.enabled)
            .map((n) => ({
              id: n.id,
              label: `[${n.protocol.toUpperCase()}] ${n.name}`,
            })),
          ...selectedPool.proxies.map((p) => ({
            id: `manual:${p}`,
            label: t("[手动] {0}", p),
          })),
        ]
      : [];
    return `
      <div class="${modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card account-form">
          <div class="modal-title">${creating && targetProvider.id === "gemini" ? renderProviderLogo(targetProvider, "account-add-logo") : ""}${title}</div>
          ${creating && hasProExtensions() ? `
            <div class="settings-tabs" role="tablist" style="margin-bottom:10px;">
              <button class="settings-tab-btn${!isBatch ? " active" : ""}" type="button" data-add-mode="single" ${saving ? "disabled" : ""}>${tHtml("单个创建")}</button>
              <button class="settings-tab-btn${isBatch ? " active" : ""}" type="button" data-add-mode="batch" ${saving ? "disabled" : ""}>${tHtml("批量导入 Cookie")}</button>
            </div>
          ` : ""}
          ${!isBatch ? `<label class="account-label" for="modal-alias-input">${tHtml("备注名称")}</label>
          <input id="modal-alias-input" class="modal-input" maxlength="60" placeholder="${aliasPlaceholder}" aria-label="${tHtml("备注名称")}" value="${escapeHtml(modal.draft)}" ${saving ? "disabled" : ""} />` : ""}
          ${supportsProxy ? `
            ${pools.length > 0 ? `
              <label class="modal-desc" for="modal-proxy-pool-select">${tHtml("代理方式（绑定代理池或使用独立代理）")}</label>
              <select id="modal-proxy-pool-select" class="modal-input modal-select" ${saving || proxyTesting || accountModal.proxyPickingFastest ? "disabled" : ""}>
                <option value="" ${!selectedPool ? "selected" : ""}>${tHtml("不使用代理池（独立代理 / 系统直连）")}</option>
                ${pools
                  .map(
                    (pl) =>
                      `<option value="${escapeHtml(pl.id)}" ${accountModal.proxyPoolIdDraft === pl.id ? "selected" : ""}>${tHtml(pl.dynamicRotating ? "代理池 · {0} [动态]" : "代理池 · {0}", escapeHtml(pl.name))}</option>`
                  )
                  .join("")}
              </select>
            ` : ""}
            ${
              selectedPool
                ? `
                  <label class="modal-desc" for="modal-proxy-pool-node-select">${tHtml("指定节点（默认按账号分配）")}</label>
                  <div class="proxy-input-row">
                    <select id="modal-proxy-pool-node-select" class="modal-input modal-select" ${saving || proxyTesting || accountModal.proxyPickingFastest ? "disabled" : ""}>
                      <option value="" ${!accountModal.proxyPoolNodeIdDraft ? "selected" : ""}>${tHtml("自动分配（故障自动切换）")}</option>
                      ${poolNodeOptions
                        .map(
                          (opt) =>
                            `<option value="${escapeHtml(opt.id)}" ${accountModal.proxyPoolNodeIdDraft === opt.id ? "selected" : ""}>${escapeHtml(opt.label)}</option>`
                        )
                        .join("")}
                    </select>
                    <button id="proxy-pick-fastest-btn" class="btn mini-test-btn" type="button" ${saving || proxyTesting || accountModal.proxyPickingFastest || proxyRotating ? "disabled" : ""}>${busyBtnLabel(Boolean(accountModal.proxyPickingFastest), "选最快中...", uiIcons.ICON_BOLT, "选最快")}</button>
                    ${!creating && hasSessionTemplate ? `<button id="proxy-rotate-session-btn" class="btn mini-test-btn" type="button" ${saving || proxyTesting || accountModal.proxyPickingFastest || proxyRotating ? "disabled" : ""}>${busyBtnLabel(proxyRotating, "切换中...", uiIcons.ICON_REFRESH, "换 IP")}</button>` : ""}
                    <button id="proxy-test-btn" class="btn mini-test-btn" type="button" ${saving || proxyTesting || accountModal.proxyPickingFastest || proxyRotating ? "disabled" : ""}>${busyBtnLabel(proxyTesting, "探测中...", uiIcons.ICON_PROXY_STATUS, "测速查IP")}</button>
                  </div>
                `
                : `
                  <label class="modal-desc" for="modal-proxy-input">${tHtml("独立代理")}</label>
                  <div class="proxy-input-row">
                    <input id="modal-proxy-input" class="modal-input" maxlength="512" placeholder="${tHtml("留空使用系统网络")}" value="${escapeHtml(modal.proxyDraft)}" autocomplete="off" spellcheck="false" ${saving ? "disabled" : ""} />
                    ${!creating && hasSessionTemplate ? `<button id="proxy-rotate-session-btn" class="btn mini-test-btn" type="button" ${saving || proxyTesting || proxyRotating ? "disabled" : ""}>${busyBtnLabel(proxyRotating, "切换中...", uiIcons.ICON_REFRESH, "换 IP")}</button>` : ""}
                    <button id="proxy-test-btn" class="btn mini-test-btn" type="button" ${saving || proxyTesting || proxyRotating ? "disabled" : ""}>${busyBtnLabel(proxyTesting, "探测中...", uiIcons.ICON_PROXY_STATUS, "测速查IP")}</button>
                  </div>
                  ${
                    !isMobilePlatform(state.platform)
                      ? `
                        <label class="modal-check-row">
                          <input id="modal-proxy-via-relay-toggle" class="setting-checkbox" type="checkbox" ${modal.proxyViaRelayDraft ? "checked" : ""} ${saving || proxyTesting ? "disabled" : ""} />
                          <span>${tHtml("经全局前置线路中转")}</span>
                        </label>
                        ${
                          modal.proxyViaRelayDraft
                            ? `<div class="modal-hint">${
                                state.settings.relayProxy?.enabled
                                  ? tHtml("当前已启用前置线路；开启后本机无需运行 Clash / 小火箭即可完成「前置线路 → 落地 IP」双层链式访问。")
                                  : tHtml("请先在「代理池」中开启全局前置代理。")
                              }</div>`
                            : ""
                        }
                      `
                      : ""
                  }
                `
            }
            ${testRes ? `<div id="proxy-test-result" class="proxy-test-box ${testRes.ok ? "ok" : "err"}">${escapeHtml(testRes.message)}</div>` : ""}
            ${selectedPool ? `
              <div class="modal-hint">${tHtml("优先使用指定节点。所有节点都不可用时阻止直连。选择「测速查IP」可查看实际节点和出口 IP。")}</div>
            ` : `
              <details class="account-help">
                <summary>${tHtml("代理格式与适用范围")}</summary>
                <div class="modal-hint">${tHtml("支持 HTTP、HTTPS 和 SOCKS5，例如 socks5://user:pass@ip:port。")}</div>
                <div class="modal-hint">${tHtml(
                    "仅作用于内嵌页面与协议直连（外部浏览器与更新检查不走此代理）；支持 Resin 粘性模板 {0}、{1}、{2}。",
                    "<code>{account}</code>",
                    "<code>{provider}</code>",
                    "<code>{short_uuid}</code>"
                  )}</div>
              </details>
            `}
          ` : ""}
          <label class="modal-desc" for="modal-timezone-input">${tHtml("时区")}</label>
          <input id="modal-timezone-input" class="modal-input" maxlength="64" placeholder="${tHtml("跟随系统")}" value="${escapeHtml(modal.timezoneDraft)}" autocomplete="off" spellcheck="false" ${saving ? "disabled" : ""} />
          <div class="account-help" role="group" aria-label="${tHtml("常用时区")}">
            <div class="preset-chips">
              ${TIMEZONE_PRESETS.map(
                (p) =>
                  `<button class="preset-chip" data-timezone-preset="${escapeHtml(p.value)}" type="button" ${saving ? "disabled" : ""}>${escapeHtml(t(p.label))}</button>`
              ).join("")}
            </div>
            <div class="modal-hint">${tHtml("IANA 时区（例如 America/New_York、Asia/Tokyo）")}</div>
          </div>
          ${!creating && supportsWebProtocolSwitch(currentAcc?.providerId) ? `
            <label class="modal-check-row">
              <input id="modal-lightweight-toggle" class="setting-checkbox" type="checkbox" ${modal.lightweightChat ? "checked" : ""} ${saving ? "disabled" : ""} />
              <span>${tHtml("轻量单聊（不打开网页，需要授权时可切回网页）")}</span>
            </label>
          ` : ""}
          ${cookieInfo ? `<div class="cookie-detail-box ${cookieInfo.tone}" title="${escapeHtml(cookieInfo.tooltip)}"><span class="cookie-expiry-dot"></span><span>${escapeHtml(cookieInfo.detailText)}</span></div>` : ""}
          ${isBatch ? `
            <div class="cookie-import-section">
              <div class="setting-field-head" style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
                <label class="modal-desc" for="modal-batch-cookie-input" style="margin:0;">${tHtml("批量粘贴或导入多份 Cookie（每行 1 个账号，或用 --- 分隔 Netscape / JSON）")}</label>
                <div style="display:flex;gap:6px;flex-shrink:0;">
                  <input id="modal-batch-cookie-files" type="file" multiple accept=".json,.txt" style="display:none" />
                  <button id="modal-batch-file-btn" class="btn mini-test-btn" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_FOLDER, "选择多个文件")}</button>
                  ${(accountModal.batchFiles?.length ?? 0) > 0 ? `<button id="modal-batch-file-clear" class="btn mini-test-btn" type="button" ${saving ? "disabled" : ""}>${tHtml("清空文件 ({0})", String(accountModal.batchFiles?.length ?? 0))}</button>` : ""}
                </div>
              </div>
              <textarea id="modal-batch-cookie-input" class="modal-textarea compact-cookie-textarea" rows="5" placeholder="${tHtml("每行一条：a=1; b=2 或 备注----a=1; b=2\n多份 Netscape / JSON 可用独立行 --- 分隔，或直接点右上角批量选择多个 Cookie 文件")}" ${saving ? "disabled" : ""}>${escapeHtml(accountModal.batchTextDraft ?? "")}</textarea>
              <div class="modal-hint" id="modal-batch-count-hint">${tHtml("已识别 {0} 个待导入账号（将统一应用上方代理与时区设置，备注留空自动提取登录邮箱）", String(batchItems.length))}</div>
              ${accountModal.batchResult ? `
                <div class="cookie-detail-box ${accountModal.batchResult.failed > 0 ? "warn" : "ok"}" style="margin-top:8px;flex-direction:column;align-items:flex-start;gap:4px;">
                  <div><strong>${tHtml("导入结果：成功 {0} 个，失败 {1} 个", String(accountModal.batchResult.succeeded), String(accountModal.batchResult.failed))}</strong></div>
                  ${accountModal.batchResult.results
                    .filter((r) => !r.ok)
                    .slice(0, 6)
                    .map((r) => `<div style="font-size:11.5px;">#${r.index + 1} ${escapeHtml(r.alias)}：${escapeHtml(tBackend(r.error || "导入失败"))}</div>`)
                    .join("")}
                </div>
              ` : ""}
            </div>
          ` : `
          <div class="cookie-import-section">
            <label class="modal-desc" for="modal-cookie-import-input">${creating ? t("导入 Cookie（可选）") : t("导入 Cookie")}</label>
            <textarea id="modal-cookie-import-input" class="modal-textarea compact-cookie-textarea" rows="3" placeholder="${tHtml("粘贴 Cookie 请求头、cookies.txt 或 JSON")}" ${saving ? "disabled" : ""}>${escapeHtml(modal.cookieDraft ?? "")}</textarea>
            ${creating ? `
              <div class="modal-hint">${tHtml("留空可在创建后手动登录。")}</div>
            ` : `
              <div class="cookie-import-actions">
                <span class="modal-hint">${tHtml("适用于 Google OAuth 无法在内置窗口直接登录的场景；导入后自动刷新当前账号。")}</span>
                <button id="modal-import-cookie-btn" class="btn mini-test-btn" type="button" ${saving || modal.cookieImporting ? "disabled" : ""}>${busyBtnLabel(Boolean(modal.cookieImporting), "导入中...", uiIcons.ICON_PASTE, "导入 Cookie")}</button>
              </div>
            `}
          </div>
          `}
          ${modal.error ? `<div id="modal-error-box" class="update-error-box" role="alert">${escapeHtml(tBackend(modal.error))}</div>` : ""}
          <div class="modal-footer">
            ${!creating && currentAcc ? `<div class="modal-footer-left"><button id="modal-clear-data-btn" class="btn danger-outline" type="button" ${saving ? "disabled" : ""}>${modal.confirmClear ? t("确认清空？") : t("清空登录缓存")}</button><button class="btn danger-outline" data-provider-id="${escapeHtml(currentAcc.providerId)}" data-remove-uuid="${escapeHtml(currentAcc.uuid)}" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_TRASH, "移除账号")}</button></div>` : ""}
            <button id="modal-cancel-btn" class="btn" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_CLOSE, "取消")}</button>
            <button id="modal-confirm-btn" class="btn primary" type="button" ${saving ? "disabled" : ""}>${isBatch ? (saving ? t("批量导入中...") : t("开始批量导入 ({0} 个)", String(batchItems.length))) : (saving ? (creating ? t("创建中...") : t("保存中...")) : (creating ? t("创建并打开") : t("保存")))}</button>
          </div>
        </div>
      </div>
    `;
  }
  if (modal.kind === "brain") {
    const bModal = modal;
    const saving = Boolean(bModal.saving);
    const fetchingModels = Boolean(bModal.fetchingModels);
    const isDesktop = !isMobilePlatform(state.platform);
    const activeTab = isDesktop ? (!hasProExtensions() && bModal.tab === "gateway" ? "model" : bModal.tab) : "model";
    const configuredBrainKeys = getConfiguredLocalBrainKeys(state);
    const hasSavedBrain = configuredBrainKeys.length > 0;
    const brainAccountOptions: Array<{
      key: string;
      tag: string;
      label: string;
      offline: boolean;
    }> = [];
    for (const acc of state.accounts) {
      if (!supportsBrainAccount(state, acc)) continue;
      if (acc.authState !== "authenticated" && !bModal.localBrainKeysDraft.includes(makeBrainKeyForAccount(acc.providerId, acc.uuid))) continue;
      brainAccountOptions.push({
        key: makeBrainKeyForAccount(acc.providerId, acc.uuid),
        tag: getBrainProviderShortLabel(acc.providerId, state),
        label: localizeAccountAlias(acc.alias),
        offline: acc.authState !== "authenticated",
      });
    }
    for (const ext of state.externalAgents ?? []) {
      if (!isBrainExternalCandidate(state, ext)) continue;
      brainAccountOptions.push({
        key: makeBrainKeyForExternalAgent(ext),
        tag: ext.kind === "local_cli" ? "CLI" : "API",
        label: ext.name,
        offline: false,
      });
    }
    const selected = bModal.localBrainKeysDraft.map(key => brainAccountOptions.find(a => a.key === key))
      .filter((a): a is typeof brainAccountOptions[number] => !!a && !a.offline);
    const brainAccountsPickerHtml = `
      <div class="setting-field brain-accounts">
        <div class="setting-field-head">
          <h3>${tHtml("参与调度的账号（可用 {0} 个）", selected.length)}</h3>
          <div class="brain-account-actions">
            <button id="brain-keys-select-all-btn" class="mini-btn" type="button" ${saving || brainAccountOptions.length === 0 ? "disabled" : ""}>${btnLabel(uiIcons.ICON_CHECK_ALL, "全选已登录")}</button>
            <button id="brain-keys-clear-btn" class="mini-btn" type="button" ${saving || bModal.localBrainKeysDraft.length === 0 ? "disabled" : ""}>${btnLabel(uiIcons.ICON_CLEAR, "清空")}</button>
          </div>
        </div>
        ${
          brainAccountOptions.length > 0
            ? `<div class="preset-chips">
                ${brainAccountOptions
                  .map((item) => {
                    const checked = bModal.localBrainKeysDraft.includes(item.key);
                    return `<label class="preset-chip brain-account">
                      <input type="checkbox" data-brain-account-key="${escapeHtml(item.key)}" ${checked ? "checked" : ""} ${saving || (item.offline && !checked) ? "disabled" : ""} />
                      <span class="wx-brand-tag">${escapeHtml(item.tag)}</span>
                      <span>${checked && !item.offline ? (selected.indexOf(item) + 1) + ". " : ""}${escapeHtml(item.label)}</span>
                      ${item.offline ? `<span class="ext-remote-pill offline">${tHtml("离线")}</span>` : ""}
                    </label>`;
                  })
                  .join("")}
              </div>`
            : `<div class="modal-hint">${tHtml("暂无已登录的 Agent 账号（支持 Muse / Hark / Cue / 小豆 / Dot 及外部 API/CLI），可先登录后在此勾选，或直接在下方配置 OpenAI 兼容 API。")}</div>`
        }
        <label class="modal-desc" for="brain-strategy">${tHtml("调度策略")}</label>
        <select id="brain-strategy" class="modal-input" ${saving ? "disabled" : ""}>
          <option value="priority" ${bModal.brainStrategy === "priority" ? "selected" : ""}>${tHtml("优先级 · 主账号失败后按顺序尝试备用账号")}</option>
          <option value="round_robin" ${bModal.brainStrategy === "round_robin" ? "selected" : ""}>${tHtml("轮询 · 每次请求换一个起始账号，失败后顺延")}</option>
        </select>
        ${selected.length > 1 && bModal.brainStrategy === "priority" ? `
          <label class="modal-desc" for="brain-primary">${tHtml("主账号")}</label>
          <select class="modal-input" id="brain-primary" ${saving ? "disabled" : ""}>
            ${selected.map(a => `<option value="${escapeHtml(a.key)}">${escapeHtml(a.tag + " · " + a.label)}</option>`).join("")}
          </select>` : ""}
      </div>
    `;
    const presetsHtml = BRAIN_MODEL_PRESETS.filter(
      (p) => isDesktop || !isLocalhostApiUrl(p.baseUrl)
    )
      .map(
        (p) =>
          `<button class="skill-preset-chip ${bModal.providerPresetDraft === p.presetId ? "active" : ""}" data-brain-preset-id="${escapeHtml(p.presetId)}" type="button" ${saving ? "disabled" : ""}>${escapeHtml(t(p.label))}</button>`
      )
      .join("");
    const modelOptionsHtml =
      bModal.fetchedModels.length > 0
        ? `
          <select id="brain-model-select" class="modal-input ext-model-select" ${saving || fetchingModels ? "disabled" : ""}>
            <option value="">${tHtml("选择模型（共 {0} 个）", bModal.fetchedModels.length)}</option>
            ${bModal.fetchedModels
              .map(
                (m) =>
                  `<option value="${escapeHtml(m)}" ${bModal.modelDraft === m ? "selected" : ""}>${escapeHtml(m)}</option>`
              )
              .join("")}
          </select>
        `
        : "";
    const macPermsHtml =
      isDesktop && state.platform === "macos"
        ? `
          <div class="cu-perms-row">
            <span class="cu-perm-pill ${bModal.cuPerms?.screenRecording ? "ok" : "warn"}">${tHtml("屏幕录制")}: ${bModal.cuPerms ? (bModal.cuPerms.screenRecording ? tHtml("已授权") : tHtml("未授权")) : tHtml("检测中")}</span>
            <span class="cu-perm-pill ${bModal.cuPerms?.accessibility ? "ok" : "warn"}">${tHtml("辅助功能")}: ${bModal.cuPerms ? (bModal.cuPerms.accessibility ? tHtml("已授权") : tHtml("未授权")) : tHtml("检测中")}</span>
            <button id="cu-refresh-perms-btn" class="mini-btn" type="button">${btnLabel(uiIcons.ICON_REFRESH, "刷新权限")}</button>
            ${!bModal.cuPerms?.screenRecording ? `<button id="cu-open-screen-perm-btn" class="mini-btn" type="button">${btnLabel(uiIcons.ICON_SHIELD, "授权录屏")}</button>` : ""}
            ${!bModal.cuPerms?.accessibility ? `<button id="cu-open-ax-perm-btn" class="mini-btn" type="button">${btnLabel(uiIcons.ICON_SHIELD, "授权辅助功能")}</button>` : ""}
          </div>
        `
        : "";

    const modelTabHtml = `
      ${
        !isDesktop
          ? `<div class="brain-mobile-note">${tHtml("本机内置大脑仅在当前设备生效，不会覆盖电脑端大脑（如 Magpie）；远程控电脑请直接点击消息列表中的 💻 电脑 Agent。")}</div>`
          : ""
      }
      ${brainAccountsPickerHtml}
      <h3 class="brain-api-heading">${tHtml("本机自定义 API（新增后自动加入调度）")}</h3>
      ${bModal.hadCustomModel ? `<div class="modal-hint">${tHtml("取消勾选可停用。清空地址和模型名称并保存会删除本机自定义 API。")}</div>` : ""}
      <div class="skill-presets-row">
        <span class="skill-presets-label">${tHtml("快速填充：")}</span>
        ${presetsHtml}
      </div>
      <div class="setting-field brain-field">
        <label class="modal-desc" for="brain-name-input">${tHtml("显示名称")}</label>
        <input id="brain-name-input" class="modal-input" maxlength="40" placeholder="${tHtml("例如：内置大脑")}" value="${escapeHtml(bModal.nameDraft)}" ${saving ? "disabled" : ""} />
      </div>
      <div class="setting-field brain-field">
        <label class="modal-desc" for="brain-url-input">Base URL</label>
        <input id="brain-url-input" class="modal-input" maxlength="260" placeholder="${tHtml("例如 http://127.0.0.1:3425/v1 或 https://api.openai.com/v1")}" value="${escapeHtml(bModal.baseUrlDraft)}" ${saving ? "disabled" : ""} />
      </div>
      <div class="setting-field brain-field">
        <label class="modal-desc" for="brain-key-input">API Key</label>
        <input id="brain-key-input" class="modal-input" maxlength="512" type="password" placeholder="${tHtml("本机 Magpie / Ollama 无鉴权可留空")}" value="${escapeHtml(bModal.apiKeyDraft)}" ${saving ? "disabled" : ""} />
      </div>
      <div class="setting-field brain-field">
        <label class="modal-desc" for="brain-model-input">${tHtml("模型名称")}</label>
        <div class="ext-model-row">
          <input id="brain-model-input" class="modal-input" maxlength="120" placeholder="${tHtml("例如 gpt-4o / claude-sonnet-4 / qwen2.5vl:7b")}" value="${escapeHtml(bModal.modelDraft)}" ${saving ? "disabled" : ""} />
          <button id="brain-fetch-models-btn" class="mini-btn" type="button" ${saving || fetchingModels ? "disabled" : ""}>${busyBtnLabel(fetchingModels, "拉取中...", uiIcons.ICON_REFRESH, "拉取模型")}</button>
        </div>
        ${modelOptionsHtml}
      </div>
      <label class="modal-check-row ext-cap-check">
        <input id="brain-vision-checkbox" class="setting-checkbox" type="checkbox" ${bModal.supportsVisionDraft ? "checked" : ""} ${saving ? "disabled" : ""} />
        <span>${tHtml("支持视觉识图 (Vision · 控电脑截屏识图必需)")}</span>
      </label>
    `;

    const remoteAllowed = Boolean(snapshot?.remoteControlSyncAllowed);
    const computerTabHtml = `
      <label class="modal-check-row">
        <input id="cu-enabled-checkbox" class="setting-checkbox" type="checkbox" ${bModal.cuEnabledDraft ? "checked" : ""} ${saving ? "disabled" : ""} />
        <span>${tHtml("允许群灵中的 AI 助手控制当前电脑（Muse / Hark / Cue / 内置大脑均可用，无需强制配置大脑）")}</span>
      </label>
      ${
        remoteAllowed
          ? `<label class="modal-check-row">
        <input id="cu-remote-control-checkbox" class="setting-checkbox" type="checkbox" ${bModal.cuAllowRemoteControlDraft ? "checked" : ""} ${saving ? "disabled" : ""} />
        <span>${tHtml("允许已同步设备远程控制本机（默认关闭，仅限官方 Pro 端到端加密实时同步）")}</span>
      </label>`
          : `<div class="modal-desc">${tHtml("跨设备远程指令控制电脑仅限官方 Pro 同步服务；开源版与自建同步支持账号、Cookie、代理池、笔记与聊天记录同步。")}</div>`
      }
      ${macPermsHtml}
      <div class="cu-grid-row">
        <div class="cu-field">
          <label class="modal-desc" for="cu-approval-select">${tHtml("安全审批策略")}</label>
          <select id="cu-approval-select" class="modal-input" ${saving ? "disabled" : ""}>
            <option value="auto_gui_ask_shell" ${bModal.cuApprovalModeDraft === "auto_gui_ask_shell" ? "selected" : ""}>${tHtml("键鼠自动 · Shell/写文件审批（推荐）")}</option>
            <option value="always_ask" ${bModal.cuApprovalModeDraft === "always_ask" ? "selected" : ""}>${tHtml("每步操作前都确认")}</option>
            <option value="auto_all" ${bModal.cuApprovalModeDraft === "auto_all" ? "selected" : ""}>${tHtml("全部自动执行（仅黑名单拦截）")}</option>
          </select>
        </div>
        <div class="cu-field cu-field-sm">
          <label class="modal-desc" for="cu-max-steps-input">${tHtml("单次最大轮次（0 = 不限）")}</label>
          <input id="cu-max-steps-input" class="modal-input" type="number" min="0" max="100" list="cu-max-steps-presets" value="${bModal.cuMaxStepsDraft}" ${saving ? "disabled" : ""} />
          <datalist id="cu-max-steps-presets">
            <option value="0"></option>
            <option value="20"></option>
            <option value="40"></option>
            <option value="80"></option>
          </datalist>
        </div>
      </div>
      <div class="setting-field">
        <label class="modal-desc" for="cu-blocklist-input">${tHtml("安全黑名单（禁止在这些前台应用内执行键鼠操作，每行一个）")}</label>
        <textarea id="cu-blocklist-input" class="modal-input" rows="3" ${saving ? "disabled" : ""}>${escapeHtml(bModal.cuBlocklistDraft)}</textarea>
      </div>
      <div class="modal-hint">${tHtml("按 Cmd/Ctrl+Shift+Esc 立即停止")}</div>
    `;

    const localMcpSt = bModal.localMcpStatus;
    const mcpServers = state.settings.mcpServers ?? [];
    const mcpListHtml =
      mcpServers.length === 0
        ? `<div class="group-picker-empty">${tHtml("还没有 MCP 工具。可使用预设或手动添加。")}</div>`
        : mcpServers
            .map((srv) => {
              const summary =
                srv.transport === "stdio"
                  ? `${srv.command} ${srv.args.join(" ")}`.trim()
                  : srv.url;
              const testing = bModal.mcpTestingId === srv.id;
              const testRes = bModal.mcpTestResults[srv.id];
              const testBadge = testRes
                ? testRes.ok
                  ? `<div class="mcp-test-ok">${tHtml("已发现 {0} 个工具：{1}", testRes.tools.length, escapeHtml(testRes.tools.map((x) => x.name).slice(0, 6).join(", ")))}</div>`
                  : `<div class="mcp-test-err">${escapeHtml(testRes.error || t("连接失败"))}</div>`
                : "";
              return `
                <div class="ext-agent-card mcp-server-row">
                  <div class="ext-agent-main">
                    <div class="ext-agent-meta">
                      <div class="ext-agent-name">${escapeHtml(srv.name)} <span class="ext-cap-badge">${srv.transport === "http" ? "HTTP" : "Stdio"}</span></div>
                      <div class="ext-agent-desc">${escapeHtml(summary)}</div>
                      ${testBadge}
                    </div>
                  </div>
                  <div class="ext-agent-actions">
                    <label class="mcp-toggle-label">
                      <input type="checkbox" class="setting-checkbox" data-mcp-toggle-id="${escapeHtml(srv.id)}" ${srv.enabled ? "checked" : ""} ${saving ? "disabled" : ""} />
                      <span>${tHtml("启用")}</span>
                    </label>
                    <button class="mini-btn" data-mcp-test-id="${escapeHtml(srv.id)}" type="button" ${saving || testing ? "disabled" : ""}>${busyBtnLabel(testing, "测试中...", uiIcons.ICON_BOLT, "测试连接")}</button>
                    <button class="mini-link-btn danger" data-mcp-del-id="${escapeHtml(srv.id)}" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_TRASH, "删除")}</button>
                  </div>
                </div>
              `;
            })
            .join("");

    const mcpTabHtml = `
      ${localMcpSt?.supported ? `
      <div class="mcp-section-box">
        <div class="mcp-section-head">
          <span class="mcp-section-title">Muse MCP</span>
          <span class="cu-perm-pill ${localMcpSt.museRunning ? "ok" : "warn"}">${tHtml(localMcpSt.museRunning ? "运行中" : localMcpSt.museError || (localMcpSt.museEnabled && localMcpSt.lastError) ? "异常" : "未启动")}</span>
        </div>
        <label class="modal-check-row">
          <input id="mcp-muse-enabled" type="checkbox" class="setting-checkbox" ${localMcpSt.museEnabled ? "checked" : ""} ${saving ? "disabled" : ""} />
          <span>${tHtml("允许本机客户端使用 Muse 生成图片和视频")}</span>
        </label>
        <div class="mcp-btn-row">
          <button id="mcp-muse-copy" class="mini-btn" type="button" ${!localMcpSt.museRunning || !localMcpSt.museToken ? "disabled" : ""}>${btnLabel(uiIcons.ICON_COPY, "复制 Muse 连接配置")}</button>
          <span class="modal-desc">${tHtml("配置含专用密钥，生成会消耗账号额度。")}</span>
        </div>
        ${localMcpSt.museError ? `<div class="mcp-test-err">${escapeHtml(localMcpSt.museError)}</div>` : ""}
      </div>
      <div class="mcp-section-box">
        <div class="mcp-section-head">
          <span class="mcp-section-title">Gemini MCP</span>
          <span class="cu-perm-pill ${localMcpSt.geminiRunning ? "ok" : "warn"}">${tHtml(localMcpSt.geminiRunning ? "运行中" : localMcpSt.geminiError || (localMcpSt.geminiEnabled && localMcpSt.lastError) ? "异常" : "未启动")}</span>
        </div>
        <label class="modal-check-row">
          <input id="mcp-gemini-enabled" type="checkbox" class="setting-checkbox" ${localMcpSt.geminiEnabled ? "checked" : ""} ${saving ? "disabled" : ""} />
          <span>${tHtml("允许本机客户端使用 Gemini 生成图片和视频")}</span>
        </label>
        <div class="mcp-btn-row">
          <button id="mcp-gemini-copy" class="mini-btn" type="button" ${!localMcpSt.geminiRunning || !localMcpSt.geminiToken ? "disabled" : ""}>${btnLabel(uiIcons.ICON_COPY, "复制 Gemini 连接配置")}</button>
          <span class="modal-desc">${tHtml("配置含专用密钥，生成会消耗账号额度。")}</span>
        </div>
        ${renderGeminiEditor(bModal.geminiEditor)}
        ${localMcpSt.geminiError ? `<div class="mcp-test-err">${escapeHtml(localMcpSt.geminiError)}</div>` : ""}
      </div>` : ""}
      <div class="mcp-section-box">
        <div class="mcp-section-head">
          <span class="mcp-section-title">${tHtml("桌面 MCP")}</span>
          <span class="cu-perm-pill ${localMcpSt?.running ? "ok" : "warn"}">${localMcpSt?.running ? tHtml("运行中") : tHtml("未启动")}</span>
        </div>
        <label class="modal-check-row">
          <input id="mcp-local-enabled" class="setting-checkbox" type="checkbox" ${bModal.localMcpEnabledDraft ? "checked" : ""} ${saving ? "disabled" : ""} />
          <span>${tHtml("启用桌面工具（需开启桌面控制，与 Muse 共用端口）")}</span>
        </label>
        <div class="cu-grid-row">
          <div class="cu-field cu-field-sm">
            <label class="modal-desc" for="mcp-local-port">${tHtml("监听端口")}</label>
            <input id="mcp-local-port" class="modal-input" type="number" min="1024" max="65535" value="${bModal.localMcpPortDraft}" ${saving ? "disabled" : ""} />
          </div>
          <div class="cu-field">
            <label class="modal-desc">${tHtml("服务地址")}</label>
            <input class="modal-input" readonly value="${escapeHtml(localMcpSt?.endpoint || `http://127.0.0.1:${bModal.localMcpPortDraft}/mcp`)}" />
          </div>
        </div>
        <div class="mcp-btn-row">
          <button id="mcp-local-save-btn" class="mini-btn primary" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_SAVE, "保存本地服务")}</button>
          <button id="mcp-local-regen-btn" class="mini-btn" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_KEY, "重置密钥")}</button>
          <button id="mcp-local-copy-cfg-btn" class="mini-btn" type="button">${btnLabel(uiIcons.ICON_COPY, "复制 Claude / Codex 配置")}</button>
        </div>
        ${localMcpSt?.lastError ? `<div class="mcp-test-err">${escapeHtml(localMcpSt.lastError)}</div>` : ""}
      </div>

      <div class="mcp-section-box">
        <div class="mcp-section-title">${tHtml("接入外部 MCP 工具（内置大脑自动调用）")}</div>
        <div class="skill-presets-row">
          <span class="skill-presets-label">${tHtml("预设：")}</span>
          <button class="skill-preset-chip" data-mcp-preset="playwright" type="button">+ Playwright ${tHtml("浏览器")}</button>
          <button class="skill-preset-chip" data-mcp-preset="filesystem" type="button">+ ${tHtml("桌面文件")}</button>
          <button class="skill-preset-chip" data-mcp-preset="http" type="button">+ HTTP MCP</button>
        </div>
        <div class="cu-grid-row">
          <div class="cu-field">
            <input id="mcp-srv-name" class="modal-input" maxlength="40" placeholder="${tHtml("扩展名称（如：Playwright）")}" value="${escapeHtml(bModal.mcpNameDraft)}" ${saving ? "disabled" : ""} />
          </div>
          <div class="cu-field cu-field-sm">
            <select id="mcp-srv-transport" class="modal-input" ${saving ? "disabled" : ""}>
              <option value="stdio" ${bModal.mcpTransportDraft === "stdio" ? "selected" : ""}>Stdio</option>
              <option value="http" ${bModal.mcpTransportDraft === "http" ? "selected" : ""}>HTTP</option>
            </select>
          </div>
        </div>
        ${
          bModal.mcpTransportDraft === "stdio"
            ? `
              <div class="cu-grid-row">
                <div class="cu-field cu-field-sm">
                  <input id="mcp-srv-cmd" class="modal-input" placeholder="${tHtml("命令（如 npx）")}" value="${escapeHtml(bModal.mcpCommandDraft)}" ${saving ? "disabled" : ""} />
                </div>
                <div class="cu-field">
                  <input id="mcp-srv-args" class="modal-input" placeholder="${tHtml("参数（空格分隔，如 @playwright/mcp@latest）")}" value="${escapeHtml(bModal.mcpArgsDraft)}" ${saving ? "disabled" : ""} />
                </div>
              </div>
            `
            : `
              <div class="cu-grid-row">
                <div class="cu-field">
                  <input id="mcp-srv-url" class="modal-input" placeholder="http://127.0.0.1:8931/mcp" value="${escapeHtml(bModal.mcpUrlDraft)}" ${saving ? "disabled" : ""} />
                </div>
                <div class="cu-field cu-field-sm">
                  <input id="mcp-srv-token" class="modal-input" type="password" placeholder="${tHtml("Bearer Token（可选）")}" value="${escapeHtml(bModal.mcpTokenDraft)}" ${saving ? "disabled" : ""} />
                </div>
              </div>
            `
        }
        <div class="mcp-btn-row">
          <button id="mcp-srv-add-btn" class="mini-btn primary" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_PLUS, "添加 MCP 扩展")}</button>
        </div>
        <div class="mcp-list-wrap">${mcpListHtml}</div>
      </div>
    `;

    const gwSt = bModal.gwStatus;
    const gwCfg = state.settings.localGateway;
    const gwPools = gwCfg?.pools ?? [];
    const gwEndpoint = gwSt?.baseUrl || `http://127.0.0.1:${bModal.gwPortDraft || 19735}/v1`;
    const gwApiKey = gwSt?.apiKey || gwCfg?.apiKey || "";
    const gwMaskedKey = gwApiKey
      ? bModal.gwShowKey
        ? gwApiKey
        : `${gwApiKey.slice(0, 10)}••••••${gwApiKey.slice(-4)}`
      : t("保存后自动生成");
    const gwEligibleAccounts = state.accounts
      .filter((a) => BRAIN_PROTOCOL_PROVIDERS.has(a.providerId) && a.authState !== "logged_out")
      .sort((a, b) => a.alias.localeCompare(b.alias));
    const gwAccountMap = new Map(
      state.accounts.map((a) => [makeBrainKeyForAccount(a.providerId, a.uuid), a])
    );

    const gwPoolsListHtml =
      gwPools.length === 0
        ? `<div class="group-picker-empty">${tHtml("暂未创建网关账号池，可在下方勾选已登录协议账号组建并发/容灾池。")}</div>`
        : gwPools
            .map((pool) => {
              const testing = bModal.gwPoolTestingId === pool.id;
              const testRes = bModal.gwPoolTestResults[pool.id];
              const testHtml = testRes
                ? testRes.ok
                  ? `<div class="mcp-test-ok">${tHtml("连通正常：{0}（{1}ms）· {2}", escapeHtml(testRes.accountLabel || ""), testRes.latencyMs, escapeHtml(testRes.replyPreview || "OK"))}</div>`
                  : `<div class="mcp-test-err">${escapeHtml(testRes.error || t("测试失败"))}</div>`
                : "";
              const membersHtml = pool.accountKeys
                .map((k) => {
                  const acc = gwAccountMap.get(k);
                  if (!acc) {
                    return `<span class="preset-chip"><span class="ext-remote-pill offline">${escapeHtml(k)} · ${tHtml("已移除")}</span></span>`;
                  }
                  const tag = getBrainProviderShortLabel(acc.providerId, state);
                  const sideHint = acc.providerId === "muse" ? ` · ${tHtml("旁聊")}` : "";
                  const off = acc.authState === "logged_out";
                  return `<span class="preset-chip" style="display:inline-flex;align-items:center;gap:4px;"><span class="wx-brand-tag">${escapeHtml(tag)}${escapeHtml(sideHint)}</span><span>${escapeHtml(localizeAccountAlias(acc.alias))}</span>${off ? `<span class="ext-remote-pill offline">${tHtml("离线")}</span>` : ""}</span>`;
                })
                .join("");
              return `
                <div class="ext-agent-card mcp-server-row">
                  <div class="ext-agent-main">
                    <div class="ext-agent-meta">
                      <div class="ext-agent-name">
                        ${escapeHtml(pool.name)}
                        <span class="ext-cap-badge">${escapeHtml(pool.modelAlias)}</span>
                        <span class="ext-cap-badge">${pool.strategy === "failover" ? tHtml("主备") : tHtml("轮询")}</span>
                      </div>
                      <div class="preset-chips" style="margin-top:4px;">${membersHtml}</div>
                      ${testHtml}
                    </div>
                  </div>
                  <div class="ext-agent-actions">
                    <label class="mcp-toggle-label">
                      <input type="checkbox" class="setting-checkbox" data-gw-pool-toggle-id="${escapeHtml(pool.id)}" ${pool.enabled ? "checked" : ""} ${saving ? "disabled" : ""} />
                      <span>${tHtml("启用")}</span>
                    </label>
                    <button class="mini-btn" data-gw-pool-test-id="${escapeHtml(pool.id)}" type="button" ${saving || testing ? "disabled" : ""}>${busyBtnLabel(testing, "测试中...", uiIcons.ICON_BOLT, "测试")}</button>
                    <button class="mini-btn" data-gw-pool-edit-id="${escapeHtml(pool.id)}" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_EDIT, "编辑")}</button>
                    <button class="mini-link-btn danger" data-gw-pool-del-id="${escapeHtml(pool.id)}" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_TRASH, "删除")}</button>
                  </div>
                </div>
              `;
            })
            .join("");

    const gatewayTabHtml = `
      <div class="mcp-section-box">
        <div class="mcp-section-head">
          <span class="mcp-section-title">${tHtml("本地 OpenAI 兼容网关（仅暴露已登录协议账号，Muse 走旁聊）")}</span>
          <span class="cu-perm-pill ${gwSt?.running ? "ok" : "warn"}">${
            gwSt?.running
              ? tHtml("运行中 · {0} 次请求", gwSt.totalRequests)
              : tHtml("未启动")
          }</span>
        </div>
        <label class="modal-check-row">
          <input id="gw-enabled-checkbox" class="setting-checkbox" type="checkbox" ${bModal.gwEnabledDraft ? "checked" : ""} ${saving ? "disabled" : ""} />
          <span>${tHtml("开启本地 HTTP API 网关（对外提供 /v1/models 与 /v1/chat/completions，支持流式 SSE）")}</span>
        </label>
        <div class="cu-grid-row">
          <div class="cu-field cu-field-sm">
            <label class="modal-desc" for="gw-port-input">${tHtml("监听端口")}</label>
            <input id="gw-port-input" class="modal-input" type="number" min="1024" max="65535" value="${bModal.gwPortDraft}" ${saving ? "disabled" : ""} />
          </div>
          <div class="cu-field">
            <label class="modal-desc">${tHtml("Base URL（OpenAI 接口地址）")}</label>
            <input class="modal-input" readonly value="${escapeHtml(gwEndpoint)}" />
          </div>
        </div>
        <label class="modal-check-row">
          <input id="gw-allow-lan-checkbox" class="setting-checkbox" type="checkbox" ${bModal.gwAllowLanDraft ? "checked" : ""} ${saving ? "disabled" : ""} />
          <span>${tHtml("允许局域网设备访问（绑定 0.0.0.0，配合下方 API Key 鉴权）")}</span>
        </label>
        ${
          gwSt?.lanUrls && gwSt.lanUrls.length > 0
            ? `<div class="modal-hint">${tHtml("局域网访问地址：")}${escapeHtml(gwSt.lanUrls.join(" · "))}</div>`
            : ""
        }
        <div class="setting-field">
          <label class="modal-desc">${tHtml("API Key（Bearer / X-API-Key 鉴权）")}</label>
          <input class="modal-input" readonly value="${escapeHtml(gwMaskedKey)}" />
        </div>
        <div class="mcp-btn-row">
          <button id="gw-save-btn" class="mini-btn primary" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_SAVE, "保存网关配置")}</button>
          <button id="gw-copy-url-btn" class="mini-btn" type="button">${btnLabel(uiIcons.ICON_COPY, "复制 Base URL")}</button>
          <button id="gw-toggle-key-btn" class="mini-btn" type="button">${btnLabel(bModal.gwShowKey ? uiIcons.ICON_EYE_OFF : uiIcons.ICON_EYE, bModal.gwShowKey ? "隐藏 Key" : "显示 Key")}</button>
          <button id="gw-copy-key-btn" class="mini-btn" type="button">${btnLabel(uiIcons.ICON_COPY, "复制 Key")}</button>
          <button id="gw-regen-key-btn" class="mini-btn" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_KEY, "重置密钥")}</button>
          <button id="gw-copy-curl-btn" class="mini-btn" type="button">${btnLabel(uiIcons.ICON_COPY, "复制 curl 示例")}</button>
        </div>
        ${gwSt?.lastError ? `<div class="mcp-test-err">${escapeHtml(gwSt.lastError)}</div>` : ""}
      </div>

      <div class="mcp-section-box">
        <div class="mcp-section-title">${tHtml("自定义协议账号池（从已登录协议 Agent 中勾选组建模型池）")}</div>
        <div class="cu-grid-row">
          <div class="cu-field">
            <label class="modal-desc" for="gw-pool-name-input">${tHtml("池名称")}</label>
            <input id="gw-pool-name-input" class="modal-input" maxlength="60" placeholder="${tHtml("如：Muse 旁聊主力池")}" value="${escapeHtml(bModal.gwPoolNameDraft)}" ${saving ? "disabled" : ""} />
          </div>
          <div class="cu-field">
            <label class="modal-desc" for="gw-pool-alias-input">${tHtml("对外 Model 别名")}</label>
            <input id="gw-pool-alias-input" class="modal-input" maxlength="80" placeholder="${tHtml("如：muse-pool（调用时传 model）")}" value="${escapeHtml(bModal.gwPoolAliasDraft)}" ${saving ? "disabled" : ""} />
          </div>
          <div class="cu-field cu-field-sm">
            <label class="modal-desc" for="gw-pool-strategy-select">${tHtml("调度策略")}</label>
            <select id="gw-pool-strategy-select" class="modal-input" ${saving ? "disabled" : ""}>
              <option value="round_robin" ${bModal.gwPoolStrategyDraft === "round_robin" ? "selected" : ""}>${tHtml("轮询负载均衡")}</option>
              <option value="failover" ${bModal.gwPoolStrategyDraft === "failover" ? "selected" : ""}>${tHtml("顺序主备兜底")}</option>
            </select>
          </div>
        </div>
        <div class="setting-field">
          <div class="setting-field-head" style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <label class="modal-desc">${tHtml("勾选池内协议账号（仅支持 Muse / Hark / Cue / 小豆 / Dot，Muse 自动旁聊；已选 {0} 个）", bModal.gwPoolKeysDraft.length)}</label>
            <div style="display:inline-flex;gap:6px;">
              <button id="gw-pool-select-all-btn" class="mini-btn" type="button" ${saving || gwEligibleAccounts.length === 0 ? "disabled" : ""}>${btnLabel(uiIcons.ICON_CHECK_ALL, "全选协议号")}</button>
              <button id="gw-pool-clear-btn" class="mini-btn" type="button" ${saving || bModal.gwPoolKeysDraft.length === 0 ? "disabled" : ""}>${btnLabel(uiIcons.ICON_CLEAR, "清空")}</button>
            </div>
          </div>
          ${
            gwEligibleAccounts.length > 0
              ? `<div class="preset-chips">
                  ${gwEligibleAccounts
                    .map((acc) => {
                      const k = makeBrainKeyForAccount(acc.providerId, acc.uuid);
                      const checked = bModal.gwPoolKeysDraft.includes(k);
                      const tag = getBrainProviderShortLabel(acc.providerId, state);
                      const sideBadge = acc.providerId === "muse" ? ` · ${tHtml("旁聊")}` : "";
                      return `<label class="preset-chip" style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;">
                        <input type="checkbox" data-gw-account-key="${escapeHtml(k)}" ${checked ? "checked" : ""} ${saving ? "disabled" : ""} />
                        <span class="wx-brand-tag">${escapeHtml(tag)}${escapeHtml(sideBadge)}</span>
                        <span>${escapeHtml(localizeAccountAlias(acc.alias))}</span>
                      </label>`;
                    })
                    .join("")}
                </div>`
              : `<div class="modal-hint">${tHtml("暂无已登录的协议账号，请先登录 Muse / Hark / Cue / 小豆 / Dot 账号后再建池。")}</div>`
          }
        </div>
        <div class="mcp-btn-row">
          <button id="gw-pool-submit-btn" class="mini-btn primary" type="button" ${saving || gwEligibleAccounts.length === 0 ? "disabled" : ""}>${bModal.gwEditingPoolId ? btnLabel(uiIcons.ICON_SAVE, "更新账号池") : btnLabel(uiIcons.ICON_PLUS, "添加账号池")}</button>
          ${bModal.gwEditingPoolId ? `<button id="gw-pool-cancel-edit-btn" class="mini-btn" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_CLOSE, "取消编辑")}</button>` : ""}
        </div>
        <div class="mcp-list-wrap">${gwPoolsListHtml}</div>
      </div>
    `;

    return `
      <div class="${modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card brain-modal-card">
          <div class="modal-title">${tHtml(isDesktop ? "模型与调度" : "本机内置大脑")}</div>
          <div class="modal-desc">${tHtml(isDesktop ? "聊天和远程控制共用这里的账号与调度策略。" : "为群灵配置唯一的主大模型（支持视觉识图与控制电脑），可用于单聊协作。")}</div>
          ${
            isDesktop
              ? `
                <div class="settings-tabs" role="tablist">
                  <button class="settings-tab-btn${activeTab === "model" ? " active" : ""}" data-brain-tab="model" type="button" role="tab" aria-selected="${activeTab === "model" ? "true" : "false"}" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_MODEL, "模型配置")}</button>
                  <button class="settings-tab-btn${activeTab === "computer" ? " active" : ""}" data-brain-tab="computer" type="button" role="tab" aria-selected="${activeTab === "computer" ? "true" : "false"}" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_MONITOR_CTRL, "电脑控制")}</button>
                  <button class="settings-tab-btn${activeTab === "mcp" ? " active" : ""}" data-brain-tab="mcp" type="button" role="tab" aria-selected="${activeTab === "mcp" ? "true" : "false"}" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_PLUG, "MCP 扩展")}</button>
                  ${hasProExtensions() ? `<button class="settings-tab-btn${activeTab === "gateway" ? " active" : ""}" data-brain-tab="gateway" type="button" role="tab" aria-selected="${activeTab === "gateway" ? "true" : "false"}" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_NETWORK_API, "API 网关")}</button>` : ""}
                </div>
              `
              : ""
          }
          <div class="settings-tab-body" role="tabpanel">
            ${activeTab === "computer" ? computerTabHtml : activeTab === "mcp" ? mcpTabHtml : activeTab === "gateway" ? gatewayTabHtml : modelTabHtml}
          </div>
          ${bModal.error ? `<div id="modal-error-box" class="update-error-box" role="alert">${escapeHtml(tBackend(bModal.error))}</div>` : ""}
          <div class="modal-footer brain-footer">
            <div class="brain-footer-left">
              ${hasSavedBrain ? `<button id="brain-open-direct-btn" class="mini-btn primary-text" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_CHAT_BUBBLE, "开始单聊")}</button>` : ""}
              <button id="brain-open-external-btn" class="mini-link-btn" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_OPEN, "其他外部 API/CLI")}</button>
            </div>
            <div class="brain-footer-right">
              <button id="modal-cancel-btn" class="btn" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_CLOSE, "取消")}</button>
              ${activeTab === "mcp" && bModal.geminiEditor.open
                ? `<button id="gem-policy-save" class="btn primary" type="button" ${bModal.geminiEditor.busy || !bModal.geminiEditor.data ? "disabled" : ""}>${btnLabel(uiIcons.ICON_SAVE, "保存额度与知识库")}</button>`
                : `<button id="brain-save-btn" class="btn primary" type="button" ${saving ? "disabled" : ""}>${saving ? `${ICON_SPIN}<span class="btn-text">${tHtml("保存中...")}</span>` : btnLabel(uiIcons.ICON_SAVE, "保存")}</button>`}
            </div>
          </div>
        </div>
      </div>
    `;
  }
  if (modal.kind === "chat-filter-config") {
    const cfModal = modal;
    const allItems = buildAllChatPlatformFilterPills(state).filter((p) => p.id !== "all" && (p.id !== "group" || isMobilePlatform(state.platform)));
    const byId = new Map(allItems.map((p) => [p.id, p]));
    const hiddenSet = new Set(cfModal.hiddenDraft);
    const orderedIds = [
      ...cfModal.orderDraft.filter((id) => byId.has(id)),
      ...allItems.map((p) => p.id).filter((id) => !cfModal.orderDraft.includes(id)),
    ];
    const rowsHtml = orderedIds
      .map((id) => {
        const item = byId.get(id)!;
        const checked = !hiddenSet.has(id);
        return `
          <div class="filter-cfg-row" data-filter-id="${escapeHtml(id)}">
            <label class="filter-cfg-check">
              <input class="setting-checkbox" type="checkbox" data-filter-toggle-id="${escapeHtml(id)}" ${checked ? "checked" : ""} />
              <span class="filter-cfg-name">${escapeHtml(item.label)}</span>
              <span class="filter-cfg-count">${tHtml("{0} 项", item.count)}</span>
            </label>
            <button type="button" class="filter-grip" aria-label="${escapeHtml(item.label)} · ${tHtml("长按拖动排序")}" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" title="${tHtml("长按拖动排序")} · Alt+↑/↓">${ICON_GRIP_SIX}</button>
          </div>
        `;
      })
      .join("");
    return `
      <div class="${modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card filter-cfg-modal-card">
          <div class="modal-title">${tHtml("会话分类")}</div>
          <div class="filter-cfg-list">${rowsHtml}</div>
          <div class="modal-footer brain-footer">
            <div class="brain-footer-left">
              <button id="chat-filter-reset-btn" class="mini-link-btn" type="button">${btnLabel(uiIcons.ICON_REFRESH, "恢复默认")}</button>
            </div>
            <div class="brain-footer-right">
              <button id="modal-cancel-btn" class="btn" type="button">${btnLabel(uiIcons.ICON_CLOSE, "取消")}</button>
              <button id="chat-filter-save-btn" class="btn primary" type="button">${btnLabel(uiIcons.ICON_SAVE, "保存")}</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }
  if (modal.kind === "external-agents") {
    const eModal = modal;
    const saving = Boolean(eModal.saving);
    const agents = state.externalAgents ?? [];
    const presetsHtml = EXTERNAL_AGENT_PRESETS.map(
      (p, idx) =>
        `<button class="skill-preset-chip" data-ext-preset-idx="${idx}" type="button" ${saving ? "disabled" : ""}>+ ${escapeHtml(t(p.label))}</button>`
    ).join("");
    const listHtml =
      agents.length === 0
        ? `<div class="group-picker-empty">${tHtml("还没有 API 或 CLI 成员。可使用预设或手动添加。")}</div>`
        : agents
            .map((ext) => {
              const desc =
                ext.kind === "openai_api"
                  ? `${ext.model} · ${ext.baseUrl}`
                  : `${ext.command} ${ext.args.join(" ")}`.trim();
              const isRemote = isRemoteHostedAgent(state, ext);
              const badges = [
                ext.supportsVision ? `<span class="ext-cap-badge">${tHtml("视觉")}</span>` : "",
                ext.enableComputerUse ? `<span class="ext-cap-badge cu">${tHtml("控电脑")}</span>` : "",
                renderExternalAgentLocationBadges(state, ext),
              ]
                .filter(Boolean)
                .join("");
              return `
                <div class="ext-agent-card">
                  <div class="ext-agent-main">
                    ${renderMemberAvatarNode(state, undefined, ext.name, "mini", ext.kind)}
                    <div class="ext-agent-meta">
                      <div class="ext-agent-name">${escapeHtml(ext.name)} ${badges}</div>
                      <div class="ext-agent-sub">${escapeHtml(desc)}</div>
                    </div>
                  </div>
                  <div class="skill-card-ops">
                    <button class="mini-btn primary-text" data-ext-direct-id="${escapeHtml(ext.id)}" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_CHAT_BUBBLE, "单聊")}</button>
                    ${isRemote ? "" : `<button class="mini-btn" data-edit-ext-id="${escapeHtml(ext.id)}" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_EDIT, "编辑")}</button>`}
                    <button class="mini-btn danger-text" data-delete-ext-id="${escapeHtml(ext.id)}" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_TRASH, "删除")}</button>
                  </div>
                </div>
              `;
            })
            .join("");

    const isDesktop = !isMobilePlatform(state.platform);
    const fetchingModels = Boolean(eModal.fetchingModels);
    const modelOptionsHtml =
      eModal.fetchedModels.length > 0
        ? `
          <select id="ext-agent-model-select" class="modal-input ext-model-select" ${saving || fetchingModels ? "disabled" : ""}>
            <option value="">${tHtml("选择模型（共 {0} 个）", eModal.fetchedModels.length)}</option>
            ${eModal.fetchedModels
              .map(
                (m) =>
                  `<option value="${escapeHtml(m)}" ${eModal.modelDraft === m ? "selected" : ""}>${escapeHtml(m)}</option>`
              )
              .join("")}
          </select>
        `
        : "";

    const fieldsHtml =
      eModal.formKind === "openai_api"
        ? `
          <input id="ext-agent-url-input" class="modal-input" maxlength="260" placeholder="${tHtml("Base URL（例如 https://api.deepseek.com/v1 或 http://127.0.0.1:11434/v1）")}" value="${escapeHtml(eModal.baseUrlDraft)}" ${saving ? "disabled" : ""} />
          <input id="ext-agent-key-input" class="modal-input" maxlength="512" type="password" placeholder="${tHtml("API Key（本机 Ollama 可留空）")}" value="${escapeHtml(eModal.apiKeyDraft)}" ${saving ? "disabled" : ""} />
          <div class="ext-model-row">
            <input id="ext-agent-model-input" class="modal-input" maxlength="120" placeholder="${tHtml("模型名称（例如 gpt-4o / deepseek-chat / qwen2.5:14b）")}" value="${escapeHtml(eModal.modelDraft)}" ${saving ? "disabled" : ""} />
            <button id="ext-agent-fetch-models-btn" class="mini-btn" type="button" ${saving || fetchingModels ? "disabled" : ""}>${busyBtnLabel(fetchingModels, "拉取中...", uiIcons.ICON_REFRESH, "拉取模型")}</button>
          </div>
          ${modelOptionsHtml}
          <div class="ext-caps-row">
            <label class="modal-check-row ext-cap-check">
              <input id="ext-agent-vision-checkbox" class="setting-checkbox" type="checkbox" ${eModal.supportsVisionDraft ? "checked" : ""} ${saving ? "disabled" : ""} />
              <span>${tHtml("支持视觉识图 (Vision)")}</span>
            </label>
            ${isDesktop ? `
              <label class="modal-check-row ext-cap-check">
                <input id="ext-agent-cu-checkbox" class="setting-checkbox" type="checkbox" ${eModal.enableComputerUseDraft ? "checked" : ""} ${saving ? "disabled" : ""} />
                <span>${tHtml("启用控制电脑 (Computer Use)")}</span>
              </label>
            ` : ""}
          </div>
        `
        : `
          <input id="ext-agent-cmd-input" class="modal-input" maxlength="260" placeholder="${tHtml("CLI 命令（例如 claude / codex / gemini）")}" value="${escapeHtml(eModal.commandDraft)}" ${saving ? "disabled" : ""} />
          <input id="ext-agent-args-input" class="modal-input" maxlength="400" placeholder="${tHtml("命令参数，空格分隔（例如 -p 或 exec {prompt}；无 {prompt} 时走 stdin）")}" value="${escapeHtml(eModal.argsDraft)}" ${saving ? "disabled" : ""} />
          <div class="ext-model-row">
            <input id="ext-agent-model-input" class="modal-input" maxlength="120" placeholder="${tHtml("模型名称（选填，留空使用 CLI 默认模型）")}" value="${escapeHtml(eModal.modelDraft)}" ${saving ? "disabled" : ""} />
            <button id="ext-agent-fetch-models-btn" class="mini-btn" type="button" ${saving || fetchingModels || !eModal.commandDraft.trim() ? "disabled" : ""}>${busyBtnLabel(fetchingModels, "拉取中...", uiIcons.ICON_REFRESH, "拉取模型")}</button>
          </div>
          ${modelOptionsHtml}
          ${(() => {
            const matched = eModal.cliModels.find((m) => m.id === eModal.modelDraft.trim()) ?? eModal.cliModels.find((m) => m.isDefault) ?? eModal.cliModels[0];
            const efforts = matched?.supportedEfforts ?? [];
            if (efforts.length === 0 && !eModal.reasoningEffortDraft) return "";
            const opts = efforts.length > 0 ? efforts : ["low", "medium", "high"];
            return `<select id="ext-agent-effort-select" class="modal-input ext-model-select" ${saving ? "disabled" : ""}>
              <option value="">${tHtml("推理档位：默认")}</option>
              ${opts.map((ef) => `<option value="${escapeHtml(ef)}" ${eModal.reasoningEffortDraft === ef ? "selected" : ""}>${tHtml("推理档位：{0}", escapeHtml(ef))}</option>`).join("")}
            </select>`;
          })()}
          <input id="ext-agent-workdir-input" class="modal-input" maxlength="260" placeholder="${tHtml("工作目录（选填，例如 /Users/name/project）")}" value="${escapeHtml(eModal.workdirDraft)}" ${saving ? "disabled" : ""} />
        `;

    return `
      <div class="${modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card group-knowledge-modal-card">
          <div class="modal-title">${tHtml("外部 API / 本地 CLI 成员")}</div>
          <div class="modal-desc">${tHtml("配置额外的 OpenAI 兼容接口或本地 CLI（如 Claude Code / Codex）。")}</div>
          <div class="ext-agent-list">${listHtml}</div>
          <div class="skill-presets-row">
            <span class="skill-presets-label">${tHtml("快速填充：")}</span>
            ${presetsHtml}
          </div>
          <div class="skill-editor-box">
            <div class="ext-form-head">
              <span class="skill-editor-title">${eModal.editingId ? t("编辑成员") : t("新增直连成员")}</span>
              <div class="ext-kind-switch">
                <button class="mini-btn ${eModal.formKind === "openai_api" ? "primary-text" : ""}" data-ext-kind="openai_api" type="button" ${saving ? "disabled" : ""}>OpenAI API</button>
                <button class="mini-btn ${eModal.formKind === "local_cli" ? "primary-text" : ""}" data-ext-kind="local_cli" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_TERMINAL, "本地 CLI")}</button>
              </div>
            </div>
            <input id="ext-agent-name-input" class="modal-input" maxlength="40" placeholder="${tHtml("显示名称（如：GPT-4o / Claude-Code / DeepSeek）")}" value="${escapeHtml(eModal.nameDraft)}" ${saving ? "disabled" : ""} />
            ${fieldsHtml}
            <div class="skill-editor-actions">
              ${eModal.editingId ? `<button id="ext-agent-cancel-edit-btn" class="mini-btn" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_CLOSE, "取消编辑")}</button>` : ""}
              <button id="ext-agent-save-btn" class="mini-btn primary-text" type="button" ${saving ? "disabled" : ""}>${busyBtnLabel(saving, "保存中...", uiIcons.ICON_SAVE, eModal.editingId ? "更新成员" : "保存成员")}</button>
            </div>
          </div>
          ${eModal.error ? `<div id="modal-error-box" class="update-error-box" role="alert">${escapeHtml(tBackend(eModal.error))}</div>` : ""}
          <div class="modal-footer">
            <button id="modal-cancel-btn" class="btn primary" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_CHECK, "完成")}</button>
          </div>
        </div>
      </div>
    `;
  }
  if (modal.kind === "proxy-pool") {
    const ppModal = modal;
    const pools = state.proxyPools ?? [];
    const saving = Boolean(ppModal.saving || ppModal.relaySaving);
    const testing = Boolean(ppModal.testing);
    const subFetching = Boolean(ppModal.subFetching);
    const busyPool = saving || testing || subFetching || Boolean(ppModal.assigningFastest);
    const editing = Boolean(ppModal.poolId);
    const poolAccounts = state.accounts;
    const providerMap = new Map(state.providers.map(p => [p.id, p]));
    const isDesktop = !isMobilePlatform(platform);
    const activeTab = ppModal.sourceTab;
    const testTargetProviderId = resolveProxyPoolTestProviderId(
      ppModal.selectedAccounts,
      provider.id,
      activeTab === "sub",
      state.providers
    );
    const testTarget = providerMap.get(testTargetProviderId);
    const testTargetShortName = testTarget ? localizeProviderShortName(testTarget) : testTargetProviderId;
    const manualCount = ppModal.proxiesDraft
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => s && !s.startsWith("#")).length;
    const filterTerms = ppModal.subFilterDraft
      .split(/[|,，\s]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const matchesSubFilter = (name: string) =>
      filterTerms.length === 0 || filterTerms.some((term) => name.toLowerCase().includes(term));
    const visibleSubNodes = ppModal.subNodes.filter((n) => matchesSubFilter(n.name));
    const enabledSubCount = ppModal.subNodes.filter((n) => n.enabled).length;
    const hasSubLatencies = Object.keys(ppModal.subTestMap ?? {}).length > 0;
    const renderSubLatency = (n: SubscriptionNode) => {
      if (testing && n.enabled) {
        return `<span class="pool-sub-latency pending">${tHtml("测速中")}</span>`;
      }
      const result = ppModal.subTestMap?.[n.id];
      if (!result) return "";
      if (result.ok) {
        const cls = result.latencyMs < 300 ? "fast" : result.latencyMs <= 1000 ? "medium" : "slow";
        return `<span class="pool-sub-latency ${cls}" title="${escapeHtml(result.message || `${result.latencyMs}ms`)}">${result.latencyMs}ms</span>`;
      }
      const shortErr = /403|451|受限|封锁|拦截/.test(result.message)
        ? t("受限")
        : /429|限流/.test(result.message)
          ? t("限流")
          : /407|鉴权/.test(result.message)
            ? t("鉴权")
            : /\btimeout\b(?!\s*=)|超时/i.test(result.message)
              ? t("超时")
              : t("失败");
      return `<span class="pool-sub-latency err" title="${escapeHtml(result.message)}">${shortErr}</span>`;
    };

    const relayPool = ppModal.relayPoolIdDraft
      ? pools.find((p) => p.id === ppModal.relayPoolIdDraft) ?? null
      : null;
    const relayPoolNodeOpts = relayPool
      ? [
          ...(relayPool.subscriptionNodes ?? [])
            .filter((n) => n.enabled)
            .map((n) => ({
              id: n.id,
              label: `[${n.protocol.toUpperCase()}] ${n.name}`,
            })),
          ...relayPool.proxies.map((p) => ({
            id: `manual:${p}`,
            label: t("[手动] {0}", p),
          })),
        ]
      : [];
    const relayBusy = busyPool;
    const poolContent = `
          ${
            isDesktop
              ? `
              <details id="pool-global" class="pool-options" ${ppModal.relayOpen ? "open" : ""}>
                <summary>${tHtml("全局前置代理")}<span>${ppModal.relayEnabledDraft ? tHtml("已开启") : tHtml("未开启")}</span></summary>
                <div class="relay-proxy-card">
                  <div class="relay-proxy-head">
                    <label class="relay-proxy-title-row">
                      <input id="relay-enabled-checkbox" type="checkbox" ${ppModal.relayEnabledDraft ? "checked" : ""} ${relayBusy ? "disabled" : ""} />
                      <span>${tHtml("启用前置代理")}</span>
                    </label>
                    <button id="relay-save-btn" class="btn mini-test-btn" type="button" ${relayBusy ? "disabled" : ""}>${busyBtnLabel(relayBusy, "保存中...", uiIcons.ICON_SAVE, "保存全局设置")}</button>
                  </div>
                  ${ppModal.relayEnabledDraft ? `<div class="relay-proxy-grid">
                    <div>
                      <label class="modal-desc" for="relay-pool-select">${tHtml("节点来源")}</label>
                      <select id="relay-pool-select" class="modal-input modal-select" ${relayBusy ? "disabled" : ""}>
                        <option value="" ${!relayPool ? "selected" : ""}>${tHtml("手填节点地址")}</option>
                        ${pools
                          .map(
                            (p) =>
                              `<option value="${escapeHtml(p.id)}" ${ppModal.relayPoolIdDraft === p.id ? "selected" : ""}>${tHtml("代理池 · {0}", escapeHtml(p.name))}</option>`
                          )
                          .join("")}
                      </select>
                    </div>
                    ${
                      relayPool
                        ? `
                          <div>
                            <label class="modal-desc" for="relay-node-select">${tHtml("前置池内节点（可选）")}</label>
                            <select id="relay-node-select" class="modal-input modal-select" ${relayBusy ? "disabled" : ""}>
                              <option value="" ${!ppModal.relayNodeIdDraft ? "selected" : ""}>${tHtml("自动选择池内首个可用节点")}</option>
                              ${relayPoolNodeOpts
                                .map(
                                  (opt) =>
                                    `<option value="${escapeHtml(opt.id)}" ${ppModal.relayNodeIdDraft === opt.id ? "selected" : ""}>${escapeHtml(opt.label)}</option>`
                                )
                                .join("")}
                            </select>
                          </div>
                        `
                        : `
                          <div>
                            <label class="modal-desc" for="relay-manual-url-input">${tHtml("手填节点地址")}</label>
                            <input id="relay-manual-url-input" class="modal-input" maxlength="512" placeholder="http:// / https:// / socks5://..." value="${escapeHtml(ppModal.relayManualUrlDraft)}" autocomplete="off" spellcheck="false" ${relayBusy ? "disabled" : ""} />
                          </div>
                        `
                    }
                  </div>
                  <label class="pool-bypass-tun-row" style="margin-top:0">
                    <input id="relay-bypass-tun-checkbox" type="checkbox" ${ppModal.relayBypassTunDraft ? "checked" : ""} ${relayBusy ? "disabled" : ""} />
                    <span>${tHtml("前置节点绕过系统 TUN")}</span>
                  </label>` : ""}
                  <label class="pool-bypass-tun-row" style="margin-top:0">
                    <input id="relay-enable-ipv6-checkbox" type="checkbox" ${ppModal.relayEnableIpv6Draft ? "checked" : ""} ${relayBusy ? "disabled" : ""} />
                    <span>${tHtml("启用 IPv6")}</span>
                  </label>
                  ${ppModal.relayError ? `<div class="update-error-box" role="alert">${escapeHtml(tBackend(ppModal.relayError))}</div>` : ""}
                  ${ppModal.relaySavedMsg ? `<div class="relay-proxy-status">${escapeHtml(tBackend(ppModal.relaySavedMsg))}</div>` : ""}
                </div>
              </details>
              `
              : ""
          }
          ${
            pools.length > 0
              ? `
                <input id="pool-search" class="modal-input" type="search" placeholder="${tHtml("搜索代理池或节点")}" value="${escapeHtml(ppModal.poolQuery ?? "")}" />
                <div class="pool-tabs-row">
                  ${pools
                    .map((p) => {
                      const cnt = p.proxies.length + (p.subscriptionNodes ?? []).filter((n) => n.enabled).length;
                      return `<button class="pool-tab-btn ${ppModal.poolId === p.id ? "active" : ""}" ${poolMatches(p, ppModal.poolQuery?.trim().toLowerCase() ?? "") ? "" : "hidden"} data-select-pool="${escapeHtml(p.id)}" type="button" ${busyPool ? "disabled" : ""}>${escapeHtml(p.name)} <span>(${cnt})</span></button>`;
                    })
                    .join("")}
                  <button id="pool-new-tab-btn" class="pool-tab-btn ${!ppModal.poolId ? "active" : ""}" type="button" ${busyPool ? "disabled" : ""}>${btnLabel(uiIcons.ICON_PLUS, "新建代理池")}</button>
                </div>
              `
              : ""
          }
          <div class="proxy-pool-grid">
            <div class="proxy-pool-col">
              <label class="modal-desc" for="pool-name-input">${tHtml("代理池名称")}</label>
              <input id="pool-name-input" class="modal-input" maxlength="40" placeholder="${tHtml("例如：美西住宅池")}" value="${escapeHtml(ppModal.nameDraft)}" ${saving ? "disabled" : ""} />
              <div class="pool-source-box">
                <div class="pool-source-header">
                  <div class="pool-source-tabs" role="tablist">
                    <button class="pool-source-tab ${activeTab === "sub" ? "active" : ""}" data-pool-source-tab="sub" type="button" role="tab" aria-selected="${activeTab === "sub"}" ${busyPool ? "disabled" : ""}>${tHtml("订阅节点")} <span>(${enabledSubCount})</span></button>
                    <button class="pool-source-tab ${activeTab === "manual" ? "active" : ""}" data-pool-source-tab="manual" type="button" role="tab" aria-selected="${activeTab === "manual"}" ${busyPool ? "disabled" : ""}>${tHtml("手动节点")} <span id="pool-manual-count">(${manualCount})</span></button>
                  </div>
                  <button id="pool-test-btn" class="btn mini-test-btn" type="button" title="${escapeHtml(t("按「{0}」入口真实测速", testTargetShortName))}" ${busyPool ? "disabled" : ""}>${busyBtnLabel(testing, "测速中...", uiIcons.ICON_BOLT, "测速")}</button>
                </div>
                ${
                  activeTab === "sub"
                    ? `
                      <div class="sync-inline-row">
                        <input id="pool-sub-url-input" class="modal-input" maxlength="2048" placeholder="${tHtml("订阅链接或节点地址")}" value="${escapeHtml(ppModal.subUrlDraft)}" autocomplete="off" spellcheck="false" ${busyPool ? "disabled" : ""} />
                        <button id="pool-sub-fetch-btn" class="btn mini-test-btn" type="button" ${busyPool ? "disabled" : ""}>${busyBtnLabel(subFetching, "解析中...", uiIcons.ICON_UPDATE, "导入")}</button>
                      </div>
                      ${
                        ppModal.subError
                          ? `<div class="update-error-box pool-sub-error" role="alert">${escapeHtml(tBackend(ppModal.subError))}</div>`
                          : ""
                      }
                      ${
                        ppModal.subNodes.length > 0
                          ? `
                            <div class="sync-inline-row pool-sub-filter-row">
                              <input id="pool-sub-filter-input" class="modal-input" maxlength="80" placeholder="${tHtml("按地区/关键词过滤，如：美国|日本|新加坡")}" value="${escapeHtml(ppModal.subFilterDraft)}" ${busyPool ? "disabled" : ""} />
                              <button id="pool-sub-select-matched-btn" class="mini-link-btn" type="button" ${busyPool ? "disabled" : ""}>${btnLabel(uiIcons.ICON_CHECK_ALL, "仅选匹配")}</button>
                              <button id="pool-sub-select-all-btn" class="mini-link-btn" type="button" ${busyPool ? "disabled" : ""}>${btnLabel(uiIcons.ICON_CHECK_ALL, "全选")}</button>
                              <button id="pool-sub-clear-btn" class="mini-link-btn" type="button" ${busyPool ? "disabled" : ""}>${btnLabel(uiIcons.ICON_CLEAR, "清空")}</button>
                              ${hasSubLatencies ? `<button id="pool-sub-keep-ok-btn" class="mini-link-btn" type="button" ${busyPool ? "disabled" : ""}>${btnLabel(uiIcons.ICON_CHECK_ALL, "仅留可用")}</button><button id="pool-sub-sort-btn" class="mini-link-btn" type="button" ${busyPool ? "disabled" : ""}>${btnLabel(uiIcons.ICON_SORT, "按延迟")}</button>` : ""}
                            </div>
                            <div class="pool-sub-list">
                              ${
                                visibleSubNodes.length === 0
                                  ? `<div class="modal-hint">${tHtml("无匹配「{0}」的节点", escapeHtml(ppModal.subFilterDraft))}</div>`
                                  : visibleSubNodes
                                      .map(
                                        (n) => `
                                      <label class="pool-sub-item ${n.enabled ? "checked" : ""}">
                                        <input type="checkbox" data-sub-node-id="${escapeHtml(n.id)}" ${n.enabled ? "checked" : ""} ${busyPool ? "disabled" : ""} />
                                        <span class="pool-proto-tag">${escapeHtml(n.protocol.toUpperCase())}</span>
                                        <span class="pool-sub-name" title="${escapeHtml(`${n.server}:${n.port}`)}">${escapeHtml(n.name)}</span>
                                        ${renderSubLatency(n)}
                                      </label>
                                    `
                                      )
                                      .join("")
                              }
                            </div>
                          `
                          : ""
                      }
                    `
                    : `
                      <textarea id="pool-proxies-input" class="modal-input pool-textarea" rows="3" placeholder="${tHtml("每行一个地址，例如 socks5://127.0.0.1:1080")}" spellcheck="false" ${saving ? "disabled" : ""}>${escapeHtml(ppModal.proxiesDraft)}</textarea>

                      ${
                        ppModal.testResults && ppModal.testResults.length > 0
                          ? `<div class="pool-test-list">
                              ${ppModal.testResults
                                .map(
                                  (r) =>
                                    `<div class="pool-test-item ${r.ok ? "ok" : "err"}"><span class="pool-test-url">${escapeHtml(r.proxy)}</span><span>${r.ok ? `${r.latencyMs}ms` : escapeHtml(r.message)}</span></div>`
                                )
                                .join("")}
                            </div>`
                          : ""
                      }
                    `
                }
              </div>
              ${ppModal.error ? `<div id="modal-error-box" class="update-error-box" role="alert">${escapeHtml(tBackend(ppModal.error))}</div>` : ""}

            </div>
            <div class="proxy-pool-col">
              <div class="pool-label-row">
                <span class="modal-desc">${tHtml("绑定账号（{0}/{1}）", ppModal.selectedAccounts.length, poolAccounts.length)}</span>
                <div class="pool-quick-actions">
                  <button id="pool-assign-fastest-btn" class="mini-link-btn" type="button" title="${escapeHtml(ppModal.poolId ? t("测速全部节点并按延迟错开分配给勾选账号") : t("请先保存代理池后再一键分配"))}" ${busyPool || !ppModal.poolId || ppModal.selectedAccounts.length === 0 ? "disabled" : ""}>${busyBtnLabel(Boolean(ppModal.assigningFastest), "分配中...", uiIcons.ICON_BOLT, "选最快分配")}</button>
                  <button id="pool-select-all-btn" class="mini-link-btn" type="button" ${busyPool ? "disabled" : ""}>${btnLabel(uiIcons.ICON_CHECK_ALL, "全选")}</button>
                  <button id="pool-select-unassigned-btn" class="mini-link-btn" type="button" ${busyPool ? "disabled" : ""}>${btnLabel(uiIcons.ICON_CHECK_ALL, "仅未配代理")}</button>
                  <button id="pool-clear-select-btn" class="mini-link-btn" type="button" ${busyPool ? "disabled" : ""}>${btnLabel(uiIcons.ICON_CLEAR, "清空")}</button>
                </div>
              </div>
              ${ppModal.fastestNotice ? `<div class="sync-summary-box">${escapeHtml(ppModal.fastestNotice)}</div>` : ""}
              <div class="pool-account-list">
                ${
                  poolAccounts.length === 0
                    ? `<div class="modal-hint">${tHtml("暂无可绑定账号")}</div>`
                    : poolAccounts
                        .map((acc) => {
                          const checked = ppModal.selectedAccounts.some((k) => isSameKey(k, acc));
                          const platform = providerMap.get(acc.providerId);
                          const platformName = escapeHtml(platform ? localizeProviderShortName(platform) : acc.providerId);
                          const currentPoolObj = ppModal.poolId
                            ? pools.find((p) => p.id === ppModal.poolId)
                            : undefined;
                          const pinnedName =
                            acc.proxyPoolId === ppModal.poolId && currentPoolObj
                              ? resolvePoolNodeDisplayName(currentPoolObj, acc.proxyPoolNodeId)
                              : null;
                          const otherPool =
                            acc.proxyPoolId && acc.proxyPoolId !== ppModal.poolId
                              ? pools.find((p) => p.id === acc.proxyPoolId)?.name
                              : null;
                          const badge = otherPool
                            ? `<span class="pool-acc-tag">${tHtml("池:{0}", escapeHtml(otherPool))}</span>`
                            : pinnedName
                              ? `<span class="pool-acc-tag" title="${tHtml("已在账号设置中固定此节点")}">${tHtml("固定:{0}", escapeHtml(pinnedName))}</span>`
                              : acc.proxyUrl
                                ? `<span class="pool-acc-tag">${tHtml("独立代理")}</span>`
                                : "";
                          return `
                            <label class="pool-account-item ${checked ? "checked" : ""}">
                              <input type="checkbox" data-pool-account-provider="${escapeHtml(acc.providerId)}" data-pool-account-uuid="${escapeHtml(acc.uuid)}" ${checked ? "checked" : ""} ${busyPool ? "disabled" : ""} />
                              <span class="pool-account-logo" role="img" title="${platformName}" aria-label="${platformName}">
                                ${platform ? renderProviderLogo(platform) : ICON_PROXY_STATUS}
                              </span>
                              <span class="pool-acc-name">${escapeHtml(localizeAccountAlias(acc.alias))}</span>
                              ${badge}
                            </label>
                          `;
                        })
                        .join("")
                }
              </div>
              <details id="pool-advanced" class="pool-options" ${ppModal.advancedOpen ? "open" : ""}>
                <summary>${tHtml("高级选项")}</summary>
                <div class="proxy-pool-col">
              <label class="modal-desc" for="pool-timezone-input">${tHtml("默认时区")}</label>
              <input id="pool-timezone-input" class="modal-input" maxlength="64" placeholder="${tHtml("如 Asia/Shanghai，仅用于新绑定的账号")}" value="${escapeHtml(ppModal.timezoneDraft)}" ${saving ? "disabled" : ""} />
              <div class="account-help" role="group" aria-label="${tHtml("常用时区")}">
                <div class="preset-chips">
                  ${TIMEZONE_PRESETS.map(
                    (p) =>
                      `<button class="preset-chip" data-pool-timezone-preset="${escapeHtml(p.value)}" type="button" ${saving ? "disabled" : ""}>${escapeHtml(t(p.label))}</button>`
                  ).join("")}
                </div>
              </div>
              ${isDesktop ? `<label class="pool-bypass-tun-row">
                <input id="pool-bypass-tun-checkbox" type="checkbox" ${ppModal.bypassTunDraft ? "checked" : ""} ${saving ? "disabled" : ""} />
                <span>${tHtml("本池节点绕过系统 TUN")}</span>
              </label>` : `<label class="pool-bypass-tun-row">
                <input id="pool-enable-ipv6-checkbox" type="checkbox" ${ppModal.relayEnableIpv6Draft ? "checked" : ""} ${saving ? "disabled" : ""} />
                <span>${tHtml("启用 IPv6")}</span>
              </label>`}
              <label class="pool-bypass-tun-row">
                <input id="pool-dynamic-rotating-checkbox" type="checkbox" ${ppModal.dynamicRotatingDraft ? "checked" : ""} ${saving ? "disabled" : ""} />
                <span>${tHtml("动态 IP（按请求或连接轮换）")}</span>
              </label>
                      <div class="modal-hint">${tHtml("支持纯动态入口（如 socks5://user:pass@host:1000）及模板占位符：{0}（按账号粘性会话，可一键换 IP）、{1}（按连接随机换 IP）", "<code>{session}</code>", "<code>{rand}</code>")}</div>
              <div class="modal-hint">${tHtml(
                "支持端口区间与 Resin 粘性会话模板：用户名可用 {0}（自动派生为 {1}）、{2}、{3}、{4}。故障时自动切换池内节点，全部不可用时拦截保护不走直连。",
                "<code>{account}</code>",
                `<code>${tHtml("平台.账号ID")}</code>`,
                "<code>{provider}</code>",
                "<code>{short_uuid}</code>",
                "<code>{alias}</code>"
              )}</div>
                </div>
              </details>
            </div>
          </div>
          <div class="modal-footer">
            ${editing ? `<button id="pool-delete-btn" class="btn danger-outline left-action" type="button" ${busyPool ? "disabled" : ""}>${btnLabel(uiIcons.ICON_TRASH, "删除此池")}</button>` : ""}
            ${ppModal.settingsDraft ? "" : `<button id="modal-cancel-btn" class="btn" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_CLOSE, "取消")}</button>`}
            <button id="modal-confirm-btn" class="btn primary" type="button" ${busyPool ? "disabled" : ""}>${busyBtnLabel(saving, "保存中...", uiIcons.ICON_SAVE, "保存并应用")}</button>
          </div>
    `;
    if (ppModal.settingsDraft) {
      return renderSettingsPage(ppModal.settingsDraft, { tab: "pools", html: poolContent, busy: busyPool });
    }
    return `
      <div class="${modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card proxy-pool-modal">
          <div class="modal-title">${tHtml("代理池")}</div>
          ${poolContent}
        </div>
      </div>
    `;
  }
  if (modal.kind === "custom-provider") {
    const cpModal = modal;
    const saving = Boolean(cpModal.saving);
    const customList: CustomProviderRecord[] = state.customProviders ?? [];
    return `
      <div class="${modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card group-knowledge-modal-card">
          <div class="modal-title">${tHtml("自定义隔离网页站点")}</div>
          <div class="modal-desc">${tHtml("添加任意 AI 网站（需 HTTPS），享受多号 Cookie 隔离与独立代理路由。")}</div>
          <div class="skill-presets-row custom-site-presets">
            <span class="skill-presets-label">${tHtml("常用站点预设：")}</span>
            ${CUSTOM_SITE_PRESETS.map(
              (preset, idx) =>
                `<button class="preset-chip" data-custom-site-preset="${idx}" type="button" ${saving ? "disabled" : ""}>${escapeHtml(preset.name)}</button>`
            ).join("")}
          </div>
          <div class="skill-editor-box">
            <div class="sync-inline-row">
              <input id="custom-site-name" class="modal-input" maxlength="32" placeholder="${tHtml("站点名称（如 ChatGPT）")}" value="${escapeHtml(cpModal.nameDraft)}" ${saving ? "disabled" : ""} />
              <input id="custom-site-short" class="modal-input" maxlength="12" placeholder="${tHtml("简称（如 GPT）")}" value="${escapeHtml(cpModal.shortNameDraft)}" ${saving ? "disabled" : ""} />
            </div>
            <input id="custom-site-url" class="modal-input" maxlength="256" placeholder="${tHtml("入口网址（如 https://chatgpt.com/）")}" value="${escapeHtml(cpModal.entryUrlDraft)}" ${saving ? "disabled" : ""} />
            <input id="custom-site-hosts" class="modal-input" maxlength="256" placeholder="${tHtml("附加 OAuth 登录域名（逗号分隔，如 accounts.google.com，可选）")}" value="${escapeHtml(cpModal.allowedHostsDraft)}" ${saving ? "disabled" : ""} />
            <div class="skill-editor-actions">
              <button id="custom-site-save-btn" class="btn primary" type="button" ${saving ? "disabled" : ""}>${busyBtnLabel(saving, "添加中...", uiIcons.ICON_PLUS, "添加自定义站点")}</button>
            </div>
          </div>
          ${
            customList.length > 0
              ? `<div class="ext-agent-list">
                  ${customList
                    .map(
                      (cp) => `
                    <div class="ext-agent-item">
                      <div class="ext-agent-main">
                        <div class="ext-agent-title">
                          <span>${escapeHtml(cp.name)}</span>
                          <span class="group-provider-tag" style="background:${customProviderBadgeColor(cp.id)};color:#fff">${escapeHtml(cp.shortName)}</span>
                        </div>
                        <div class="ext-agent-sub">${escapeHtml(cp.entryUrl)}</div>
                      </div>
                      <button class="mini-btn danger" data-delete-custom-provider="${escapeHtml(cp.id)}" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_TRASH, "删除")}</button>
                    </div>
                  `
                    )
                    .join("")}
                </div>`
              : `<div class="modal-hint">${tHtml("暂未添加自定义站点")}</div>`
          }
          ${cpModal.error ? `<div id="modal-error-box" class="update-error-box" role="alert">${escapeHtml(tBackend(cpModal.error))}</div>` : ""}
          <div class="modal-footer">
            <button id="modal-cancel-btn" class="btn primary" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_CHECK, "完成")}</button>
          </div>
        </div>
      </div>
    `;
  }
  if (modal.kind === "prompt-templates") {
    const tModal = modal;
    const saving = Boolean(tModal.saving);
    const templates: PromptTemplate[] = state.promptTemplates ?? [];
    return `
      <div class="${modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card group-knowledge-modal-card">
          <div class="modal-title">${tHtml("Prompt 快捷指令模板")}</div>
          <div class="modal-desc">${tHtml("在聊天输入框键入")} <code>/</code> ${tHtml("即可按指令缩写过滤并一键插入模板内容。")}</div>
          <div class="tpl-list">
            ${
              templates.length === 0
                ? `<div class="modal-hint">${tHtml("还没有模板")}</div>`
                : templates
                    .map(
                      (t) => `
                    <div class="tpl-item">
                      <div class="tpl-item-main">
                        <div class="tpl-item-head">
                          <code class="tpl-shortcut">/${escapeHtml(t.shortcut)}</code>
                          <span class="tpl-title">${escapeHtml(t.title)}</span>
                        </div>
                        <div class="tpl-preview">${escapeHtml(t.content)}</div>
                      </div>
                      <div class="tpl-item-ops">
                        <button class="mini-btn" data-edit-tpl-id="${escapeHtml(t.id)}" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_EDIT, "编辑")}</button>
                        <button class="mini-btn danger" data-delete-tpl-id="${escapeHtml(t.id)}" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_TRASH, "删除")}</button>
                      </div>
                    </div>
                  `
                    )
                    .join("")
            }
          </div>
          <div class="skill-editor-box">
            <div class="ext-form-head">
              <span class="skill-editor-title">${tModal.editingId ? t("编辑模板") : t("新增模板")}</span>
            </div>
            <div class="sync-inline-row">
              <input id="tpl-shortcut-input" class="modal-input" maxlength="24" placeholder="${tHtml("指令缩写（如 sum / tr / code）")}" value="${escapeHtml(tModal.shortcutDraft)}" ${saving ? "disabled" : ""} />
              <input id="tpl-title-input" class="modal-input" maxlength="40" placeholder="${tHtml("模板名称（如 总结要点）")}" value="${escapeHtml(tModal.titleDraft)}" ${saving ? "disabled" : ""} />
            </div>
            <textarea id="tpl-content-input" class="modal-textarea" rows="3" maxlength="2000" placeholder="${tHtml("输入提示词正文内容…")}" ${saving ? "disabled" : ""}>${escapeHtml(tModal.contentDraft)}</textarea>
            <div class="skill-editor-actions">
              ${tModal.editingId ? `<button id="tpl-cancel-edit-btn" class="mini-btn" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_CLOSE, "取消编辑")}</button>` : ""}
              <button id="tpl-save-btn" class="btn primary" type="button" ${saving ? "disabled" : ""}>${busyBtnLabel(saving, "保存中...", uiIcons.ICON_SAVE, tModal.editingId ? "保存修改" : "新增模板")}</button>
            </div>
          </div>
          ${tModal.error ? `<div id="modal-error-box" class="update-error-box" role="alert">${escapeHtml(tBackend(tModal.error))}</div>` : ""}
          <div class="modal-footer">
            <button id="modal-cancel-btn" class="btn primary" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_CHECK, "完成")}</button>
          </div>
        </div>
      </div>
    `;
  }
  if (modal.kind === "notes-mobile") {
    const nm = modal;
    const notes = state.notes ?? [];
    const q = nm.query.trim().toLowerCase();
    const filtered = q
      ? notes.filter(
          (n) =>
            n.title.toLowerCase().includes(q) ||
            n.content.toLowerCase().includes(q) ||
            (n.tags ?? []).some((tg) => tg.toLowerCase().includes(q))
        )
      : notes;
    return `
      <div class="${modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card group-knowledge-modal-card">
          <div class="ext-form-head">
            <div class="modal-title">${tHtml("全局笔记本 ({0})", notes.length)}</div>
            <button id="notes-new-btn" class="btn primary" type="button">${btnLabel(uiIcons.ICON_PLUS, "+ 新建")}</button>
          </div>
          <label class="ai-note-toggle-row ${state.settings.aiNoteAccessEnabled ? "is-on" : ""}">
            <span class="ai-note-toggle-text">
              <strong>${tHtml("允许 AI 读写笔记本")}</strong>
              <small>${state.settings.aiNoteAccessEnabled ? tHtml("单聊 AI 可读取、新建或追加") : tHtml("关闭状态：AI 不会读取或修改笔记")}</small>
            </span>
            <input type="checkbox" class="setting-checkbox" data-ai-note-access-toggle="1" ${state.settings.aiNoteAccessEnabled ? "checked" : ""} />
          </label>
          <input id="notes-mobile-search-input" class="modal-input" placeholder="${tHtml("搜索标题、正文或标签")}" value="${escapeHtml(nm.query)}" />
          <div class="tpl-list">
            ${
              filtered.length === 0
                ? `<div class="modal-hint">${q ? t("未找到匹配的笔记") : t("暂无笔记")}</div>`
                : filtered
                    .map(
                      (n) => `
                  <div class="tpl-item" data-open-note-id="${escapeHtml(n.id)}" style="cursor:pointer;">
                    <div class="tpl-item-main">
                      <div class="tpl-item-head">
                        ${n.pinned ? `<span class="wx-note-pin">★</span>` : ""}
                        <span class="tpl-title">${escapeHtml(n.title)}</span>
                        <span class="wx-chat-time">${escapeHtml(formatShortTime(n.updatedAtMs))}</span>
                      </div>
                      <div class="tpl-preview">${escapeHtml(n.content.replace(/\s+/g, " ").trim().slice(0, 100))}</div>
                    </div>
                  </div>
                `
                    )
                    .join("")
            }
          </div>
          <div class="modal-footer">
            <button id="modal-cancel-btn" class="btn" type="button">${btnLabel(uiIcons.ICON_CLOSE, "关闭")}</button>
          </div>
        </div>
      </div>
    `;
  }
  if (modal.kind === "note-editor") {
    const nModal = modal;
    const saving = Boolean(nModal.saving);
    const isNew = !nModal.noteId;
    const canInsertChat = Boolean(state.activeAccount);
    const parsedTags = nModal.tagsDraft
      .split(/[,，、\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const previewMetaHtml =
      parsedTags.length > 0 || nModal.sourceLabelDraft
        ? `<div class="sync-inline-row">${parsedTags
            .map((tg) => `<span class="note-tag-pill">#${escapeHtml(tg)}</span>`)
            .join("")}${
            nModal.sourceLabelDraft
              ? `<span class="group-provider-tag" title="${escapeHtml(nModal.sourceLabelDraft)}">${escapeHtml(nModal.sourceLabelDraft)}</span>`
              : ""
          }</div>`
        : "";
    return `
      <div class="${modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card group-knowledge-modal-card note-editor-card">
          <div class="ext-form-head">
            <div class="modal-title">${escapeHtml(
              nModal.previewMode
                ? nModal.titleDraft.trim() || t("未命名笔记")
                : isNew
                ? t("新建笔记")
                : t("编辑笔记")
            )}</div>
            <div class="note-editor-head-ops">
              <button id="note-pin-toggle-btn" class="mini-btn ${nModal.pinnedDraft ? "primary-text" : ""}" type="button" ${saving ? "disabled" : ""}>${nModal.pinnedDraft ? t("★ 已置顶") : t("☆ 置顶")}</button>
              <button id="note-preview-toggle-btn" class="mini-btn" type="button">${btnLabel(nModal.previewMode ? uiIcons.ICON_EDIT : uiIcons.ICON_EYE, nModal.previewMode ? "编辑模式" : "Markdown 预览")}</button>
            </div>
          </div>
          ${
            nModal.previewMode
              ? `${previewMetaHtml}<div class="note-preview-box md-rendered">${renderMessageTextWithMentions(nModal.contentDraft || t("（暂无正文）"), [])}</div>`
              : `<input id="note-title-input" class="modal-input" maxlength="120" placeholder="${tHtml("标题（留空使用正文首行）")}" value="${escapeHtml(nModal.titleDraft)}" ${saving ? "disabled" : ""} />
          <div class="sync-inline-row">
            <input id="note-tags-input" class="modal-input" maxlength="200" placeholder="${tHtml("标签（逗号分隔，如：方案, 待办）")}" value="${escapeHtml(nModal.tagsDraft)}" ${saving ? "disabled" : ""} />
            ${nModal.sourceLabelDraft ? `<span class="group-provider-tag" title="${escapeHtml(nModal.sourceLabelDraft)}">${escapeHtml(nModal.sourceLabelDraft)}</span>` : ""}
          </div>
          <textarea id="note-content-input" class="modal-textarea note-content-textarea" rows="10" maxlength="50000" placeholder="${tHtml("输入笔记内容，支持 Markdown")}" ${saving ? "disabled" : ""}>${escapeHtml(nModal.contentDraft)}</textarea>`
          }
          ${nModal.error ? `<div id="modal-error-box" class="update-error-box" role="alert">${escapeHtml(tBackend(nModal.error))}</div>` : ""}
          <div class="note-linkage-row">
            <button id="note-copy-btn" class="mini-btn" type="button" ${!nModal.contentDraft.trim() ? "disabled" : ""}>${btnLabel(uiIcons.ICON_COPY, "复制正文")}</button>
            ${!isNew ? `<button id="note-export-md-btn" class="mini-btn" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_EXPORT, "导出 .md")}</button>` : ""}
            ${canInsertChat ? `<button id="note-insert-chat-btn" class="mini-btn primary-text" type="button" ${!nModal.contentDraft.trim() ? "disabled" : ""}>${btnLabel(uiIcons.ICON_SEND, "发给当前对话")}</button>` : ""}
            ${!isNew ? `<button id="note-delete-btn" class="mini-btn danger" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_TRASH, "删除")}</button>` : ""}
          </div>
          <div class="modal-footer">
            <button id="modal-cancel-btn" class="btn" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_CLOSE, "取消")}</button>
            <button id="note-save-btn" class="btn primary" type="button" ${saving ? "disabled" : ""}>${busyBtnLabel(saving, "保存中...", uiIcons.ICON_SAVE, "保存笔记")}</button>
          </div>
        </div>
      </div>
    `;
  }
  if (modal.kind === "note-picker") {
    const pModal = modal;
    const notes = state.notes ?? [];
    const q = pModal.query.trim().toLowerCase();
    const filtered = q
      ? notes.filter(
          (n) =>
            n.title.toLowerCase().includes(q) ||
            n.content.toLowerCase().includes(q) ||
            (n.tags ?? []).some((tg) => tg.toLowerCase().includes(q))
        )
      : notes;
    return `
      <div class="${modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card group-knowledge-modal-card">
          <div class="modal-title">${tHtml("从笔记本引用内容")}</div>
          <input id="note-picker-search-input" class="modal-input" placeholder="${tHtml("搜索笔记标题或关键字...")}" value="${escapeHtml(pModal.query)}" />
          <div class="tpl-list">
            ${
              filtered.length === 0
                ? `<div class="modal-hint">${q ? t("未找到匹配的笔记") : t("暂无可引用笔记")}</div>`
                : filtered
                    .map(
                      (n) => `
                  <div class="tpl-item">
                    <div class="tpl-item-main">
                      <div class="tpl-item-head">
                        ${n.pinned ? `<span class="wx-note-pin">★</span>` : ""}
                        <span class="tpl-title">${escapeHtml(n.title)}</span>
                      </div>
                      <div class="tpl-preview">${escapeHtml(n.content.replace(/\s+/g, " ").trim().slice(0, 100))}</div>
                    </div>
                    <div class="tpl-item-ops">
                      <button class="mini-btn primary-text" data-pick-note-id="${escapeHtml(n.id)}" type="button">${btnLabel(uiIcons.ICON_QUOTE, "引用")}</button>
                    </div>
                  </div>
                `
                    )
                    .join("")
            }
          </div>
          <div class="modal-footer">
            <button id="modal-cancel-btn" class="btn" type="button">${btnLabel(uiIcons.ICON_CLOSE, "关闭")}</button>
          </div>
        </div>
      </div>
    `;
  }
  if (modal.kind === "dashboard") {
    const dModal = modal;
    const enabledProvs = state.providers.filter((p) => !isUnsupportedProvider(p));
    const enabledSet = new Set(enabledProvs.map((p) => p.id));
    const provMap = new Map(enabledProvs.map((p) => [p.id, p]));
    const allAccs = state.accounts.filter((a) => enabledSet.has(a.providerId));
    const alerts = collectDashboardAlertItems(state);
    let availableCount = 0;
    let alertAccCount = 0;
    let expiringCookieCount = 0;

    for (const a of allAccs) {
      const pres = resolveAccountPresence(state, a);
      const err = findAccountPageError(state, a);
      const ck = formatCookieExpiry(a);
      const isCustom = Boolean(provMap.get(a.providerId)?.isCustom || isCustomProviderId(a.providerId));
      if ((isCustom || a.authState === "authenticated") && !err && pres.state !== "limited") {
        availableCount += 1;
      } else {
        alertAccCount += 1;
      }
      if (!isCustom && ck && (ck.tone === "critical" || ck.tone === "expired")) {
        expiringCookieCount += 1;
      }
    }

    const filteredAccs = allAccs.filter((a) => {
      if (dModal.providerFilter !== "all" && a.providerId !== dModal.providerFilter) {
        return false;
      }
      const pres = resolveAccountPresence(state, a);
      const err = findAccountPageError(state, a);
      const ck = formatCookieExpiry(a);
      const isCustom = Boolean(provMap.get(a.providerId)?.isCustom || isCustomProviderId(a.providerId));
      const hasIssue =
        (!isCustom && a.authState !== "authenticated") ||
        Boolean(err) ||
        pres.state === "limited" ||
        (!isCustom && Boolean(ck && (ck.tone === "critical" || ck.tone === "expired")));
      if (dModal.statusFilter === "alerts") return Boolean(hasIssue);
      if (dModal.statusFilter === "available") {
        return (isCustom || a.authState === "authenticated") && !err && pres.state !== "limited";
      }
      return true;
    });

    return `
      <div class="${modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card dashboard-modal-card">
          <div class="dash-head-row">
            <div>
              <div class="modal-title">${tHtml("额度与登录态总览看板")}</div>
              <div class="modal-desc">${tHtml("查看剩余额度、重置时间和 Cookie 有效期。")}</div>
            </div>
            <button id="dash-refresh-all-btn" class="btn primary" type="button" ${dModal.refreshingAll ? "disabled" : ""}>${busyBtnLabel(dModal.refreshingAll, "刷新中...", uiIcons.ICON_REFRESH, "刷新全部额度")}</button>
          </div>
          <div class="dash-kpi-grid">
            <div class="dash-kpi-card">
              <div class="dash-kpi-label">${tHtml("总账号")}</div>
              <div class="dash-kpi-val">${allAccs.length}</div>
            </div>
            <div class="dash-kpi-card ok">
              <div class="dash-kpi-label">${tHtml("可用账号")}</div>
              <div class="dash-kpi-val">${availableCount}</div>
            </div>
            <div class="dash-kpi-card ${alertAccCount > 0 ? "warn" : ""}">
              <div class="dash-kpi-label">${tHtml("限额 / 异常")}</div>
              <div class="dash-kpi-val">${alertAccCount}</div>
            </div>
            <div class="dash-kpi-card ${expiringCookieCount > 0 ? "danger" : ""}">
              <div class="dash-kpi-label">${tHtml("Cookie 临期/过期")}</div>
              <div class="dash-kpi-val">${expiringCookieCount}</div>
            </div>
          </div>
          ${
            alerts.length > 0
              ? `
                <div class="dash-alerts-box">
                  <div class="dash-alerts-title">${tHtml("需要关注的账号 ({0})", alerts.length)}</div>
                  <div class="dash-alerts-list">
                    ${alerts
                      .map(
                        (al) => `
                      <div class="dash-alert-item">
                        <div class="dash-alert-info">
                          <span class="wx-brand-tag">${escapeHtml(al.providerName)}</span>
                          <span class="dash-alert-alias">${escapeHtml(localizeAccountAlias(al.acc.alias))}</span>
                          <span class="dash-alert-msg">${escapeHtml(al.issueText)}</span>
                        </div>
                        <div class="dash-alert-ops">
                          ${
                            al.replacement
                              ? `<button class="btn mini-test-btn primary" data-dash-switch-provider="${escapeHtml(al.replacement.providerId)}" data-dash-switch-uuid="${escapeHtml(al.replacement.uuid)}" type="button">${tHtml("切换到「{0}」", escapeHtml(localizeAccountAlias(al.replacement.alias)))}</button>`
                              : `<button class="btn mini-test-btn" data-dash-switch-provider="${escapeHtml(al.acc.providerId)}" data-dash-switch-uuid="${escapeHtml(al.acc.uuid)}" type="button">${btnLabel(uiIcons.ICON_OPEN, "去处理")}</button>`
                          }
                          <button class="btn mini-test-btn danger-outline" data-provider-id="${escapeHtml(al.acc.providerId)}" data-remove-uuid="${escapeHtml(al.acc.uuid)}" type="button">${btnLabel(uiIcons.ICON_TRASH, "移除")}</button>
                        </div>
                      </div>
                    `
                      )
                      .join("")}
                  </div>
                </div>
              `
              : ""
          }
          <div class="dash-filters-row">
            <div class="dash-filter-group">
              <button class="wx-tool-chip ${dModal.statusFilter === "all" ? "active" : ""}" data-dash-status="all" type="button">${tHtml("全部状态")}</button>
              <button class="wx-tool-chip ${dModal.statusFilter === "available" ? "active" : ""}" data-dash-status="available" type="button">${tHtml("仅可用")}</button>
              <button class="wx-tool-chip ${dModal.statusFilter === "alerts" ? "active" : ""}" data-dash-status="alerts" type="button">${tHtml("仅告警 ({0})", alerts.length)}</button>
            </div>
            <div class="dash-filter-group">
              <button class="wx-tool-chip ${dModal.providerFilter === "all" ? "active" : ""}" data-dash-provider="all" type="button">${tHtml("全平台")}</button>
              ${enabledProvs
                .map(
                  (p) =>
                    `<button class="wx-tool-chip ${dModal.providerFilter === p.id ? "active" : ""}" data-dash-provider="${escapeHtml(p.id)}" type="button">${escapeHtml(localizeProviderShortName(p))}</button>`
                )
                .join("")}
            </div>
          </div>
          <div class="dash-table-wrap">
            ${
              filteredAccs.length === 0
                ? `<div class="modal-hint">${tHtml("没有匹配的账号")}</div>`
                : `<table class="dash-table">
                    <thead>
                      <tr>
                        <th>${tHtml("平台 / 账号")}</th>
                        <th>${tHtml("登录态")}</th>
                        <th>${tHtml("额度 / 重置")}</th>
                        <th>${tHtml("Cookie 有效期")}</th>
                        <th>${tHtml("操作")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${filteredAccs
                        .map((acc) => {
                          const prov = provMap.get(acc.providerId);
                          const pres = resolveAccountPresence(state, acc);
                          const err = findAccountPageError(state, acc);
                          const ck = formatCookieExpiry(acc);
                          const isCustom = Boolean(prov?.isCustom || isCustomProviderId(acc.providerId));
                          const statusTxt =
                            !isCustom && acc.authState === "logged_out"
                              ? t("已失效")
                              : err
                                ? t("状态异常")
                                : pres.state === "limited"
                                  ? t("已限额")
                                  : isCustom
                                    ? t("免校验")
                                    : t("正常");
                          const statusCls =
                            (!isCustom && acc.authState === "logged_out") || err
                              ? "err"
                              : pres.state === "limited"
                                ? "warn"
                                : "ok";
                          return `
                            <tr>
                              <td>
                                <div class="dash-acc-cell">
                                  <span class="wx-brand-tag">${escapeHtml(prov ? localizeProviderShortName(prov) : acc.providerId)}</span>
                                  <span>${escapeHtml(localizeAccountAlias(acc.alias))}</span>
                                </div>
                              </td>
                              <td><span class="dash-status-pill ${statusCls}">${escapeHtml(statusTxt)}</span></td>
                              <td>
                                <div>${escapeHtml(acc.quotaText ? tBackend(acc.quotaText) : pres.state === "limited" ? t("已耗尽") : "—")}</div>
                                ${pres.resetText ? `<div class="dash-sub-note">${tHtml("重置: {0}", escapeHtml(pres.resetText))}</div>` : ""}
                              </td>
                              <td><span class="dash-cookie-pill ${ck?.tone ?? "normal"}">${escapeHtml(isCustom ? t("不校验") : ck?.shortText ?? (acc.authState === "logged_out" ? t("未登录") : t("有效/未知")))}</span></td>
                              <td>
                                <div class="dash-ops-cell">
                                  <button class="mini-btn" data-dash-switch-provider="${escapeHtml(acc.providerId)}" data-dash-switch-uuid="${escapeHtml(acc.uuid)}" type="button">${btnLabel(uiIcons.ICON_SWAP, "切换")}</button>
                                  <button class="mini-btn danger" data-provider-id="${escapeHtml(acc.providerId)}" data-remove-uuid="${escapeHtml(acc.uuid)}" type="button">${btnLabel(uiIcons.ICON_TRASH, "移除")}</button>
                                </div>
                              </td>
                            </tr>
                          `;
                        })
                        .join("")}
                    </tbody>
                  </table>`
            }
          </div>
          <div class="modal-footer">
            <button id="modal-cancel-btn" class="btn primary" type="button">${btnLabel(uiIcons.ICON_CLOSE, "关闭")}</button>
          </div>
        </div>
      </div>
    `;
  }
  if (modal.kind === "cue-auth") {
    const cueModal = modal;
    const modalPid = cueModal.providerId ?? "cue";
    const fullscreenOverlay = isMobilePlatform(state.platform)
      ? "direct-fullscreen-overlay"
      : "";
    if (modalPid === "api" || modalPid === "cli") {
      const ext = findDirectExternalAgentById(state, cueModal.uuid);
      if (!ext) return "";
      return `
        <div class="${modalOverlayClass()} ${fullscreenOverlay}" role="dialog" aria-modal="true">
          ${renderExternalDirectStageCard(state, ext, true)}
        </div>
      `;
    }
    const acc = state.accounts.find(
      (a) => a.providerId === modalPid && a.uuid === cueModal.uuid
    );
    if (!acc) return "";
    const accProvider = state.providers.find((p) => p.id === acc.providerId) ?? provider;
    const directOverlay =
      acc.authState === "authenticated" ? fullscreenOverlay : "";
    return `
      <div class="${modalOverlayClass()} ${directOverlay}" role="dialog" aria-modal="true">
        ${renderNativeDirectStageCard(state, accProvider, acc, true)}
      </div>
    `;
  }
  if (modal.kind === "command-palette") {
    const q = modal.query.trim().toLowerCase();
    const providerLogos = new Map<string, string>(state.providers.map(p => [p.id, renderProviderLogo(p)]));
    const icons = new Map([
      ["select-group", ICON_GROUP], ["open-appearance", ICON_SETTINGS],
      ["cycle-theme", ICON_THEME_LIGHT],
    ]);
    const items: Array<{ label: string; tag: string; action: string; payload?: string }> = [];
    for (const acc of state.accounts) {
      const prov = state.providers.find((p) => p.id === acc.providerId);
      const label = `${acc.alias || acc.uuid} (${prov?.shortName || acc.providerId})`;
      if (!q || label.toLowerCase().includes(q)) {
        items.push({
          label,
          tag: t("AI 账号"),
          action: "switch-account",
          payload: `${acc.providerId}::${acc.uuid}`,
        });
      }
    }
    const quickCmds: Array<{ label: string; tag: string; action: string }> = [
      { label: t("打开外观设置"), tag: t("设置"), action: "open-appearance" },
      { label: t("切换浅色 / 深色主题"), tag: t("主题"), action: "cycle-theme" },
    ];
    for (const qc of quickCmds) {
      if (!q || qc.label.toLowerCase().includes(q)) {
        items.push(qc);
      }
    }
    if (!isMobilePlatform(state.platform)) {
      const extCtx = buildDesktopExtensionContext(state);
      for (const ext of getDesktopExtensions()) {
        const extra = ext.commandPaletteItems?.(extCtx, q);
        if (extra?.length) items.push(...extra);
      }
    }
    return `
      <div class="${modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card cmd-palette-card">
          <div class="modal-title">${tHtml("打开快速命令与搜索")}</div>
          <input id="cmd-palette-input" class="modal-input" placeholder="${tHtml("搜索账号或命令")}" value="${escapeHtml(modal.query)}" autocomplete="off" />
          <div class="cmd-palette-list">
            ${
              items.length === 0
                ? `<div class="modal-hint" style="padding:14px;text-align:center;">${tHtml("没有匹配的账号或命令")}</div>`
                : items
                    .slice(0, 24)
                    .map(
                      (it) => `
                        <button class="cmd-palette-item" data-cmd-action="${escapeHtml(it.action)}" data-cmd-payload="${escapeHtml(it.payload ?? "")}" type="button">
                          <span class="cmd-result-icon" aria-hidden="true">${it.action === "switch-account"
                            ? (providerLogos.get(it.payload?.split("::")[0] ?? "") ?? ICON_ME)
                            : (icons.get(it.action) ?? ICON_SEARCH)}</span>
                          <span class="cmd-result-label">${escapeHtml(it.label)}</span>
                          <span class="cmd-palette-tag">${escapeHtml(it.tag)}</span>
                        </button>
                      `
                    )
                    .join("")
            }
          </div>
          <div class="modal-footer" style="margin-top:0;">
            <button id="modal-cancel-btn" class="btn" type="button">${btnLabel(uiIcons.ICON_CLOSE, "关闭 (Esc)")}</button>
          </div>
        </div>
      </div>
    `;
  }
  if (modal.kind === "media-preview") {
    const mp = modal;
    const readyUrl = mp.loadedBlobUrl || (mp.localPath ? mediaObjectUrlCache.get(mp.localPath) : "") || mp.url;
    const isPdf =
      (mp.mimeType || "").toLowerCase().includes("pdf") ||
      mp.name.toLowerCase().endsWith(".pdf");
    const previewText = mp.loadedText ?? mp.textPreview ?? "";
    let bodyHtml = "";
    if (isPdf) {
      if (mp.pdfPages && mp.pdfPages.length > 0) {
        const total = mp.pdfPageCount ?? mp.pdfPages.length;
        const pageImgs = mp.pdfPages
          .map(
            (pageUrl, idx) => `
              <div class="media-preview-pdf-page">
                <img class="media-preview-pdf-page-img" src="${escapeHtml(pageUrl)}" alt="${escapeHtml(mp.name)} #${idx + 1}" />
                <div class="media-preview-pdf-page-num">${idx + 1} / ${total}</div>
              </div>
            `
          )
          .join("");
        const truncHint =
          total > mp.pdfPages.length
            ? `<div class="modal-hint">${tHtml("已渲染前 {0} 页（共 {1} 页），完整内容请保存到下载后查看。", mp.pdfPages.length, total)}</div>`
            : "";
        bodyHtml = `<div class="media-preview-pdf-list">${pageImgs}${truncHint}</div>`;
      } else if (mp.loading) {
        bodyHtml = `<div class="modal-hint">${tHtml("正在渲染 PDF 预览…")}</div>`;
      } else if (mp.error) {
        bodyHtml = `<div class="update-error-box" role="alert">${escapeHtml(tBackend(mp.error))}</div>`;
      } else if (previewText) {
        bodyHtml = `<pre class="media-preview-text">${escapeHtml(previewText)}</pre>`;
      } else {
        bodyHtml = `<div class="modal-hint">${tHtml("无法加载 PDF 预览，可保存到下载目录打开。")}</div>`;
      }
    } else if (mp.loading && !previewText && !readyUrl) {
      bodyHtml = `<div class="modal-hint">${tHtml("正在加载预览内容…")}</div>`;
    } else if (mp.error && !previewText) {
      bodyHtml = `<div class="update-error-box" role="alert">${escapeHtml(tBackend(mp.error))}</div>`;
    } else if (mp.mediaKind === "image") {
      bodyHtml = `<img class="media-preview-img" src="${escapeHtml(readyUrl)}" alt="${escapeHtml(mp.name)}" />`;
    } else if (mp.mediaKind === "video") {
      bodyHtml = `<video class="media-preview-video" src="${escapeHtml(readyUrl)}" controls autoplay></video>`;
    } else if (previewText) {
      bodyHtml = `<pre class="media-preview-text">${escapeHtml(previewText)}</pre>`;
    } else {
      bodyHtml = `<div class="modal-hint">${tHtml("无法预览此文件，请下载后打开。")}</div>`;
    }
    return `
      <div class="${modalOverlayClass()}" role="dialog" aria-modal="true">
        <div class="modal-card media-preview-modal-card">
          <div class="modal-title">${escapeHtml(mp.name)}</div>
          <div class="media-preview-stage">${bodyHtml}</div>
          <div class="modal-footer">
            ${previewText ? `<button id="media-preview-copy-btn" class="btn" type="button">${btnLabel(uiIcons.ICON_COPY, "复制全文")}</button>` : ""}
            ${mp.localPath ? `<button class="btn primary" data-media-save-cache="${escapeHtml(mp.localPath)}" data-media-save-name="${escapeHtml(mp.name)}" type="button">${btnLabel(uiIcons.ICON_UPDATE, "保存到下载")}</button>` : ""}
            ${!mp.localPath && isSafeExternalHttpUrl(mp.url) ? `<a class="btn primary" href="${escapeHtml(mp.url)}" target="_blank" rel="noopener noreferrer">${tHtml("打开原链接")}</a>` : ""}
            <button id="modal-cancel-btn" class="btn" type="button">${btnLabel(uiIcons.ICON_CLOSE, "关闭")}</button>
          </div>
        </div>
      </div>
    `;
  }
  if (modal.kind !== "remove") return "";
  return `
    <div class="${modalOverlayClass()}" role="dialog" aria-modal="true">
      <div class="modal-card">
        <div class="modal-title">${tHtml("移除「{0}」", escapeHtml(modal.account.alias))}</div>
        <div class="modal-desc">${tHtml("将关闭该视图并彻底清除本机独立浏览资料（Cookie 与存储）。云端账号及历史对话仍由官方保留。")}</div>
        <div class="modal-footer">
          <button id="modal-cancel-btn" class="btn" type="button">${btnLabel(uiIcons.ICON_CLOSE, "取消")}</button>
          <button id="modal-confirm-btn" class="btn danger" type="button">${btnLabel(uiIcons.ICON_TRASH, "确认移除")}</button>
        </div>
      </div>
    </div>
  `;
}

function renderAccountRowHtml(
  state: ManagerSnapshot,
  provider: ProviderInfo,
  acc: AccountRecord,
  idx: number,
  totalCount: number,
  isMobile: boolean,
  canReorder: boolean,
  supportsProxy: boolean,
  supportsCookieCopy: boolean
): string {
  const switchingKey = effectiveSwitchingKey(state);
  const switching = isSameKey(switchingKey, acc);
  const active = !switching && isSameKey(state.activeAccount, acc);
  const isCustomAcc = isCustomProviderId(acc.providerId);
  const isLoggedOut = !isCustomAcc && acc.authState === "logged_out";
  const pageError = isLoggedOut ? null : findAccountPageError(state, acc);
  const hasPageError = Boolean(pageError);
  const hasDetail = !isLoggedOut && !hasPageError && Boolean(acc.quotaDetail);
  const cookieInfo = isLoggedOut || hasPageError ? null : formatCookieExpiry(acc);

  const quotaState =
    isLoggedOut || hasPageError
      ? { status: "normal" as QuotaStatus, label: "", extraDepleted: false }
      : resolveQuotaState(acc);
  const {
    status: alertStatus,
    label: alertLabel,
    extraDepleted,
  } = quotaState;

  const isMac = navigator.userAgent.includes("Mac");
  const shortcutHint =
    !isMobile && idx < 9
      ? `<span class="shortcut-pill" title="${tHtml("快捷切号")}">${isMac ? "⌘" : "^"}${idx + 1}</span>`
      : "";
  const boundPool = acc.proxyPoolId
    ? (state.proxyPools ?? []).find((p) => p.id === acc.proxyPoolId)
    : undefined;
  const hasConfiguredProxy = Boolean(boundPool || acc.proxyUrl);
  const health = proxyHealthMap.get(proxyHealthKey(acc.providerId, acc.uuid));
  let proxyBadgeHtml = "";
  if (supportsProxy) {
    if (!hasConfiguredProxy) {
      proxyBadgeHtml = `<span class="proxy-status-icon is-system" title="${tHtml("未配置独立代理（使用系统网络）")}">${ICON_PROXY_STATUS}</span>`;
    } else if (!health) {
      const label = boundPool ? t("代理池「{0}」检测中…", boundPool.name) : t("独立代理检测中… ({0})", acc.proxyUrl);
      proxyBadgeHtml = `<span class="proxy-status-icon is-pending" title="${escapeHtml(label)}">${ICON_PROXY_STATUS}</span>`;
    } else if (health.ok) {
      const msText = typeof health.latencyMs === "number" ? `${health.latencyMs}ms` : t("已连通");
      const label = boundPool
        ? `${health.message}`
        : t("代理正常 · {0} ({1})", msText, acc.proxyUrl);
      proxyBadgeHtml = `<span class="proxy-status-icon is-ok" title="${escapeHtml(label)}">${ICON_PROXY_STATUS}</span>`;
    } else {
      const label = boundPool ? health.message : t("代理异常 · {0} ({1})", health.message, acc.proxyUrl);
      proxyBadgeHtml = `<span class="proxy-status-icon is-err" title="${escapeHtml(label)}">${ICON_PROXY_STATUS}</span>`;
    }
  }
  const shortTimezone = acc.timezone ? (acc.timezone.split("/").pop() ?? acc.timezone) : "";
  const timezoneBadgeHtml = acc.timezone
    ? `<span class="proxy-pill tz-pill" title="${tHtml("时区：{0}", escapeHtml(acc.timezone))}">${escapeHtml(shortTimezone)}</span>`
    : "";
  const alertBadgeHtml = switching
    ? `<span class="loading-status-badge">${tHtml("加载中…")}</span>`
    : isLoggedOut
      ? `<span class="auth-status-badge">${tHtml("未登录")}</span>`
      : hasPageError
        ? `<span class="auth-status-badge error">${tHtml("状态异常")}</span>`
        : alertStatus !== "normal"
          ? `<span class="quota-warning-badge ${alertStatus}">${alertLabel}</span>`
          : "";

  let compactSubHtml = "";
  if (switching && !hasDetail && !hasPageError) {
    compactSubHtml = `<div class="account-sub loading-text"><span class="quota-label-text">${tHtml("正在加载…")}</span></div>`;
  } else if (isLoggedOut) {
    const loginHint = active
      ? isMobile
        ? t("登录已失效，点击进入重新登录")
        : t("登录已失效，请在右侧重新登录")
      : acc.autoAlias
        ? t("尚未登录，点击前往登录")
        : t("登录已过期，请重新登录");
    compactSubHtml = `<div class="account-sub auth-logged-out"><span class="auth-dot-inline"></span><span class="quota-label-text">${loginHint}</span></div>`;
  } else if (hasPageError) {
    compactSubHtml = `<div class="account-sub auth-page-error"><span class="auth-dot-inline error"></span><span class="quota-label-text">${escapeHtml(tBackend(pageError!))}</span><button class="inline-relogin-btn" data-provider-id="${escapeHtml(acc.providerId)}" data-relogin-uuid="${escapeHtml(acc.uuid)}" type="button">${tHtml("清理重登")}</button></div>`;
  } else if (!hasDetail) {
    if (isCustomAcc && !acc.quotaText) {
      compactSubHtml = `<div class="account-sub"><span class="quota-label-text">${tHtml("已就绪")}</span></div>`;
    } else {
      const fallbackLabel = acc.autoAlias
        ? t("登录后自动同步额度")
        : t("正在同步额度明细…");
      const quotaLabel = acc.quotaText ? tBackend(acc.quotaText) : fallbackLabel;
      const isEmpty =
        acc.quotaPercent === 0 || Boolean(acc.quotaText?.includes("用尽"));
      const isLow =
        !isEmpty &&
        ((typeof acc.quotaPercent === "number" && acc.quotaPercent <= 20) ||
          Boolean(acc.quotaText?.includes("偏低")));
      const subClass = isEmpty
        ? "account-sub quota-empty"
        : isLow
          ? "account-sub quota-low"
          : "account-sub";
      const barHtml =
        typeof acc.quotaPercent === "number"
          ? `<span class="mini-quota-track"><span class="mini-quota-fill ${isEmpty ? "empty" : isLow ? "low" : ""}" style="width:${Math.max(0, Math.min(100, acc.quotaPercent))}%"></span></span>`
          : "";
      compactSubHtml = `<div class="${subClass}">${barHtml}<span class="quota-label-text">${escapeHtml(quotaLabel)}</span></div>`;
    }
  }

  const rowClass = [
    "account-row",
    hasDetail ? "has-detail" : "",
    active ? "active" : "",
    switching ? "switching" : "",
    isLoggedOut ? "logged-out" : "",
    hasPageError ? "has-page-error" : "",
    alertStatus !== "normal" ? `alert-${alertStatus}` : "",
  ]
    .filter(Boolean)
    .join(" ");

  const showManualAliasHint =
    !isLoggedOut &&
    !hasPageError &&
    acc.authState === "authenticated" &&
    acc.autoAlias &&
    acc.alias === "已登录账号";

  return `
    <div class="${rowClass}" data-provider-id="${escapeHtml(acc.providerId)}" data-switch-uuid="${escapeHtml(acc.uuid)}" ${!isMobile && canReorder ? `draggable="true"` : ""}>
      <div class="account-header">
        <div class="avatar-wrap">
          <div class="avatar wx-provider-avatar">${renderAccountAvatarContent(acc, provider)}</div>
          ${switching ? `<span class="avatar-spinner"></span>` : ""}
          ${active ? `<span class="status-dot ${isLoggedOut ? "offline" : hasPageError ? "error" : ""}"></span>` : ""}
        </div>
        <div class="account-meta">
          <div class="account-alias-row">
            <span class="account-alias" title="${escapeHtml(localizeAccountAlias(acc.alias))}">${escapeHtml(localizeAccountAlias(acc.alias))}</span>
            ${proxyBadgeHtml}
            ${supportsWebProtocolSwitch(acc.providerId) && acc.lightweightChat ? `<span class="proxy-badge lightweight-pill" title="${tHtml("已开启原生轻量单聊")}">${tHtml("轻量")}</span>` : ""}
            ${shortcutHint}
            ${timezoneBadgeHtml}
            ${alertBadgeHtml}
          </div>
          ${showManualAliasHint ? `<div class="alias-manual-hint"><span>${tHtml("未获取到邮箱")}</span><button class="inline-rename-link" data-provider-id="${escapeHtml(acc.providerId)}" data-rename-uuid="${escapeHtml(acc.uuid)}" type="button">${tHtml("手动改名")}</button></div>` : ""}
          ${compactSubHtml}
          ${!hasDetail && !isLoggedOut && !hasPageError && !switching && cookieInfo ? `<div class="cookie-expiry-line inline ${cookieInfo.tone}" title="${escapeHtml(cookieInfo.tooltip)}"><span class="cookie-expiry-dot"></span><span>${escapeHtml(cookieInfo.shortText)}</span></div>` : ""}
        </div>
        <div class="row-ops">
          ${canReorder ? `
            <div class="reorder-stack">
              <button class="reorder-btn" data-provider-id="${escapeHtml(acc.providerId)}" data-move-uuid="${escapeHtml(acc.uuid)}" data-move-dir="up" title="${tHtml("上移")}" aria-label="${tHtml("上移")}" type="button" ${idx === 0 ? "disabled" : ""}>▲</button>
              <button class="reorder-btn" data-provider-id="${escapeHtml(acc.providerId)}" data-move-uuid="${escapeHtml(acc.uuid)}" data-move-dir="down" title="${tHtml("下移")}" aria-label="${tHtml("下移")}" type="button" ${idx === totalCount - 1 ? "disabled" : ""}>▼</button>
            </div>
          ` : ""}
      ${!isMobile ? `
            <button class="action-icon-btn ${switching ? "spinning" : ""}" data-provider-id="${escapeHtml(acc.providerId)}" data-reload-uuid="${escapeHtml(acc.uuid)}" title="${tHtml("强制刷新页面")}" type="button" ${switching ? "disabled" : ""}>${ICON_REFRESH}</button>
          ` : ""}
          ${supportsWebProtocolSwitch(acc.providerId) && (acc.authState === "authenticated" || acc.lightweightChat) ? `
            <button class="action-icon-btn lightweight-toggle-btn ${acc.lightweightChat ? "active" : ""}" data-provider-id="${escapeHtml(acc.providerId)}" data-toggle-lightweight-uuid="${escapeHtml(acc.uuid)}" data-lightweight-enabled="${acc.lightweightChat ? "1" : "0"}" title="${acc.lightweightChat ? t("当前为原生轻量单聊，点击切回网页端") : t("开启原生轻量单聊（省内存防遮挡）")}" aria-label="${tHtml("切换原生轻量单聊")}" type="button">${ICON_BOLT}</button>
          ` : ""}
          ${supportsCookieCopy ? `
            <button class="action-icon-btn copy-cookie-btn" data-provider-id="${escapeHtml(acc.providerId)}" data-copy-cookie-uuid="${escapeHtml(acc.uuid)}" data-copy-label="${tHtml("复制 Cookie")}" aria-label="${tHtml("复制 Cookie")}" type="button">
              <span class="copy-cookie-icon" aria-hidden="true"></span>
            </button>
          ` : ""}
          <button class="action-icon-btn" data-provider-id="${escapeHtml(acc.providerId)}" data-rename-uuid="${escapeHtml(acc.uuid)}" title="${tHtml("账号设置")}" type="button">${ICON_EDIT}</button>
          <button class="action-icon-btn danger" data-provider-id="${escapeHtml(acc.providerId)}" data-remove-uuid="${escapeHtml(acc.uuid)}" title="${tHtml("从本机移除")}" type="button">${ICON_TRASH}</button>
          ${isMobile && canReorder ? `<button class="mob-drag-handle" data-mob-drag-provider="${escapeHtml(acc.providerId)}" data-mob-drag-uuid="${escapeHtml(acc.uuid)}" title="${tHtml("长按拖动排序")}" aria-label="${tHtml("长按拖动排序")}" type="button">${ICON_GRIP_SIX}</button>` : ""}
        </div>
      </div>
      ${!isLoggedOut && !hasPageError && acc.quotaDetail ? renderQuotaDetailPanel(acc.quotaDetail, alertStatus, extraDepleted) : ""}
      ${hasDetail && cookieInfo ? `<div class="cookie-expiry-line ${cookieInfo.tone}" title="${escapeHtml(cookieInfo.tooltip)}"><span class="cookie-expiry-dot"></span><span>${escapeHtml(cookieInfo.shortText)}</span></div>` : ""}
    </div>
  `;
}

function renderConflictsHtml(state: ManagerSnapshot): string {
  return state.conflicts
    .map(
      (c) => `
      <div class="conflict-box">
        <div>${tHtml("检测到 UUID 归属冲突（{0}…），请选择保留归属服务：", escapeHtml(c.uuid.slice(0, 8)))}</div>
        <div class="conflict-actions">
          ${c.providers
            .map(
              (pid) =>
                `<button class="mini-btn" data-resolve-uuid="${escapeHtml(c.uuid)}" data-resolve-provider="${escapeHtml(pid)}" type="button">${tHtml("归属 {0}", escapeHtml(pid.toUpperCase()))}</button>`
            )
            .join("")}
        </div>
      </div>
    `
    )
    .join("");
}

function renderMobileQuickMenu(state: ManagerSnapshot): string {
  if (!mobileQuickMenuOpen) return "";
  const enabledProviders = quickAddProviders(state.providers);
  return `
    <div id="mobile-quick-backdrop" class="mobile-quick-backdrop"></div>
    <div class="mobile-quick-menu" role="menu">
      ${enabledProviders
        .map((p) => {
          return `<button class="mobile-quick-item" data-quick-add-provider="${escapeHtml(p.id)}" type="button">${renderProviderLogo(p, "mobile-quick-logo")}<span>${tHtml("新增 {0} 账号", escapeHtml(localizeProviderShortName(p)))}</span></button>`;
        })
        .join("")}
      <button class="mobile-quick-item" data-quick-action="external" type="button">${ICON_USER_PLUS}<span>${tHtml("API / CLI 成员")}</span></button>
      <button class="mobile-quick-item" data-quick-action="sync" type="button">${ICON_SYNC}<span>${tHtml("多端加密同步")}</span></button>
    </div>
  `;
}

function renderMobileMessagesTab(state: ManagerSnapshot): string {
  const conflictsHtml = renderConflictsHtml(state);
  const q = mobileMessagesQuery.trim().toLowerCase();
  const effectiveFilter = resolveEffectiveChatFilter(buildChatPlatformFilterPills(state));
  const providerMap = new Map(state.providers.map((p) => [p.id, p]));
  const directChatMap = new Map(
    (state.cueDirectChats ?? []).map((c) => [`${c.providerId ?? "cue"}:${c.accountUuid}`, c])
  );

  type ImEntry = {
    id: string;
    pinned: boolean;
    orderRank: number;
    timeMs: number;
    activityMs: number;
    html: string;
  };
  const entries: ImEntry[] = [];
  const canDragMobChatRow = (isPinned: boolean) =>
    !q && state.conflicts.length === 0 && (isPinned || desktopChatSortMode === "manual");

  for (const prov of state.providers) {
    if (isUnsupportedProvider(prov)) continue;
    if (effectiveFilter !== "all" && effectiveFilter !== prov.id) continue;
    const provAccs = state.accounts.filter((a) => a.providerId === prov.id);
    for (const acc of provAccs) {
    if (
      q &&
      !acc.alias.toLowerCase().includes(q) &&
      !prov.name.toLowerCase().includes(q) &&
      !prov.shortName.toLowerCase().includes(q) &&
      !(acc.quotaText ?? "").toLowerCase().includes(q)
    ) {
      continue;
    }
    const directChat = directChatMap.get(`${acc.providerId}:${acc.uuid}`);
    const lastMsg = directChat?.messages[directChat.messages.length - 1];
    const active = viewMode === "provider" && isSameKey(state.activeAccount, acc);
    const switching = isSameKey(effectiveSwitchingKey(state), acc);
    const lightweight = usesNativeDirectStage(acc);
    const presence = resolveAccountPresence(state, acc);
    const quotaState = resolveQuotaState(acc);
    const pageError = findAccountPageError(state, acc);
    const isAlertSub = presence.state === "offline" || presence.state === "limited";
    const sidebarQuota = buildSidebarQuotaSummary(acc, presence, quotaState);
    let preview = lightweight ? t("⚡ 轻量原生对话") : t("网页隔离会话");
    if (presence.state === "offline") {
      preview = pageError ? tBackend(pageError) : t("登录态失效，请重登");
    } else if (presence.state === "limited" && !lastMsg) {
      preview = t("已限额{0}", presence.resetText ? ` · ${presence.resetText}` : "");
    } else if (lastMsg) {
      preview =
        lastMsg.role === "user"
          ? t("我: {0}", lastMsg.content)
          : lastMsg.content.trim() ||
            (lastMsg.media && lastMsg.media.length > 0
              ? t("[附件 {0}]", lastMsg.media.length)
              : lastMsg.status === "error"
                ? t("[失败] {0}", lastMsg.error ? tBackend(lastMsg.error) : t("发送失败"))
                : t("正在回复…"));
    } else if (!sidebarQuota && acc.quotaText) {
      preview = tBackend(acc.quotaText);
    } else if (sidebarQuota) {
      preview = lightweight ? t("开始对话") : t("打开会话");
    }

    const timeText = lastMsg ? formatShortTime(lastMsg.createdAtMs) : "";
    const unread = getUnreadCount(unreadKeyForAccount(acc.providerId, acc.uuid));
    const id = `acc:${acc.providerId}:${acc.uuid}`;
    const pinned = desktopPinnedIds.has(id);
    const activityMs = lastMsg?.createdAtMs ?? 0;

    entries.push({
      id,
      pinned,
      orderRank: 1,
      timeMs: lastMsg?.createdAtMs ?? acc.createdAtMs,
      activityMs,
      html: `
        <div class="wx-chat-row wx-mob-chat-row ${active ? "active" : ""} ${pinned ? "pinned" : ""} ${switching ? "switching" : ""} ${presence.state === "limited" ? "is-limited" : ""}" data-provider-id="${escapeHtml(acc.providerId)}" data-switch-uuid="${escapeHtml(acc.uuid)}" data-chat-entry-id="${escapeHtml(id)}" data-chat-pinned="${pinned ? "1" : "0"}">
          <div class="wx-chat-avatar wx-provider-avatar ${isAlertSub ? "warn" : ""}">
            ${renderAccountAvatarContent(acc, prov)}
            ${unread > 0 ? renderUnreadBadgeHtml(unread) : renderPresencePip(presence)}
          </div>
          <div class="wx-chat-body">
            <div class="wx-chat-top">
              <button type="button" class="wx-chat-name" title="${escapeHtml(localizeAccountAlias(acc.alias))}">${escapeHtml(localizeAccountAlias(acc.alias))}</button>
              <span class="wx-brand-tag ${lightweight ? "proto" : "web"}">${escapeHtml(localizeProviderShortName(prov))}${lightweight ? t(" ⚡协议") : t(" · 网页")}</span>
              ${timeText ? `<span class="wx-chat-time">${escapeHtml(timeText)}</span>` : ""}
            </div>
            <div class="wx-chat-sub">
              <span class="wx-chat-preview ${presence.state === "limited" ? "limited" : isAlertSub ? "warn" : ""}">${escapeHtml(preview)}</span>
              <span class="wx-chat-sub-ops">
                ${renderChatPin(id, localizeAccountAlias(acc.alias), pinned)}
                ${
                  presence.state === "offline"
                    ? `<button class="wx-mob-del-btn" data-provider-id="${escapeHtml(acc.providerId)}" data-remove-uuid="${escapeHtml(acc.uuid)}" title="${tHtml("移除该账号")}" type="button">${ICON_TRASH}</button>`
                    : ""
                }
              </span>
            </div>
            ${renderSidebarQuotaStrip(acc, sidebarQuota)}
          </div>
          ${canDragMobChatRow(pinned) ? `<button class="mob-drag-handle" data-mob-chat-drag-id="${escapeHtml(id)}" data-mob-chat-pinned="${pinned ? "1" : "0"}" title="${tHtml("长按拖动排序")}" aria-label="${tHtml("长按拖动排序")}" type="button">${ICON_GRIP_SIX}</button>` : ""}
        </div>
      `,
    });
    }
  }

  for (const ext of getDirectListExternalAgents(state)) {
    if (effectiveFilter !== "all" && effectiveFilter !== "external") continue;
    const pid: ProviderId = ext.kind === "openai_api" ? "api" : "cli";
    if (
      q &&
      !ext.name.toLowerCase().includes(q) &&
      !(ext.model ?? "").toLowerCase().includes(q) &&
      !(ext.command ?? "").toLowerCase().includes(q)
    ) {
      continue;
    }
    const directChat = directChatMap.get(`${pid}:${ext.id}`);
    const lastMsg = directChat?.messages[directChat.messages.length - 1];
    const unread = getUnreadCount(unreadKeyForAccount(pid, ext.id));
    const preview = lastMsg
      ? lastMsg.role === "user"
        ? t("我: {0}", lastMsg.content)
        : lastMsg.content.trim() ||
          (lastMsg.status === "error" ? t("[失败] {0}", lastMsg.error ?? t("发送失败")) : t("正在回复…"))
      : ext.kind === "openai_api"
        ? ext.model || ext.baseUrl || "OpenAI API"
        : `${ext.command} ${ext.args.join(" ")}`.trim() || t("本地 CLI");
    const timeText = lastMsg ? formatShortTime(lastMsg.createdAtMs) : "";
    const id = `ext:${pid}:${ext.id}`;
    const pinned = desktopPinnedIds.has(id);
    const activityMs = lastMsg?.createdAtMs ?? 0;

    entries.push({
      id,
      pinned,
      orderRank: 2,
      timeMs: lastMsg?.createdAtMs ?? ext.createdAtMs,
      activityMs,
      html: `
        <div class="wx-chat-row wx-mob-chat-row ${pinned ? "pinned" : ""}" data-mobile-ext-chat-id="${escapeHtml(ext.id)}" data-chat-entry-id="${escapeHtml(id)}" data-chat-pinned="${pinned ? "1" : "0"}">
          <div class="wx-chat-avatar wx-ext-avatar wx-brand-ext-avatar">
            ${renderBrandLogo(detectCliBrand(ext), 22)}
            ${renderUnreadBadgeHtml(unread)}
          </div>
          <div class="wx-chat-body">
            <div class="wx-chat-top">
              <button type="button" class="wx-chat-name" title="${escapeHtml(ext.name)}">${escapeHtml(ext.name)}</button>
              <span class="wx-brand-tag ext">${ext.kind === "openai_api" ? "API" : "CLI"}</span>
              ${renderExternalAgentLocationBadges(state, ext)}
              ${timeText ? `<span class="wx-chat-time">${escapeHtml(timeText)}</span>` : ""}
            </div>
            <div class="wx-chat-sub">
              <span class="wx-chat-preview">${escapeHtml(preview)}</span>
              ${renderChatPin(id, ext.name, pinned)}
            </div>
          </div>
          ${canDragMobChatRow(pinned) ? `<button class="mob-drag-handle" data-mob-chat-drag-id="${escapeHtml(id)}" data-mob-chat-pinned="${pinned ? "1" : "0"}" title="${tHtml("长按拖动排序")}" aria-label="${tHtml("长按拖动排序")}" type="button">${ICON_GRIP_SIX}</button>` : ""}
        </div>
      `,
    });
  }

  sortChatEntries(entries);

  const mobSearchHits = q
    ? searchAllMessages(state, mobileMessagesQuery, effectiveFilter)
    : [];
  const mobHitsHtml =
    mobSearchHits.length > 0
      ? `
        <div class="wx-search-hits-section">
          <div class="wx-search-hits-title">${tHtml("聊天记录 ({0})", mobSearchHits.length)}</div>
          ${mobSearchHits
            .map((h) => {
              const attrs =
                h.kind === "group"
                  ? `data-jump-hit-group="${escapeHtml(h.groupId!)}" data-jump-msg-id="${escapeHtml(h.msgId)}"`
                  : `data-jump-hit-provider="${escapeHtml(h.providerId!)}" data-jump-hit-uuid="${escapeHtml(h.accountUuid!)}" data-jump-hit-topic="${escapeHtml(h.topicId ?? "")}" data-jump-msg-id="${escapeHtml(h.msgId)}"`;
              return `
                <button class="wx-search-hit-row" ${attrs} type="button">
                  <div class="wx-search-hit-top">
                    <span class="wx-search-hit-name">${escapeHtml(h.title)}</span>
                    <span class="wx-brand-tag">${escapeHtml(h.badge)}</span>
                    <span class="wx-chat-time">${escapeHtml(formatShortTime(h.createdAtMs))}</span>
                  </div>
                  <div class="wx-search-hit-snippet">${escapeHtml(h.snippet)}</div>
                </button>
              `;
            })
            .join("")}
        </div>
      `
      : "";

  const bodyHtml =
    entries.length === 0 && mobSearchHits.length === 0
      ? effectiveFilter !== "all"
        ? (() => {
            const filterProv = providerMap.get(effectiveFilter);
            return `
        <div class="empty-list">
          <div class="empty-icon-circle">${ICON_GROUP}</div>
          <div>${tHtml("该分类下没有匹配的会话")}</div>
          <div>${q ? t("尝试切换为全部或更换关键词") : t("点击下方按钮切回全部会话")}</div>
          <div class="im-empty-actions">
            ${filterProv && filterProv.enabled && !isUnsupportedProvider(filterProv) ? `<button class="btn primary" data-quick-add-provider="${escapeHtml(filterProv.id)}" type="button">${tHtml("新增 {0} 账号", escapeHtml(localizeProviderShortName(filterProv)))}</button>` : ""}
            <button class="btn ${filterProv && filterProv.enabled && !isUnsupportedProvider(filterProv) ? "" : "primary"}" data-chat-filter="all" type="button">${btnLabel(uiIcons.ICON_OPEN, "查看全部会话")}</button>
          </div>
        </div>
      `;
          })()
        : `
        <div class="empty-list">
          <div class="empty-icon-circle">${ICON_GROUP}</div>
          <div>${q ? t("未找到匹配的对话或聊天记录") : t("暂无对话与账号")}</div>
          <div>${q ? t("换个关键词试试") : t("点击右上角 + 新增 AI 账号")}</div>
          <div class="im-empty-actions">
            <button id="mobile-goto-contacts-btn" class="btn" type="button">${btnLabel(uiIcons.ICON_OPEN, "前往联系人")}</button>
          </div>
        </div>
      `
      : `<div class="im-chat-list wx-mob-chat-list">${entries.map((e) => e.html).join("")}${mobHitsHtml}</div>`;

  return `
    <div class="mobile-im-header wx-mob-header">
      <div class="mobile-im-title">${tHtml("群灵 Krew")}</div>
      <div class="mobile-im-header-actions">
        <button id="mobile-chat-sort-toggle-btn" class="ghost-icon-btn mobile-sort-btn ${desktopChatSortMode === "recent" ? "active" : ""}" data-chat-sort-toggle="1" aria-pressed="${desktopChatSortMode === "recent"}" type="button" title="${desktopChatSortMode === "recent" ? tHtml("当前：新消息置前（点击切回固定顺序）") : tHtml("当前：固定顺序，可拖动排序（点击切为新消息置前）")}" aria-label="${tHtml("消息列表排序")}">${ICON_SORT}<span>${desktopChatSortMode === "recent" ? tHtml("最近") : tHtml("固定")}</span></button>
        <button id="mobile-quick-menu-btn" class="ghost-icon-btn mobile-plus-btn" type="button" title="${tHtml("快捷菜单")}" aria-label="${tHtml("快捷菜单")}">${ICON_PLUS}</button>
      </div>
      ${renderMobileQuickMenu(state)}
    </div>
    <div class="mobile-search-bar wx-mob-search-bar">
      <span class="mobile-search-icon">${ICON_SEARCH}</span>
      <input id="mobile-messages-search" class="mobile-search-input" type="search" placeholder="${tHtml("搜索对话或账号")}" value="${escapeHtml(mobileMessagesQuery)}" />
      ${mobileMessagesQuery ? `<button id="mobile-messages-search-clear" class="mini-link-btn" type="button">${btnLabel(uiIcons.ICON_CLEAR, "清空")}</button>` : ""}
    </div>
    ${renderChatPlatformFilterBar(state, "mobile")}
    ${conflictsHtml}
    <div class="mobile-im-scroll">${bodyHtml}</div>
  `;
}

function renderMobileContactsTab(state: ManagerSnapshot): string {
  const conflictsHtml = renderConflictsHtml(state);
  const query = mobileContactQuery.trim().toLowerCase();
  const forceExpand = query.length > 0;
  const enabledProviders = state.providers.filter((p) => !isUnsupportedProvider(p));

  const providerSectionsHtml = enabledProviders
    .map((p, pIdx) => {
      const groupKey = `provider:${p.id}`;
      const allProviderAccs = state.accounts.filter((a) => a.providerId === p.id);
      const filteredAccs = query
        ? allProviderAccs.filter(
            (a) =>
              a.alias.toLowerCase().includes(query) ||
              (a.quotaText ?? "").toLowerCase().includes(query)
          )
        : allProviderAccs;
      if (query && filteredAccs.length === 0) return "";
      const collapsed = !forceExpand && mobileCollapsedGroups.has(groupKey);
      const authedCount = allProviderAccs.filter((a) => a.authState === "authenticated").length;
      const countText =
        allProviderAccs.length > 0 ? `${authedCount}/${allProviderAccs.length}` : "0";
      const canReorderMobProv = !query && enabledProviders.length > 1;
      const canReorderMobAccs = !query && state.conflicts.length === 0 && filteredAccs.length > 1;
      return `
        <div class="qq-section">
          <div class="qq-section-head" data-toggle-qq-group="${escapeHtml(groupKey)}">
            <span class="qq-chevron ${collapsed ? "collapsed" : ""}">▾</span>
            <span class="qq-section-logo">${renderProviderLogo(p, "qq-logo-img")}</span>
            <span class="qq-section-title">${escapeHtml(localizeProviderName(p))}</span>
            <span class="qq-section-count">${countText}</span>
            ${canReorderMobProv ? `
              <div class="reorder-stack section-reorder-stack">
                <button class="reorder-btn" data-move-provider-id="${escapeHtml(p.id)}" data-move-dir="up" title="${tHtml("上移")}" aria-label="${tHtml("上移")}" type="button" ${pIdx === 0 ? "disabled" : ""}>▲</button>
                <button class="reorder-btn" data-move-provider-id="${escapeHtml(p.id)}" data-move-dir="down" title="${tHtml("下移")}" aria-label="${tHtml("下移")}" type="button" ${pIdx === enabledProviders.length - 1 ? "disabled" : ""}>▼</button>
              </div>
            ` : ""}
            ${p.isCustom ? `<button class="qq-head-add-btn danger" data-delete-custom-provider="${escapeHtml(p.id)}" type="button" title="${tHtml("删除自定义站点")}">${ICON_TRASH}</button>` : ""}
            <button class="qq-head-add-btn" data-quick-add-provider="${escapeHtml(p.id)}" type="button" title="${tHtml("新增 {0} 账号", escapeHtml(localizeProviderShortName(p)))}" aria-label="${tHtml("新增账号")}">${ICON_PLUS}</button>
          </div>
          ${
            collapsed
              ? ""
              : `<div class="qq-section-body">
                  ${
                    filteredAccs.length === 0
                      ? `<div class="qq-empty-hint">${tHtml("暂无账号，点击右侧 + 新增")}</div>`
                      : filteredAccs
                          .map((acc, idx) =>
                            renderAccountRowHtml(
                              state,
                              p,
                              acc,
                              idx,
                              filteredAccs.length,
                              true,
                              canReorderMobAccs,
                              supportsAccountProxy(state.platform),
                              false
                            )
                          )
                          .join("")
                  }
                </div>`
          }
        </div>
      `;
    })
    .join("");

  const extAgents = getDirectListExternalAgents(state);
  const filteredExts = query
    ? extAgents.filter(
        (e) =>
          e.name.toLowerCase().includes(query) ||
          (e.model ?? "").toLowerCase().includes(query)
      )
    : extAgents;
  const extCollapsed = !forceExpand && mobileCollapsedGroups.has("external");
  const extSectionHtml =
    query && filteredExts.length === 0
      ? ""
      : `
        <div class="qq-section">
          <div class="qq-section-head" data-toggle-qq-group="external">
            <span class="qq-chevron ${extCollapsed ? "collapsed" : ""}">▾</span>
            <span class="qq-section-icon">${ICON_USER_PLUS}</span>
            <span class="qq-section-title">${tHtml("API / CLI 成员")}</span>
            <span class="qq-section-count">${filteredExts.length}</span>
            <button id="manage-external-agents-btn" class="qq-head-manage-btn" type="button">${tHtml("管理")}</button>
          </div>
          ${
            extCollapsed
              ? ""
              : `<div class="qq-section-body">
                  ${
                    filteredExts.length === 0
                      ? `<div class="qq-empty-hint">${tHtml("暂无外部成员，点击「管理」添加 OpenAI API")}</div>`
                      : filteredExts
                          .map(
                            (ext) => `
                            <div class="im-chat-row qq-ext-item" data-mobile-ext-chat-id="${escapeHtml(ext.id)}">
                              <div class="avatar-wrap">${renderMemberAvatarNode(state, undefined, ext.name, "", ext.kind)}</div>
                              <div class="im-chat-main">
                                <div class="im-chat-top">
                                  <span class="im-chat-name">${escapeHtml(ext.name)}</span>
                                  <span class="group-count-pill">${ext.kind === "openai_api" ? "API" : "CLI"}</span>
                                  ${renderExternalAgentLocationBadges(state, ext)}
                                </div>
                                <div class="im-chat-preview">${escapeHtml(ext.kind === "openai_api" ? `${ext.model} · ${ext.baseUrl}` : `${ext.command} ${ext.args.join(" ")}`.trim())}</div>
                              </div>
                            </div>
                          `
                          )
                          .join("")
                  }
                </div>`
          }
        </div>
      `;

  return `
    <div class="mobile-im-header wx-mob-header">
      <div class="mobile-im-title">${tHtml("联系人")}</div>
      <div class="mobile-im-header-actions">
        <button id="mobile-quick-menu-btn" class="ghost-icon-btn mobile-plus-btn" type="button" title="${tHtml("快捷菜单")}" aria-label="${tHtml("快捷菜单")}">${ICON_PLUS}</button>
      </div>
      ${renderMobileQuickMenu(state)}
    </div>
    <div class="mobile-search-bar wx-mob-search-bar">
      <span class="mobile-search-icon">${ICON_SEARCH}</span>
      <input id="mobile-contact-search" class="mobile-search-input" type="search" placeholder="${tHtml("搜索账号")}" value="${escapeHtml(mobileContactQuery)}" />
      ${mobileContactQuery ? `<button id="mobile-contact-search-clear" class="mini-link-btn" type="button">${btnLabel(uiIcons.ICON_CLEAR, "清空")}</button>` : ""}
    </div>
    ${conflictsHtml}
    <div class="mobile-im-scroll">
      <div class="qq-group-list">
        ${providerSectionsHtml}
        ${extSectionHtml}
      </div>
    </div>
  `;
}

function renderMobileMeTab(state: ManagerSnapshot): string {
  const hasUpdate = Boolean(updateState.result?.hasUpdate);
  const supportsPool = supportsAccountProxy(state.platform);
  const poolCount = (state.proxyPools ?? []).length;
  const extCount = (state.externalAgents ?? []).length;

  return `
    <div class="mobile-im-header wx-mob-header">
      <div class="mobile-im-title">${tHtml("我")}</div>
    </div>
    <div class="mobile-im-scroll">
      <div class="me-scroll-content">
        <div class="me-section-title">${tHtml("账号与协作")}</div>
        <div class="me-section">
          <button id="open-dashboard-btn" class="me-cell" type="button">
            <span class="me-cell-icon">${ICON_DASHBOARD}</span>
            <span class="me-cell-main">
              <span class="me-cell-label">${tHtml("额度与登录态看板")}</span>
              <span class="me-cell-sub">${tHtml("查看账号额度和 Cookie 有效期")}</span>
            </span>
            ${collectDashboardAlertItems(state).length > 0 ? `<span class="me-update-badge">${tHtml("{0} 提醒", collectDashboardAlertItems(state).length)}</span>` : ""}
            <span class="me-cell-arrow">›</span>
          </button>
          <button id="open-custom-provider-btn" class="me-cell" type="button">
            <span class="me-cell-icon">${ICON_PLUS}</span>
            <span class="me-cell-main">
              <span class="me-cell-label">${tHtml("自定义隔离网页站点")}</span>
              <span class="me-cell-sub">${tHtml("添加 ChatGPT / Claude 或任意 AI 网站")}</span>
            </span>
            <span class="me-cell-val">${(state.customProviders ?? []).length}</span>
            <span class="me-cell-arrow">›</span>
          </button>
          <button id="open-notes-mobile-btn" class="me-cell" type="button">
            <span class="me-cell-icon">${ICON_NOTEBOOK_SM}</span>
            <span class="me-cell-main">
              <span class="me-cell-label">${tHtml("全局笔记本")}</span>
              <span class="me-cell-sub">${tHtml("Markdown 备忘、AI 回复摘录与云同步")}</span>
            </span>
            <span class="me-cell-val">${(state.notes ?? []).length}</span>
            <span class="me-cell-arrow">›</span>
          </button>
          <button id="open-prompt-templates-btn" class="me-cell" type="button">
            <span class="me-cell-icon">${ICON_TEMPLATE}</span>
            <span class="me-cell-main">
              <span class="me-cell-label">${tHtml("Prompt 快捷指令模板")}</span>
              <span class="me-cell-sub">${tHtml("输入 / 插入提示词模板")}</span>
            </span>
            <span class="me-cell-val">${(state.promptTemplates ?? []).length}</span>
            <span class="me-cell-arrow">›</span>
          </button>
          <button id="sync-btn" class="me-cell" type="button">
            <span class="me-cell-icon">${ICON_SYNC}</span>
            <span class="me-cell-main">
              <span class="me-cell-label">${tHtml("多端加密同步")}</span>
              <span class="me-cell-sub">${(() => {
                const syncInd = getCloudSyncIndicator(state);
                return syncInd
                  ? escapeHtml(syncInd.subtitle)
                  : tHtml("自建实时同步 / WebDAV / 局域网");
              })()}</span>
            </span>
            ${(() => {
              const syncInd = getCloudSyncIndicator(state);
              return syncInd
                ? `<span class="self-hosted-badge ${syncInd.badgeClass}">${escapeHtml(syncInd.badgeText)}</span>`
                : "";
            })()}
            <span class="me-cell-arrow">›</span>
          </button>
          <button id="open-brain-mobile-btn" class="me-cell" type="button">
            <span class="me-cell-icon"><img src="/logos/brain.svg" width="22" height="22" alt="" draggable="false" /></span>
            <span class="me-cell-main">
              <span class="me-cell-label">${tHtml("本机内置大脑")}</span>
              <span class="me-cell-sub">${(() => {
                const summary = getConfiguredLocalBrainSummary(state);
                return summary
                  ? escapeHtml(summary)
                  : tHtml("仅当前手机生效，不覆盖电脑端大脑");
              })()}</span>
            </span>
            <span class="me-cell-arrow">›</span>
          </button>
          <button id="manage-external-agents-btn" class="me-cell" type="button">
            <span class="me-cell-icon">${ICON_USER_PLUS}</span>
            <span class="me-cell-main">
              <span class="me-cell-label">${tHtml("API / CLI 外部成员")}</span>
              <span class="me-cell-sub">${tHtml("OpenAI 兼容接口成员管理")}</span>
            </span>
            <span class="me-cell-val">${extCount}</span>
            <span class="me-cell-arrow">›</span>
          </button>
          ${
            supportsPool
              ? `
                <button id="proxy-pool-btn" class="me-cell" type="button">
                  <span class="me-cell-icon">${ICON_PROXY_STATUS}</span>
                  <span class="me-cell-main">
                    <span class="me-cell-label">${tHtml("代理池管理")}</span>
                    <span class="me-cell-sub">${tHtml("为协议请求与账号分配代理池")}</span>
                  </span>
                  <span class="me-cell-val">${poolCount}</span>
                  <span class="me-cell-arrow">›</span>
                </button>
              `
              : ""
          }
        </div>

        <div class="me-section-title">${tHtml("偏好与系统")}</div>
        <div class="me-section">
          <button id="settings-btn" class="me-cell" type="button">
            <span class="me-cell-icon">${ICON_SETTINGS}</span>
            <span class="me-cell-main">
              <span class="me-cell-label">${tHtml("应用设置")}</span>
              <span class="me-cell-sub">${supportsPool ? t("自动审批 · 协议直连 · 代理池") : t("自动审批 · 协议直连")}</span>
            </span>
            <span class="me-cell-arrow">›</span>
          </button>
          <button id="theme-toggle-btn" class="me-cell" type="button">
            <span class="me-cell-icon">${themeIcon(themeMode)}</span>
            <span class="me-cell-main">
              <span class="me-cell-label">${tHtml("外观主题")}</span>
            </span>
            <span class="me-cell-val">${themeLabel(themeMode)}</span>
            <span class="me-cell-arrow">›</span>
          </button>
          <button id="check-update-btn" class="me-cell" type="button">
            <span class="me-cell-icon">${ICON_UPDATE}</span>
            <span class="me-cell-main">
              <span class="me-cell-label">${tHtml("关于与更新")}</span>
            </span>
            ${hasUpdate ? `<span class="me-update-badge">v${escapeHtml(updateState.result!.latestVersion)}</span>` : ""}
            <span class="me-cell-arrow">›</span>
          </button>
        </div>
      </div>
    </div>
  `;
}

function renderDownloadToast(): string {
  if (!downloadToast) return "";
  const isStarted = downloadToast.status === "started";
  const isDone = downloadToast.status === "completed";
  const isFail = downloadToast.status === "failed";
  const label = isStarted
    ? t("正在下载：{0}", downloadToast.filename)
    : isDone
      ? t("下载完成：{0}", downloadToast.filename)
      : t("下载失败：{0}{1}", downloadToast.filename, downloadToast.error ? `（${downloadToast.error}）` : "");
  return `
    <div id="download-toast" class="download-toast ${isFail ? "error" : isDone ? "success" : ""}" role="status" aria-live="polite">
      <span class="download-toast-text" title="${escapeHtml(label)}">${escapeHtml(label)}</span>
      ${isDone ? `<button id="download-reveal-btn" class="download-toast-action" data-download-id="${downloadToast.id}" type="button">${tHtml("在文件夹中显示")}</button>` : ""}
      <button id="download-close-btn" class="download-toast-close" type="button" aria-label="${tHtml("关闭下载提示")}">✕</button>
    </div>
  `;
}

function formatDesktopControlLabel(p: DesktopControlProgressPayload): string {
  const name = p.targetName || t("助手");
  const action = p.action || t("执行中");
  return p.maxSteps > 0
    ? t("正在控制电脑（{0} · 第 {1}/{2} 步）：{3}", name, p.step, p.maxSteps, action)
    : t("正在控制电脑（{0} · 第 {1} 步）：{2}", name, p.step, action);
}

function renderDesktopControlFloatingBar(): string {
  const p = desktopControlProgress;
  if (!p || !p.active) return "";
  const label = formatDesktopControlLabel(p);
  return `
    <div id="desktop-control-bar" class="desktop-control-bar" role="status" aria-live="polite">
      <span class="desktop-control-dot" aria-hidden="true"></span>
      <span class="desktop-control-text" title="${escapeHtml(label)}">${escapeHtml(label)}</span>
      <button id="desktop-control-stop-btn" class="desktop-control-stop-btn" type="button">${tHtml("停止控制 (Cmd/Ctrl+Shift+Esc)")}</button>
    </div>
  `;
}

function supportsWebProtocolSwitch(id?: ProviderId): boolean {
  return id === "hark" || id === "muse" || (id === "gemini" && !isMobilePlatform(snapshot?.platform));
}

function usesNativeDirectStage(acc: AccountRecord | undefined): boolean {
  if (!acc) return false;
  if (acc.providerId === "cue" || acc.providerId === "dot") return true;
  if (acc.providerId === "xiaodou") {
    return Boolean(acc.lightweightChat) || isMobilePlatform(snapshot?.platform);
  }
  if (acc.authState !== "authenticated") return false;
  return supportsWebProtocolSwitch(acc.providerId) && Boolean(acc.lightweightChat);
}

type DirectShellConfig = {
  providerId: ProviderId;
  uuid: string;
  displayName: string;
  avatarHtml: string;
  workingAvatarHtml?: string;
  badgeHtml: string;
  subHtml: string;
  presenceDotHtml?: string;
  providerLabel?: string;
  modeSegHtml?: string;
  quotaPillHtml?: string;
  limitBannerHtml?: string;
  cueAgentBarHtml?: string;
  extraHeaderActionsHtml: string;
  composerControlsHtml?: string;
  drawerHtml?: string;
  emptyTitle: string;
  emptyDesc: string;
  isModal: boolean;
  canSwitchWebView: boolean;
  logoutBtnHtml?: string;
};

async function copyTextWithFlash(text: string, btn: HTMLElement | null, doneLabel = t("已复制")): Promise<void> {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    if (btn) {
      const prev = btn.textContent;
      btn.textContent = doneLabel;
      setTimeout(() => {
        if (btn.isConnected && prev !== null) {
          btn.textContent = prev;
        }
      }, 1200);
    }
  } catch {
    // ignore clipboard failures in restricted views
  }
}

function formatConversationMarkdown(title: string, messages: GroupChatMessage[]): string {
  const exportedAt = new Date().toLocaleString(getLanguage());
  const lines: string[] = [`# ${title}`, "", t("> 导出时间：{0}", exportedAt), ""];
  for (const m of messages) {
    const timeStr = new Date(m.createdAtMs).toLocaleString(getLanguage());
    const who = m.role === "user" ? t("我") : m.senderName || t("助手");
    lines.push(`### ${who}（${timeStr}）`, "");
    if (m.content.trim()) {
      lines.push(m.content.trim(), "");
    }
    if ((m.media ?? []).length > 0) {
      for (const att of m.media ?? []) {
        lines.push(t("- 附件：{0} ({1})", att.name || att.kind, att.url));
      }
      lines.push("");
    }
    if (m.error) {
      lines.push(t("> 状态说明：{0}", tBackend(m.error)), "");
    }
    lines.push("---", "");
  }
  return lines.join("\n");
}

async function exportConversationMarkdown(
  filename: string,
  title: string,
  messages: GroupChatMessage[],
  owner: string,
  onStatus?: (msg: string) => void
): Promise<void> {
  if (messages.length === 0) return;
  try {
    let before = snapshot?.historyStarts?.[owner] ?? 0;
    const pages = [messages];
    while (before > 0) {
      const page = await invoke<GroupChatMessage[]>("load_chat_history", { owner, before });
      if (!page.length) throw new Error(t("历史消息读取不完整"));
      pages.push(page);
      before -= page.length;
    }
    const content = formatConversationMarkdown(title, pages.reverse().flat());
    const res = await invoke<{
      filename: string;
      savedPath: string | null;
      downloadId: number | null;
    }>("export_chat_markdown", { filename, content });
    if (res.savedPath) {
      if (snapshot) {
        snapshot.notice = t("已导出至：{0}", res.savedPath);
        rerenderPreservingScroll();
      }
      return;
    }
    const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = res.filename || filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    await navigator.clipboard.writeText(content).catch(() => {});
    if (snapshot) {
      snapshot.notice = t("已导出 Markdown（并复制到剪贴板）");
      rerenderPreservingScroll();
    }
  } catch (err) {
    (onStatus ?? showInlineNotice)(String(err));
  }
}

let cueRoleComposerOpen = false;
let cueRoleNameDraft = "";
let cueRoleSessionDraft = "";
let cueRolePromptDraft = "";

function stripNoteActionBlocksForDisplay(text: string): string {
  return text
    .replace(/```\s*(?:note_action|note-action|noteaction)\b[^\n]*\r?\n[\s\S]*?```/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function renderAiNoteActionsHtml(
  state: ManagerSnapshot,
  scope: "direct" | "group",
  targetId: string,
  msg: GroupChatMessage
): string {
  const actions = msg.noteActions ?? [];
  if (actions.length === 0) return "";
  const noteIds = new Set((state.notes ?? []).map((n) => n.id));
  const kindLabel = (k: string): string => {
    switch (k) {
      case "create":
        return t("新建笔记");
      case "append":
        return t("追加笔记");
      case "replace":
        return t("改写笔记");
      case "delete":
        return t("删除笔记");
      case "read":
        return t("读取笔记");
      default:
        return k;
    }
  };
  const statusLabel = (s: string): { text: string; cls: string } => {
    switch (s) {
      case "executed":
        return { text: t("已执行"), cls: "is-executed" };
      case "pending_approval":
        return { text: t("待确认"), cls: "is-pending" };
      case "rejected":
        return { text: t("已忽略"), cls: "is-rejected" };
      case "undone":
        return { text: t("已撤销"), cls: "is-undone" };
      default:
        return { text: t("失败"), cls: "is-error" };
    }
  };

  return `<div class="ai-note-actions-list">
    ${actions
      .map((act) => {
        const st = statusLabel(act.status);
        const canOpen = Boolean(act.noteId && noteIds.has(act.noteId) && !(act.kind === "delete" && act.status === "executed"));
        const canApprove = act.status === "pending_approval";
        const canUndo = act.status === "executed" && act.kind !== "read";
        const detail = act.error
          ? tBackend(act.error)
          : act.summary
            ? tBackend(act.summary)
            : "";
        return `
          <div class="ai-note-action-card ${st.cls}">
            <div class="ai-note-action-head">
              ${scope === "direct" && targetId === `api:${BUILTIN_BRAIN_AGENT_ID}` && !isMobilePlatform(state.platform) ? ICON_NOTEBOOK_SM : ""}
              <span class="ai-note-kind-badge">${escapeHtml(kindLabel(act.kind))}</span>
              <span class="ai-note-action-title">${escapeHtml(act.title || t("未命名笔记"))}</span>
              <span class="ai-note-status-badge ${st.cls}">${escapeHtml(st.text)}</span>
            </div>
            ${detail ? `<div class="ai-note-action-sub">${escapeHtml(detail)}</div>` : ""}
            ${
              canApprove && act.kind === "replace" && act.content
                ? `<div class="ai-note-action-preview">${escapeHtml(act.content.slice(0, 200))}${act.content.length > 200 ? "…" : ""}</div>`
                : ""
            }
            ${
              canOpen || canApprove || canUndo
                ? `<div class="ai-note-action-ops">
                    ${canApprove ? `<button class="mini-btn primary-text" data-ai-note-approve="${escapeHtml(act.id)}" data-ai-note-scope="${escapeHtml(scope)}" data-ai-note-target="${escapeHtml(targetId)}" data-ai-note-msg="${escapeHtml(msg.id)}" type="button">${btnLabel(uiIcons.ICON_CHECK, "确认执行")}</button><button class="mini-btn" data-ai-note-reject="${escapeHtml(act.id)}" data-ai-note-scope="${escapeHtml(scope)}" data-ai-note-target="${escapeHtml(targetId)}" data-ai-note-msg="${escapeHtml(msg.id)}" type="button">${btnLabel(uiIcons.ICON_CLOSE, "忽略")}</button>` : ""}
                    ${canOpen ? `<button class="mini-btn" data-ai-note-open="${escapeHtml(act.noteId!)}" type="button">${canApprove ? tHtml("查看原笔记") : tHtml("打开笔记")}</button>` : ""}
                    ${canUndo ? `<button class="mini-btn warn-text" data-ai-note-undo="${escapeHtml(act.id)}" data-ai-note-scope="${escapeHtml(scope)}" data-ai-note-target="${escapeHtml(targetId)}" data-ai-note-msg="${escapeHtml(msg.id)}" type="button">${btnLabel(uiIcons.ICON_UNDO, "撤销")}</button>` : ""}
                  </div>`
                : ""
            }
          </div>
        `;
      })
      .join("")}
  </div>`;
}

let earlierMessages: {
  owner: string;
  from: number;
  to: number;
  messages: GroupChatMessage[];
  lastRecent: GroupChatMessage[];
} | null = null;

function getRecentMessagesForOwner(state: ManagerSnapshot, owner: string): GroupChatMessage[] {
  if (owner.startsWith("group:")) {
    const gid = owner.slice("group:".length);
    return state.groupChats.find((g) => g.id === gid)?.messages ?? [];
  }
  if (owner.startsWith("direct:")) {
    const rest = owner.slice("direct:".length);
    const firstColon = rest.indexOf(":");
    const secondColon = firstColon >= 0 ? rest.indexOf(":", firstColon + 1) : -1;
    if (firstColon > 0 && secondColon > firstColon) {
      const pid = rest.slice(0, firstColon);
      const uuid = rest.slice(firstColon + 1, secondColon);
      const topicId = rest.slice(secondColon + 1);
      const chat = (state.cueDirectChats ?? []).find(
        (c) => (c.providerId ?? "cue") === pid && c.accountUuid === uuid
      );
      if (!chat) return [];
      if ((chat.activeTopicId ?? "") === topicId) return chat.messages;
      return chat.archivedTopics?.find((t) => t.id === topicId)?.messages ?? [];
    }
  }
  return [];
}

function matchesChatSearch(message: GroupChatMessage, query: string): boolean {
  return message.content.toLowerCase().includes(query) || (message.senderName ?? "").toLowerCase().includes(query);
}

function chatPage(state: ManagerSnapshot, owner: string, recent: GroupChatMessage[], query: string) {
  const start = state.historyStarts?.[owner] ?? 0;
  if (earlierMessages && earlierMessages.owner !== owner) {
    earlierMessages = null;
  }
  if (earlierMessages) {
    if (start < earlierMessages.from || start < earlierMessages.to) {
      earlierMessages = null;
    } else if (start > earlierMessages.to) {
      const delta = start - earlierMessages.to;
      if (delta <= earlierMessages.lastRecent.length) {
        const existingIds = new Set(earlierMessages.messages.map((m) => m.id));
        const recentIds = new Set(recent.map((m) => m.id));
        const slid = earlierMessages.lastRecent
          .slice(0, delta)
          .filter((m) => !existingIds.has(m.id) && !recentIds.has(m.id));
        earlierMessages = {
          owner,
          from: earlierMessages.from,
          to: start,
          messages: slid.length ? [...earlierMessages.messages, ...slid] : earlierMessages.messages,
          lastRecent: recent.slice(),
        };
      } else {
        earlierMessages = null;
      }
    } else {
      earlierMessages.lastRecent = recent.slice();
    }
  }
  const loaded = earlierMessages?.messages ?? [];
  const before = earlierMessages ? earlierMessages.from : start;
  const matches = (m: GroupChatMessage) => matchesChatSearch(m, query);
  const visible = (m: GroupChatMessage) => query ? matches(m) : !isReactionTurn(owner, m);
  const messages = recent.filter(visible);
  const history = loaded.filter(visible);
  return {
    owner, messages, history, before,
    visible: messages.length + history.length, total: recent.length + loaded.length,
  };
}

const loadingHistory = new Set<string>();

function renderReplyPlaceholder(msg: GroupChatMessage, hasBody: boolean): string {
  if (msg.error || msg.pendingApproval) return "";
  const tool = currentToolLabel(msg, getLanguage() === "en");
  if (tool) return `<span class="reply-tool" role="status">${escapeHtml(tool)}</span>`;
  if (hasBody || (msg.status !== "sending" && msg.status !== "streaming")) return "";
  const label = msg.stageLabel || (msg.status === "sending" ? t("思考中…") : t("输入中…"));
  return `<span class="reply-placeholder" role="status" aria-label="${escapeHtml(tBackend(label))}"><i></i><i></i><i></i></span>`;
}

function renderHistory({ owner, before, history }: ReturnType<typeof chatPage>): string {
  const button = before > 0
    ? `<button class="mini-link-btn" type="button" data-history-owner="${escapeHtml(owner)}" data-history-before="${before}" ${loadingHistory.has(owner) ? "disabled" : ""}>${btnLabel(uiIcons.ICON_HISTORY, "加载更早的消息")}</button>`
    : "";
  return button + history.map((message) => {
    const name = message.role === "user" ? t("我") : message.senderName;
    const role = message.role === "user" ? "user" : "assistant";
    const content = message.noteActions?.length ? stripNoteActionBlocksForDisplay(message.content) : message.content;
    return `<div class="group-msg ${role}" data-msg-id="${escapeHtml(message.id)}">
      <div class="group-msg-col">
        <div class="group-msg-head">${escapeHtml(name)} · ${escapeHtml(formatChatDividerTime(message.createdAtMs))}</div>
        <div class="group-bubble ${role}">
          <div class="group-msg-text md-rendered">${renderMessageTextWithMentions(content || message.error || "", [], owner.startsWith("direct:") && role === "assistant" ? "reply" : undefined)}</div>
          ${renderMessageMediaHtml(message.media ?? [])}
          ${reactionBadge(owner, message.id)}
        </div>
        ${transcriptTools(message)}
      </div>
    </div>`;
  }).join("");
}

async function loadHistory(button: HTMLButtonElement): Promise<void> {
  const owner = button.dataset.historyOwner;
  const before = Number(button.dataset.historyBefore);
  const container = button.closest<HTMLElement>("[data-chat-scroll-key]");
  const start = owner && snapshot?.historyStarts?.[owner];
  if (!owner || !start || !container || button.disabled || loadingHistory.has(owner)) return;
  const prevRecent = snapshot ? getRecentMessagesForOwner(snapshot, owner).slice() : [];
  button.disabled = true;
  loadingHistory.add(owner);
  try {
    const page = await invoke<GroupChatMessage[]>("load_chat_history", { owner, before });
    if (!button.isConnected || !page.length) return;
    const curStart = snapshot?.historyStarts?.[owner] ?? 0;
    const curRecent = snapshot ? getRecentMessagesForOwner(snapshot, owner) : [];
    const height = container.scrollHeight;
    const top = container.scrollTop;
    const key = container.dataset.chatScrollKey!;
    if (earlierMessages?.owner === owner && earlierMessages.from === before) {
      earlierMessages = {
        ...earlierMessages,
        from: Math.max(0, before - page.length),
        messages: [...page, ...earlierMessages.messages],
      };
    } else if (!earlierMessages && curStart >= before) {
      const delta = curStart - before;
      if (delta > prevRecent.length) return;
      const curRecentIds = new Set(curRecent.map((m) => m.id));
      const pageIds = new Set(page.map((m) => m.id));
      const slid = prevRecent
        .slice(0, delta)
        .filter((m) => !curRecentIds.has(m.id) && !pageIds.has(m.id));
      earlierMessages = {
        owner,
        from: Math.max(0, before - page.length),
        to: curStart,
        messages: slid.length ? [...page, ...slid] : page,
        lastRecent: curRecent.slice(),
      };
    } else {
      return;
    }
    rerenderPreservingScroll();
    const updated = document.querySelector<HTMLElement>(`[data-chat-scroll-key="${CSS.escape(key)}"]`);
    if (updated) setChatScrollTopProgrammatically(updated, top + updated.scrollHeight - height, false);
  } catch (error) {
    showInlineNotice(String(error));
  } finally {
    loadingHistory.delete(owner);
    const current = document.querySelector<HTMLButtonElement>(`button[data-history-owner="${CSS.escape(owner)}"]`);
    if (current) current.disabled = false;
  }
}

async function sendMessageReaction(owner: string, id: string, emoji: string): Promise<void> {
  const state = snapshot;
  if (!state || switchingTopicKey) throw new Error(t("请等待会话切换完成"));
  const recent = getRecentMessagesForOwner(state, owner);
  const message = recent.find(m => m.id === id) ??
    (earlierMessages?.owner === owner ? earlierMessages.messages.find(m => m.id === id) : undefined);
  const request = message && reactionRequest(state, owner, message, emoji);
  if (!request) throw new Error(t("无法确定接收表情的 AI，请选择一条 AI 回复"));
  if (request.busy || cueDirectSending) {
    throw new Error(t("请等当前回复完成后再发送表情"));
  }
  const navigation = navSwitchGen;
  cueDirectSending = true;
  try {
    if (request.command === "send_direct_message" && request.args.providerId === "gemini" &&
        geminiModeRequest?.uuid === request.args.uuid) {
      const pending = geminiModeRequest.result;
      await pending;
      if (navigation !== navSwitchGen || pending !== geminiModeRequest?.result || switchingTopicKey ||
          !snapshot || !reactionRequest(snapshot, owner, message, emoji)) {
        throw new Error(t("请等待会话切换完成"));
      }
    }
    const next = await invoke<ManagerSnapshot>(request.command, request.args);
    const sent = getRecentMessagesForOwner(next, owner).find(m =>
      m.role === "user" && m.content === request.args.content && !recent.some(previous => previous.id === m.id));
    if (sent) markReactionTurn(owner, sent.id);
    if (navigation === navSwitchGen) {
      snapshot = next;
      forceChatScrollBottomKeys.add(request.scrollKey);
    }
  } finally {
    cueDirectSending = false;
    rerenderPreservingScroll();
  }
}

function transcriptTools(msg: GroupChatMessage, extras = "", group = false): string {
  const time = formatChatDividerTime(msg.createdAtMs);
  return messageTools(msg.role === "user" ? "user" : "assistant",
    time === formatShortTime(msg.createdAtMs) ? t("今天 {0}", time) : time,
    Boolean(msg.content.trim()), extras, group ? msg.id : undefined);
}

function renderDirectMessageActions(msg: GroupChatMessage): string {
  const id = escapeHtml(msg.id);
  const note = msg.content.trim() ? `<button data-save-note-direct-id="${id}" type="button">${ICON_NOTEBOOK_SM}${tHtml("存笔记")}</button>` : "";
  const resend = msg.role === "user" && (note || msg.media?.length)
    ? `<button data-resend-direct-msg-id="${id}" type="button" ${cueDirectSending ? "disabled" : ""}>${ICON_REFRESH}${tHtml("重发")}</button>` : "";
  return transcriptTools(msg, note + resend);
}

function swapDirectTopicDraft(key: string, previous: string | undefined, after: CueDirectChatRecord, roleIds: string[]) {
  const prefix = `${key}:topic:`;
  const restored = prefix + after.activeTopicId;
  const retained = new Set(after.archivedTopics?.map(topic => prefix + topic.id));
  // Empty role conversations are not archived, but may still have unsent drafts.
  for (const id of roleIds) retained.add(prefix + "cue-agent-" + id);
  function swap<T>(drafts: Record<string, T>) {
    if (previous && drafts[key]) drafts[prefix + previous] = drafts[key];
    delete drafts[key];
    if (drafts[restored]) drafts[key] = drafts[restored];
    delete drafts[restored];
    for (const id of Object.keys(drafts)) {
      if (id.startsWith(prefix) && !retained.has(id)) delete drafts[id];
    }
  }
  swap(cueDirectDrafts);
  swap(directAttachedFiles);
}

type CueRoleChange = { run: () => Promise<ManagerSnapshot>; deleting?: string };

async function changeDirectTopic(state: ManagerSnapshot, providerId: ProviderId, uuid: string, action?: string | CueRoleChange) {
  const generation = navSwitchGen;
  const searchRevision = directSearchRevision;
  const target = (c: CueDirectChatRecord) => (c.providerId ?? "cue") === providerId && c.accountUuid === uuid;
  const live = snapshot ?? state;
  const before = live.cueDirectChats?.find(target);
  const cueAccount = (s: ManagerSnapshot) => providerId === "cue"
    ? s.accounts.find(a => a.providerId === "cue" && a.uuid === uuid) : undefined;
  const account = cueAccount(live);
  const activeRole = account?.activeCueAgentUid || account?.cueAgents?.[0]?.agentUid;
  const previous = before?.activeTopicId || (activeRole ? "cue-agent-" + activeRole : undefined);
  const role = typeof action === "object" ? action : undefined;
  const key = `${providerId}:${uuid}`;
  if (loadingDirectAttachments.has(key)) throw new Error(t("正在读取附件，请稍后再试。"));
  const deleting = role?.deleting ? "cue-agent-" + role.deleting : undefined;
  const hasDraft = (id: string) => Boolean(cueDirectDrafts[id]?.trim() || directAttachedFiles[id]?.length);
  const deletingDraft = deleting && hasDraft(deleting === previous ? key : key + ":topic:" + deleting);
  // Empty temporary topics are discarded by the backend when a role is selected.
  const retainedRole = account?.cueAgents?.some(agent => previous === "cue-agent-" + agent.agentUid);
  const changesRole = role && (!role.deleting || role.deleting === activeRole);
  const losesEmptyTopic = !before?.messages.length && (!action || (changesRole && !retainedRole));
  if (deletingDraft || (losesEmptyTopic && hasDraft(key))) {
    throw new Error(t("当前新对话有未发送的内容，请先发送或清空后再切换话题。"));
  }
  if (cueDirectSending || topicBusy(before)) {
    throw new Error(t("发送中…"));
  }
  if (switchingTopicKey) return false;
  switchingTopicKey = key;
  try {
    rerenderPreservingScroll();
    const next = role ? await role.run() : action
      ? await invoke<ManagerSnapshot>("switch_direct_chat_topic", { providerId, uuid, topicId: action })
      : await invoke<ManagerSnapshot>("clear_direct_chat", { providerId, uuid });
    // The backend already switched this account, even if the user navigated away.
    const after = next.cueDirectChats?.find(target);
    const changed = !role || (changesRole && after?.activeTopicId !== previous);
    if (after && changed) {
      const archived = !role || before?.messages.length ? after.archivedTopics?.[0]?.id : undefined;
      swapDirectTopicDraft(key, before?.activeTopicId || archived || previous, after,
        cueAccount(next)?.cueAgents?.map(agent => agent.agentUid) ?? []);
    }
    if (generation !== navSwitchGen) return false;
    if (changed && searchRevision === directSearchRevision) {
      directSearchOpen = false;
      directSearchQuery = "";
    }
    snapshot = next;
    return true;
  } finally {
    switchingTopicKey = null;
  }
}

function renderEmptyChat(state: ManagerSnapshot, members: AccountKey[], title: string, description: string): string {
  if (!isMobilePlatform(state.platform)) return welcome(state);
  const icons = new Map<string, string>();
  for (const member of members) {
    const brain = member.providerId === "api" && member.uuid === getLocalBrainChannelId(state);
    const key = brain ? "local-brain" : member.providerId;
    if (icons.has(key)) continue;
    icons.set(key, brain
      ? '<img src="/logos/brain.svg" alt="" draggable="false" />'
      : renderCategoryIcon(state, { id: member.providerId, label: member.providerId }));
    if (icons.size === 4) break;
  }
  return `<div class="group-empty-chat">
    <div class="chat-agent-logos" aria-hidden="true">${Array.from(icons.values()).join("") || ICON_GROUP}</div>
    <div class="group-empty-title">${escapeHtml(title)}</div>
    <div class="group-empty-desc">${escapeHtml(description)}</div>
  </div>`;
}

function renderDirectChatShell(state: ManagerSnapshot, cfg: DirectShellConfig): string {
  const directChat: CueDirectChatRecord | undefined = (state.cueDirectChats ?? []).find(
    (c) => (c.providerId ?? "cue") === cfg.providerId && c.accountUuid === cfg.uuid
  );
  const allMessages = directChat?.messages ?? [];
  const q = directSearchQuery.trim().toLowerCase();
  const draftKey = `${cfg.providerId}:${cfg.uuid}`;
  const owner = `direct:${draftKey}:${directChat?.activeTopicId ?? ""}`;
  const page = chatPage(state, owner, allMessages, q);
  const draftVal = cueDirectDrafts[draftKey] ?? "";
  const attached = directAttachedFiles[draftKey] ?? [];
  const hasBusyMsg = allMessages.some(
    (m) => m.status === "sending" || m.status === "streaming" || m.status === "queued"
  );

  const isMobile = isMobilePlatform(state.platform);
  const isBrain = cfg.providerId === "api" && cfg.uuid === getLocalBrainChannelId(state);
  const brainUnavailable = isBrain && !getConfiguredLocalBrainKeys(state).length;
  let prevDirectMsgMs: number | null = null;
  const msgsHtml =
    allMessages.length === 0
      ? renderEmptyChat(state, [cfg], cfg.emptyTitle, cfg.emptyDesc)
      : page.visible === 0
        ? `
          <div class="group-empty-chat">
            <div class="group-empty-title">${tHtml("未找到匹配消息")}</div>
            <div class="group-empty-desc">${tHtml("关键词「{0}」无命中结果。", escapeHtml(directSearchQuery))}</div>
          </div>
        `
        : page.messages
            .map((msg) => {
              const showTimeDivider = shouldShowChatTimeDivider(prevDirectMsgMs, msg.createdAtMs);
              prevDirectMsgMs = msg.createdAtMs;
              const timeDividerHtml = showTimeDivider && isMobile
                ? `<div class="chat-time-divider"><span>${escapeHtml(formatChatDividerTime(msg.createdAtMs))}</span></div>`
                : "";
              if (msg.role === "user") {
                const userMedia = msg.media ?? [];
                const userMediaHtml = userMedia.length > 0 ? renderMessageMediaHtml(userMedia) : "";
                return `
                  ${timeDividerHtml}
                  <div class="group-msg user" data-msg-id="${escapeHtml(msg.id)}">
                    <div class="group-msg-user-col">
                      <div class="group-bubble user">
                        ${userMediaHtml}
                        ${msg.content.trim() ? `<div class="group-msg-text md-rendered">${renderMessageTextWithMentions(msg.content, [])}</div>` : ""}
                        ${reactionBadge(owner, msg.id)}
                      </div>
                      ${renderDirectMessageActions(msg)}
                    </div>
                    ${renderUserAvatarHtml()}
                  </div>
                `;
              }
              const statusPill =
                msg.status === "sending"
                  ? `<span class="group-status-pill sending">${tHtml("思考中…")}</span>`
                  : msg.status === "streaming"
                    ? `<span class="group-status-pill streaming">${tHtml("输入中…")}</span>`
                    : msg.status === "waiting_approval"
                      ? `<span class="group-status-pill warn">${tHtml("待授权确认")}</span>`
                      : msg.status === "needs_auth"
                        ? `<span class="group-status-pill warn">${tHtml("需重新授权")}</span>`
                        : msg.status === "error"
                          ? `<span class="group-status-pill err">${tHtml("发送失败")}</span>`
                          : "";
              const mediaItems = msg.media ?? [];
              const imageOnly = cfg.providerId === "gemini" && mediaItems.length > 0 &&
                mediaItems.every((item) => item.kind === "image");
              const mediaHtml = renderMessageMediaHtml(mediaItems, { imageOnly });
              const hasNoteActions = (msg.noteActions?.length ?? 0) > 0;
              const displayDirectContent = imageOnly ? "" : hasNoteActions
                ? stripNoteActionBlocksForDisplay(msg.content)
                : msg.content;
              const noteActionsHtml = renderAiNoteActionsHtml(
                state,
                "direct",
                `${cfg.providerId}:${cfg.uuid}`,
                msg
              );
              const placeholder = renderReplyPlaceholder(msg, Boolean(displayDirectContent.trim() || mediaHtml || hasNoteActions));
              const bodyContent = (displayDirectContent.trim()
                ? `<div class="group-msg-text md-rendered">${renderMessageTextWithMentions(displayDirectContent, [], msg.status === "streaming" ? "stream" : "reply")}</div>`
                : "") + mediaHtml;
              const approvalHtml =
                msg.status === "waiting_approval" && msg.pendingApproval
                  ? `<div class="direct-approval-card">
                      <div class="direct-approval-title">${tHtml("需要授权确认")}</div>
                      <div class="direct-approval-summary">${escapeHtml(msg.pendingApproval.summary)}</div>
                      <div class="direct-approval-actions">
                        ${msg.pendingApproval.options
                          .map(
                            (opt) =>
                              `<button class="btn mini-test-btn direct-approve-action-btn ${opt.destructive ? "danger-outline" : "primary"}" data-approve-msg-id="${escapeHtml(msg.id)}" data-approve-decision="${escapeHtml(opt.decision)}" type="button" ${cueStageBusy ? "disabled" : ""}>${escapeHtml(opt.label)}</button>`
                          )
                          .join("")}
                        ${cfg.canSwitchWebView ? `<button class="btn mini-test-btn direct-switch-webview-btn" type="button" ${cueStageBusy ? "disabled" : ""}>${btnLabel(uiIcons.ICON_GLOBE, "切回网页端处理")}</button>` : ""}
                      </div>
                    </div>`
                  : "";
              const errHtml =
                msg.status === "error" || msg.status === "needs_auth"
                  ? `<div class="group-error-box">
                      ${msg.error ? `<span>${escapeHtml(tBackend(msg.error))}</span>` : ""}
                      <div class="direct-error-inline-actions">
                        <button class="btn mini-test-btn" data-direct-retry-msg-id="${escapeHtml(msg.id)}" type="button" ${cueStageBusy ? "disabled" : ""}>${btnLabel(uiIcons.ICON_REFRESH, "重试")}</button>
                        ${cfg.canSwitchWebView ? `<button class="btn mini-test-btn direct-switch-webview-btn" type="button" ${cueStageBusy ? "disabled" : ""}>${btnLabel(uiIcons.ICON_GLOBE, "切回网页端处理")}</button>` : ""}
                      </div>
                    </div>`
                  : "";
              const progressLabel = placeholder ? "" : msg.status === "queued" ? tHtml("排队中…") : statusPill;
              const mobileMeta = isMobile && progressLabel
                ? `<div class="group-msg-meta">${progressLabel}</div>`
                : "";
              const progress = !isMobile && progressLabel
                ? `<div class="brain-progress"><span role="status">${progressLabel}</span></div>` : "";
              return `
                ${timeDividerHtml}
                <div class="group-msg assistant" data-msg-id="${escapeHtml(msg.id)}">
                  ${!isMobile ? "" : `<div class="group-msg-avatar">${cfg.avatarHtml}</div>`}
                  <div class="group-msg-main">
                    ${mobileMeta}
                    <div class="group-bubble assistant ${msg.status === "needs_auth" || msg.status === "waiting_approval" ? "needs-auth" : msg.status === "error" ? "has-error" : ""}">
                      ${bodyContent}
                      ${placeholder}
                      ${approvalHtml}
                      ${noteActionsHtml}
                      ${errHtml}
                      ${reactionBadge(owner, msg.id)}
                    </div>
                    ${progress}
                    ${renderDirectMessageActions(msg)}
                  </div>
                </div>
              `;
            })
            .join("");

  const canNewTopic = (allMessages.length > 0 || Boolean(directChat?.threadUrl)) &&
    !(isBrain && (hasBusyMsg || cueDirectSending));
  const wrapTag = cfg.isModal ? "div" : "main";
  const wrapClass = cfg.isModal
    ? "modal-card cue-stage-modal cue-direct-modal"
    : "group-chat-stage cue-direct-stage";
  const attachTrayHtml = renderComposerAttachTray(attached, "data-remove-attach-idx");
  const attachTitle = isMobile
    ? t("附加图片或文件（单次最多 6 个，单文件 ≤ 50MB）")
    : t("附加图片或文件（≤ 50MB 直接上传，> 50MB 自动按本地路径引用；最多 6 个）");
  const inputPlaceholder = isMobile
    ? t("给 {0} 发消息…", cfg.displayName)
    : t("给 {0} 发消息（支持图片/文件拖入或粘贴，Enter 发送，Shift+Enter 换行）", cfg.displayName);

  const archivedTopics: DirectChatTopic[] = directChat?.archivedTopics ?? [];
  const hasTopics = archivedTopics.length > 0;
  const activeTopicTitle = directChat?.activeTopicTitle?.trim() || t("当前对话");
  const topicsPopoverHtml =
    directTopicsOpen && (hasTopics || allMessages.length > 0)
      ? `
        <div class="direct-topics-popover" role="menu">
          <div class="direct-topics-head">
            <span>${tHtml("历史话题 ({0})", archivedTopics.length)}</span>
            <button id="direct-topics-close-btn" class="mini-link-btn" type="button">${btnLabel(uiIcons.ICON_CLOSE, "关闭")}</button>
          </div>
          <div class="direct-topic-item active">
            <div class="direct-topic-main">
              <div class="direct-topic-title">${escapeHtml(activeTopicTitle)}</div>
              <div class="direct-topic-meta">${tHtml("进行中 · {0} 条消息", allMessages.length + (state.historyStarts?.[owner] ?? 0))}</div>
            </div>
            ${allMessages.length > 0 ? `<button class="mini-link-btn danger" data-delete-topic-id="__current__" type="button" title="${tHtml("清空当前对话记录")}">${btnLabel(uiIcons.ICON_CLEAR, "清空")}</button>` : ""}
          </div>
          ${archivedTopics
            .map(
              (t) => `
              <div class="direct-topic-item">
                <button class="direct-topic-pick" data-switch-topic-id="${escapeHtml(t.id)}" type="button" ${isBrain && (hasBusyMsg || cueDirectSending || cueStageBusy) ? "disabled" : ""}>
                  <div class="direct-topic-title">${escapeHtml(t.title) || tHtml("新对话")}</div>
                  <div class="direct-topic-meta">${tHtml("{0} · {1} 条消息", formatShortTime(t.updatedAtMs), t.messages.length + (state.historyStarts?.[`direct:${draftKey}:${t.id}`] ?? 0))}</div>
                </button>
                <button class="mini-link-btn danger" data-delete-topic-id="${escapeHtml(t.id)}" type="button" title="${tHtml("删除话题")}">×</button>
              </div>
            `
            )
            .join("")}
        </div>
      `
      : "";

  const activeBusyMsg = [...allMessages]
    .reverse()
    .find((m) => m.role !== "user" && (m.status === "sending" || m.status === "streaming" || m.status === "queued"));
  const directHeaderStatus = resolveDirectHeaderStatus({
    busy: hasBusyMsg || cueDirectSending,
    toolLabel: activeBusyMsg ? currentToolLabel(activeBusyMsg, getLanguage() === "en") : null,
    idleLabel: t("空闲中"),
    workingLabel: t("努力工作中"),
  });
  const topicsLabel = tHtml("话题({0})", archivedTopics.length);
  const newTopicLabel = tHtml("新对话");
  const headerHtml =
    !isMobile && !cfg.isModal
      ? `
      <div class="group-chat-header cue-direct-header wx-direct-header" data-wx-drag="1">
        <div class="cue-direct-identity wx-direct-ident" data-wx-drag="1">
          ${renderDesktopPaneToggleGroup()}
          ${cfg.presenceDotHtml ?? ""}
          <span class="cue-direct-name wx-stage-title" title="${escapeHtml(cfg.displayName)}">${escapeHtml(cfg.displayName)}</span>
          ${cfg.providerLabel ? `<span class="wx-brand-tag">${escapeHtml(cfg.providerLabel)}</span>` : ""}
          ${cfg.modeSegHtml ?? cfg.badgeHtml}
          ${cfg.quotaPillHtml ?? ""}
        </div>
        ${renderHeaderCenterAvatarHtml(
          directHeaderStatus.busy && cfg.workingAvatarHtml ? cfg.workingAvatarHtml : cfg.avatarHtml,
          cfg.displayName,
          isBrain ? "is-brain" : "",
          directHeaderStatus
        )}
        <div class="group-header-actions cue-direct-actions">
          ${renderChatFontSizeControlHtml("btn icon-only")}
          <button id="direct-search-toggle-btn" class="btn ${directSearchOpen ? "primary" : ""}" type="button" title="${tHtml("搜索当前对话")}">${ICON_SEARCH}</button>
          <button id="direct-export-md-btn" class="btn" type="button" title="${tHtml("导出为 Markdown")}" ${allMessages.length === 0 ? "disabled" : ""}>${ICON_EXPORT}</button>
          ${hasTopics ? `<div class="direct-topics-wrap"><button id="direct-topics-toggle-btn" class="btn icon-only ${directTopicsOpen ? "primary" : ""}" type="button" title="${topicsLabel}" aria-label="${topicsLabel}" aria-expanded="${directTopicsOpen}">${ICON_HISTORY}</button>${topicsPopoverHtml}</div>` : ""}
          <button id="cue-direct-new-topic-btn" class="btn icon-only" type="button" title="${newTopicLabel}" aria-label="${newTopicLabel}" ${!canNewTopic || cueStageBusy ? "disabled" : ""}>${uiIcons.ICON_NEW_TOPIC}</button>
          ${cfg.extraHeaderActionsHtml}
          ${cfg.logoutBtnHtml ?? ""}
        </div>
      </div>
      ${cfg.limitBannerHtml ?? ""}
      `
      : `
      <div class="group-chat-header cue-direct-header wx-mob-chat-header">
        <div class="cue-direct-identity wx-mob-direct-ident">
          ${isMobile && cfg.isModal ? `<button id="modal-cancel-btn" class="ghost-icon-btn mobile-chat-back-btn" type="button" aria-label="${tHtml("返回")}">←</button>` : ""}
          ${cfg.presenceDotHtml ?? ""}
          <div class="cue-direct-title-col">
            <div class="cue-direct-title-row">
              <span class="cue-direct-name">${escapeHtml(cfg.displayName)}</span>
              ${cfg.modeSegHtml ?? cfg.badgeHtml}
            </div>
            ${cfg.quotaPillHtml ? `<div class="cue-direct-sub">${cfg.quotaPillHtml}</div>` : cfg.subHtml ? `<div class="cue-direct-sub">${cfg.subHtml}</div>` : ""}
          </div>
        </div>
        <div class="group-header-actions cue-direct-actions wx-mob-hdr-ops">
          ${renderChatFontSizeControlHtml("wx-hdr-btn icon-only")}
          <button id="direct-search-toggle-btn" class="wx-hdr-btn icon-only ${directSearchOpen ? "active" : ""}" type="button" title="${tHtml("搜索当前对话")}">${ICON_SEARCH}</button>
          ${hasTopics ? `<div class="direct-topics-wrap"><button id="direct-topics-toggle-btn" class="wx-hdr-btn ${directTopicsOpen ? "active" : ""}" type="button" title="${isBrain ? topicsLabel : tHtml("历史话题")}" aria-label="${topicsLabel}" aria-expanded="${directTopicsOpen}">${isBrain ? ICON_HISTORY : topicsLabel}</button>${topicsPopoverHtml}</div>` : ""}
          <button id="cue-direct-new-topic-btn" class="wx-hdr-btn" type="button" title="${newTopicLabel}" aria-label="${newTopicLabel}" ${!canNewTopic || cueStageBusy ? "disabled" : ""}>${isBrain ? ICON_PLUS : newTopicLabel}</button>
          ${cfg.extraHeaderActionsHtml}
          ${cfg.logoutBtnHtml ?? ""}
          ${cfg.isModal && !isMobile ? `<button id="modal-cancel-btn" class="ghost-icon-btn" type="button" aria-label="${tHtml("关闭")}">✕</button>` : ""}
        </div>
      </div>
      ${cfg.limitBannerHtml ?? ""}
      `;

  return `
    <${wrapTag} class="${wrapClass}" data-direct-provider="${escapeHtml(cfg.providerId)}" data-cue-uuid="${escapeHtml(cfg.uuid)}">
      ${headerHtml}
      ${cfg.cueAgentBarHtml ?? ""}
      ${
        directSearchOpen
          ? `<div class="chat-search-bar">
              <input id="direct-search-input" class="chat-search-input" placeholder="${tHtml("搜索当前对话消息内容…")}" value="${escapeHtml(directSearchQuery)}" />
              ${q ? `<span class="chat-search-count">${tHtml("匹配 {0} / {1}", page.visible, page.total)}</span>` : ""}
              <button id="direct-search-clear-btn" class="mini-link-btn" type="button">${btnLabel(uiIcons.ICON_CLOSE, "关闭")}</button>
            </div>`
          : ""
      }
      ${cfg.drawerHtml ?? ""}
      ${cueStageError ? `<div class="update-error-box cue-direct-err" role="alert">${escapeHtml(tBackend(cueStageError))}</div>` : ""}
      <div class="group-messages${!isMobile ? " brain-feed" : ""}" data-chat-owner="${escapeHtml(owner)}" data-chat-scroll-key="direct:${escapeHtml(cfg.providerId)}:${escapeHtml(cfg.uuid)}">${renderHistory(page)}${msgsHtml}</div>
      <div class="group-composer cue-direct-composer${isMobile ? "" : " wx-group-composer"}" ${switchingTopicKey === draftKey ? "inert" : ""}>
        ${isBrain && attached.some(f=>f.videoTime) ? '<small>视频抽帧 · 请使用支持图片的模型 · 如需语音内容，请使用「转写」</small>' : ""}
        <input id="direct-file-input" type="file" multiple hidden />
        <div id="direct-slash-menu" class="group-mention-menu slash-menu" hidden></div>
        <div class="group-input-row">
          ${isMobile ? `
          <button id="direct-attach-btn" class="btn direct-attach-btn" type="button" title="${escapeHtml(attachTitle)}" ${cueDirectSending ? "disabled" : ""}>+</button>
          <button id="direct-template-btn" class="btn direct-attach-btn" type="button" title="${tHtml("管理 / 插入 Prompt 模板（输入 / 也可呼出）")}">${ICON_TEMPLATE}</button>
          ${isBrain ? `<input type="file" hidden accept="video/*" id="brain-video-input"/>
          <button id="brain-video-btn" class="btn direct-attach-btn" type="button" title="视频分析 · 本机抽帧，无音频" aria-label="视频分析" ${cueDirectSending ? "disabled" : ""}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2" y="5" width="14" height="14" rx="3"/><path d="M16 10l6-4v12l-6-4z"/></svg>
          </button>` : ""}
          <button id="direct-note-btn" class="btn direct-attach-btn" type="button" title="${tHtml("从笔记本引用内容")}">${ICON_NOTEBOOK_SM}</button>
          ` : `
          ${isBrain ? `<input type="file" hidden accept="video/*" id="brain-video-input"/>` : ""}
          <div class="composer-plus-wrap">
            <button id="direct-plus-btn" class="btn direct-attach-btn composer-plus-btn" type="button" title="${tHtml("添加附件或工具")}" aria-label="${tHtml("添加附件或工具")}" aria-haspopup="menu" aria-expanded="false" ${cueDirectSending ? "disabled" : ""}>
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
            </button>
            <div id="direct-plus-menu" class="composer-plus-menu" role="menu" hidden>
              <button id="direct-attach-btn" class="composer-plus-item" type="button" role="menuitem" title="${escapeHtml(attachTitle)}" ${cueDirectSending ? "disabled" : ""}>
                ${uiIcons.ICON_ATTACH}<span>${tHtml("上传文件 / 图片")}</span>
              </button>
              ${isBrain ? `
              <button id="brain-video-btn" class="composer-plus-item" type="button" role="menuitem" title="视频分析 · 本机抽帧，无音频" ${cueDirectSending ? "disabled" : ""}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="2" y="5" width="14" height="14" rx="3"/><path d="M16 10l6-4v12l-6-4z"/></svg>
                <span>${tHtml("视频分析（抽帧）")}</span>
              </button>
              <button id="brain-asr-btn" class="composer-plus-item" type="button" role="menuitem" title="选择音视频转写，或在输入框粘贴抖音、视频号链接后点击解析" ${cueDirectSending || loadingDirectAttachments.has(draftKey) ? "disabled" : ""}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/></svg>
                <span>${loadingDirectAttachments.has(draftKey) ? tHtml("处理中…") : tHtml("音视频转写 / 解析")}</span>
              </button>
              ` : ""}
              <button id="direct-note-btn" class="composer-plus-item" type="button" role="menuitem" title="${tHtml("从笔记本引用内容")}">
                ${ICON_NOTEBOOK_SM}<span>${tHtml("引用笔记本")}</span>
              </button>
            </div>
          </div>
          ${cfg.composerControlsHtml ?? ""}
          ${!cfg.isModal ? `<button id="direct-agent-btn" class="btn composer-agent-btn" type="button" title="${tHtml("将文字草稿复制到 Agent 工作台")}">Agent</button>` : ""}
          `}
          <div class="composer-input-box">
            ${attachTrayHtml}
            <textarea
              id="cue-direct-input"
              class="group-chat-input"
              rows="1"
              placeholder="${escapeHtml(isMobile ? inputPlaceholder : t("输入消息，/ 选择模板"))}"
              title="${escapeHtml(inputPlaceholder)}"
            >${escapeHtml(draftVal)}</textarea>
          </div>
          <button id="cue-direct-send-btn" class="btn primary group-send-btn" type="button"
            title="${tHtml("发送")}" aria-label="${tHtml("发送")}" ${brainUnavailable || hasBusyMsg || cueDirectSending ? "disabled" : ""}>${ICON_SEND}</button>
        </div>
      </div>
    </${wrapTag}>
  `;
}

function renderExternalDirectStageCard(
  state: ManagerSnapshot,
  ext: ExternalAgentRecord,
  isModal: boolean
): string {
  const pid: ProviderId = ext.kind === "openai_api" ? "api" : "cli";
  const remoteSt = getRemoteHostStatus(state, ext);
  const isLocalBrainChannel = ext.id === getLocalBrainChannelId(state);
  const configuredKeys = isLocalBrainChannel ? getConfiguredLocalBrainKeys(state) : [];
  const primaryBrainTarget = isLocalBrainChannel ? getLocalBrainPrimaryTarget(state) : null;
  const hasBrainKeys = configuredKeys.length > 0 && Boolean(primaryBrainTarget);
  const badgeHtml = remoteSt.isRemote
    ? !remoteSt.allowed
      ? `<span class="cue-proto-pill offline">💻 ${escapeHtml(remoteSt.hostName)} · ${tHtml("需官方 Pro 同步")}</span>`
      : `<span class="cue-proto-pill ${remoteSt.online ? (remoteSt.remoteControlEnabled ? "ok" : "warn") : "offline"}">💻 ${escapeHtml(remoteSt.hostName)} · ${
          remoteSt.online
            ? remoteSt.remoteControlEnabled
              ? tHtml("远程控制 · 端到端加密")
              : tHtml("未开远程权限")
            : tHtml("目标电脑离线")
        }</span>`
    : hasBrainKeys && primaryBrainTarget
      ? primaryBrainTarget.kind === "account" && primaryBrainTarget.providerId === "muse"
        ? `<span class="cue-proto-pill ok">${tHtml("Muse 旁聊 · 独立会话")}</span>`
        : `<span class="cue-proto-pill ok">${escapeHtml(t(isMobilePlatform(state.platform) ? "本机内置大脑" : "自动调度"))} · ${escapeHtml(primaryBrainTarget.tag)}</span>`
      : isLocalBrainChannel ? `<span class="cue-proto-pill offline">${tHtml("暂无可用账号")}</span>`
      : `<span class="cue-proto-pill ok">${ext.kind === "openai_api" ? t("OpenAI API 直连") : t("本地 CLI 直连")}</span>`;
  const subLabel = remoteSt.isRemote
    ? remoteSt.allowed
      ? t("通过官方 Pro 端到端加密通道远程控制 {0}", remoteSt.hostName)
      : t("跨设备远程控制电脑仅限官方 Pro 同步服务")
    : isLocalBrainChannel
      ? getConfiguredLocalBrainSummary(state) || t(isMobilePlatform(state.platform) ? "请在内置大脑中选择账号" : "请在模型与调度中选择账号")
      : ext.kind === "openai_api"
        ? `${ext.model} · ${ext.baseUrl}`
        : `${ext.command} ${ext.args.join(" ")}`.trim();
  const limitBannerHtml = remoteSt.isRemote
    ? !remoteSt.allowed
      ? `<div class="wx-limit-banner warn">${tHtml("开源版与自建同步不支持跨设备远程控制电脑（仅支持同步账号、Cookie、代理池与聊天记录），请切换官方 Pro 同步服务后使用。")}</div>`
      : !remoteSt.online
        ? `<div class="wx-limit-banner warn">${tHtml("目标电脑「{0}」当前离线，请保持电脑端群灵运行并连接官方实时同步。", escapeHtml(remoteSt.hostName))}</div>`
        : !remoteSt.remoteControlEnabled
          ? `<div class="wx-limit-banner warn">${tHtml("目标电脑「{0}」未开启「允许远程控制」，请在电脑端 设置 → 模型与调度 → 电脑控制 中勾选。", escapeHtml(remoteSt.hostName))}</div>`
          : ""
    : "";
  let composerControlsHtml = "";
  if (ext.kind === "local_cli" && !remoteSt.isRemote && !isMobilePlatform(state.platform)) {
    const cacheKey = cliModelsCacheKey(ext.command, ext.workdir);
    const cachedModels = cliModelsCache.get(cacheKey);
    if (!cliModelsCache.has(cacheKey)) {
      requestCliModelsInBackground(ext.command, ext.workdir, false);
    }
    const allCliAgents = (state.externalAgents ?? []).filter((a) => a.kind === "local_cli");
    composerControlsHtml = renderCliModelPicker({
      agent: ext,
      allCliAgents,
      models: cachedModels ?? [],
      loading: cliModelsInFlight.has(cacheKey),
    });
  }
  const avatarHtml = isLocalBrainChannel
    ? `<img src="/logos/brain.svg" class="wx-chat-logo" alt="" draggable="false" />`
    : renderBrandLogo(detectCliBrand(ext), 24);
  return renderDirectChatShell(state, {
    providerId: pid,
    uuid: ext.id,
    displayName: ext.name,
    avatarHtml,
    badgeHtml,
    subHtml: `<span>${escapeHtml(subLabel)}</span>`,
    limitBannerHtml,
    composerControlsHtml,
    extraHeaderActionsHtml: remoteSt.isRemote
      ? ""
      : `<button id="ext-direct-edit-btn" class="btn" type="button" title="${tHtml("配置")}" aria-label="${tHtml("配置")}" ${cueStageBusy ? "disabled" : ""}>${isLocalBrainChannel ? ICON_SETTINGS : tHtml("配置")}</button>`,
    emptyTitle: ext.name,
    emptyDesc: remoteSt.isRemote
      ? remoteSt.allowed
        ? t("通过官方 Pro 端到端加密通道远程控制 {0}", remoteSt.hostName)
        : t("跨设备远程控制电脑仅限官方 Pro 同步服务")
      : isLocalBrainChannel
        ? t("说说你想完成的任务，或发来一份文件。")
        : ext.kind === "openai_api"
          ? t("消息将发送到你配置的 API。")
          : t("消息将交给本机的命令行工具处理。"),
    isModal,
    canSwitchWebView: false,
  });
}

function renderNativeDirectStageCard(
  state: ManagerSnapshot,
  provider: ProviderInfo,
  acc: AccountRecord,
  isModal: boolean
): string {
  const isCue = acc.providerId === "cue";
  const isXiaodou = acc.providerId === "xiaodou";
  const isDot = acc.providerId === "dot";
  const isPureNative = isCue || isXiaodou || isDot;
  const canSwitchWebView = !isPureNative || (isXiaodou && !isMobilePlatform(state.platform));
  const supportsNativeSheet =
    state.platform === "macos" ||
    state.platform === "windows" ||
    state.platform === "ios" ||
    state.platform === "android";
  const isAuthed = acc.authState === "authenticated";
  const cookieInfo = formatCookieExpiry(acc);
  const boundPool = acc.proxyPoolId
    ? (state.proxyPools ?? []).find((p) => p.id === acc.proxyPoolId)
    : undefined;
  const effectiveProxy = boundPool
    ? t("代理池：{0}", boundPool.name)
    : acc.proxyUrl ?? "";
  const stageAvatarUrl = resolveAccountAvatarUrl(acc);
  const avatarHtml = stageAvatarUrl
    ? `<img src="${escapeHtml(stageAvatarUrl)}" alt="" class="cue-stage-avatar-img" />`
    : `<div class="stage-logo-tile">${renderProviderLogo(provider)}</div>`;

  const authBadge = isAuthed
    ? `<span class="cue-proto-pill ok">${isPureNative ? t("协议通道已连接") : t("轻量协议模式")}</span>`
    : `<span class="cue-proto-pill warn">${isXiaodou ? (xiaodouLoginTab === "qr" ? t("待扫码登录") : xiaodouLoginTab === "cookie" ? t("待导入 Cookie") : t("待验证登录")) : t("待授权登录")}</span>`;

  const pasteSection =
    isCue && (!isAuthed || cueShowTokenPaste)
      ? `
        <div class="cue-token-box">
          <div class="cue-token-head">
            <span>${tHtml("粘贴 Cue Token / 回调 URL / Cookie")}</span>
            ${isAuthed ? `<button id="cue-toggle-paste-btn" class="mini-link-btn" type="button">${btnLabel(uiIcons.ICON_CHEVRON_UP, "收起")}</button>` : ""}
          </div>
          <textarea id="cue-token-input" class="modal-textarea compact-cookie-textarea" rows="2" placeholder="${tHtml("粘贴 cue://...token=...、cue_session_id 或 Cookie JSON")}" ${cueStageBusy ? "disabled" : ""}>${escapeHtml(cueTokenDraft)}</textarea>
          <div class="cue-token-actions">
            <button id="cue-import-token-btn" class="btn mini-test-btn" type="button" ${cueStageBusy ? "disabled" : ""}>${cueStageBusy ? t("验证中...") : t("验证并写入")}</button>
          </div>
        </div>
      `
      : "";

  const dotPasteSection =
    isDot && dotShowManualPaste
      ? `
        <div class="cue-token-box">
          <div class="cue-token-head">
            <span>${tHtml("粘贴回调 URL / OpenAI Token")}</span>
            <button id="dot-toggle-paste-btn" class="mini-link-btn" type="button">${btnLabel(uiIcons.ICON_CHEVRON_UP, "收起")}</button>
          </div>
          <textarea id="dot-callback-input" class="modal-textarea compact-cookie-textarea" rows="2" placeholder="${tHtml("粘贴 http://localhost:1455/auth/callback?code=... 或 Access Token")}" ${cueStageBusy ? "disabled" : ""}>${escapeHtml(dotCallbackDraft)}</textarea>
          <div class="cue-token-actions">
            <button id="dot-complete-callback-btn" class="btn mini-test-btn" type="button" ${cueStageBusy ? "disabled" : ""}>${cueStageBusy ? t("验证中...") : t("验证并写入")}</button>
          </div>
        </div>
      `
      : "";

  if (isAuthed) {
    const headerAvatar = renderAccountAvatarContent(acc, provider, false);
    const headerWorkingAvatar = renderAccountAvatarContent(acc, provider, true);
    const cueQuotaLabel = acc.quotaDetail
      ? [
          tBackend(acc.quotaDetail.planLabel),
          tBackend(acc.quotaDetail.planSubtext || acc.quotaDetail.planValue),
          acc.quotaDetail.extraValue ? t("额外 {0}", tBackend(acc.quotaDetail.extraValue)) : "",
        ]
          .filter(Boolean)
          .join(" · ")
      : acc.quotaText && acc.quotaText !== "协议已连接"
        ? tBackend(acc.quotaText)
        : "";
    const cueQuotaTitle = acc.quotaDetail?.extraSubtext
      ? tBackend(acc.quotaDetail.extraSubtext)
      : cueQuotaLabel;
    const subHtml = [
      cookieInfo
        ? `<span class="cue-sub-pill ${cookieInfo.tone}" title="${escapeHtml(cookieInfo.detailText)}">${escapeHtml(cookieInfo.shortText)}</span>`
        : "",
      cueQuotaLabel
        ? `<span class="cue-sub-pill" title="${escapeHtml(cueQuotaTitle)}">${escapeHtml(cueQuotaLabel)}</span>`
        : "",
      effectiveProxy ? `<span>${tHtml("代理：{0}", escapeHtml(effectiveProxy))}</span>` : "",
    ]
      .filter(Boolean)
      .join("");
    const isDesktopBar = !isMobilePlatform(state.platform) && !isModal;
    const desktopDesktopExtraActions = `
      <button id="cue-refresh-status-btn" class="btn" type="button" title="${cueStageBusy ? t("校验中...") : t("刷新额度与连接状态")}" ${cueStageBusy ? "disabled" : ""}>${ICON_REFRESH}</button>
    `;
    const extraActions = isDesktopBar
      ? desktopDesktopExtraActions
      : `
      <button id="cue-refresh-status-btn" class="wx-hdr-btn icon-only" type="button" title="${cueStageBusy ? t("校验中...") : t("刷新额度与连接状态")}" ${cueStageBusy ? "disabled" : ""}>${ICON_REFRESH}</button>
      ${
        isCue
          ? `
            <button id="cue-browser-login-btn" class="wx-hdr-btn" type="button" ${cueStageBusy ? "disabled" : ""}>${tHtml("重授")}</button>
            <button id="cue-toggle-paste-btn" class="wx-hdr-btn" type="button">Token</button>
          `
          : ""
      }
    `;
    const presence = resolveAccountPresence(state, acc);
    const presenceDotHtml = `<span class="wx-hdr-presence ${presence.state}" title="${escapeHtml(presence.label)}"></span>`;
    const modeSegHtml = !canSwitchWebView
      ? stagePill("mode", t("⚡ 原生协议").replace("⚡", "").trim(), "proto", t("{0} 原生协议通道", isCue ? "Cue" : isDot ? "Dot" : t("小豆")))
      : renderModeSwitch(acc, true) + (acc.providerId === "gemini"
        ? `<div class="wx-mode-seg" role="group" aria-label="${tHtml("Gemini 协议模式")}" data-gemini-modes="${escapeHtml(acc.uuid)}"></div>`
        : "");
    const quotaPillHtml =
      presence.state === "limited"
        ? stagePill("quota", t("已限额{0}", presence.resetText ? ` · ${presence.resetText}` : ""), "critical")
        : cueQuotaLabel || acc.quotaText
          ? stagePill("quota", acc.quotaText && acc.quotaText !== "协议已连接" ? tBackend(acc.quotaText) : cueQuotaLabel, resolveQuotaState(acc).status, cueQuotaLabel || cueQuotaTitle)
          : "";
    const limitBannerHtml =
      presence.state === "limited"
        ? `
          <div class="wx-limit-banner">
            <span>${tHtml("当前账号额度已耗尽{0}，建议切换同平台有余量账号。", presence.resetText ? `（${escapeHtml(presence.resetText)}）` : "")}</span>
            <button class="wx-limit-switch-btn" data-smart-switch-provider="${escapeHtml(acc.providerId)}" type="button">${tHtml("一键智能切号")}</button>
          </div>
        `
        : "";

    const cueAgents = isCue ? (acc.cueAgents ?? []) : [];
    const activeCueUid =
      acc.activeCueAgentUid && cueAgents.some((p) => p.agentUid === acc.activeCueAgentUid)
        ? acc.activeCueAgentUid
        : cueAgents[0]?.agentUid ?? "";
    const cueAgentBarHtml = isCue
      ? `
        <div class="cue-agent-bar">
          <div class="cue-agent-pills">
            <span class="cue-agent-bar-label">${tHtml("角色")}</span>
            ${
              cueAgents.length === 0
                ? `<span class="cue-agent-empty">${tHtml("未拉取 Agent，点右侧同步或直接发送自动创建")}</span>`
                : cueAgents
                    .map((ag) => {
                      const active = ag.agentUid === activeCueUid;
                      const kindTag = ag.isCustom ? t("自定义") : ag.isManus ? "Manus" : "Agent";
                      return `
                        <div class="cue-agent-pill-wrap ${active ? "active" : ""}">
                          <button class="cue-agent-pill-btn ${active ? "active" : ""}" data-select-cue-agent="${escapeHtml(ag.agentUid)}" type="button" title="${escapeHtml(ag.rolePrompt || ag.description || ag.name)}" ${cueStageBusy ? "disabled" : ""}>
                            <span class="cue-agent-tag">${escapeHtml(kindTag)}</span>
                            <span>${escapeHtml(ag.name)}</span>
                          </button>
                          ${
                            ag.isCustom
                              ? `<button class="cue-agent-del-btn" data-delete-cue-role="${escapeHtml(ag.agentUid)}" type="button" title="${tHtml("删除自定义角色")}" ${cueStageBusy ? "disabled" : ""}>×</button>`
                              : ""
                          }
                        </div>
                      `;
                    })
                    .join("")
            }
          </div>
          <div class="cue-agent-bar-ops">
            <button id="cue-sync-agents-btn" class="mini-link-btn" type="button" ${cueStageBusy ? "disabled" : ""}>${btnLabel(uiIcons.ICON_REFRESH, "同步 Agent")}</button>
            <button id="cue-toggle-role-form-btn" class="mini-link-btn" type="button" ${cueStageBusy ? "disabled" : ""}>${cueRoleComposerOpen ? t("收起") : t("+ 角色")}</button>
          </div>
        </div>
        ${
          cueRoleComposerOpen
            ? `
              <div class="cue-role-composer">
                <div class="cue-role-composer-row">
                  <input id="cue-role-name-input" class="modal-input" maxlength="48" placeholder="${tHtml("角色名称（如：产品经理 / 审计员）")}" value="${escapeHtml(cueRoleNameDraft)}" ${cueStageBusy ? "disabled" : ""} />
                  ${
                    cueAgents.filter((a) => !a.isCustom).length > 0
                      ? `
                        <select id="cue-role-session-select" class="modal-input modal-select" ${cueStageBusy ? "disabled" : ""}>
                          <option value="">${tHtml("复用当前 Agent 会话")}</option>
                          ${cueAgents
                            .filter((a) => !a.isCustom)
                            .map(
                              (a) =>
                                `<option value="${escapeHtml(a.sessionUid)}" ${cueRoleSessionDraft === a.sessionUid ? "selected" : ""}>${tHtml("绑定 Agent：{0}", escapeHtml(a.name))}</option>`
                            )
                            .join("")}
                        </select>
                      `
                      : ""
                  }
                </div>
                <textarea id="cue-role-prompt-input" class="modal-textarea" rows="2" maxlength="2000" placeholder="${tHtml("角色设定指令（选填，例如：请始终站在严谨代码审计角度指出边界隐患与性能瓶颈）")}" ${cueStageBusy ? "disabled" : ""}>${escapeHtml(cueRolePromptDraft)}</textarea>
                <div class="cue-role-composer-actions">
                  <button id="cue-role-cancel-btn" class="mini-btn" type="button">${btnLabel(uiIcons.ICON_CLOSE, "取消")}</button>
                  <button id="cue-role-save-btn" class="btn mini-test-btn primary" type="button" ${cueStageBusy ? "disabled" : ""}>${btnLabel(uiIcons.ICON_PLUS, "创建并切换")}</button>
                </div>
              </div>
            `
            : ""
        }
      `
      : "";

    return renderDirectChatShell(state, {
      providerId: acc.providerId,
      uuid: acc.uuid,
      displayName: localizeAccountAlias(acc.alias),
      avatarHtml: headerAvatar,
      workingAvatarHtml: headerWorkingAvatar,
      badgeHtml: authBadge,
      subHtml,
      presenceDotHtml,
      providerLabel: localizeProviderShortName(provider),
      modeSegHtml,
      quotaPillHtml,
      limitBannerHtml,
      cueAgentBarHtml,
      extraHeaderActionsHtml: extraActions,
      drawerHtml:
        isCue && cueShowTokenPaste
          ? `<div class="cue-direct-drawer">${pasteSection}</div>`
          : isDot && dotShowManualPaste
            ? `<div class="cue-direct-drawer">${dotPasteSection}</div>`
            : "",
      emptyTitle: localizeProviderShortName(provider),
      emptyDesc: isCue
        ? t("给 Cue 发消息，或输入 / 选择提示词模板。")
        : isXiaodou
          ? t("直接和小豆聊天，无需打开网页。")
          : isDot
            ? t("使用当前 ChatGPT 账号开始对话。")
            : t("轻量模式下可直接聊天，需要授权时再切回网页。"),
      isModal,
      canSwitchWebView,
      logoutBtnHtml: isDesktopBar
        ? ""
        : isCue
          ? `<button id="cue-logout-btn" class="btn danger-outline" type="button" ${cueStageBusy ? "disabled" : ""}>${btnLabel(uiIcons.ICON_LOGOUT, "退出")}</button>`
          : isXiaodou
            ? `<button id="xiaodou-logout-btn" class="btn danger-outline" type="button" ${cueStageBusy ? "disabled" : ""}>${btnLabel(uiIcons.ICON_LOGOUT, "退出")}</button>`
            : isDot
              ? `<button id="dot-logout-btn" class="btn danger-outline" type="button" ${cueStageBusy ? "disabled" : ""}>${btnLabel(uiIcons.ICON_LOGOUT, "退出")}</button>`
              : "",
    });
  }

  const loginTitle = isDot ? tHtml("登录 Dot") : isCue ? tHtml("登录 Cue") : tHtml("登录小豆");
  const loginHeading = `
    <div class="cue-stage-heading">
      ${avatarHtml}
      <div class="placeholder-title">${loginTitle}</div>
      ${acc.alias && acc.alias !== "待登录账号" ? `<span class="login-alias">${escapeHtml(localizeAccountAlias(acc.alias))}</span>` : ""}
    </div>
  `;

  if (isDot) {
    const isWaiting = state.dotBrowserWaitingUuid === acc.uuid;
    return `
      <div class="account-login ${isModal ? "modal-card cue-stage-modal" : "stage-card cue-stage-card"}" data-dot-uuid="${escapeHtml(acc.uuid)}">
        ${isModal ? `<div class="cue-modal-top"><span class="cue-modal-title">${tHtml("ChatGPT · Dot 协议账号")}</span><button id="modal-cancel-btn" class="ghost-icon-btn" type="button" aria-label="${tHtml("关闭")}">✕</button></div>` : ""}
        ${loginHeading}
        <div class="placeholder-desc">
          ${
            isWaiting
              ? t("请在浏览器中完成授权，登录后自动返回。")
              : t("在浏览器中登录 ChatGPT 并授权 Dot。")
          }
        </div>
        ${isWaiting ? `<div class="progress-track"><div class="progress-bar"></div></div>` : ""}
        <div class="cue-meta-rows">
          ${effectiveProxy ? `<div class="modal-hint">${tHtml("协议代理：")}<code>${escapeHtml(effectiveProxy)}</code></div>` : ""}
        </div>
        ${cueStageError ? `<div class="update-error-box" role="alert">${escapeHtml(tBackend(cueStageError))}</div>` : ""}
        <div class="cue-stage-actions">
          ${
            isWaiting
              ? `<button id="dot-browser-login-btn" class="btn primary" type="button" ${cueStageBusy ? "disabled" : ""}>${btnLabel(uiIcons.ICON_REFRESH, "重新打开浏览器")}</button>
                 ${state.dotOauthAuthorizeUrl ? `<button id="dot-copy-oauth-url-btn" class="mini-link-btn" type="button" ${cueStageBusy ? "disabled" : ""}>${btnLabel(uiIcons.ICON_COPY, "复制授权链接")}</button>` : ""}
                 <button id="dot-cancel-waiting-btn" class="mini-link-btn" type="button" ${cueStageBusy ? "disabled" : ""}>${btnLabel(uiIcons.ICON_CLOSE, "取消等待")}</button>`
              : `<button id="dot-browser-login-btn" class="btn primary" type="button" ${cueStageBusy ? "disabled" : ""}>${cueStageBusy ? t("正在发起授权...") : t("在浏览器中登录")}</button>`
          }
          ${canSwitchWebView ? `<button class="btn" data-provider-id="${escapeHtml(acc.providerId)}" data-toggle-lightweight-uuid="${escapeHtml(acc.uuid)}" data-lightweight-enabled="1" type="button">${btnLabel(uiIcons.ICON_GLOBE, "切换网页隔离模式")}</button>` : ""}
        </div>
        ${!dotShowManualPaste ? `<div class="cue-stage-actions"><button id="dot-toggle-paste-btn" class="mini-link-btn" type="button">${btnLabel(uiIcons.ICON_PASTE, "手动粘贴回调 / Token")}</button></div>` : ""}
        ${dotPasteSection}
        <div class="login-footer"><button class="mini-link-btn danger" data-provider-id="${escapeHtml(acc.providerId)}" data-remove-uuid="${escapeHtml(acc.uuid)}" type="button">${btnLabel(uiIcons.ICON_TRASH, "移除该账号")}</button></div>
      </div>
    `;
  }

  if (isXiaodou) {
    const qr = xiaodouQrState?.uuid === acc.uuid ? xiaodouQrState : null;
    const qrStatus = qr?.status ?? "loading";
    const qrFailed = qrStatus === "expired" || qrStatus === "refused" || qrStatus === "error";
    const qrStatusLabel =
      qrStatus === "scanned"
        ? t("已扫码，请在手机端确认登录")
        : qrStatus === "confirmed"
          ? t("正在同步小豆账号信息…")
          : qr?.message
            ? tBackend(qr.message)
            : qrStatus === "loading"
              ? t("正在获取小豆登录二维码…")
              : t("请使用手机抖音 / 豆包 / 小豆 App 扫码");
    const smsTabHtml = `
      <div class="xiaodou-sms-form">
        <div class="cue-stage-desc">${tHtml("在小豆官方窗口完成手机验证，登录后自动返回。")}</div>
        ${xiaodouSmsHint ? `<div id="xiaodou-sms-hint" class="xiaodou-sms-hint">${escapeHtml(tBackend(xiaodouSmsHint))}</div>` : ""}
        <div class="cue-stage-actions">
          <button id="xiaodou-sso-login-btn" class="btn primary" type="button" ${cueStageBusy ? "disabled" : ""}>${btnLabel(uiIcons.ICON_OPEN, "打开登录窗口")}</button>
          <button id="xiaodou-check-login-btn" class="mini-link-btn" type="button" ${cueStageBusy ? "disabled" : ""}>${btnLabel(uiIcons.ICON_REFRESH, "已登录，立即同步")}</button>
        </div>
      </div>
    `;
    const qrTabHtml = `
      <div class="xiaodou-qr-wrap">
        <div class="xiaodou-qr-box">
          ${
            qr?.qrDataUrl
              ? `<img src="${escapeHtml(qr.qrDataUrl)}" alt="${tHtml("小豆登录二维码")}" class="xiaodou-qr-img" draggable="false" />`
              : `<div class="xiaodou-qr-loading"><span class="avatar-spinner"></span><span>${tHtml("加载中…")}</span></div>`
          }
          ${
            qrStatus === "scanned"
              ? `<div class="xiaodou-qr-mask"><span>${tHtml("✓ 已扫码")}</span><span>${tHtml("请在手机确认")}</span></div>`
              : qrFailed
                ? `<div class="xiaodou-qr-mask"><span>${qrStatus === "expired" ? t("二维码已过期") : qrStatus === "refused" ? t("已取消登录") : t("获取失败")}</span></div>`
                : ""
          }
        </div>
        <div class="xiaodou-qr-status ${qrFailed ? "err" : ""}">${escapeHtml(qrStatusLabel)}</div>
      </div>
      <div class="cue-stage-actions">
        <button id="xiaodou-qr-refresh-btn" class="btn primary" type="button" ${cueStageBusy ? "disabled" : ""}>${btnLabel(uiIcons.ICON_REFRESH, "刷新二维码")}</button>
      </div>
    `;
    const cookieTabHtml = `
      <div class="cue-token-box">
        <div class="cue-token-head">
          <span>${tHtml("导入 Cookie（支持 Netscape / JSON / Cookie Header）")}</span>
        </div>
        <textarea id="xiaodou-cookie-input" class="modal-textarea compact-cookie-textarea" rows="3" placeholder="${tHtml("粘贴包含 sessionid / sid_tt 的 Cookie...")}" ${cueStageBusy ? "disabled" : ""}>${escapeHtml(xiaodouCookieDraft)}</textarea>
        <div class="cue-stage-actions">
          <button id="xiaodou-import-cookie-btn" class="btn primary" type="button" ${cueStageBusy ? "disabled" : ""}>${cueStageBusy ? t("验证中...") : t("验证并登录")}</button>
        </div>
      </div>
    `;
    const tabBodyHtml =
      xiaodouLoginTab === "qr"
        ? qrTabHtml
        : xiaodouLoginTab === "cookie"
          ? cookieTabHtml
          : smsTabHtml;
    return `
      <div class="account-login ${isModal ? "modal-card cue-stage-modal" : "stage-card cue-stage-card"}" data-xiaodou-uuid="${escapeHtml(acc.uuid)}">
        ${isModal ? `<div class="cue-modal-top"><span class="cue-modal-title">${tHtml("小豆协议账号")}</span><button id="modal-cancel-btn" class="ghost-icon-btn" type="button" aria-label="${tHtml("关闭")}">✕</button></div>` : ""}
        ${loginHeading}
        <div class="xiaodou-login-tabs" role="group" aria-label="${tHtml("小豆登录方式")}">
          ${segments("xiaodou-login-tab", [["sms", "手机验证码"], ["qr", "扫码登录"], ["cookie", "Cookie 导入"]].map(([id, label]) => ({
            data: { "xiaodou-tab": id }, label: t(label), selected: xiaodouLoginTab === id, disabled: cueStageBusy,
          })))}
        </div>
        ${tabBodyHtml}
        <div class="cue-meta-rows">
          ${effectiveProxy ? `<div class="modal-hint">${tHtml("协议代理：")}<code>${escapeHtml(effectiveProxy)}</code></div>` : ""}
        </div>
        ${cueStageError ? `<div class="update-error-box" role="alert">${escapeHtml(tBackend(cueStageError))}</div>` : ""}
        <div class="login-footer">
          ${canSwitchWebView
            ? `<button class="mini-link-btn" data-provider-id="${escapeHtml(acc.providerId)}" data-toggle-lightweight-uuid="${escapeHtml(acc.uuid)}" data-lightweight-enabled="1" type="button">${btnLabel(uiIcons.ICON_GLOBE, "切换网页隔离模式")}</button>`
            : ""}
          <button class="mini-link-btn danger" data-provider-id="${escapeHtml(acc.providerId)}" data-remove-uuid="${escapeHtml(acc.uuid)}" type="button">${btnLabel(uiIcons.ICON_TRASH, "移除该账号")}</button></div>
      </div>
    `;
  }

  const primaryActions = supportsNativeSheet
    ? `
        <div class="cue-stage-actions">
          <button id="cue-browser-login-btn" class="btn primary" type="button" ${cueStageBusy ? "disabled" : ""}>${cueStageBusy ? t("正在等待默认浏览器授权...") : state.platform === "ios" ? t("打开授权窗口") : t("打开默认浏览器登录")}</button>
          <button id="cue-open-ext-btn" class="mini-link-btn" type="button" ${cueStageBusy ? "disabled" : ""}>${btnLabel(uiIcons.ICON_OPEN, "手动打开登录页")}</button>
        </div>
      `
    : `
        <div class="cue-stage-actions">
          <button id="cue-open-ext-btn" class="btn primary" type="button" ${cueStageBusy ? "disabled" : ""}>${btnLabel(uiIcons.ICON_OPEN, "打开系统浏览器登录")}</button>
        </div>
      `;

  return `
    <div class="account-login ${isModal ? "modal-card cue-stage-modal" : "stage-card cue-stage-card"}" data-cue-uuid="${escapeHtml(acc.uuid)}">
      ${isModal ? `<div class="cue-modal-top"><span class="cue-modal-title">${tHtml("Cue 协议账号")}</span><button id="modal-cancel-btn" class="ghost-icon-btn" type="button" aria-label="${tHtml("关闭")}">✕</button></div>` : ""}
      ${loginHeading}
      <div class="placeholder-desc">
        ${
          supportsNativeSheet
            ? state.platform === "ios"
              ? t("在系统授权窗口登录，完成后自动返回。")
              : t("在默认浏览器中选择 Google 账号，授权后自动返回。")
            : t("在浏览器中登录后，粘贴 cue_session_id 或回调链接。")
        }
      </div>
      <div class="cue-meta-rows">
        ${cookieInfo ? `<div class="cookie-detail-box ${cookieInfo.tone}" title="${escapeHtml(cookieInfo.tooltip)}"><span class="cookie-expiry-dot"></span><span>${escapeHtml(cookieInfo.detailText)}</span></div>` : ""}
        ${effectiveProxy ? `<div class="modal-hint">${tHtml("协议代理：")}<code>${escapeHtml(effectiveProxy)}</code></div>` : ""}
      </div>
      ${cueStageError ? `<div class="update-error-box" role="alert">${escapeHtml(tBackend(cueStageError))}</div>` : ""}
      ${primaryActions}
      ${pasteSection}
      <div class="login-footer"><button class="mini-link-btn danger" data-provider-id="${escapeHtml(acc.providerId)}" data-remove-uuid="${escapeHtml(acc.uuid)}" type="button">${btnLabel(uiIcons.ICON_TRASH, "移除该账号")}</button></div>
    </div>
  `;
}

function renderRightStage(state: ManagerSnapshot, provider: ProviderInfo): string {
  const switchingKey = effectiveSwitchingKey(state);
  const switchingAcc = switchingKey
    ? state.accounts.find(
        (a) => a.providerId === switchingKey.providerId && a.uuid === switchingKey.uuid
      )
    : undefined;

  if (switchingKey) {
    const targetName = switchingAcc
      ? localizeAccountAlias(switchingAcc.alias)
      : localizeProviderShortName(provider);
    const canReturnProtocol = Boolean(
      switchingAcc &&
      !usesNativeDirectStage(switchingAcc) &&
      (switchingAcc.providerId === "xiaodou" ||
        (supportsWebProtocolSwitch(switchingAcc.providerId) &&
          (switchingAcc.authState === "authenticated" || Boolean(switchingAcc.lightweightChat))))
    );
    const reloadAction = switchingAcc
      ? `<button class="btn" data-provider-id="${escapeHtml(switchingAcc.providerId)}" data-reload-uuid="${escapeHtml(switchingAcc.uuid)}" type="button">${ICON_REFRESH}${tHtml("重新加载")}</button>`
      : "";
    const protocolAction = switchingAcc && canReturnProtocol
      ? `<button class="btn primary" data-provider-id="${escapeHtml(switchingAcc.providerId)}" data-toggle-lightweight-uuid="${escapeHtml(switchingAcc.uuid)}" data-lightweight-enabled="0" type="button">${ICON_BOLT}${tHtml("切回协议模式")}</button>`
      : "";
    return `
      <main class="right-placeholder">
        <div class="stage-card">
          <div class="stage-logo-orbit">
            <span class="stage-orbit-ring"></span>
            <div class="stage-logo-tile">${renderProviderLogo(provider)}</div>
          </div>
          <div class="placeholder-title">${tHtml("正在加载「{0}」", escapeHtml(targetName))}</div>
          <div class="placeholder-desc">${tHtml("正在准备 {0} 页面…", escapeHtml(localizeProviderShortName(provider)))}</div>
          <div class="progress-track"><div class="progress-bar"></div></div>
          ${reloadAction || protocolAction ? `<div class="cue-stage-actions">${protocolAction}${reloadAction}</div>` : ""}
        </div>
      </main>
    `;
  }

  if (state.activeAccount?.providerId === "api" || state.activeAccount?.providerId === "cli") {
    const activeExt = findDirectExternalAgentById(state, state.activeAccount?.uuid);
    if (activeExt) {
      return renderExternalDirectStageCard(state, activeExt, false);
    }
  }

  if (provider.id === "cue" && state.activeAccount?.providerId === "cue") {
    const activeCue = state.accounts.find(
      (a) => a.providerId === "cue" && a.uuid === state.activeAccount?.uuid
    );
    if (activeCue) {
      if (activeCue.authState === "authenticated") {
        return renderNativeDirectStageCard(state, provider, activeCue, false);
      }
      if (state.cueBrowserWaitingUuid === activeCue.uuid) {
        return `
          <main class="right-placeholder">
            <div class="stage-card cue-stage-card account-login" data-cue-uuid="${escapeHtml(activeCue.uuid)}">
              <div class="cue-stage-heading"><div class="stage-logo-tile">${renderProviderLogo(provider)}</div><div class="placeholder-title">${tHtml("等待 Google 授权")}</div></div>
              <div class="placeholder-desc">${tHtml("在浏览器中选择 Google 账号，确认返回「群灵」。")}</div>
              <div class="progress-track"><div class="progress-bar"></div></div>
              ${cueStageError ? `<div class="update-error-box" role="alert">${escapeHtml(tBackend(cueStageError))}</div>` : ""}
              <div class="cue-stage-actions">
                <button id="cue-cancel-waiting-btn" class="btn primary" type="button">${btnLabel(uiIcons.ICON_BACK, "返回登录页")}</button>
                ${!cueShowTokenPaste ? `<button id="cue-toggle-paste-btn" class="mini-link-btn" type="button">${btnLabel(uiIcons.ICON_PASTE, "粘贴 Token")}</button>` : ""}
              </div>
              ${
                cueShowTokenPaste
                  ? `
                    <div class="cue-token-box">
                      <div class="cue-token-head">
                        <span>${tHtml("粘贴 Cue Token / 回调 URL / Cookie")}</span>
                        <button id="cue-toggle-paste-btn-close" class="mini-link-btn" type="button">${btnLabel(uiIcons.ICON_CHEVRON_UP, "收起")}</button>
                      </div>
                      <textarea id="cue-token-input" class="modal-textarea compact-cookie-textarea" rows="2" placeholder="${tHtml("粘贴 cue://...token=...、cue_session_id 或 Cookie JSON")}" ${cueStageBusy ? "disabled" : ""}>${escapeHtml(cueTokenDraft)}</textarea>
                      <div class="cue-token-actions">
                        <button id="cue-import-token-btn" class="btn mini-test-btn" type="button" ${cueStageBusy ? "disabled" : ""}>${cueStageBusy ? t("验证中...") : t("验证并写入")}</button>
                      </div>
                    </div>
                  `
                  : ""
              }
              <div class="login-footer"><button class="mini-link-btn danger" data-provider-id="${escapeHtml(activeCue.providerId)}" data-remove-uuid="${escapeHtml(activeCue.uuid)}" type="button">${btnLabel(uiIcons.ICON_TRASH, "移除该账号")}</button></div>
            </div>
          </main>
        `;
      }
      return `<main class="right-placeholder">${renderNativeDirectStageCard(state, provider, activeCue, false)}</main>`;
    }
  }

  if (state.selectedProviderId === "hark") {
    const activeHark = state.accounts.find(
      (a) => a.providerId === "hark" && a.uuid === state.activeAccount?.uuid
    );
    if (activeHark && state.harkBrowserWaitingUuid === activeHark.uuid) {
      return `
        <main class="right-placeholder">
          <div class="stage-card cue-stage-card account-login" data-hark-uuid="${escapeHtml(activeHark.uuid)}">
            <div class="cue-stage-heading"><div class="stage-logo-tile">${renderProviderLogo(provider)}</div><div class="placeholder-title">${tHtml("等待 Hark 授权")}</div></div>
            <div class="placeholder-desc">${tHtml("在浏览器中选择账号，返回后会自动同步会话。")}</div>
            <div class="progress-track"><div class="progress-bar"></div></div>
            ${harkStageError ? `<div class="update-error-box" role="alert">${escapeHtml(tBackend(harkStageError))}</div>` : ""}
            <div class="cue-stage-actions">
              <button id="hark-cancel-waiting-btn" class="btn primary" type="button" ${harkStageBusy ? "disabled" : ""}>${btnLabel(uiIcons.ICON_BACK, "返回登录页")}</button>
              <button id="hark-reopen-browser-btn" class="mini-link-btn" type="button" ${harkStageBusy ? "disabled" : ""}>${btnLabel(uiIcons.ICON_REFRESH, "重新打开默认浏览器")}</button>
            </div>
            <div class="login-footer"><button class="mini-link-btn danger" data-provider-id="${escapeHtml(activeHark.providerId)}" data-remove-uuid="${escapeHtml(activeHark.uuid)}" type="button">${btnLabel(uiIcons.ICON_TRASH, "移除该账号")}</button></div>
          </div>
        </main>
      `;
    }
  }

  if (provider.id === "xiaodou" && state.activeAccount?.providerId === "xiaodou") {
    const activeXd = state.accounts.find(
      (a) => a.providerId === "xiaodou" && a.uuid === state.activeAccount?.uuid
    );
    if (activeXd) {
      if (activeXd.authState === "authenticated") {
        return renderNativeDirectStageCard(state, provider, activeXd, false);
      }
      return `
        <main class="right-placeholder">
          ${renderNativeDirectStageCard(state, provider, activeXd, false)}
        </main>
      `;
    }
  }

  if (provider.id === "dot" && state.activeAccount?.providerId === "dot") {
    const activeDot = state.accounts.find(
      (a) => a.providerId === "dot" && a.uuid === state.activeAccount?.uuid
    );
    if (activeDot && usesNativeDirectStage(activeDot)) {
      if (activeDot.authState === "authenticated") {
        return renderNativeDirectStageCard(state, provider, activeDot, false);
      }
      return `
        <main class="right-placeholder">
          ${renderNativeDirectStageCard(state, provider, activeDot, false)}
        </main>
      `;
    }
  }

  if (
    supportsWebProtocolSwitch(provider.id) &&
    state.activeAccount?.providerId === provider.id
  ) {
    const activeAcc = state.accounts.find(
      (a) => a.providerId === provider.id && a.uuid === state.activeAccount?.uuid
    );
    if (usesNativeDirectStage(activeAcc)) {
      return renderNativeDirectStageCard(state, provider, activeAcc!, false);
    }
  }

  if (!provider.enabled) {
    return `
      <main class="right-placeholder">
        <div class="stage-card">
          <div class="stage-logo-tile">${renderProviderLogo(provider)}</div>
          <div class="placeholder-title">${tHtml("{0} · 待接入", escapeHtml(localizeProviderName(provider)))}</div>
          <div class="placeholder-desc">${tHtml("首版暂未启用应用内嵌会话。访问官网不会覆盖上次已打开的账号记录。")}</div>
          <button id="stage-open-site-btn" class="btn primary" type="button">${tHtml("打开 {0} 官网", escapeHtml(localizeProviderShortName(provider)))}</button>
        </div>
      </main>
    `;
  }

  return `
    <main class="right-placeholder">
      <div class="stage-card">
        <div class="stage-logo-tile">${renderProviderLogo(provider)}</div>
        <div class="placeholder-title">${escapeHtml(localizeProviderName(provider))}</div>
        <div class="placeholder-desc">${tHtml("选择已有账号，或添加新账号。")}</div>
        <button class="btn primary" data-desktop-quick-add="${escapeHtml(provider.id)}" type="button">${ICON_PLUS}${tHtml("新增 {0} 账号", escapeHtml(localizeProviderShortName(provider)))}</button>
      </div>
    </main>
  `;
}

function updateBrainUrl(draft: Extract<ModalMode, { kind: "brain" }>, url: string): void {
  if (draft.baseUrlDraft.trim() !== url.trim()) {
    draft.apiKeyDraft = "";
    draft.providerPresetDraft = "";
    const key = document.querySelector<HTMLInputElement>("#brain-key-input");
    if (key) key.value = "";
  }
  draft.baseUrlDraft = url;
  draft.fetchedModels = [];
  draft.modelRevision++;
  document.querySelector("#brain-model-select")?.remove();
}

async function openBrainModal(initialTab: "model" | "computer" | "mcp" | "gateway" = "model"): Promise<void> {
  const cu = snapshot?.settings.computerUse;
  const lm = snapshot?.settings.localMcp;
  const gw = snapshot?.settings.localGateway;
  const isDesktop = !isMobilePlatform(snapshot?.platform);
  const current = snapshot;
  const brain = current?.externalAgents?.find(e => e.id === getLocalBrainChannelId(current) &&
    e.kind === "openai_api" && isBrainExternalCandidate(current, e));
  const targetModal: Extract<ModalMode, { kind: "brain" }> = {
    kind: "brain",
    tab: !isDesktop || (!hasProExtensions() && initialTab === "gateway") ? "model" : initialTab,
    nameDraft: brain?.name ?? (isDesktop ? t("内置大脑") : t("本机内置大脑")),
    baseUrlDraft: brain?.baseUrl ?? "",
    apiKeyDraft: brain?.apiKey ?? "",
    modelDraft: brain?.model ?? "",
    providerPresetDraft: brain?.providerPreset ?? "",
    supportsVisionDraft: brain ? Boolean(brain.supportsVision) : true,
    fetchedModels: [],
    cuEnabledDraft: Boolean(cu?.enabled),
    cuApprovalModeDraft: cu?.approvalMode ?? "auto_gui_ask_shell",
    cuMaxStepsDraft: cu?.maxSteps ?? 0,
    cuBlocklistDraft: (cu?.appBlocklist ?? [
      "Keychain Access",
      "1Password",
      "Bitwarden",
      "Passwords",
      "System Settings",
    ]).join("\n"),
    cuAllowRemoteControlDraft: Boolean(cu?.allowRemoteControl),
    brainStrategy: cu?.localBrainStrategy ?? "priority",
    modelRevision: 0,
    hadCustomModel: !!brain,
    localBrainKeysDraft: snapshot ? selectedBrainKeys(snapshot) : [],
    cuPerms: null,
    localMcpEnabledDraft: Boolean(lm?.enabled),
    geminiEditor: {},
    localMcpPortDraft: lm?.port ?? 19732,
    localMcpStatus: null,
    mcpNameDraft: "",
    mcpTransportDraft: "stdio",
    mcpCommandDraft: "",
    mcpArgsDraft: "",
    mcpUrlDraft: "",
    mcpTokenDraft: "",
    mcpTestResults: {},
    gwEnabledDraft: Boolean(gw?.enabled),
    gwPortDraft: gw?.port ?? 19735,
    gwAllowLanDraft: Boolean(gw?.allowLan),
    gwShowKey: false,
    gwStatus: null,
    gwEditingPoolId: null,
    gwPoolNameDraft: "",
    gwPoolAliasDraft: "",
    gwPoolStrategyDraft: "round_robin",
    gwPoolKeysDraft: [],
    gwPoolTestingId: null,
    gwPoolTestResults: {},
  };
  await setModal(targetModal);
  if (!isMobilePlatform(snapshot?.platform)) {
    try {
      const [perms, mcpSt, gwSt] = await Promise.all([
        invoke<DesktopPermissionStatus>("check_desktop_control_permissions"),
        invoke<LocalMcpStatus>("get_local_mcp_status"),
        hasProExtensions()
          ? invoke<LocalGatewayStatus>("plugin:pro|get_local_gateway_status")
          : Promise.resolve<LocalGatewayStatus | null>(null),
      ]);
      if (modal === targetModal) {
        targetModal.cuPerms = perms;
        targetModal.localMcpStatus = mcpSt;
        targetModal.localMcpEnabledDraft = mcpSt.enabled;
        targetModal.localMcpPortDraft = mcpSt.port;
        if (gwSt) {
          targetModal.gwStatus = gwSt;
          targetModal.gwEnabledDraft = gwSt.enabled;
          targetModal.gwPortDraft = gwSt.port;
          targetModal.gwAllowLanDraft = gwSt.allowLan;
        }
        rerenderPreservingScroll();
      }
    } catch {}
  }
}

async function openExternalAgentsModal(editAgent?: ExternalAgentRecord): Promise<void> {
  const targetModal: Extract<ModalMode, { kind: "external-agents" }> = {
    kind: "external-agents",
    editingId: editAgent?.id ?? null,
    formKind: editAgent?.kind ?? "openai_api",
    nameDraft: editAgent?.name ?? "",
    baseUrlDraft: editAgent?.baseUrl ?? "",
    apiKeyDraft: editAgent?.apiKey ?? "",
    modelDraft: editAgent?.model ?? "",
    reasoningEffortDraft: editAgent?.reasoningEffort ?? "",
    commandDraft: editAgent?.command ?? "",
    argsDraft: editAgent ? editAgent.args.join(" ") : "",
    workdirDraft: editAgent?.workdir ?? "",
    providerPresetDraft: editAgent?.providerPreset ?? "",
    supportsVisionDraft: Boolean(editAgent?.supportsVision),
    enableComputerUseDraft: Boolean(editAgent?.enableComputerUse),
    fetchedModels: [],
    cliModels: [],
  };
  await setModal(targetModal);
}

function isAsciiWordChar(ch: string | undefined): boolean {
  return Boolean(ch && /^[A-Za-z0-9_]$/.test(ch));
}

const ALL_MENTION_KEYWORDS = ["全体成员", "所有人", "全体", "all"];

function memberProviderTag(providerId: string): string {
  if (providerId === "muse") return "Muse";
  if (providerId === "hark") return "Hark";
  if (providerId === "cue") return "Cue";
  if (providerId === "xiaodou") return t("小豆");
  if (providerId === "dot") return "Dot";
  if (providerId === "api") return "API";
  if (providerId === "cli") return "CLI";
  return providerId;
}

function scanTextMentions<T extends { alias: string; providerShort?: string; key?: AccountKey }>(
  text: string,
  members: T[]
): Array<{ start: number; end: number; isAll: boolean; member?: T }> {
  const tokenEntries: Array<{ token: string; member: T }> = [];
  for (const m of members) {
    const trimmed = m.alias.trim();
    if (!trimmed) continue;
    const tag = m.providerShort ?? (m.key ? memberProviderTag(m.key.providerId) : "");
    if (tag) {
      if (m.key) {
        const shortId = m.key.uuid.slice(0, 6);
        if (shortId) {
          tokenEntries.push({ token: `${trimmed}(${tag}#${shortId})`, member: m });
          tokenEntries.push({ token: `${trimmed}#${shortId}`, member: m });
        }
      }
      tokenEntries.push({ token: `${trimmed}(${tag})`, member: m });
      tokenEntries.push({ token: `${tag}:${trimmed}`, member: m });
    }
    tokenEntries.push({ token: trimmed, member: m });
  }
  tokenEntries.sort((a, b) => b.token.length - a.token.length);
  const hits: Array<{ start: number; end: number; isAll: boolean; member?: T }> = [];
  let i = 0;
  while (i < text.length) {
    if (text[i] !== "@" || (i > 0 && isAsciiWordChar(text[i - 1]))) {
      i += 1;
      continue;
    }
    const rest = text.slice(i + 1);
    const openChar = rest[0];
    if (openChar === "「" || openChar === "『") {
      const closeChar = openChar === "「" ? "」" : "』";
      const closeIdx = rest.indexOf(closeChar, 1);
      if (closeIdx > 1 && closeIdx <= 81) {
        const inner = rest.slice(1, closeIdx);
        if (!inner.includes("\n")) {
          const innerLower = inner.toLowerCase();
          if (ALL_MENTION_KEYWORDS.includes(innerLower)) {
            hits.push({ start: i, end: i + 1 + closeIdx + 1, isAll: true });
            i += 1 + closeIdx + 1;
            continue;
          }
          const bracketMatch = tokenEntries.find((item) => item.token.toLowerCase() === innerLower);
          if (bracketMatch) {
            hits.push({ start: i, end: i + 1 + closeIdx + 1, isAll: false, member: bracketMatch.member });
            i += 1 + closeIdx + 1;
            continue;
          }
        }
      }
    }
    const restLower = rest.toLowerCase();
    let matched = false;
    for (const kw of ALL_MENTION_KEYWORDS) {
      if (restLower.startsWith(kw)) {
        const after = rest[kw.length];
        if (!isAsciiWordChar(after)) {
          hits.push({ start: i, end: i + 1 + kw.length, isAll: true });
          i += 1 + kw.length;
          matched = true;
          break;
        }
      }
    }
    if (matched) continue;
    for (const item of tokenEntries) {
      const alias = item.token;
      if (restLower.startsWith(alias.toLowerCase())) {
        const after = rest[alias.length];
        const lastAliasChar = alias[alias.length - 1];
        if (!(isAsciiWordChar(lastAliasChar) && isAsciiWordChar(after))) {
          hits.push({ start: i, end: i + 1 + alias.length, isAll: false, member: item.member });
          i += 1 + alias.length;
          matched = true;
          break;
        }
      }
    }
    if (!matched) {
      i += 1;
    }
  }
  return hits;
}

function renderPlainTextWithMentions(content: string, memberAliases: string[]): string {
  const hits = scanTextMentions(
    content,
    memberAliases.map((alias) => ({ alias }))
  );
  if (hits.length === 0) {
    return escapeHtml(content);
  }
  let out = "";
  let cursor = 0;
  for (const hit of hits) {
    if (hit.start > cursor) {
      out += escapeHtml(content.slice(cursor, hit.start));
    }
    out += `<span class="group-mention-tag">${escapeHtml(content.slice(hit.start, hit.end))}</span>`;
    cursor = hit.end;
  }
  if (cursor < content.length) {
    out += escapeHtml(content.slice(cursor));
  }
  return out;
}

function renderInlineMarkdown(text: string, memberAliases: string[]): string {
  const codeSegments = text.split(/(`[^`\n]+`)/g);
  return codeSegments
    .map((seg) => {
      if (seg.startsWith("`") && seg.endsWith("`") && seg.length >= 2) {
        return `<code class="md-inline-code">${escapeHtml(seg.slice(1, -1))}</code>`;
      }
      const linkSegments = seg.split(/(\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/g);
      return linkSegments
        .map((part) => {
          const lm = /^\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(part);
          if (lm) {
            return `<a class="md-link" href="${escapeHtml(lm[2])}" target="_blank" rel="noopener noreferrer">${renderPlainTextWithMentions(lm[1], memberAliases)}</a>`;
          }
          const urlSegments = part.split(/(https?:\/\/[^\s<>\]"']+)/g);
          return urlSegments
            .map((uSeg) => {
              if (/^https?:\/\//i.test(uSeg)) {
                let cleanUrl = uSeg;
                let tail = "";
                const punctMatch = /([.,;:!?。，；：！？】）》」』>]+)$/.exec(cleanUrl);
                if (punctMatch) {
                  cleanUrl = cleanUrl.slice(0, -punctMatch[1].length);
                  tail = punctMatch[1];
                }
                while (cleanUrl.endsWith(")")) {
                  const opens = (cleanUrl.match(/\(/g) ?? []).length;
                  const closes = (cleanUrl.match(/\)/g) ?? []).length;
                  if (closes > opens) {
                    cleanUrl = cleanUrl.slice(0, -1);
                    tail = ")" + tail;
                  } else {
                    break;
                  }
                }
                if (/^https?:\/\/\S+$/i.test(cleanUrl)) {
                  return `<a class="md-link" href="${escapeHtml(cleanUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(cleanUrl)}</a>${escapeHtml(tail)}`;
                }
              }
              let html = renderPlainTextWithMentions(uSeg, memberAliases);
              html = html.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
              html = html.replace(/~~([^~\n]+)~~/g, "<del>$1</del>");
              html = html.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, "$1<em>$2</em>");
              return html;
            })
            .join("");
        })
        .join("");
    })
    .join("");
}

function renderMarkdownBlocks(segment: string, memberAliases: string[]): string {
  const lines = segment.split("\n");
  const out: string[] = [];
  let i = 0;
  const isTableRow = (s: string) => /^\s*\|.+\|\s*$/.test(s);
  const isTableSep = (s: string) => /^\s*\|?[\s:|-]+\|\s*$/.test(s);

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    if (/^\s*(?:-{3,}|_{3,}|\*{3,})\s*$/.test(line)) {
      out.push(`<hr class="md-hr" />`);
      i++;
      continue;
    }
    const hm = /^\s*(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (hm) {
      const level = hm[1].length;
      out.push(`<h${level} class="md-h md-h${level}">${renderInlineMarkdown(hm[2], memberAliases)}</h${level}>`);
      i++;
      continue;
    }
    if (i + 1 < lines.length && isTableRow(line) && isTableSep(lines[i + 1])) {
      const parseRow = (r: string) =>
        r
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((c) => c.trim());
      const headers = parseRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && isTableRow(lines[i])) {
        rows.push(parseRow(lines[i]));
        i++;
      }
      out.push(
        `<div class="md-table-wrap"><table class="md-table"><thead><tr>${headers
          .map((h) => `<th>${renderInlineMarkdown(h, memberAliases)}</th>`)
          .join("")}</tr></thead><tbody>${rows
          .map(
            (r) =>
              `<tr>${headers
                .map((_, idx) => `<td>${renderInlineMarkdown(r[idx] ?? "", memberAliases)}</td>`)
                .join("")}</tr>`
          )
          .join("")}</tbody></table></div>`
      );
      continue;
    }
    if (/^\s*>\s?/.test(line)) {
      const qLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        qLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i++;
      }
      out.push(`<blockquote class="md-quote">${renderInlineMarkdown(qLines.join("\n"), memberAliases)}</blockquote>`);
      continue;
    }
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*+]\s+/, ""));
        i++;
      }
      out.push(
        `<ul class="md-list">${items
          .map((it) => `<li>${renderInlineMarkdown(it, memberAliases)}</li>`)
          .join("")}</ul>`
      );
      continue;
    }
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ""));
        i++;
      }
      out.push(
        `<ol class="md-list">${items
          .map((it) => `<li>${renderInlineMarkdown(it, memberAliases)}</li>`)
          .join("")}</ol>`
      );
      continue;
    }
    const pLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*(?:#{1,6}\s+|>\s?|[-*+]\s+|\d+\.\s+|(?:-{3,}|_{3,}|\*{3,})\s*$)/.test(lines[i]) &&
      !(i + 1 < lines.length && isTableRow(lines[i]) && isTableSep(lines[i + 1]))
    ) {
      pLines.push(lines[i]);
      i++;
    }
    out.push(`<p class="md-p">${renderInlineMarkdown(pLines.join("\n"), memberAliases)}</p>`);
  }
  return out.join("");
}

const renderedMessageHtmlCache = new Map<string, string>();
const RENDERED_MESSAGE_CACHE_LIMIT = 250;

function renderMessageTextWithMentions(content: string, memberAliases: string[], direct?: "reply" | "stream"): string {
  const cacheKey = direct === "stream"
    ? null
    : `${getLanguage()}\0${direct ?? ""}\0${memberAliases.length ? memberAliases.join("\u001f") : ""}\0${content}`;
  if (cacheKey !== null) {
    const cached = renderedMessageHtmlCache.get(cacheKey);
    if (cached !== undefined) return cached;
  }
  const prose = (text: string) => renderMarkdownBlocks(text, memberAliases);
  const renderProse = (text: string) => direct
    ? renderFollowUps(text, direct === "stream", prose, ({ label, query }) =>
        `<button type="button" class="wx-tool-chip chat-follow-up" data-follow-up="${escapeHtml(query)}" title="${escapeHtml(query)}">${escapeHtml(label)}</button>`)
    : prose(text);
  const normalized = content.replace(/\r\n/g, "\n");
  const fenceRegex = /```([a-zA-Z0-9_.+-]*)[ \t]*\n([\s\S]*?)```/g;
  let out = "";
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = fenceRegex.exec(normalized)) !== null) {
    if (match.index > cursor) {
      out += renderProse(normalized.slice(cursor, match.index));
    }
    const lang = match[1]?.trim() || "text";
    const code = match[2].replace(/\n$/, "");
    out += `<div class="md-code-block"><div class="md-code-head"><span class="md-code-lang">${escapeHtml(lang)}</span><button class="md-copy-code-btn" type="button">${btnLabel(uiIcons.ICON_COPY, "复制代码")}</button></div><pre class="md-pre"><code>${escapeHtml(code)}</code></pre></div>`;
    cursor = match.index + match[0].length;
  }
  const tail = normalized.slice(cursor);
  const openMatch = /```([a-zA-Z0-9_.+-]*)[ \t]*\n([\s\S]*)$/.exec(tail);
  if (openMatch) {
    const before = tail.slice(0, openMatch.index);
    if (before) {
      out += renderProse(before);
    }
    const lang = openMatch[1]?.trim() || "text";
    const code = openMatch[2];
    out += `<div class="md-code-block"><div class="md-code-head"><span class="md-code-lang">${escapeHtml(lang)}</span><button class="md-copy-code-btn" type="button">${btnLabel(uiIcons.ICON_COPY, "复制代码")}</button></div><pre class="md-pre"><code>${escapeHtml(code)}</code></pre></div>`;
  } else if (tail) {
    out += renderProse(tail);
  }
  const result = out || (direct === "stream" ? "" : renderPlainTextWithMentions(content, memberAliases));
  if (cacheKey !== null) {
    if (renderedMessageHtmlCache.size >= RENDERED_MESSAGE_CACHE_LIMIT) {
      const oldest = renderedMessageHtmlCache.keys().next().value;
      if (oldest !== undefined) renderedMessageHtmlCache.delete(oldest);
    }
    renderedMessageHtmlCache.set(cacheKey, result);
  }
  return result;
}

function computeGroupMemberAliasesForRender(
  state: ManagerSnapshot,
  activeGroup: GroupChatRecord
): string[] {
  const memberEntries = activeGroup.members.map((m) => {
    const meta = resolveMemberMeta(state, m);
    return {
      key: m,
      providerShort: meta.providerShort,
      alias: meta.alias,
    };
  });
  return Array.from(
    new Set(
      memberEntries.flatMap((m) => {
        const tag = memberProviderTag(m.key.providerId);
        const shortId = m.key.uuid.slice(0, 6);
        const variants = [
          `${m.alias}(${tag})`,
          `${tag}:${m.alias}`,
          m.alias,
        ];
        if (m.providerShort && m.providerShort !== tag) {
          variants.unshift(`${m.alias}(${m.providerShort})`);
        }
        if (shortId) {
          variants.unshift(`${m.alias}(${tag}#${shortId})`, `${m.alias}#${shortId}`);
        }
        return variants;
      })
    )
  );
}

// Native titles cover pointer hover. A single keyboard hint escapes scrolling columns.
const actionHint = document.createElement("div");
actionHint.className = "workspace-action-hint";
actionHint.setAttribute("aria-hidden", "true");
function hideActionHint(): void {
  if (!actionHint.isConnected) return;
  document.removeEventListener("scroll", hideActionHint, true);
  actionHint.remove();
}
document.addEventListener("focusin", (event) => {
  const button = event.target;
  if (!(button instanceof HTMLButtonElement) || !button.title ||
      !button.matches("#app :is(.wx-desktop,.wx-mobile) button:focus-visible") || !button.querySelector("svg")) return;
  actionHint.textContent = button.title;
  document.body.append(actionHint);
  document.addEventListener("scroll", hideActionHint, true);
  const rect = button.getBoundingClientRect();
  const left = Math.min(rect.left, window.innerWidth - actionHint.offsetWidth - 8);
  actionHint.style.left = Math.max(8, left) + "px";
  actionHint.style.top = (rect.bottom + actionHint.offsetHeight + 8 < window.innerHeight
    ? rect.bottom + 5 : rect.top - actionHint.offsetHeight - 5) + "px";
});
document.addEventListener("focusout", hideActionHint);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") hideActionHint();
});

function render(): void {
  hideActionHint();
  const root = document.querySelector<HTMLElement>("#app");
  if (!root || !snapshot) return;
  document.documentElement.dataset.platform = snapshot.platform;
  const sameModal = modal.kind !== "none" && modal.kind === lastRenderedModalKind;
  saveScrollPosition(sameModal);

  const focusedInput = document.activeElement;
  const preservedInputIds = new Set([
    "settings-search",
    "modal-alias-input",
    "modal-proxy-input",
    "modal-timezone-input",
    "modal-shortcut-input",
    "modal-max-warm-input",
    "modal-idle-reclaim-input",
    "modal-sync-interval-input",
    "modal-bridge-port-input",
    "modal-bridge-steps-input",
    "modal-im-name-input",
    "modal-im-whitelist-input",
    "modal-im-wx-url-input",
    "modal-im-qq-appid-input",
    "modal-im-qq-secret-input",
    "modal-group-name-input",
    "modal-group-context-input",
    "modal-skill-name-input",
    "modal-skill-desc-input",
    "modal-skill-content-input",
    "modal-tpl-name-input",
    "modal-tpl-desc-input",
    "drawer-task-title-input",
    "drawer-task-step-input",
    "drawer-task-deliv-input",
    "modal-adapters-json-input",
    "note-title-input",
    "note-tags-input",
    "note-content-input",
    "note-picker-search-input",
    "notes-mobile-search-input",
    "ext-agent-name-input",
    "ext-agent-url-input",
    "ext-agent-key-input",
    "ext-agent-model-input",
    "ext-agent-cmd-input",
    "ext-agent-args-input",
    "ext-agent-workdir-input",
    "group-chat-input",
    "group-search-input",
    "cue-direct-input",
    "direct-search-input",
    "cue-token-input",
    "mobile-messages-search",
    "mobile-contact-search",
    "desktop-search-input",
    "notebook-search",
    "fp-split-list-search",
    "custom-site-name",
    "custom-site-short",
    "custom-site-url",
    "custom-site-hosts",
    "tpl-shortcut-input",
    "tpl-title-input",
    "tpl-content-input",
    "pool-name-input",
    "pool-proxies-input",
    "pool-timezone-input",
    "pool-sub-url-input",
    "pool-sub-filter-input",
    "cmd-palette-input",
    "brain-name-input",
    "brain-url-input",
    "brain-key-input",
    "brain-model-input",
    "cu-max-steps-input",
    "cu-blocklist-input",
    "mcp-local-port",
    "mcp-srv-name",
    "mcp-srv-cmd",
    "mcp-srv-args",
    "mcp-srv-url",
    "mcp-srv-token",
    "gw-port-input",
    "gw-pool-name-input",
    "gw-pool-alias-input",
    "sync-relay-url",
    "sync-lan-share-pass",
    "sync-lan-pull-addr",
    "sync-lan-pull-pass",
    "sync-cloud-cfg-input",
    "sync-webdav-url",
    "sync-webdav-user",
    "sync-webdav-pass",
    "sync-webdav-filename",
    "sync-webdav-sync-pass",
    "sync-sh-pass",
    "sync-sh-invite",
    "sync-sh-e2ee-pass",
    "sync-file-export-pass",
    "sync-file-import-json",
    "sync-file-import-pass",
    ...collectExtensionPreservedInputIds(),
  ]);
  const accountInputSelection =
    (focusedInput instanceof HTMLInputElement || focusedInput instanceof HTMLTextAreaElement) &&
    (preservedInputIds.has(focusedInput.id) || focusedInput.id.startsWith("group-approval-input-"))
      ? {
          id: focusedInput.id,
          start: focusedInput.selectionStart,
          end: focusedInput.selectionEnd,
          direction: focusedInput.selectionDirection,
        }
      : null;

  const provider = currentProvider(snapshot);
  const isMobile = isMobilePlatform(snapshot.platform);
  const unreadTotal = totalUnreadCount();
  const hasAppUpdate = Boolean(updateState.result?.hasUpdate);

  const shared = {
    dialogOwner: modal,
    dialog: renderModal(snapshot, provider),
    blocked: isModalCloseBlocked(modal),
    onClose: () => {
      if (isModalCloseBlocked(modal)) return;
      if (modal.kind === "none") {
        if (closeActiveExtensionModal()) rerenderPreservingScroll();
      } else void closeCurrentModal();
    },
  };
  if (isMobile) {
    syncDesktopNoticeAutoDismiss(snapshot);
      const mobileBodyHtml =
        mobileTab === "messages"
          ? renderMobileMessagesTab(snapshot)
          : mobileTab === "me"
            ? renderMobileMeTab(snapshot)
            : renderMobileContactsTab(snapshot);
      renderWorkspace(root, { ...shared, content: `
          <div class="mobile-im-body">${mobileBodyHtml}</div>
          <nav class="mobile-bottom-nav" aria-label="${tHtml("主导航")}">
            <button class="mobile-nav-item ${mobileTab === "messages" ? "active" : ""}" data-mobile-tab="messages" type="button">
              <span class="mobile-nav-icon">${ICON_CHAT_BUBBLE}${unreadTotal > 0 ? renderUnreadBadgeHtml(unreadTotal, "wx-unread-badge mobile-nav-badge") : ""}</span>
              <span class="mobile-nav-label">${tHtml("消息")}</span>
            </button>
            <button class="mobile-nav-item ${mobileTab === "contacts" ? "active" : ""}" data-mobile-tab="contacts" type="button">
              <span class="mobile-nav-icon">${ICON_CONTACTS}</span>
              <span class="mobile-nav-label">${tHtml("联系人")}</span>
            </button>
            <button class="mobile-nav-item ${mobileTab === "me" ? "active" : ""}" data-mobile-tab="me" type="button">
              <span class="mobile-nav-icon">${ICON_ME}${hasAppUpdate ? `<span class="update-dot" aria-hidden="true"></span>` : ""}</span>
              <span class="mobile-nav-label">${tHtml("我")}</span>
            </button>
          </nav>`, overlays: renderDesktopNoticeToast(snapshot) + renderDownloadToast() });
  } else {
    syncDesktopNoticeAutoDismiss(snapshot);
    const activeExtTab = findDesktopExtensionTab(desktopTab);
    const fullWidthExtStage = Boolean(activeExtTab?.fullWidthStage);
    const splitWorkspaceActive = isDesktopSplitWorkspaceActive();
    const splitLeftVisible = isDesktopSplitLeftVisible();
    const splitRightVisible = isDesktopSplitRightVisible();
    const splitBothVisible = splitLeftVisible && splitRightVisible;
    const socialExtTab = splitWorkspaceActive ? findSplitExtensionTab() : undefined;
    const splitExtCtx = splitWorkspaceActive && socialExtTab?.renderSplitStage
      ? buildDesktopExtensionContext(snapshot)
      : null;
    const filtered = emptyFilterProvider(snapshot);
    const empty = splitLeftVisible && !isLibraryTab() && !activeExtTab && !effectiveSwitchingKey(snapshot) &&
      !snapshot.conflicts.length && (filtered || (!snapshot.activeAccount && provider.enabled && provider));
    renderWorkspace(root, {
      ...shared, bar: workspaceBar(snapshot),
      notebook: desktopTab === "notes" && splitLeftVisible ? {
        notes: snapshot.notes ?? [], enabled: Boolean(snapshot.settings.aiNoteAccessEnabled),
        query: desktopSearchQuery, onQuery: value => { desktopSearchQuery = value; },
        conflicts: renderConflictsHtml(snapshot), onEdit: editNote, formatTime: formatShortTime,
      } : undefined,
      empty: empty ? { id: empty.id, name: localizeProviderName(empty), shortName: localizeProviderShortName(empty),
        noAccounts: Boolean(filtered), logo: renderProviderLogo(empty) } : undefined,
      operations: desktopTab === "operations" ? {
        back: () => selectWorkspaceTab("chats"),
        draft: async (prompt, frames) => {
          if (!snapshot) throw Error("工作区尚未就绪");
          const target = snapshot.activeAccount;
          if (!target || !isNativeDirectKey(snapshot, target)) throw Error("请先选择一个协议、API 或 CLI 会话");
          const key = target.providerId + ":" + target.uuid;
          if ((directAttachedFiles[key]?.length ?? 0) + frames.length > 6) throw Error("请先处理当前会话中的附件");
          cueDirectDrafts[key] = [cueDirectDrafts[key], prompt].filter(Boolean).join("\n\n");
          directAttachedFiles[key] = [...(directAttachedFiles[key] ?? []), ...frames];
          viewMode = "provider";
          setChatPlatformFilter("all");
          selectWorkspaceTab("chats");
        },
      } : undefined,
      agentSettings: () => void openBrainModal("model"),
      agentMarkdown: text => renderMessageTextWithMentions(text, []),
      skills: desktopTab === "skills" ? {
        templates: snapshot.promptTemplates ?? [],
        tools: snapshot.settings.mcpServers ?? [],
        back: () => selectWorkspaceTab("chats"),
        markdown: text => renderMarkdownBlocks(text, []),
        updateTemplate: async (id, value) => {
          snapshot = value ? await invoke<ManagerSnapshot>("save_prompt_template", {
            id: id || null, shortcut:value.shortcut, title:value.title, content:value.content,
          }) : await invoke<ManagerSnapshot>("delete_prompt_template", {id});
          render();
        },
      } : undefined,
      column: !hideEmptyPlatformList(snapshot) && !isLibraryTab() && !fullWidthExtStage && splitLeftVisible
        ? desktopColumn(snapshot, provider) : undefined,
      content: splitLeftVisible && !empty && !isLibraryTab()
        ? renderDesktopStageArea(snapshot, provider, false) : "",
      right: `${
            splitWorkspaceActive && socialExtTab?.renderSplitStage && splitExtCtx
              ? (() => {
                  const { effectiveListVisible, minPaneW, splitWidth: effectiveSplitW } = computeDesktopSplitLayout();
                  const rightStageHtml = splitBothVisible
                    ? `
                      <div id="wx-split-resizer" class="wx-split-resizer" title="${tHtml("拖动调整分屏宽度")}"></div>
                      <section class="wx-split-social-pane" style="width:${effectiveSplitW}px;min-width:${minPaneW}px;flex:0 0 ${effectiveSplitW}px;">
                        ${socialExtTab.renderSplitStage(splitExtCtx)}
                      </section>
                      ${renderDesktopSplitSocialListCol(socialExtTab, splitExtCtx)}
                    `
                    : splitRightVisible
                      ? `
                        <section class="wx-split-social-pane is-expanded" style="flex:1 1 auto;width:auto;min-width:0;">
                          ${socialExtTab.renderSplitStage(splitExtCtx)}
                        </section>
                        ${renderDesktopSplitSocialListCol(socialExtTab, splitExtCtx)}
                      `
                      : "";
                  const rightSeamBtn = splitRightVisible
                    ? `<button id="fp-split-seam-list-toggle-btn" class="wx-seam-toggle-btn is-right ${effectiveListVisible ? "active" : ""}" data-toggle-split-social-list="1" title="${effectiveListVisible ? tHtml("收起社交账号列表") : tHtml("展开社交账号列表")}" aria-label="${effectiveListVisible ? tHtml("收起社交账号列表") : tHtml("展开社交账号列表")}" aria-expanded="${effectiveListVisible ? "true" : "false"}" type="button">
                         <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 6 9 12 15 18"/></svg>
                       </button>`
                    : `<button id="fp-split-seam-list-toggle-btn" class="wx-seam-toggle-btn is-right" data-expand-split-side="right" title="${tHtml("展开右侧社交内容")}" aria-label="${tHtml("展开右侧社交内容")}" aria-expanded="false" type="button">
                         <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 6 9 12 15 18"/></svg>
                       </button>`;
                  return `
                    ${rightStageHtml}
                    <div class="wx-seam-toggle-slot is-right">
                      ${rightSeamBtn}
                    </div>
                    ${renderDesktopSplitRightRail(snapshot, socialExtTab, splitExtCtx)}
                  `;
                })()
              : ""
          }`,
      overlays: renderDesktopControlFloatingBar() + renderDesktopNoticeToast(snapshot) + renderDownloadToast(),
    });
    applyDesktopSidebarDom();
    syncDesktopOverlayActive();
    syncDesktopLeftPaneWidthToBackend(false);
  }

  bindEvents(snapshot, provider);
  if (isMobilePlatform(snapshot.platform) && !appearanceConfig.reduceMotion) {
    attachLiquidLens(
      document.querySelector<HTMLElement>(".mobile-bottom-nav"),
      "mobile-bottom-nav",
      {
        axis: "x",
        goo: false,
        itemSelector: ".mobile-nav-item",
        activeSelector: ".mobile-nav-item.active",
        iconSelector: ".mobile-nav-icon",
        onSelect: (el) => el.click(),
      }
    );
    attachLiquidLens(
      document.querySelector<HTMLElement>(".wx-chat-filter-bar.is-mobile"),
      "mobile-filter-pills",
      {
        axis: "x",
        goo: false,
        itemSelector: ".wx-chat-filter-pill",
        activeSelector: ".wx-chat-filter-pill.active",
        onSelect: (el) => el.click(),
      }
    );
  }
  hydrateCachedMediaElements();
  if (accountInputSelection) {
    const input = document.getElementById(accountInputSelection.id) as
      | HTMLInputElement
      | HTMLTextAreaElement
      | null;
    input?.focus({ preventScroll: true });
    if (
      input &&
      (input instanceof HTMLTextAreaElement ||
        (input instanceof HTMLInputElement && input.type !== "number"))
    ) {
      try {
        input.setSelectionRange(
          accountInputSelection.start,
          accountInputSelection.end,
          accountInputSelection.direction ?? undefined
        );
      } catch {}
    }
  }
  restoreScrollPosition();
  lastRenderedModalKind = modal.kind;
  shouldAnimateModal = false;
  if (
    activeQuotaHoverKey &&
    snapshot &&
    !isMobilePlatform(snapshot.platform) &&
    modal.kind === "none"
  ) {
    const colonIdx = activeQuotaHoverKey.indexOf(":");
    const hoverPid = colonIdx > 0 ? activeQuotaHoverKey.slice(0, colonIdx) : "";
    const hoverUuid = colonIdx > 0 ? activeQuotaHoverKey.slice(colonIdx + 1) : "";
    const hoveredStrip = Array.from(
      document.querySelectorAll<HTMLElement>("[data-quota-hover-provider][data-quota-hover-uuid]")
    ).find(
      (el) => el.dataset.quotaHoverProvider === hoverPid && el.dataset.quotaHoverUuid === hoverUuid
    );
    if (hoveredStrip) {
      showQuotaHoverPopover(hoveredStrip, true);
    } else {
      hideQuotaHoverPopover();
    }
  } else if (activeQuotaHoverKey) {
    hideQuotaHoverPopover();
  }
}

let suppressMobileRowClickUntilMs = 0;

// Reused workspace controls must release handlers that captured the previous snapshot.
class RegionBindings {
  private controller = new AbortController();

  get options() { return { signal: this.controller.signal }; }

  renew() {
    this.controller.abort();
    this.controller = new AbortController();
    return this.options;
  }

  forTarget(target: Element) {
    return target.closest(".group-messages") ? this.options : { signal: workspaceBindings.signal };
  }
}

const messageBindings = new RegionBindings();

const scrollBindings = new RegionBindings();
let workspaceBindings = new AbortController();
function bindEvents(state: ManagerSnapshot, provider: ProviderInfo): void {
  messageBindings.renew();
  workspaceBindings.abort();
  workspaceBindings = new AbortController();
  const options = { signal: workspaceBindings.signal };
  const isMobile = isMobilePlatform(state.platform);
  const hasModal = modal.kind !== "none";
  bindGeminiModes(options.signal);
  bindGeminiDrawerQuota(options.signal);
  bindMessageTools(options.signal, (owner, id) => {
    const recent = getRecentMessagesForOwner(snapshot ?? state, owner);
    const earlier = earlierMessages?.owner === owner ? earlierMessages.messages : [];
    return (recent.find(msg => msg.id === id) ?? earlier.find(msg => msg.id === id))?.content;
  }, showInlineNotice, sendMessageReaction);

  const createSettingsDraft = (initialTab: SettingsTab): Extract<ModalMode, { kind: "settings" }> => {
    const bridgeCfg = state.settings.browserBridge;
    return {
      kind: "settings",
      tab: initialTab,
      minimizeToTray: state.settings.minimizeToTray,
      globalShortcut: state.settings.globalShortcut,
      autoApprove: Boolean(state.settings.autoApprove),
      isolateSameProxyKeepAlive: Boolean(state.settings.isolateSameProxyKeepAlive),
      maxWarmDesktopViews: Math.max(2, Math.min(24, state.settings.maxWarmDesktopViews ?? 2)),
      idleReclaimMins: Math.max(0, Math.min(180, state.settings.idleReclaimMins ?? 5)),
      silentSyncIntervalMins: state.settings.silentSyncIntervalMins ?? 15,
      enableProtocolTransport: state.settings.enableProtocolTransport ?? true,
      uiZoomPercent: clampUiZoomPercent(state.settings.uiZoomPercent),
      downloadDirectory: state.settings.downloadDirectory ?? "",
      replyNotificationEnabled: state.settings.replyNotificationEnabled ?? true,
      replySoundEnabled: state.settings.replySoundEnabled ?? true,
      replySoundPreset: resolveReplySoundPreset(state.settings.replySoundPreset).id,
      replySoundVolume: Math.max(10, Math.min(100, state.settings.replySoundVolume ?? 85)),
      replySoundCustomName: state.settings.replySoundCustomName ?? null,
      replySoundCustomDataUrl: state.settings.replySoundCustomDataUrl ?? null,
      clearReplySoundCustom: false,
      notifyOnlyWhenBackground: Boolean(state.settings.notifyOnlyWhenBackground),
      bridgeEnabled: Boolean(bridgeCfg?.enabled),
      bridgePort: bridgeCfg?.port && bridgeCfg.port >= 1024 ? bridgeCfg.port : 17865,
      bridgeMaxSteps: bridgeCfg?.maxAgentSteps && bridgeCfg.maxAgentSteps >= 1 ? bridgeCfg.maxAgentSteps : 12,
      bridgeRequireApproval: bridgeCfg?.requireApprovalForSensitive ?? true,
      bridgeStatus: null,
      bridgeSaving: false,
      bridgeMessage: null,
      imStatuses: [],
      imEditing: null,
      imSaving: false,
      imMessage: null,
      imWechatQr: null,
      imWechatQrStatus: null,
      imWechatQrPolling: false,
      translationEngine: state.settings.translationEngine || "free",
      translationTargetLang: state.settings.translationTargetLang || "zh-CN",
      translationSecondaryLang: state.settings.translationSecondaryLang || "en",
      translationMuseUuids: [...(state.settings.translationMuseUuids ?? [])],
    };
  };

  const openSyncModal = async () => {
    if (modal.kind !== "none" && !currentSettingsDraft(modal)) return;
    const settingsDraft = isMobilePlatform(state.platform) ? undefined :
      currentSettingsDraft(modal) ?? createSettingsDraft("general");
    let savedRelay = "";
    try {
      savedRelay = localStorage.getItem("maam_sync_relay_url") || "";
    } catch {
    }
    const w = state.settings.webdav;
    const savedIncludeProxy = loadSavedIncludeProxy(Boolean(w?.autoIncludeProxy));
    const preferCloudTab = Boolean(
      (w?.provider === "self_hosted" && (w.url?.trim() || w.authToken?.trim())) ||
        w?.autoSyncEnabled
    );
    await setModal({
      kind: "sync",
      settingsDraft,
      tab: preferCloudTab ? "webdav" : "lan",
      includeProxy: savedIncludeProxy,
      selectedAccountKeys: state.accounts.map((a) => `${a.providerId}:${a.uuid}`),
      accountPickerExpanded: false,
      relayEnabled: false,
      relayUrlDraft: savedRelay || snapshot?.officialRelayUrl || "",
      lanSharePassDraft: "",
      lanShareInfo: null,
      lanPullAddrDraft: "",
      lanPullPassDraft: "",
      cloudProvider: normalizeCloudProviderUi(w?.provider),
      webdavUrlDraft: state.settings.webdav?.url || state.officialServerUrl || "",
      webdavUserDraft: state.settings.webdav?.username ?? "",
      webdavPassDraft: state.settings.webdav?.password ?? "",
      webdavFilenameDraft: state.settings.webdav?.filename || "maam-sync.maam",
      cloudAuthHeaderDraft: state.settings.webdav?.authHeaderName ?? "",
      cloudAuthTokenDraft: state.settings.webdav?.authToken ?? "",
      cloudGistIdDraft: state.settings.webdav?.gistId ?? "",
      cloudSlotIdDraft: state.settings.webdav?.slotId || "default",
      webdavSyncPassDraft: state.settings.webdav?.syncPassphrase ?? "",
      webdavAutoEnabled: Boolean(state.settings.webdav?.autoSyncEnabled),
      webdavAutoPullStartup: state.settings.webdav?.autoPullOnStartup ?? true,
      cloudAutoPushOnAuth: state.settings.webdav?.autoPushOnAuth ?? true,
      cloudAutoPullOnResume: state.settings.webdav?.autoPullOnResume ?? true,
      webdavAutoIntervalMins: state.settings.webdav?.autoPushIntervalMins ?? 15,
      webdavAutoIncludeProxy: savedIncludeProxy,
      selfHostedAuthMode: "login",
      selfHostedPassDraft: "",
      selfHostedInviteDraft: "",
      selfHostedRealtimeEnabled: state.settings.webdav?.syncRealtimeEnabled ?? true,
      selfHostedDevicesOpen: false,
      selfHostedDevices: null,
      cloudConfigQr: null,
      cloudConfigImportDraft: "",
      webdavHint: undefined,
      fileExportPassDraft: "",
      fileExportResult: null,
      fileImportJsonDraft: "",
      fileImportPassDraft: "",
      importSummary: null,
    });
  };

  const openAddModalForProvider = async (targetPid: ProviderId) => {
    if (isUnsupportedProviderId(targetPid, state)) return;
    await setModal({
      kind: "add",
      providerId: targetPid,
      draft: "",
      proxyDraft: "",
      proxyViaRelayDraft: false,
      proxyPoolIdDraft: "",
      proxyPoolNodeIdDraft: "",
      timezoneDraft: "",
      cookieDraft: "",
    });
  };

  const openAccountSession = async (targetPid: ProviderId, uuid: string) => {
    if (modal.kind !== "none" || state.conflicts.length > 0) return;
    clearUnreadForTarget(unreadKeyForAccount(targetPid, uuid));
    directTopicsOpen = false;
    if (
      viewMode === "provider" &&
      !state.activeGroupId &&
      state.activeAccount?.providerId === targetPid &&
      state.activeAccount?.uuid === uuid &&
      !isMobilePlatform(state.platform)
    ) {
      rerenderPreservingScroll();
      return;
    }
    const targetAccount = state.accounts.find(
      (a) => a.providerId === targetPid && a.uuid === uuid
    );
    const alreadyWarm = state.warmAccounts.some(
      (k) => k.providerId === targetPid && k.uuid === uuid
    );
    if (usesNativeDirectStage(targetAccount)) {
      cueStageError = "";
    }
    const ok = await callCommand(
      "switch_account",
      { providerId: targetPid, uuid },
      alreadyWarm || usesNativeDirectStage(targetAccount)
        ? null
        : { providerId: targetPid, uuid }
    );
    if (ok && isMobilePlatform(state.platform)) {
      const refreshed = snapshot?.accounts.find(
        (a) => a.providerId === targetPid && a.uuid === uuid
      );
      if (usesNativeDirectStage(refreshed)) {
        await setModal({ kind: "cue-auth", providerId: targetPid, uuid });
      }
    }
  };

  const openExternalDirectSession = async (ext: ExternalAgentRecord) => {
    const pid: ProviderId = ext.kind === "openai_api" ? "api" : "cli";
    clearUnreadForTarget(unreadKeyForAccount(pid, ext.id));
    directTopicsOpen = false;
    cueStageError = "";
    viewMode = "provider";
    const ok = await callCommand("switch_account", { providerId: pid, uuid: ext.id }, null);
    if (ok) {
      await setModal({ kind: "cue-auth", providerId: pid, uuid: ext.id });
    }
  };

  if (isMobile) {
  document.querySelectorAll<HTMLElement>("[data-mobile-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.dataset.mobileTab as MobileTab | undefined;
      if (!next || mobileTab === next) return;
      mobileTab = next;
      mobileQuickMenuOpen = false;
      mobileGroupToolsOpen = false;
      mobileGroupListOpen = true;
      render();
    }, options);
  });

  document.querySelectorAll<HTMLElement>("[data-toggle-qq-group]").forEach((head) => {
    head.addEventListener("click", (ev) => {
      if ((ev.target as HTMLElement | null)?.closest("button")) return;
      const groupKey = head.dataset.toggleQqGroup;
      if (!groupKey) return;
      if (mobileCollapsedGroups.has(groupKey)) {
        mobileCollapsedGroups.delete(groupKey);
      } else {
        mobileCollapsedGroups.add(groupKey);
      }
      saveCollapsedMobileGroups();
      rerenderPreservingScroll();
    }, options);
  });

  document.querySelector("#mobile-quick-menu-btn")?.addEventListener("click", (ev) => {
    ev.stopPropagation();
    mobileQuickMenuOpen = !mobileQuickMenuOpen;
    rerenderPreservingScroll();
  }, options);

  document.querySelector("#mobile-quick-backdrop")?.addEventListener("click", () => {
    mobileQuickMenuOpen = false;
    rerenderPreservingScroll();
  }, options);

  document.querySelectorAll<HTMLElement>("[data-quick-add-provider]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const targetPid = btn.dataset.quickAddProvider as ProviderId | undefined;
      mobileQuickMenuOpen = false;
      if (!targetPid) return;
      await openAddModalForProvider(targetPid);
    }, options);
  });

  document.querySelectorAll<HTMLElement>("[data-quick-action]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const action = btn.dataset.quickAction;
      mobileQuickMenuOpen = false;
      if (action === "external") {
        await openExternalAgentsModal();
      } else if (action === "sync") {
        await openSyncModal();
      }
    }, options);
  });

  const mobileMsgSearchInput = document.querySelector<HTMLInputElement>("#mobile-messages-search");
  mobileMsgSearchInput?.addEventListener("input", () => {
    mobileMessagesQuery = mobileMsgSearchInput.value;
    rerenderPreservingScroll();
  }, options);

  document.querySelector("#mobile-messages-search-clear")?.addEventListener("click", () => {
    mobileMessagesQuery = "";
    rerenderPreservingScroll();
  }, options);

  const mobileSearchInput = document.querySelector<HTMLInputElement>("#mobile-contact-search");
  mobileSearchInput?.addEventListener("input", () => {
    mobileContactQuery = mobileSearchInput.value;
    rerenderPreservingScroll();
  }, options);

  document.querySelector("#mobile-contact-search-clear")?.addEventListener("click", () => {
    mobileContactQuery = "";
    rerenderPreservingScroll();
  }, options);

  document.querySelector("#mobile-goto-contacts-btn")?.addEventListener("click", () => {
    mobileTab = "contacts";
    render();
  }, options);

  document.querySelectorAll<HTMLElement>("[data-mobile-ext-chat-id]").forEach((row) => {
    row.addEventListener("click", async (ev) => {
      if (
        (ev.target as HTMLElement | null)?.closest(".mob-drag-handle, [data-desktop-pin-id]") ||
        Date.now() < suppressMobileRowClickUntilMs
      ) {
        return;
      }
      if (modal.kind !== "none") return;
      const eid = row.dataset.mobileExtChatId;
      const ext = findDirectExternalAgentById(state, eid);
      if (ext) {
        await openExternalDirectSession(ext);
      }
    }, options);
  });
  }

  if (!isMobile && isDesktopSplitWorkspaceActive()) {
  document.querySelectorAll<HTMLElement>("[data-split-view-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mode = btn.dataset.splitViewMode as DesktopSplitViewMode | undefined;
      if (mode === "both" || mode === "left" || mode === "right") {
        setDesktopSplitViewMode(mode);
      }
    }, options);
  });

  document.querySelectorAll<HTMLElement>("[data-collapse-split-side]").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const side = btn.dataset.collapseSplitSide;
      if (side === "left") {
        setDesktopSplitViewMode("right");
      } else if (side === "right") {
        setDesktopSplitViewMode("left");
      }
    }, options);
  });

  document.querySelectorAll<HTMLElement>("[data-expand-split-side]").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      setDesktopSplitViewMode("both");
    }, options);
  });

  document.querySelectorAll<HTMLElement>("#desktop-close-split-social-btn, [data-close-split-social='1']").forEach((btn) => {
    btn.addEventListener("click", () => {
      setDesktopSplitViewMode("left");
    }, options);
  });

  document.querySelectorAll<HTMLButtonElement>("[data-toggle-split-social-list='1']").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      desktopSplitSocialListVisible = !desktopSplitSocialListVisible;
      saveDesktopSplitSocialState();
      lastSyncedDesktopLayoutKey = "";
    rerenderPreservingScroll();
      syncDesktopLeftPaneWidthToBackend(true);
    }, options);
  });

  document.querySelector<HTMLInputElement>("#fp-split-list-search")?.addEventListener("input", (ev) => {
    desktopSplitSocialSearchQuery = (ev.currentTarget as HTMLInputElement).value;
    rerenderPreservingScroll();
  }, options);

  document.querySelector("#fp-split-list-search-clear")?.addEventListener("click", () => {
    desktopSplitSocialSearchQuery = "";
    rerenderPreservingScroll();
  }, options);

  document.querySelector("#fp-split-list-plus-btn")?.addEventListener("click", () => {
    const socialTab = findSplitExtensionTab();
    if (socialTab && snapshot) {
      socialTab.onPlusClick(buildDesktopExtensionContext(snapshot));
    }
  }, options);

  document.querySelector("#fp-split-rail-expand-btn")?.addEventListener("click", () => {
    if (!snapshot || isMobilePlatform(snapshot.platform)) return;
    const socialTab = findSplitExtensionTab();
    if (!socialTab) return;
    changeDesktopTab(socialTab.id);
    saveDesktopSplitSocialState();
    socialTab.onSelect?.(buildDesktopExtensionContext(snapshot));
    lastSyncedDesktopLayoutKey = "";
    rerenderPreservingScroll();
    syncDesktopLeftPaneWidthToBackend(true);
  }, options);

  const splitResizerEl = document.querySelector<HTMLElement>("#wx-split-resizer");
  if (splitResizerEl) {
    splitResizerEl.addEventListener("pointerdown", (startEv) => {
      if (startEv.button !== 0 || modal.kind !== "none") return;
      startEv.preventDefault();
      startEv.stopPropagation();
      const paneEl = document.querySelector<HTMLElement>(".wx-split-social-pane");
      if (!paneEl) return;
      const pointerId = startEv.pointerId;
      try {
        splitResizerEl.setPointerCapture(pointerId);
      } catch {}
      const startX = startEv.clientX;
      const measuredW = paneEl.getBoundingClientRect().width;
      const startWidth = measuredW > 0 ? measuredW : computeDesktopSplitLayout().splitWidth;
      document.body.classList.add("wx-split-dragging");
      let cleaned = false;
      const onMove = (moveEv: PointerEvent) => {
        const delta = startX - moveEv.clientX;
        const { maxAllowed, minPaneW } = computeDesktopSplitLayout();
        desktopSplitSocialWidth = Math.max(minPaneW, Math.min(maxAllowed, Math.round(startWidth + delta)));
        paneEl.style.width = `${desktopSplitSocialWidth}px`;
        paneEl.style.minWidth = `${minPaneW}px`;
        paneEl.style.flex = `0 0 ${desktopSplitSocialWidth}px`;
        lastSyncedDesktopLayoutKey = "";
        syncDesktopLeftPaneWidthToBackend(false);
      };
      const cleanupDrag = () => {
        if (cleaned) return;
        cleaned = true;
        splitResizerEl.removeEventListener("pointermove", onMove);
        splitResizerEl.removeEventListener("pointerup", cleanupDrag);
        splitResizerEl.removeEventListener("pointercancel", cleanupDrag);
        window.removeEventListener("blur", cleanupDrag);
        try {
          if (splitResizerEl.hasPointerCapture(pointerId)) {
            splitResizerEl.releasePointerCapture(pointerId);
          }
        } catch {}
        document.body.classList.remove("wx-split-dragging");
        saveDesktopSplitSocialState();
        lastSyncedDesktopLayoutKey = "";
        syncDesktopLeftPaneWidthToBackend(true);
      };
      splitResizerEl.addEventListener("pointermove", onMove);
      splitResizerEl.addEventListener("pointerup", cleanupDrag);
      splitResizerEl.addEventListener("pointercancel", cleanupDrag);
      window.addEventListener("blur", cleanupDrag);
    }, options);
  }
  }

  document.querySelectorAll<HTMLElement>("[data-dock-domain]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const domain = btn.dataset.dockDomain;
      if (!domain) return;
      desktopQuickMenuOpen = false;
      desktopRailAiPage = 0;
      if (domain === "ai") {
        if (findDesktopExtensionTab(desktopTab)) {
          changeDesktopTab("chats");
        }
      } else {
        changeDesktopTab(domain);
        const extTab = findDesktopExtensionTab(domain);
        if (extTab && snapshot) {
          extTab.onSelect?.(buildDesktopExtensionContext(snapshot));
        }
      }
      rerenderPreservingScroll();
    }, options);
  });

  document.querySelector("#glass-cmd-palette-btn")?.addEventListener("click", () => {
    void setModal({ kind: "command-palette", query: "" }).then(() => {
      document.querySelector<HTMLInputElement>("#cmd-palette-input")?.focus();
    });
  }, options);

  document.querySelectorAll<HTMLElement>("[data-chat-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.dataset.chatFilter;
      if (btn.closest(".conversation-tabs, .workspace-nav") &&
          (desktopTab !== "chats" || next !== chatPlatformFilter)) desktopSearchQuery = "";
      if (!next || isUnsupportedProviderId(next, snapshot)) return;
      const isDesktop = Boolean(snapshot && !isMobilePlatform(snapshot.platform));
      const leftWasCollapsed = isDesktop && !isDesktopSplitLeftVisible();
      const listWasCollapsed = isDesktop && !desktopSidebarLayout.listVisible;
      const leavingEmptyPlatform = listWasCollapsed && snapshot && hideEmptyPlatformList(snapshot);
      const needSwitchFromOtherTab = isDesktop && desktopTab !== "chats";
      const curSnap = snapshot;

      type FilterSwitch =
        | {
            kind: "account";
            providerId: ProviderId;
            uuid: string;
            warm: boolean;
          }
        | null;
      const resolveTargetSwitch = (): FilterSwitch => {
        if (!isDesktop || !curSnap || next === "all") return null;
        if (next === "external") {
          const current = viewMode === "provider" && curSnap.activeAccount && isExternalProviderId(curSnap.activeAccount.providerId)
            ? curSnap.activeAccount : null;
          if (current && pendingFilterSwitch?.generation !== navSwitchGen) return null;
          const firstExt = curSnap.externalAgents?.find(agent => agent.id === current?.uuid) ?? curSnap.externalAgents?.[0];
          if (!firstExt) return null;
          const pid: ProviderId = firstExt.kind === "openai_api" ? "api" : "cli";
          return { kind: "account", providerId: pid, uuid: firstExt.id, warm: true };
        }
        const current = viewMode === "provider" && curSnap.activeAccount?.providerId === next
          ? curSnap.activeAccount : null;
        if (current && pendingFilterSwitch?.generation !== navSwitchGen) return null;
        const candidates = curSnap.accounts.filter((a) => a.providerId === next);
        const picked =
          candidates.find((a) => a.uuid === current?.uuid) ??
          candidates.find((a) => a.authState === "authenticated") ?? candidates[0];
        if (!picked) return null;
        const alreadyWarm = curSnap.warmAccounts.some(
          (k) => k.providerId === picked.providerId && k.uuid === picked.uuid
        );
        return {
          kind: "account",
          providerId: picked.providerId,
          uuid: picked.uuid,
          warm: alreadyWarm || usesNativeDirectStage(picked),
        };
      };

      const targetSwitch = resolveTargetSwitch();
      if (pendingFilterSwitch?.generation === navSwitchGen && chatPlatformFilter === next &&
          !needSwitchFromOtherTab && targetSwitch?.kind === "account") return;
      if (
        chatPlatformFilter === next &&
        !needSwitchFromOtherTab &&
        !leftWasCollapsed &&
        !listWasCollapsed &&
        !targetSwitch
      ) {
        return;
      }
      saveScrollPosition();
      const bar = btn.closest<HTMLElement>(".wx-chat-filter-bar");
      if (bar) lastChatFilterBarScrollLeft = bar.scrollLeft;
      if (isDesktop) {
        changeDesktopTab("chats");
        desktopQuickMenuOpen = false;
        if (desktopSplitViewMode === "right") {
          desktopSplitViewMode = "both";
          saveDesktopSplitSocialState();
        }
      }
      setChatPlatformFilter(next);
      if (listWasCollapsed && !leavingEmptyPlatform && curSnap && !hideEmptyPlatformList(curSnap)) {
        desktopSidebarLayout.listVisible = true;
        saveDesktopSidebarLayout();
      }
      if (isDesktop && targetSwitch?.kind === "account") {
        viewMode = "provider";
        cueStageError = "";
        const { providerId, uuid } = targetSwitch;
        const switching = callCommand("switch_account", { providerId, uuid },
          targetSwitch.warm ? null : { providerId, uuid });
        const generation = navSwitchGen;
        pendingFilterSwitch?.button.removeAttribute("aria-busy");
        pendingFilterSwitch = { generation, button: btn };
        // Keep the current stage intact until the destination snapshot arrives.
        btn.setAttribute("aria-busy", "true");
        void switching.finally(() => {
          if (pendingFilterSwitch?.generation !== generation) return;
          pendingFilterSwitch = null;
          btn.removeAttribute("aria-busy");
          if (generation !== navSwitchGen || chatPlatformFilter !== next || desktopTab !== "chats") return;
          scrollOffsets["desktop:chats"] = 0;
          restoreScrollPosition();
          syncDesktopLeftPaneWidthToBackend(true);
        });
        return;
      }
      render();
      scrollOffsets["desktop:chats"] = 0;
      scrollOffsets["mobile:messages"] = 0;
      restoreScrollPosition();
      if (isDesktop) {
        syncDesktopLeftPaneWidthToBackend(true);
      }
    }, options);
  });

  document.querySelector("#chat-filter-config-btn")?.addEventListener("click", (ev) => {
    ev.stopPropagation();
    const orderDraft = buildAllChatPlatformFilterPills(state)
      .filter((p) => p.id !== "all" && (p.id !== "group" || isMobilePlatform(state.platform)))
      .map((p) => p.id);
    const hiddenDraft = chatFilterPrefs.hidden.filter((id) => orderDraft.includes(id));
    void setModal({
      kind: "chat-filter-config",
      orderDraft,
      hiddenDraft,
    });
  }, options);

  document.querySelectorAll<HTMLInputElement>("[data-filter-toggle-id]").forEach((cb) => {
    cb.addEventListener("change", () => {
      if (modal.kind !== "chat-filter-config") return;
      const id = cb.dataset.filterToggleId;
      if (!id) return;
      const nextHidden = new Set(modal.hiddenDraft);
      if (cb.checked) nextHidden.delete(id);
      else nextHidden.add(id);
      modal.hiddenDraft = [...nextHidden];
    }, options);
  });

  const filterList = document.querySelector<HTMLElement>(".filter-cfg-list");
  if (filterList) bindFilterOrder(filterList);

  document.querySelector("#chat-filter-reset-btn")?.addEventListener("click", () => {
    if (modal.kind !== "chat-filter-config") return;
    modal.orderDraft = buildDefaultChatPlatformFilterPills(state)
      .filter((p) => p.id !== "all" && (p.id !== "group" || isMobilePlatform(state.platform)))
      .map((p) => p.id);
    modal.hiddenDraft = [];
    rerenderPreservingScroll();
  }, options);

  document.querySelector("#chat-filter-save-btn")?.addEventListener("click", async () => {
    if (modal.kind !== "chat-filter-config") return;
    saveChatFilterPrefs({
      order: modal.orderDraft,
      hidden: modal.hiddenDraft,
    });
    if (chatPlatformFilter !== "all" && chatFilterPrefs.hidden.includes(chatPlatformFilter)) {
      setChatPlatformFilter("all");
    }
    await setModal({ kind: "none" });
    showInlineNotice(t("已保存筛选栏设置"));
  }, options);

  const desktopSearchInput = document.querySelector<HTMLInputElement>("#desktop-search-input");
  if (desktopSearchInput && desktopSearchInput.value !== desktopSearchQuery) desktopSearchInput.value = desktopSearchQuery;
  desktopSearchInput?.addEventListener("input", () => {
    desktopSearchQuery = desktopSearchInput.value;
    rerenderPreservingScroll();
  }, options);

  document.querySelector("#desktop-search-clear")?.addEventListener("click", () => {
    desktopSearchQuery = "";
    rerenderPreservingScroll();
  }, options);

  document.querySelector("#desktop-quick-plus-btn")?.addEventListener("click", (ev) => {
    ev.stopPropagation();
    const extTab = findDesktopExtensionTab(desktopTab);
    if (extTab) {
      desktopQuickMenuOpen = false;
      extTab.onPlusClick(buildDesktopExtensionContext(state));
      return;
    }
    if (desktopTab === "notes") {
      desktopQuickMenuOpen = false;
      void setModal({
        kind: "note-editor",
        noteId: null,
        titleDraft: "",
        contentDraft: "",
        tagsDraft: "",
        pinnedDraft: false,
        sourceLabelDraft: null,
        previewMode: false,
      });
      return;
    }
    if (desktopTab === "chats") {
      const effective = resolveEffectiveChatFilter(buildChatPlatformFilterPills(state));
      if (effective === "external") {
        desktopQuickMenuOpen = false;
        void openExternalAgentsModal();
        return;
      }
      if (effective !== "all") {
        desktopQuickMenuOpen = false;
        void openAddModalForProvider(effective as ProviderId);
        return;
      }
    }
    desktopQuickMenuOpen = !desktopQuickMenuOpen;
    rerenderPreservingScroll();
  }, options);

  document.querySelector("#desktop-quick-backdrop")?.addEventListener("click", () => {
    desktopQuickMenuOpen = false;
    rerenderPreservingScroll();
  }, options);

  document.querySelectorAll<HTMLElement>("[data-desktop-quick-add]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const targetPid = btn.dataset.desktopQuickAdd as ProviderId | undefined;
      desktopQuickMenuOpen = false;
      if (!targetPid) return;
      await openAddModalForProvider(targetPid);
    }, options);
  });

  document.querySelectorAll<HTMLElement>("[data-desktop-add-provider]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const targetPid = btn.dataset.desktopAddProvider as ProviderId | undefined;
      if (!targetPid) return;
      await openAddModalForProvider(targetPid);
    }, options);
  });

  document.querySelectorAll<HTMLElement>("[data-desktop-quick-action]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const action = btn.dataset.desktopQuickAction;
      desktopQuickMenuOpen = false;
      if (action === "new-note") {
        await setModal({
          kind: "note-editor",
          noteId: null,
          titleDraft: "",
          contentDraft: "",
          tagsDraft: "",
          pinnedDraft: false,
          sourceLabelDraft: null,
          previewMode: false,
        });
      } else if (action === "custom-provider") {
        await setModal({
          kind: "custom-provider",
          nameDraft: "",
          shortNameDraft: "",
          entryUrlDraft: "",
          allowedHostsDraft: "",
        });
      } else if (action === "external") {
        await openExternalAgentsModal();
      } else if (action === "sync") {
        await openSyncModal();
      }
    }, options);
  });

  if (desktopTab === "contacts" && !isMobilePlatform(state.platform)) {
    const enabled = state.providers.filter(p => !isUnsupportedProvider(p)).map(p => p.id);
    const disabled = state.providers.filter(isUnsupportedProvider).map(p => p.id);
    bindContactOrder("[data-sort-provider]", enabled, ids => {
      if (modal.kind !== "none" || busy || state.conflicts.length) return;
      return callCommand("reorder_providers", { orderedProviderIds: [...ids, ...disabled] });
    });
  }

  document.querySelectorAll<HTMLElement>("[data-toggle-desktop-group]").forEach((head) => {
    head.addEventListener("click", (ev) => {
      if ((ev.target as HTMLElement | null)?.closest(".reorder-stack")) return;
      const groupKey = head.dataset.toggleDesktopGroup;
      if (!groupKey) return;
      toggleDesktopCollapsedGroup(groupKey);
      rerenderPreservingScroll();
    }, options);
  });

  document.querySelectorAll<HTMLButtonElement>("[data-chat-sort-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next: DesktopChatSortMode = btn.dataset.chatSortMode === "recent" ? "recent" : "manual";
      if (desktopChatSortMode === next) return;
      desktopChatSortMode = next;
      saveDesktopChatSortMode(next);
      rerenderPreservingScroll();
    }, options);
  });

  document.querySelectorAll<HTMLButtonElement>("[data-chat-sort-toggle]").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const next: DesktopChatSortMode = desktopChatSortMode === "recent" ? "manual" : "recent";
      desktopChatSortMode = next;
      saveDesktopChatSortMode(next);
      rerenderPreservingScroll();
    }, options);
  });

  document.querySelector("#dock-rail-pager-btn")?.addEventListener("click", (ev) => {
    const btn = ev.currentTarget as HTMLButtonElement;
    const total = Math.max(1, Number(btn.dataset.dockPagerTotal || "1"));
    const delta = (ev as MouseEvent).shiftKey ? -1 : 1;
    desktopRailAiPage = (desktopRailAiPage + delta + total) % total;
    rerenderPreservingScroll();
  }, options);

  document.querySelector<HTMLElement>(".wx-left-rail .wx-rail-nav")?.addEventListener(
    "wheel",
    (ev) => {
      const pager = document.querySelector<HTMLButtonElement>("#dock-rail-pager-btn");
      if (!pager || Math.abs(ev.deltaY) < 8) return;
      const now = Date.now();
      if (now - lastDockWheelAt < 180) return;
      lastDockWheelAt = now;
      ev.preventDefault();
      const total = Math.max(1, Number(pager.dataset.dockPagerTotal || "1"));
      const delta = ev.deltaY > 0 ? 1 : -1;
      desktopRailAiPage = (desktopRailAiPage + delta + total) % total;
      rerenderPreservingScroll();
    },
    { ...options, passive: false }
  );

  document.querySelector("#dock-split-right-pager-btn")?.addEventListener("click", (ev) => {
    const btn = ev.currentTarget as HTMLButtonElement;
    const total = Math.max(1, Number(btn.dataset.splitPagerTotal || "1"));
    const delta = (ev as MouseEvent).shiftKey ? -1 : 1;
    desktopSplitRightRailPage = (desktopSplitRightRailPage + delta + total) % total;
    rerenderPreservingScroll();
  }, options);

  document.querySelector<HTMLElement>(".wx-split-right-rail .wx-rail-nav")?.addEventListener(
    "wheel",
    (ev) => {
      const pager = document.querySelector<HTMLButtonElement>("#dock-split-right-pager-btn");
      if (!pager || Math.abs(ev.deltaY) < 8) return;
      const now = Date.now();
      if (now - lastDockWheelAt < 180) return;
      lastDockWheelAt = now;
      ev.preventDefault();
      const total = Math.max(1, Number(pager.dataset.splitPagerTotal || "1"));
      const delta = ev.deltaY > 0 ? 1 : -1;
      desktopSplitRightRailPage = (desktopSplitRightRailPage + delta + total) % total;
      rerenderPreservingScroll();
    },
    { ...options, passive: false }
  );

  document.querySelectorAll<HTMLElement>(".wx-chat-row[data-chat-entry-id]").forEach((row) => {
    row.ondragstart = (ev) => {
      if (
        row.getAttribute("draggable") !== "true" ||
        isMobilePlatform(state.platform) ||
        modal.kind !== "none" ||
        busy
      ) {
        ev.preventDefault();
        return;
      }
      const entryId = row.dataset.chatEntryId;
      if (!entryId) {
        ev.preventDefault();
        return;
      }
      draggingChatEntryId = entryId;
      draggingChatEntryPinned = row.dataset.chatPinned === "1";
      if (ev.dataTransfer) {
        ev.dataTransfer.effectAllowed = "move";
        ev.dataTransfer.setData("text/plain", entryId);
      }
      requestAnimationFrame(() => row.classList.add("dragging"));
    };

    row.ondragover = (ev) => {
      if (!draggingChatEntryId) return;
      const targetId = row.dataset.chatEntryId;
      const targetPinned = row.dataset.chatPinned === "1";
      if (!targetId || targetId === draggingChatEntryId || targetPinned !== draggingChatEntryPinned) {
        return;
      }
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move";
      const rect = row.getBoundingClientRect();
      const insertBefore = ev.clientY < rect.top + rect.height / 2;
      row.classList.toggle("drag-over-top", insertBefore);
      row.classList.toggle("drag-over-bottom", !insertBefore);
    };

    row.ondragleave = (ev) => {
      if (row.contains(ev.relatedTarget as Node | null)) return;
      row.classList.remove("drag-over-top", "drag-over-bottom");
    };

    row.ondrop = (ev) => {
      if (!draggingChatEntryId) return;
      ev.preventDefault();
      ev.stopPropagation();
      const srcId = draggingChatEntryId;
      const srcPinned = draggingChatEntryPinned;
      const targetId = row.dataset.chatEntryId;
      const targetPinned = row.dataset.chatPinned === "1";
      const insertBefore = row.classList.contains("drag-over-top");
      row.classList.remove("drag-over-top", "drag-over-bottom");
      draggingChatEntryId = null;
      if (!targetId || targetId === srcId || targetPinned !== srcPinned) return;

      const visibleIds = Array.from(
        document.querySelectorAll<HTMLElement>(".wx-chat-row[data-chat-entry-id]")
      )
        .map((el) => el.dataset.chatEntryId)
        .filter((x): x is string => Boolean(x));

      const reorderedVisible = [...visibleIds];
      const fromVis = reorderedVisible.indexOf(srcId);
      if (fromVis === -1) return;
      reorderedVisible.splice(fromVis, 1);
      const toVis = reorderedVisible.indexOf(targetId);
      if (toVis === -1) return;
      reorderedVisible.splice(insertBefore ? toVis : toVis + 1, 0, srcId);

      applyChatOrderReorder(visibleIds, reorderedVisible);
      rerenderPreservingScroll();
    };

    row.ondragend = () => {
      draggingChatEntryId = null;
      document
        .querySelectorAll<HTMLElement>(".wx-chat-row.dragging, .wx-chat-row.drag-over-top, .wx-chat-row.drag-over-bottom")
        .forEach((el) => el.classList.remove("dragging", "drag-over-top", "drag-over-bottom"));
    };
  });

  document.querySelectorAll<HTMLElement>("[data-desktop-pin-id]").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const itemId = btn.dataset.desktopPinId;
      if (!itemId) return;
      toggleDesktopPin(itemId);
      rerenderPreservingScroll();
    }, options);
  });

  document.querySelectorAll<HTMLElement>("[data-desktop-brain-pid]").forEach((row) => {
    row.addEventListener("click", async () => {
      if (modal.kind !== "none") return;
      const channelId = getLocalBrainChannelId(state);
      clearUnreadForTarget(unreadKeyForAccount("api", channelId));
      directTopicsOpen = false;
      cueStageError = "";
      viewMode = "provider";
      await callCommand("switch_account", { providerId: "api", uuid: channelId }, null);
    }, options);
  });

  document.querySelectorAll<HTMLElement>("[data-desktop-ext-id]").forEach((row) => {
    row.onclick = async () => {
      if (modal.kind !== "none") return;
      const eid = row.dataset.desktopExtId;
      const ext = findDirectExternalAgentById(state, eid);
      if (!ext) return;
      const pid: ProviderId = ext.kind === "openai_api" ? "api" : "cli";
      clearUnreadForTarget(unreadKeyForAccount(pid, ext.id));
      directTopicsOpen = false;
      cueStageError = "";
      viewMode = "provider";
      await callCommand("switch_account", { providerId: pid, uuid: ext.id }, null);
    };
  });

  document.querySelector("#desktop-drawer-toggle-btn")?.addEventListener("click", () => {
    void setDesktopDrawerOpen(!desktopDrawerOpen);
  }, options);

  document.querySelector("#desktop-drawer-close-btn")?.addEventListener("click", () => {
    void setDesktopDrawerOpen(false);
  }, options);

  const syncDrawerIfNeeded = () => {
    if (!desktopDrawerOpen) return;
    const hasDrawerEl = Boolean(document.querySelector(".wx-detail-drawer"));
    if (canShowDesktopDrawer() !== hasDrawerEl) {
      rerenderPreservingScroll();
    }
  };

  document.querySelectorAll<HTMLButtonElement>("[data-toggle-desktop-pane]").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const pane = btn.dataset.toggleDesktopPane;
      if (pane === "rail") {
        desktopSidebarLayout.railVisible = !desktopSidebarLayout.railVisible;
      } else if (pane === "list") {
        desktopSidebarLayout.listVisible = !desktopSidebarLayout.listVisible;
      } else {
        return;
      }
      saveDesktopSidebarLayout();
      applyDesktopSidebarDom();
      lastSyncedDesktopLayoutKey = "";
      syncDesktopLeftPaneWidthToBackend(true);
      requestAnimationFrame(() => {
        lastSyncedDesktopLayoutKey = "";
        syncDesktopLeftPaneWidthToBackend(true);
      });
      syncDrawerIfNeeded();
    }, options);
  });

  const attachColResizer = (
    el: HTMLElement | null,
    onMove: (dx: number, startRail: number, startList: number) => void,
    onReset: () => void
  ) => {
    if (!el) return;
    el.addEventListener("dblclick", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      onReset();
      saveDesktopSidebarLayout();
      applyDesktopSidebarDom();
      lastSyncedDesktopLayoutKey = "";
      syncDesktopLeftPaneWidthToBackend(true);
      requestAnimationFrame(() => {
        lastSyncedDesktopLayoutKey = "";
        syncDesktopLeftPaneWidthToBackend(true);
      });
      syncDrawerIfNeeded();
    }, options);
    el.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0 || modal.kind !== "none") return;
      ev.preventDefault();
      ev.stopPropagation();
      el.setPointerCapture(ev.pointerId);
      el.classList.add("dragging");
      document.body.classList.add("wx-col-resizing");
      const startX = ev.clientX;
      const startRail = desktopSidebarLayout.railWidth;
      const startList = desktopSidebarLayout.listWidth;
      const handleMove = (mv: PointerEvent) => {
        onMove(mv.clientX - startX, startRail, startList);
        applyDesktopSidebarDom();
        syncDesktopLeftPaneWidthToBackend(false);
      };
      const handleUp = () => {
        el.classList.remove("dragging");
        document.body.classList.remove("wx-col-resizing");
        el.removeEventListener("pointermove", handleMove);
        el.removeEventListener("pointerup", handleUp);
        el.removeEventListener("pointercancel", handleUp);
        saveDesktopSidebarLayout();
        applyDesktopSidebarDom();
        syncDesktopLeftPaneWidthToBackend(true);
        syncDrawerIfNeeded();
      };
      el.addEventListener("pointermove", handleMove);
      el.addEventListener("pointerup", handleUp);
      el.addEventListener("pointercancel", handleUp);
    }, options);
  };

  attachColResizer(
    document.querySelector<HTMLElement>("#wx-rail-resizer"),
    (dx, startRail) => {
      const raw = startRail + dx;
      if (raw < DESKTOP_RAIL_COLLAPSE_THRESHOLD) {
        desktopSidebarLayout.railVisible = false;
      } else {
        desktopSidebarLayout.railVisible = true;
        desktopSidebarLayout.railWidth = Math.max(
          DESKTOP_RAIL_MIN_W,
          Math.min(DESKTOP_RAIL_MAX_W, Math.round(raw))
        );
      }
    },
    () => {
      desktopSidebarLayout.railVisible = true;
      desktopSidebarLayout.railWidth = DESKTOP_RAIL_DEFAULT_W;
    }
  );

  attachColResizer(
    document.querySelector<HTMLElement>("#wx-list-resizer"),
    (dx, _startRail, startList) => {
      const raw = startList + dx;
      if (raw < DESKTOP_LIST_COLLAPSE_THRESHOLD) {
        desktopSidebarLayout.listVisible = false;
      } else {
        desktopSidebarLayout.listVisible = true;
        desktopSidebarLayout.listWidth = Math.max(
          DESKTOP_LIST_MIN_W,
          Math.min(DESKTOP_LIST_MAX_W, Math.round(raw))
        );
      }
    },
    () => {
      desktopSidebarLayout.listVisible = true;
      desktopSidebarLayout.listWidth = DESKTOP_LIST_DEFAULT_W;
    }
  );

  document.querySelector("#drawer-ext-edit-btn")?.addEventListener("click", async () => {
    const ext = findExternalAgent(state, state.activeAccount);
    if (ext) await openExternalAgentsModal(ext);
  }, options);

  document.querySelectorAll<HTMLElement>("[data-wx-drag]").forEach((el) => {
    el.addEventListener("mousedown", (ev) => {
      if (isMobilePlatform(state.platform) || ev.button !== 0 || modal.kind !== "none") return;
      const target = ev.target as HTMLElement | null;
      if (
        target?.closest(
          "button, a, input, textarea, select, [role='button'], [role='menu'], .wx-search-box, .wx-mode-seg, .wx-pane-toggle-group, .wx-col-resizer"
        )
      ) {
        return;
      }
      if (ev.detail === 2) {
        void invoke("window_control", { action: "toggle_maximize" }).catch(() => {});
      } else {
        void invoke("window_control", { action: "start_dragging" }).catch(() => {});
      }
    }, options);
  });

  document.querySelector("#win-minimize-btn")?.addEventListener("click", () => {
    void invoke("window_control", { action: "minimize" }).catch(() => {});
  }, options);
  document.querySelector("#win-maximize-btn")?.addEventListener("click", () => {
    void invoke("window_control", { action: "toggle_maximize" }).catch(() => {});
  }, options);
  document.querySelector("#win-close-btn")?.addEventListener("click", () => {
    void invoke("window_control", { action: "close" }).catch(() => {});
  }, options);

  document.querySelectorAll<HTMLElement>("[data-provider]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const nextId = btn.dataset.provider as ProviderId;
      if (!nextId || (viewMode === "provider" && nextId === state.selectedProviderId)) return;
      if (modal.kind !== "none") {
        await setModal({ kind: "none" });
      }
      viewMode = "provider";
      await callCommand("select_provider", { providerId: nextId });
    }, options);
  });

  const handleOpenExternalAgents = async (ev: Event) => {
    ev.stopPropagation();
    await openExternalAgentsModal();
  };
  document
    .querySelector("#manage-external-agents-btn")
    ?.addEventListener("click", handleOpenExternalAgents, options);
  document.querySelector("#settings-agent-btn")?.addEventListener("click", (ev) => {
    ev.stopPropagation();
    void openBrainModal("model");
  }, options);
  document.querySelector("#open-brain-mobile-btn")?.addEventListener("click", (ev) => {
    ev.stopPropagation();
    void openBrainModal("model");
  }, options);
  document
    .querySelector("#open-external-agents-from-group-btn")
    ?.addEventListener("click", handleOpenExternalAgents, options);

  document.querySelectorAll<HTMLElement>("[data-open-ext-agent-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (modal.kind !== "none") return;
      const eid = btn.dataset.openExtAgentId;
      const ext = (state.externalAgents ?? []).find((a) => a.id === eid);
      if (ext) {
        await openExternalAgentsModal(ext);
      }
    }, messageBindings.forTarget(btn));
  });

  document.querySelectorAll<HTMLElement>("[data-media-preview-btn]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (modal.kind !== "none") return;
      const mediaKind = (btn.dataset.mediaKind || "file") as
        | "image"
        | "video"
        | "audio"
        | "document"
        | "file";
      const url = btn.dataset.mediaUrl || "";
      const localPath = btn.dataset.mediaCache || null;
      const mimeType = btn.dataset.mediaMime || null;
      const name = btn.dataset.mediaName || t("附件");
      const textPreview = btn.dataset.mediaPreviewText || null;
      const sizeRaw = btn.dataset.mediaSize ? Number(btn.dataset.mediaSize) : null;
      const isPdf =
        (mimeType || "").toLowerCase().includes("pdf") ||
        name.toLowerCase().endsWith(".pdf");
      const cachedPdf = localPath ? pdfPreviewPagesCache.get(localPath) : url ? pdfPreviewPagesCache.get(url) : undefined;
      const previewModal = {
        kind: "media-preview" as const,
        mediaKind,
        url,
        localPath,
        mimeType,
        name,
        textPreview,
        sizeBytes: Number.isFinite(sizeRaw) ? sizeRaw : null,
        loading: isPdf ? !cachedPdf && Boolean(localPath || url) : Boolean(localPath),
        loadedText: null as string | null,
        loadedBlobUrl: localPath ? mediaObjectUrlCache.get(localPath) ?? null : null,
        pdfPages: cachedPdf?.pages ?? null,
        pdfPageCount: cachedPdf?.pageCount ?? null,
        error: null as string | null,
      };
      await setModal(previewModal);
      if (localPath) {
        try {
          const payload = await fetchCachedMediaPayload(localPath);
          const payloadIsPdf = isPdf || (payload.mimeType || "").toLowerCase().includes("pdf");
          if (payloadIsPdf) {
            const rendered = await renderPdfPagesFromBase64(localPath, payload.dataBase64);
            if ((modal as unknown) === previewModal) {
              previewModal.loading = false;
              previewModal.loadedText = payload.textContent ?? previewModal.textPreview ?? null;
              previewModal.pdfPages = rendered.pages;
              previewModal.pdfPageCount = rendered.pageCount;
              if (!previewModal.mimeType) previewModal.mimeType = payload.mimeType;
              render();
            }
          } else {
            const blobUrl = await getOrCreateMediaBlobUrl(localPath);
            if ((modal as unknown) === previewModal) {
              previewModal.loading = false;
              previewModal.loadedText = payload.textContent ?? previewModal.textPreview ?? null;
              previewModal.loadedBlobUrl = blobUrl;
              if (!previewModal.mimeType) previewModal.mimeType = payload.mimeType;
              render();
            }
          }
        } catch (err) {
          if ((modal as unknown) === previewModal) {
            previewModal.loading = false;
            previewModal.error = String(err);
            render();
          }
        }
      } else if (isPdf && url) {
        try {
          const rendered = await renderPdfPagesFromUrl(url);
          if ((modal as unknown) === previewModal) {
            previewModal.loading = false;
            previewModal.pdfPages = rendered.pages;
            previewModal.pdfPageCount = rendered.pageCount;
            render();
          }
        } catch (err) {
          if ((modal as unknown) === previewModal) {
            previewModal.loading = false;
            previewModal.error = String(err);
            render();
          }
        }
      }
    }, messageBindings.forTarget(btn));
  });

  document.querySelectorAll<HTMLElement>("[data-media-save-cache]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const cacheFile = btn.dataset.mediaSaveCache;
      const suggestedName = btn.dataset.mediaSaveName || null;
      if (!cacheFile) return;
      try {
        const savedPath = await invoke<string>("save_cached_media_to_downloads", {
          cacheFile,
          suggestedName,
        });
        showInlineNotice(t("已保存：{0}", savedPath));
      } catch (err) {
        showInlineNotice(String(err));
      }
    }, messageBindings.forTarget(btn));
  });

  document.querySelector("#media-preview-copy-btn")?.addEventListener("click", async () => {
    if (modal.kind !== "media-preview") return;
    const text = modal.loadedText ?? modal.textPreview ?? "";
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      showInlineNotice(t("已复制全文"));
    } catch {
    }
  }, options);

  const appendComposerFiles = async (
    files: FileList | File[] | null,
    store: Record<string, DirectDraftAttachment[]>,
    key: string,
    onError: (msg: string) => void
  ) => {
    if (!files || files.length === 0) return;
    const maxSize = 50 * 1024 * 1024;
    const current = [...(store[key] ?? [])];
    for (const file of Array.from(files)) {
      if (current.length >= 6) {
        onError(t("单次最多附加 6 个文件"));
        break;
      }
      if (store === directAttachedFiles && key === "api:" + getLocalBrainChannelId(state) && isVideo(file.name, file.type)) {
        try {
          const { sampleVideo } = await import("./modules/operations/video");
          current.push(...await sampleVideo(file, 6 - current.length));
        } catch (err) { onError(String(err)); }
        continue;
      }
      if (file.size > maxSize) {
        onError(
          isMobilePlatform(state.platform)
            ? t("文件「{0}」超过 {1} 限制", file.name, "50MB")
            : t("文件「{0}」超过 50MB，请点击「+」选择以本地路径附加", file.name)
        );
        continue;
      }
      const rawMime = (file.type || "").trim();
      const inferredImgMime = inferImageMimeFromName(file.name);
      const mime = rawMime || inferredImgMime || "application/octet-stream";
      const lowerMime = mime.toLowerCase();
      const isImg = lowerMime.startsWith("image/") || Boolean(inferredImgMime);
      const isMedia =
        isImg || lowerMime.startsWith("video/") || lowerMime.startsWith("audio/");
      try {
        if (!isMedia && file.size <= 60 * 1024) {
          const text = await file.text();
          if (!text.includes("\u0000")) {
            current.push({
              name: file.name,
              mimeType: mime,
              size: file.size,
              isBinary: false,
              textContent: text,
            });
            continue;
          }
        }
        const { dataUrl, base64 } = await readFileAsBase64(file);
        const fallbackExt = isImg ? "png" : "bin";
        current.push({
          name: file.name || `${isImg ? "image" : "file"}-${Date.now()}.${fallbackExt}`,
          mimeType: isImg && !lowerMime.startsWith("image/") ? inferredImgMime || "image/png" : mime,
          size: file.size,
          isBinary: true,
          dataBase64: base64,
          previewDataUrl: isImg && file.size <= 12 * 1024 * 1024 ? dataUrl : undefined,
        });
      } catch {
        onError(t("读取文件「{0}」失败", file.name));
      }
    }
    store[key] = current;
    rerenderPreservingScroll();
  };

  const pickDesktopComposerFiles = async (
    store: Record<string, DirectDraftAttachment[]>,
    key: string,
    fallbackInputSel: string,
    onError: (msg: string) => void
  ) => {
    if (isMobilePlatform(state.platform)) {
      document.querySelector<HTMLInputElement>(fallbackInputSel)?.click();
      return;
    }
    const current = [...(store[key] ?? [])];
    const remaining = 6 - current.length;
    if (remaining <= 0) {
      onError(t("单次最多附加 6 个文件"));
      rerenderPreservingScroll();
      return;
    }
    try {
      const picked = await invoke<PickedLocalAttachment[]>("pick_local_attachment_files", {
        maxCount: remaining,
      });
      if (!picked || picked.length === 0) return;
      for (const item of picked) {
        if (current.length >= 6) { onError("最多 6 个附件，部分文件未添加"); break; }
        if (store === directAttachedFiles && key === "api:" + getLocalBrainChannelId(state) && isVideo(item.name, item.mimeType)) {
          if (!item.dataBase64) throw Error("大视频请使用输入框旁的「视频分析」选择");
          const bytes = Uint8Array.from(atob(item.dataBase64), c => c.charCodeAt(0));
          const { sampleVideo } = await import("./modules/operations/video");
          current.push(...await sampleVideo(new File([bytes], item.name, {type:item.mimeType}), 6-current.length));
          continue;
        }
        current.push({
          name: item.name,
          mimeType: item.mimeType,
          size: item.size,
          isBinary: item.isBinary,
          textContent: item.textContent,
          dataBase64: item.dataBase64,
          previewDataUrl: item.previewDataUrl,
          localPath: item.localPath,
        });
      }
      store[key] = current;
      rerenderPreservingScroll();
    } catch (err) {
      onError(String(err));
      rerenderPreservingScroll();
    }
  };

  const bindSlashTemplateMenu = (
    inputEl: HTMLTextAreaElement | null,
    menuEl: HTMLElement | null,
    onDraftChange: (nextVal: string) => void
  ): { isOpen: () => boolean; handleKeyDown: (ev: KeyboardEvent) => boolean } => {
    const templates = orderedSkills(state);
    let activeStart = -1;
    let activeIdx = 0;
    let filtered: Skill[] = [];
    let search: HTMLInputElement | null = null;

    const hide = () => {
      activeStart = -1;
      activeIdx = 0;
      filtered = [];
      search = null;
      if (menuEl) {
        menuEl.hidden = true;
        menuEl.innerHTML = "";
      }
    };

    const applyCandidate = (idx: number) => {
      const picked = filtered[idx];
      if (!picked || !inputEl || activeStart < 0) return;
      const cursor = inputEl.selectionStart ?? inputEl.value.length;
      const val = inputEl.value;
      const prompt = instruction(picked, state.settings.mcpServers ?? []);
      const nextVal = val.slice(0, activeStart) + prompt + val.slice(cursor);
      remember(picked.id);
      inputEl.value = nextVal;
      onDraftChange(nextVal);
      const nextCursor = activeStart + prompt.length;
      inputEl.focus();
      inputEl.setSelectionRange(nextCursor, nextCursor);
      hide();
    };

    const renderMenu = () => {
      if (!menuEl || (!search && filtered.length === 0)) {
        hide();
        return;
      }
      if (activeIdx >= filtered.length) activeIdx = 0;
      if (activeIdx < 0) activeIdx = filtered.length - 1;
      const results = menuEl.querySelector(".sk-results") ?? menuEl;
      const quick = filtered.filter(t => t.id.startsWith("tpl:")).length;
      results.innerHTML =
        `<div class="group-mention-group-title">${quick ? tHtml("快捷模板") : tHtml("技能")} (${quick || filtered.length}) · ↑↓ ${tHtml("选择")} · Enter ${tHtml("插入")} <button type="button" data-skill-center>${tHtml("管理技能")}</button></div>` +
        filtered
          .map(
            (t, i) => `
          ${quick && i === quick ? `<div class="group-mention-group-title">${tHtml("技能")} (${filtered.length - quick})</div>` : ""}
          <button class="group-mention-item ${i === activeIdx ? "active" : ""}" data-slash-idx="${i}" type="button">
            ${skillIcon(t.id)}<span class="group-mention-item-label">${escapeHtml(t.title)}</span>
            <span class="group-mention-item-sub">${escapeHtml((t.description||t.content).slice(0, 72))}</span>
            <small>/${escapeHtml(t.shortcut)}</small>
          </button>
        `
          )
          .join("");
      menuEl.hidden = false;
      menuEl.querySelector("[data-skill-center]")?.addEventListener("mousedown", ev => {
        ev.preventDefault();
        hide();
        if (isMobilePlatform(state.platform)) void openPromptTemplatesModal();
        else selectWorkspaceTab("skills");
      });
      menuEl.querySelectorAll<HTMLButtonElement>("[data-slash-idx]").forEach((btn) => {
        btn.addEventListener("mousedown", (ev) => {
          ev.preventDefault();
          const idx = Number(btn.dataset.slashIdx ?? "-1");
          if (idx >= 0) applyCandidate(idx);
        }, options);
      });
      menuEl
        .querySelector<HTMLElement>(".group-mention-item.active")
        ?.scrollIntoView({ block: "nearest" });
    };

    const matches = (queryLower: string) => {
      return templates.filter(
        (t) =>
          !queryLower ||
          t.shortcut.toLowerCase().includes(queryLower) ||
          t.title.toLowerCase().includes(queryLower) ||
          t.description.toLowerCase().includes(queryLower) ||
          t.content.toLowerCase().includes(queryLower)
      ).sort((a,b) => Number(b.id.startsWith("tpl:")) - Number(a.id.startsWith("tpl:")));
    };

    const sync = () => {
      if (!inputEl || !menuEl || templates.length === 0) {
        hide();
        return;
      }
      const cursor = inputEl.selectionStart ?? inputEl.value.length;
      const before = inputEl.value.slice(0, cursor);
      const m = /(?:^|\s)\/([^\s]*)$/.exec(before);
      if (!m) {
        hide();
        return;
      }
      const queryLower = m[1].toLowerCase();
      const slashStart = m.index + (m[0].startsWith("/") ? 0 : 1);
      const matched = matches(queryLower);
      if (matched.length === 0) {
        hide();
        return;
      }
      activeStart = slashStart;
      filtered = matched;
      activeIdx = 0;
      renderMenu();
    };

    const stage = inputEl?.closest(".group-chat-stage, .cue-direct-modal");
    stage?.querySelectorAll<HTMLButtonElement>("[data-pick-skill]").forEach(btn => {
      btn.addEventListener("click", () => {
        if (!inputEl || inputEl.disabled) return;
        activeStart = inputEl.selectionStart;
        filtered = templates.filter(s=>s.id===btn.dataset.pickSkill);
        applyCandidate(0);
      }, options);
    });
    stage?.querySelectorAll<HTMLButtonElement>("[data-work-mode]").forEach(btn => {
      btn.addEventListener("click", () => {
        stage.querySelectorAll<HTMLElement>("[data-work]").forEach(el=>el.hidden=el.dataset.work!==btn.dataset.workMode);
        stage.querySelectorAll("[data-work-mode]").forEach(el=>el.setAttribute("aria-pressed",String(el===btn)));
      }, options);
    });
    stage?.querySelector("[data-more-skills]")?.addEventListener("click", () => {
      if (!inputEl || inputEl.disabled || !menuEl) return;
      hide();
      activeStart = inputEl.selectionStart;
      menuEl.innerHTML = '<div class="sk-results"></div><input type="search" class="sk-query" placeholder="搜索技能或指令…" aria-label="搜索技能">';
      search = menuEl.querySelector<HTMLInputElement>(".sk-query")!;
      const refresh = () => {
        filtered = matches(search?.value.trim().toLowerCase() ?? "");
        activeIdx = 0;
        renderMenu();
      };
      search.addEventListener("input", refresh);
      search.addEventListener("keydown", ev => {
        if (ev.key === "Escape") {
          ev.preventDefault();
          ev.stopPropagation();
          hide();
          inputEl.focus();
        } else if (!isImeComposingKeyEvent(ev)) controller.handleKeyDown(ev);
      });
      search.addEventListener("blur", () => {
        if (search && !menuEl.contains(document.activeElement)) hide();
      });
      refresh();
      search.focus();
    }, options);
    inputEl?.addEventListener("input", sync, options);
    inputEl?.addEventListener("click", sync, options);
    inputEl?.addEventListener("blur", () => {
      window.setTimeout(() => { if (!search && document.activeElement !== inputEl) hide(); }, 120);
    }, options);

    const controller = {
      isOpen: () => Boolean(menuEl && !menuEl.hidden && filtered.length > 0),
      handleKeyDown: (ev: KeyboardEvent) => {
        if (!menuEl || menuEl.hidden || filtered.length === 0) return false;
        if (ev.key === "ArrowDown") {
          ev.preventDefault();
          activeIdx = (activeIdx + 1) % filtered.length;
          renderMenu();
          return true;
        }
        if (ev.key === "ArrowUp") {
          ev.preventDefault();
          activeIdx = (activeIdx - 1 + filtered.length) % filtered.length;
          renderMenu();
          return true;
        }
        if ((ev.key === "Enter" && !isImeComposingKeyEvent(ev)) || ev.key === "Tab") {
          ev.preventDefault();
          applyCandidate(activeIdx);
          return true;
        }
        if (ev.key === "Escape") {
          ev.preventDefault();
          ev.stopPropagation();
          hide();
          return true;
        }
        return false;
      },
    };
    return controller;
  };

  document.querySelector("#theme-toggle-btn")?.addEventListener("click", () => {
    cycleThemeMode();
  }, options);

  const openSettingsModal = async (initialTab: SettingsTab = "general") => {
    if (modal.kind !== "none" && !currentSettingsDraft(modal)) return;
    const openingModal = currentSettingsDraft(modal) ?? createSettingsDraft(initialTab);
    openingModal.tab = initialTab;
    openingModal.searchQuery = "";
    await setModal(openingModal);
    if (initialTab === "update") void checkUpdateIfStale();
    if (!isMobilePlatform(state.platform)) {
      invoke<BrowserBridgeStatus>("get_browser_bridge_status")
        .then((st) => {
          if (modal === openingModal && modal.kind === "settings") {
            modal.bridgeStatus = st;
            render();
          }
        })
        .catch(() => {});
      invoke<ImChannelRuntimeStatus[]>("get_im_channel_statuses")
        .then((list) => {
          if (modal === openingModal && modal.kind === "settings") {
            modal.imStatuses = list;
            render();
          }
        })
        .catch(() => {});
      startImStatusPolling(openingModal);
    }
  };

  document.querySelector("#settings-btn")?.addEventListener("click", () => {
    void openSettingsModal();
  }, options);
  document.querySelectorAll<HTMLElement>("[data-open-im-settings]").forEach((btn) => {
    btn.addEventListener("click", () => {
      void openSettingsModal("integrations");
    }, options);
  });

  document.querySelector("#sync-btn")?.addEventListener("click", () => {
    void openSyncModal();
  }, options);

  if (hasModal) {
  const settingsSearch = document.querySelector<HTMLInputElement>("#settings-search");
  const settingsShell = settingsSearch?.closest<HTMLElement>(".settings-shell");
  if (settingsSearch && settingsShell) {
    const tabs = Array.from(settingsShell.querySelectorAll<HTMLButtonElement>("[data-settings-tab], #settings-agent-btn"));
    const empty = settingsShell.querySelector<HTMLElement>(".settings-empty");
    const filterSettings = () => {
      const draft = currentSettingsDraft(modal);
      if (draft) draft.searchQuery = settingsSearch.value;
      const query = settingsSearch.value.trim().toLowerCase();
      for (const tab of tabs) tab.hidden = !(tab.textContent ?? "").toLowerCase().includes(query);
      if (empty) empty.hidden = tabs.some(tab => !tab.hidden);
    };
    settingsSearch.addEventListener("input", filterSettings, options);
    if (settingsSearch.value) filterSettings();
    settingsSearch.addEventListener("keydown", (event) => {
      if (!event.isComposing && event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        tabs.find(tab => !tab.hidden)?.click();
      }
    }, options);
  }
  document.querySelectorAll<HTMLButtonElement>("[data-settings-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (isModalCloseBlocked(modal)) return;
      const nextTab = btn.dataset.settingsTab as SettingsTab | undefined;
      const draft = currentSettingsDraft(modal);
      if (!draft || !nextTab) return;
      draft.searchQuery = "";
      if (settingsSearch) {
        settingsSearch.value = "";
        settingsSearch.dispatchEvent(new Event("input"));
      }
      if (nextTab === "pools") {
        if (modal.kind !== "proxy-pool") void openProxyPoolModal();
        return;
      }
      if (nextTab === "sync") {
        if (modal.kind !== "sync") void openSyncModal();
        return;
      }
      if (modal.kind !== "settings") {
        void openSettingsModal(nextTab);
        return;
      }
      modal.tab = nextTab;
      if (nextTab === "update") void checkUpdateIfStale();
      modalInnerScrollTops[".settings-tab-body"] = 0;
      render();
      const bodyEl = document.querySelector<HTMLElement>(".settings-tab-body");
      if (bodyEl) bodyEl.scrollTop = 0;
    }, options);
  });

  const languageControls = '#modal-language-select, input[name="settings-language"]';
  document.querySelectorAll<HTMLInputElement | HTMLSelectElement>(languageControls).forEach(control => control.addEventListener("change", () => {
    const value = control.value;
    if (value !== "zh-CN" && value !== "en") return;
    setLanguage(value);
    void syncNativeLanguage();
    const finish = () => {
      rerenderPreservingScroll();
      document.querySelector<HTMLElement>('#modal-language-select, input[name="settings-language"]:checked')?.focus({ preventScroll: true });
    };
    if (value === "en") void ensureLanguageResources("en").then(finish);
    else finish();
  }, options));

  document.querySelector("#modal-pick-download-directory")?.addEventListener("click", async () => {
    const currentModal = modal;
    if (currentModal.kind !== "settings" || currentModal.saving || currentModal.pickingDownloadDirectory) return;
    currentModal.pickingDownloadDirectory = true;
    currentModal.error = undefined;
    rerenderPreservingScroll();
    try {
      const directory = await invoke<string | null>("pick_download_directory", {
        currentDirectory: currentModal.downloadDirectory || null,
      });
      if (directory) currentModal.downloadDirectory = directory;
    } catch (err) {
      currentModal.error = String(err);
    } finally {
      currentModal.pickingDownloadDirectory = false;
      if (modal === currentModal) rerenderPreservingScroll();
    }
  }, options);
  document.querySelector("#modal-reset-download-directory")?.addEventListener("click", () => {
    if (modal.kind !== "settings" || modal.saving || modal.pickingDownloadDirectory) return;
    modal.downloadDirectory = "";
    modal.error = undefined;
    rerenderPreservingScroll();
  }, options);

  const syncZoomControlsDom = (zoomVal: number) => {
    const slider = document.querySelector<HTMLInputElement>("#modal-ui-zoom-slider");
    if (slider) slider.value = String(zoomVal);
    const pctEl = document.querySelector("#modal-ui-zoom-pct");
    if (pctEl) pctEl.textContent = `${zoomVal}%`;
    document.querySelectorAll<HTMLButtonElement>("[data-ui-zoom-preset]").forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.uiZoomPreset) === zoomVal);
    });
  };
  document.querySelector<HTMLInputElement>("#modal-ui-zoom-slider")?.addEventListener("input", (ev) => {
    if (modal.kind !== "settings") return;
    const val = clampUiZoomPercent(Number((ev.currentTarget as HTMLInputElement).value));
    modal.uiZoomPercent = val;
    syncZoomControlsDom(val);
    void applyFrontendUiZoom(val, false);
  }, options);
  document.querySelectorAll<HTMLButtonElement>("[data-ui-zoom-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "settings" || modal.saving) return;
      const val = clampUiZoomPercent(Number(btn.dataset.uiZoomPreset));
      modal.uiZoomPercent = val;
      syncZoomControlsDom(val);
      void applyFrontendUiZoom(val, false);
    }, options);
  });
  document.querySelector("#modal-ui-zoom-reset-btn")?.addEventListener("click", () => {
    if (modal.kind !== "settings" || modal.saving) return;
    modal.uiZoomPercent = 100;
    syncZoomControlsDom(100);
    void applyFrontendUiZoom(100, false);
  }, options);

  document.querySelector("#sync-account-picker-toggle")?.addEventListener("click", () => {
    if (modal.kind !== "sync") return;
    modal.accountPickerExpanded = !modal.accountPickerExpanded;
    render();
  }, options);

  document.querySelector("#sync-account-select-all")?.addEventListener("click", () => {
    if (modal.kind !== "sync") return;
    modal.selectedAccountKeys = state.accounts.map((a) => `${a.providerId}:${a.uuid}`);
    modal.error = undefined;
    render();
  }, options);

  document.querySelector("#sync-account-select-none")?.addEventListener("click", () => {
    if (modal.kind !== "sync") return;
    modal.selectedAccountKeys = [];
    modal.error = undefined;
    render();
  }, options);

  document.querySelectorAll<HTMLInputElement>(".sync-account-pick-cb").forEach((cb) => {
    cb.addEventListener("change", (ev) => {
      if (modal.kind !== "sync") return;
      const el = ev.currentTarget as HTMLInputElement;
      const key = (el.dataset.accountKey || "").trim();
      if (!key) return;
      const lower = key.toLowerCase();
      const next = modal.selectedAccountKeys.filter((k) => k.toLowerCase() !== lower);
      if (el.checked) {
        next.push(key);
      }
      modal.selectedAccountKeys = next;
      modal.error = undefined;
      const countEl = document.querySelector("#sync-account-picker-count");
      if (countEl) {
        const set = new Set(next.map((k) => k.toLowerCase()));
        const total = state.accounts.length;
        const selected = state.accounts.filter((a) =>
          set.has(`${a.providerId}:${a.uuid}`.toLowerCase())
        ).length;
        countEl.textContent =
          selected === total ? t("同步 / 导出账号：全部 {0} 个", total) : t("同步 / 导出账号：已选 {0} / {1} 个", selected, total);
      }
    }, options);
  });

  document.querySelector<HTMLInputElement>("#sync-include-proxy-toggle")?.addEventListener("change", (ev) => {
    const cur = modal;
    if (cur.kind !== "sync") return;
    const checked = Boolean((ev.currentTarget as HTMLInputElement).checked);
    cur.includeProxy = checked;
    cur.webdavAutoIncludeProxy = checked;
    try {
      localStorage.setItem(SYNC_INCLUDE_PROXY_KEY, checked ? "1" : "0");
    } catch {
    }
    const autoProxyEl = document.querySelector<HTMLInputElement>("#sync-webdav-auto-proxy");
    if (autoProxyEl) autoProxyEl.checked = checked;
    cur.error = undefined;
    cur.copyHint = undefined;
    if (state.settings.webdav?.provider === "self_hosted" && state.settings.webdav?.authToken) {
      void invoke<ManagerSnapshot>("update_cloud_sync_config", {
        config: buildCloudRequestConfig(cur),
        syncPassphrase: cur.webdavSyncPassDraft,
        autoSyncEnabled: cur.selfHostedRealtimeEnabled,
        autoPullOnStartup: true,
        autoPushOnAuth: true,
        autoPullOnResume: true,
        autoPushIntervalMins: cur.webdavAutoIntervalMins,
        autoIncludeProxy: checked,
      })
        .then((nextSnap) => {
          snapshot = nextSnap;
          syncViewModeFromSnapshot(snapshot);
        })
        .catch(() => {});
    }
  }, options);

  document.querySelector<HTMLInputElement>("#sync-relay-toggle")?.addEventListener("change", (ev) => {
    if (modal.kind !== "sync") return;
    modal.relayEnabled = Boolean((ev.currentTarget as HTMLInputElement).checked);
    modal.error = undefined;
    modal.copyHint = undefined;
    render();
  }, options);

  document.querySelector<HTMLInputElement>("#sync-relay-url")?.addEventListener("input", (ev) => {
    if (modal.kind !== "sync") return;
    const val = (ev.currentTarget as HTMLInputElement).value;
    modal.relayUrlDraft = val;
    try {
      const trimmed = val.trim();
      if (trimmed) {
        localStorage.setItem("maam_sync_relay_url", trimmed);
      } else {
        localStorage.removeItem("maam_sync_relay_url");
      }
    } catch {
    }
    modal.error = undefined;
  }, options);

  document.querySelector("#sync-tab-lan")?.addEventListener("click", () => {
    if (modal.kind !== "sync") return;
    modal.tab = "lan";
    modal.error = undefined;
    modal.copyHint = undefined;
    modal.webdavHint = undefined;
    render();
  }, options);

  document.querySelector("#sync-tab-webdav")?.addEventListener("click", () => {
    if (modal.kind !== "sync") return;
    modal.tab = "webdav";
    modal.error = undefined;
    modal.copyHint = undefined;
    modal.webdavHint = undefined;
    render();
  }, options);

  document.querySelector("#sync-tab-file")?.addEventListener("click", () => {
    if (modal.kind !== "sync") return;
    modal.tab = "file";
    modal.error = undefined;
    modal.copyHint = undefined;
    modal.webdavHint = undefined;
    render();
  }, options);

  const buildCloudRequestConfig = (cur: Extract<typeof modal, { kind: "sync" }>) => {
    return {
      provider: cur.cloudProvider,
      url: cur.webdavUrlDraft.trim(),
      username: cur.webdavUserDraft.trim(),
      password: cur.webdavPassDraft,
      filename: cur.webdavFilenameDraft.trim() || null,
      authHeaderName: cur.cloudAuthHeaderDraft.trim(),
      authToken: cur.cloudAuthTokenDraft.trim(),
      gistId: cur.cloudGistIdDraft.trim(),
      slotId: cur.cloudSlotIdDraft.trim() || "default",
      syncRealtimeEnabled: cur.selfHostedRealtimeEnabled,
    };
  };

  const syncCloudModalDrafts = (
    cur: Extract<typeof modal, { kind: "sync" }>,
    snap: ManagerSnapshot
  ) => {
    const w = snap.settings.webdav;
    if (!w) return;
    cur.cloudProvider = normalizeCloudProviderUi(w.provider);
    cur.cloudDraftsByProvider = {};
    cur.webdavUrlDraft = w.url ?? "";
    cur.webdavUserDraft = w.username ?? "";
    cur.webdavPassDraft = w.password ?? "";
    cur.webdavFilenameDraft = w.filename || "maam-sync.maam";
    cur.cloudAuthHeaderDraft = w.authHeaderName ?? "";
    cur.cloudAuthTokenDraft = w.authToken ?? "";
    cur.cloudGistIdDraft = w.gistId ?? "";
    cur.cloudSlotIdDraft = w.slotId || "default";
    cur.webdavSyncPassDraft = w.syncPassphrase ?? "";
    cur.webdavAutoEnabled = Boolean(w.autoSyncEnabled);
    cur.webdavAutoPullStartup = w.autoPullOnStartup ?? true;
    cur.cloudAutoPushOnAuth = w.autoPushOnAuth ?? true;
    cur.cloudAutoPullOnResume = w.autoPullOnResume ?? true;
    cur.webdavAutoIntervalMins = w.autoPushIntervalMins ?? 15;
    const savedProxy = loadSavedIncludeProxy(Boolean(w.autoIncludeProxy));
    cur.webdavAutoIncludeProxy = savedProxy;
    cur.includeProxy = savedProxy;
    cur.selfHostedRealtimeEnabled = w.syncRealtimeEnabled ?? true;
  };

  document.querySelectorAll<HTMLButtonElement>("[data-cloud-provider]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "sync") return;
      const next = (btn.dataset.cloudProvider || "webdav") as CloudSyncProvider;
      if (next === modal.cloudProvider) return;
      modal.cloudDraftsByProvider ??= {};
      modal.cloudDraftsByProvider[modal.cloudProvider] = {
        url: modal.webdavUrlDraft,
        username: modal.webdavUserDraft,
        password: modal.webdavPassDraft,
        filename: modal.webdavFilenameDraft,
        authHeaderName: modal.cloudAuthHeaderDraft,
        authToken: modal.cloudAuthTokenDraft,
        gistId: modal.cloudGistIdDraft,
        slotId: modal.cloudSlotIdDraft,
      };
      const savedProvider = state.settings.webdav?.provider ?? "webdav";
      const restored =
        modal.cloudDraftsByProvider[next] ??
        (next === savedProvider && state.settings.webdav
          ? {
              url: state.settings.webdav.url ?? "",
              username: state.settings.webdav.username ?? "",
              password: state.settings.webdav.password ?? "",
              filename: state.settings.webdav.filename || "maam-sync.maam",
              authHeaderName: state.settings.webdav.authHeaderName ?? "",
              authToken: state.settings.webdav.authToken ?? "",
              gistId: state.settings.webdav.gistId ?? "",
              slotId: state.settings.webdav.slotId || "default",
            }
          : {
              url: "",
              username: "",
              password: "",
              filename: "maam-sync.maam",
              authHeaderName: "",
              authToken: "",
              gistId: "",
              slotId: "default",
            });
      modal.cloudProvider = next;
      modal.webdavUrlDraft = restored.url;
      modal.webdavUserDraft = restored.username;
      modal.webdavPassDraft = restored.password;
      modal.webdavFilenameDraft = restored.filename;
      modal.cloudAuthHeaderDraft = restored.authHeaderName;
      modal.cloudAuthTokenDraft = restored.authToken;
      modal.cloudGistIdDraft = restored.gistId;
      modal.cloudSlotIdDraft = restored.slotId;
      modal.cloudConfigQr = null;
      modal.webdavHint = undefined;
      modal.error = undefined;
      render();
    }, options);
  });

  document.querySelector<HTMLInputElement>("#sync-webdav-url")?.addEventListener("input", (ev) => {
    if (modal.kind !== "sync") return;
    modal.webdavUrlDraft = (ev.currentTarget as HTMLInputElement).value;
    modal.error = undefined;
    modal.webdavHint = undefined;
  }, options);

  document.querySelector<HTMLInputElement>("#sync-webdav-user")?.addEventListener("input", (ev) => {
    if (modal.kind !== "sync") return;
    modal.webdavUserDraft = (ev.currentTarget as HTMLInputElement).value;
    modal.error = undefined;
  }, options);

  document.querySelector<HTMLInputElement>("#sync-webdav-pass")?.addEventListener("input", (ev) => {
    if (modal.kind !== "sync") return;
    modal.webdavPassDraft = (ev.currentTarget as HTMLInputElement).value;
    modal.error = undefined;
  }, options);

  document.querySelector<HTMLInputElement>("#sync-webdav-filename")?.addEventListener("input", (ev) => {
    if (modal.kind !== "sync") return;
    modal.webdavFilenameDraft = (ev.currentTarget as HTMLInputElement).value;
    modal.error = undefined;
  }, options);

  document.querySelector<HTMLInputElement>("#sync-cloud-header")?.addEventListener("input", (ev) => {
    if (modal.kind !== "sync") return;
    modal.cloudAuthHeaderDraft = (ev.currentTarget as HTMLInputElement).value;
    modal.error = undefined;
  }, options);

  document.querySelector<HTMLInputElement>("#sync-cloud-token")?.addEventListener("input", (ev) => {
    if (modal.kind !== "sync") return;
    modal.cloudAuthTokenDraft = (ev.currentTarget as HTMLInputElement).value;
    modal.error = undefined;
  }, options);

  document.querySelector<HTMLInputElement>("#sync-cloud-gist-id")?.addEventListener("input", (ev) => {
    if (modal.kind !== "sync") return;
    modal.cloudGistIdDraft = (ev.currentTarget as HTMLInputElement).value;
    modal.error = undefined;
  }, options);

  document.querySelector<HTMLInputElement>("#sync-cloud-slot")?.addEventListener("input", (ev) => {
    if (modal.kind !== "sync") return;
    modal.cloudSlotIdDraft = (ev.currentTarget as HTMLInputElement).value;
    modal.error = undefined;
  }, options);

  document.querySelector<HTMLInputElement>("#sync-webdav-sync-pass")?.addEventListener("input", (ev) => {
    if (modal.kind !== "sync") return;
    modal.webdavSyncPassDraft = (ev.currentTarget as HTMLInputElement).value;
    const mirror = document.querySelector<HTMLInputElement>("#sync-sh-e2ee-pass");
    if (mirror && mirror.value !== modal.webdavSyncPassDraft) {
      mirror.value = modal.webdavSyncPassDraft;
    }
    modal.error = undefined;
  }, options);

  document.querySelectorAll<HTMLButtonElement>("[data-sh-auth-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "sync") return;
      const mode = btn.dataset.shAuthMode === "register" ? "register" : "login";
      if (modal.selfHostedAuthMode === mode) return;
      modal.selfHostedAuthMode = mode;
      modal.error = undefined;
      render();
    }, options);
  });

  document.querySelector<HTMLInputElement>("#sync-sh-pass")?.addEventListener("input", (ev) => {
    if (modal.kind !== "sync") return;
    modal.selfHostedPassDraft = (ev.currentTarget as HTMLInputElement).value;
    modal.error = undefined;
  }, options);

  document.querySelector<HTMLInputElement>("#sync-sh-invite")?.addEventListener("input", (ev) => {
    if (modal.kind !== "sync") return;
    modal.selfHostedInviteDraft = (ev.currentTarget as HTMLInputElement).value;
    modal.error = undefined;
  }, options);

  document.querySelector<HTMLInputElement>("#sync-sh-e2ee-pass")?.addEventListener("input", (ev) => {
    if (modal.kind !== "sync") return;
    modal.webdavSyncPassDraft = (ev.currentTarget as HTMLInputElement).value;
    const mirror = document.querySelector<HTMLInputElement>("#sync-webdav-sync-pass");
    if (mirror && mirror.value !== modal.webdavSyncPassDraft) {
      mirror.value = modal.webdavSyncPassDraft;
    }
    modal.error = undefined;
  }, options);

  document.querySelector<HTMLInputElement>("#sync-sh-realtime")?.addEventListener("change", (ev) => {
    if (modal.kind !== "sync") return;
    modal.selfHostedRealtimeEnabled = (ev.currentTarget as HTMLInputElement).checked;
  }, options);

  document.querySelector("#sync-sh-submit-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "sync" || cur.selfHostedAuthBusy) return;
    cur.selfHostedAuthBusy = true;
    cur.error = undefined;
    cur.webdavHint = undefined;
    render();
    try {
      snapshot = await invoke<ManagerSnapshot>("self_hosted_sync_auth", {
        url: cur.webdavUrlDraft.trim(),
        username: cur.webdavUserDraft.trim(),
        password: cur.selfHostedPassDraft,
        inviteCode:
          cur.selfHostedAuthMode === "register" && cur.selfHostedInviteDraft.trim()
            ? cur.selfHostedInviteDraft.trim()
            : null,
        syncPassphrase: cur.webdavSyncPassDraft,
        isRegister: cur.selfHostedAuthMode === "register",
        syncRealtimeEnabled: cur.selfHostedRealtimeEnabled,
      });
      syncViewModeFromSnapshot(snapshot);
      if (modal === cur) {
        syncCloudModalDrafts(cur, snapshot);
        cur.selfHostedPassDraft = "";
        cur.selfHostedInviteDraft = "";
        cur.webdavHint =
          cur.selfHostedAuthMode === "register"
            ? t("自建同步账号注册并连接成功")
            : t("自建同步账号登录成功");
      }
    } catch (err) {
      if (modal === cur) cur.error = String(err);
    } finally {
      if (modal === cur) {
        cur.selfHostedAuthBusy = false;
        render();
      }
    }
  }, options);

  document.querySelector("#sync-sh-pull-events-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "sync" || cur.selfHostedPullEventsBusy) return;
    cur.selfHostedPullEventsBusy = true;
    cur.error = undefined;
    cur.webdavHint = undefined;
    render();
    try {
      snapshot = await invoke<ManagerSnapshot>("self_hosted_sync_pull_events_now");
      syncViewModeFromSnapshot(snapshot);
      if (modal === cur) {
        cur.webdavHint = snapshot.settings.webdav?.lastSyncStatus || t("实时消息同步完成");
      }
    } catch (err) {
      if (modal === cur) cur.error = String(err);
    } finally {
      if (modal === cur) {
        cur.selfHostedPullEventsBusy = false;
        render();
      }
    }
  }, options);

  document.querySelector("#sync-sh-devices-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "sync" || cur.selfHostedDevicesBusy) return;
    if (cur.selfHostedDevicesOpen && cur.selfHostedDevices) {
      cur.selfHostedDevicesOpen = false;
      render();
      return;
    }
    cur.selfHostedDevicesBusy = true;
    cur.error = undefined;
    render();
    try {
      const devices = await invoke<SelfHostedDeviceInfo[]>("self_hosted_sync_list_devices");
      if (modal === cur) {
        cur.selfHostedDevices = devices;
        cur.selfHostedDevicesOpen = true;
      }
    } catch (err) {
      if (modal === cur) cur.error = String(err);
    } finally {
      if (modal === cur) {
        cur.selfHostedDevicesBusy = false;
        render();
      }
    }
  }, options);

  document.querySelectorAll<HTMLButtonElement>("[data-revoke-device]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const cur = modal;
      const devId = btn.dataset.revokeDevice || "";
      if (cur.kind !== "sync" || !devId || cur.selfHostedRevokingId) return;
      cur.selfHostedRevokingId = devId;
      cur.error = undefined;
      render();
      try {
        const nextDevices = await invoke<SelfHostedDeviceInfo[]>(
          "self_hosted_sync_revoke_device",
          { deviceId: devId }
        );
        snapshot = await invoke<ManagerSnapshot>("get_manager_state");
        syncViewModeFromSnapshot(snapshot);
        if (modal === cur) {
          cur.selfHostedDevices = nextDevices;
          if (nextDevices.length === 0) {
            cur.selfHostedDevicesOpen = false;
            syncCloudModalDrafts(cur, snapshot);
          }
          cur.webdavHint = t("已踢出指定设备");
        }
      } catch (err) {
        if (modal === cur) cur.error = String(err);
      } finally {
        if (modal === cur) {
          cur.selfHostedRevokingId = null;
          render();
        }
      }
    }, options);
  });

  document.querySelector("#sync-sh-logout-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "sync" || cur.selfHostedLogoutBusy) return;
    cur.selfHostedLogoutBusy = true;
    cur.error = undefined;
    render();
    try {
      snapshot = await invoke<ManagerSnapshot>("self_hosted_sync_logout");
      syncViewModeFromSnapshot(snapshot);
      if (modal === cur) {
        syncCloudModalDrafts(cur, snapshot);
        cur.selfHostedDevices = null;
        cur.selfHostedDevicesOpen = false;
        cur.webdavHint = t("已退出自建同步账号");
      }
    } catch (err) {
      if (modal === cur) cur.error = String(err);
    } finally {
      if (modal === cur) {
        cur.selfHostedLogoutBusy = false;
        render();
      }
    }
  }, options);

  document.querySelector("#sync-webdav-test-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "sync" || cur.webdavTestBusy) return;
    cur.webdavTestBusy = true;
    cur.error = undefined;
    cur.webdavHint = undefined;
    render();
    try {
      const res = await invoke<CloudSyncTestResult>("test_cloud_sync", {
        config: buildCloudRequestConfig(cur),
      });
      if (modal === cur) {
        if (res.resolvedGistId && !cur.cloudGistIdDraft.trim()) {
          cur.cloudGistIdDraft = res.resolvedGistId;
        }
        cur.webdavHint = res.message;
      }
    } catch (err) {
      if (modal === cur) cur.error = String(err);
    } finally {
      if (modal === cur) {
        cur.webdavTestBusy = false;
        render();
      }
    }
  }, options);

  document.querySelector("#sync-webdav-push-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "sync" || cur.webdavPushBusy || cur.webdavPullBusy) return;
    if ((snapshot?.accounts.length ?? 0) > 0 && cur.selectedAccountKeys.length === 0) {
      cur.error = t("请至少选择一个要同步的账号");
      render();
      return;
    }
    cur.webdavPushBusy = true;
    cur.error = undefined;
    cur.webdavHint = undefined;
    cur.importSummary = null;
    render();
    try {
      const res = await invoke<CloudSyncPushResult>("push_cloud_sync", {
        config: buildCloudRequestConfig(cur),
        passphrase: cur.webdavSyncPassDraft,
        includeProxy: cur.includeProxy,
        accountKeys: cur.selectedAccountKeys,
      });
      if (modal === cur) {
        const kb = Math.max(1, Math.round(res.sizeBytes / 1024));
        const gistNote =
          res.resolvedGistId && !cur.cloudGistIdDraft.trim()
            ? t("（已自动创建私有 Gist：{0}）", res.resolvedGistId)
            : "";
        if (res.resolvedGistId) {
          cur.cloudGistIdDraft = res.resolvedGistId;
        }
        cur.webdavHint =
          t("已加密上传 {0} 个账号（含 {1} 个登录态，约 {2} KB）", res.accountCount, res.cookieAccountCount, kb) +
          gistNote;
      }
    } catch (err) {
      if (modal === cur) cur.error = String(err);
    } finally {
      if (modal === cur) {
        cur.webdavPushBusy = false;
        render();
      }
    }
  }, options);

  document.querySelector("#sync-webdav-pull-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "sync" || cur.webdavPullBusy || cur.webdavPushBusy) return;
    cur.webdavPullBusy = true;
    cur.error = undefined;
    cur.webdavHint = undefined;
    cur.importSummary = null;
    render();
    try {
      const res = await invoke<ImportSyncBundleResponse>("pull_cloud_sync", {
        config: buildCloudRequestConfig(cur),
        passphrase: cur.webdavSyncPassDraft,
        includeProxy: cur.includeProxy,
      });
      snapshot = res.snapshot;
      syncViewModeFromSnapshot(snapshot);
      if (modal === cur) {
        cur.importSummary = res.summary;
      }
    } catch (err) {
      if (modal === cur) cur.error = String(err);
    } finally {
      if (modal === cur) {
        cur.webdavPullBusy = false;
        render();
      }
    }
  }, options);

  document.querySelector<HTMLInputElement>("#sync-webdav-auto-enabled")?.addEventListener("change", (ev) => {
    if (modal.kind !== "sync") return;
    modal.webdavAutoEnabled = (ev.currentTarget as HTMLInputElement).checked;
  }, options);
  document.querySelector<HTMLInputElement>("#sync-webdav-auto-pull")?.addEventListener("change", (ev) => {
    if (modal.kind !== "sync") return;
    modal.webdavAutoPullStartup = (ev.currentTarget as HTMLInputElement).checked;
  }, options);
  document.querySelector<HTMLInputElement>("#sync-cloud-auto-push-auth")?.addEventListener("change", (ev) => {
    if (modal.kind !== "sync") return;
    modal.cloudAutoPushOnAuth = (ev.currentTarget as HTMLInputElement).checked;
  }, options);
  document.querySelector<HTMLInputElement>("#sync-cloud-auto-pull-resume")?.addEventListener("change", (ev) => {
    if (modal.kind !== "sync") return;
    modal.cloudAutoPullOnResume = (ev.currentTarget as HTMLInputElement).checked;
  }, options);
  document.querySelector<HTMLInputElement>("#sync-webdav-auto-proxy")?.addEventListener("change", (ev) => {
    if (modal.kind !== "sync") return;
    const checked = (ev.currentTarget as HTMLInputElement).checked;
    modal.webdavAutoIncludeProxy = checked;
    modal.includeProxy = checked;
    try {
      localStorage.setItem(SYNC_INCLUDE_PROXY_KEY, checked ? "1" : "0");
    } catch {
    }
    const topEl = document.querySelector<HTMLInputElement>("#sync-include-proxy-toggle");
    if (topEl) topEl.checked = checked;
  }, options);
  document.querySelector<HTMLSelectElement>("#sync-webdav-auto-interval")?.addEventListener("change", (ev) => {
    if (modal.kind !== "sync") return;
    modal.webdavAutoIntervalMins = Number((ev.currentTarget as HTMLSelectElement).value) || 15;
  }, options);
  document.querySelector("#sync-webdav-auto-save-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "sync" || cur.webdavAutoSaving) return;
    cur.webdavAutoSaving = true;
    cur.error = undefined;
    cur.webdavHint = undefined;
    render();
    try {
      const isSelfHosted = cur.cloudProvider === "self_hosted";
      snapshot = await invoke<ManagerSnapshot>("update_cloud_sync_config", {
        config: buildCloudRequestConfig(cur),
        syncPassphrase: cur.webdavSyncPassDraft,
        autoSyncEnabled: isSelfHosted ? cur.selfHostedRealtimeEnabled : cur.webdavAutoEnabled,
        autoPullOnStartup: isSelfHosted ? true : cur.webdavAutoPullStartup,
        autoPushOnAuth: isSelfHosted ? true : cur.cloudAutoPushOnAuth,
        autoPullOnResume: isSelfHosted ? true : cur.cloudAutoPullOnResume,
        autoPushIntervalMins: cur.webdavAutoIntervalMins,
        autoIncludeProxy: isSelfHosted ? cur.includeProxy : cur.webdavAutoIncludeProxy,
      });
      syncViewModeFromSnapshot(snapshot);
      if (modal === cur) {
        cur.webdavHint = t("同步设置已保存");
      }
    } catch (err) {
      if (modal === cur) cur.error = String(err);
    } finally {
      if (modal === cur) {
        cur.webdavAutoSaving = false;
        render();
      }
    }
  }, options);

  document.querySelector("#sync-cloud-cfg-gen-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "sync" || cur.cloudConfigQrBusy) return;
    cur.cloudConfigQrBusy = true;
    cur.error = undefined;
    render();
    try {
      const qr = await invoke<CloudSyncConfigQrResult>("export_cloud_sync_config_qr", {
        config: buildCloudRequestConfig(cur),
        syncPassphrase: cur.webdavSyncPassDraft,
        autoSyncEnabled: cur.webdavAutoEnabled,
        autoPullOnStartup: cur.webdavAutoPullStartup,
        autoPushOnAuth: cur.cloudAutoPushOnAuth,
        autoPullOnResume: cur.cloudAutoPullOnResume,
        autoPushIntervalMins: cur.webdavAutoIntervalMins,
        autoIncludeProxy: cur.webdavAutoIncludeProxy,
      });
      if (modal === cur) {
        cur.cloudConfigQr = qr;
      }
    } catch (err) {
      if (modal === cur) cur.error = String(err);
    } finally {
      if (modal === cur) {
        cur.cloudConfigQrBusy = false;
        render();
      }
    }
  }, options);

  document.querySelector("#sync-cloud-cfg-copy-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "sync" || !cur.cloudConfigQr) return;
    try {
      await navigator.clipboard.writeText(cur.cloudConfigQr.configUri);
      cur.webdavHint = t("已复制配置串");
    } catch {
      cur.webdavHint = t("复制失败，请手动复制配置串");
    }
    render();
  }, options);

  document.querySelector<HTMLInputElement>("#sync-cloud-cfg-input")?.addEventListener("input", (ev) => {
    if (modal.kind !== "sync") return;
    modal.cloudConfigImportDraft = (ev.currentTarget as HTMLInputElement).value;
    modal.error = undefined;
  }, options);

  const applyCloudConfigUri = async (
    cur: Extract<typeof modal, { kind: "sync" }>,
    rawUri: string
  ) => {
    const uri = rawUri.trim();
    if (!uri) {
      cur.error = t("请先粘贴 maam-cloud-cfg:// 配置串");
      render();
      return;
    }
    cur.cloudConfigImportBusy = true;
    cur.error = undefined;
    cur.webdavHint = undefined;
    render();
    try {
      snapshot = await invoke<ManagerSnapshot>("import_cloud_sync_config_uri", {
        configUri: uri,
        pullNow: true,
      });
      syncViewModeFromSnapshot(snapshot);
      if (modal === cur) {
        cur.tab = "webdav";
        cur.cloudConfigImportDraft = "";
        syncCloudModalDrafts(cur, snapshot);
        cur.webdavHint = t("已导入云端同步配置并完成首轮同步");
      }
    } catch (err) {
      if (modal === cur) cur.error = String(err);
    } finally {
      if (modal === cur) {
        cur.cloudConfigImportBusy = false;
        render();
      }
    }
  };

  document.querySelector("#sync-cloud-cfg-import-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "sync" || cur.cloudConfigImportBusy) return;
    await applyCloudConfigUri(cur, cur.cloudConfigImportDraft);
  }, options);

  document.querySelector("#sync-cloud-cfg-scan-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "sync" || cur.cloudConfigImportBusy) return;
    cur.cloudConfigImportBusy = true;
    cur.error = undefined;
    render();
    try {
      const scanned = await invoke<ScanQrResult>("scan_sync_qr_code");
      if (modal !== cur || scanned.cancelled) return;
      const raw = (scanned.content || "").trim();
      if (!raw) {
        cur.error = t("未识别到有效的同步二维码内容");
        return;
      }
      await applyCloudConfigUri(cur, raw);
    } catch (err) {
      if (modal === cur) cur.error = String(err);
    } finally {
      if (modal === cur) {
        cur.cloudConfigImportBusy = false;
        render();
      }
    }
  }, options);

  document.querySelector<HTMLInputElement>("#sync-lan-share-pass")?.addEventListener("input", (ev) => {
    if (modal.kind !== "sync") return;
    modal.lanSharePassDraft = (ev.currentTarget as HTMLInputElement).value;
    modal.error = undefined;
  }, options);

  document.querySelector<HTMLInputElement>("#sync-lan-pull-addr")?.addEventListener("input", (ev) => {
    if (modal.kind !== "sync") return;
    const val = (ev.currentTarget as HTMLInputElement).value;
    modal.lanPullAddrDraft = val;
    const hashIdx = val.indexOf("#");
    if (val.trim().startsWith("maam-sync://") && hashIdx > 0) {
      const addrPart = val.slice(0, hashIdx).trim();
      const frag = val.slice(hashIdx + 1).trim();
      if (frag) {
        try {
          modal.lanPullAddrDraft = addrPart;
          modal.lanPullPassDraft = decodeURIComponent(frag);
          (ev.currentTarget as HTMLInputElement).value = modal.lanPullAddrDraft;
          const passEl = document.querySelector<HTMLInputElement>("#sync-lan-pull-pass");
          if (passEl) passEl.value = modal.lanPullPassDraft;
        } catch {
        }
      }
    }
    modal.error = undefined;
  }, options);

  document.querySelector<HTMLInputElement>("#sync-lan-pull-pass")?.addEventListener("input", (ev) => {
    if (modal.kind !== "sync") return;
    modal.lanPullPassDraft = (ev.currentTarget as HTMLInputElement).value;
    modal.error = undefined;
  }, options);

  document.querySelector<HTMLInputElement>("#sync-file-export-pass")?.addEventListener("input", (ev) => {
    if (modal.kind !== "sync") return;
    modal.fileExportPassDraft = (ev.currentTarget as HTMLInputElement).value;
    modal.error = undefined;
  }, options);

  document.querySelector<HTMLInputElement>("#sync-file-import-pass")?.addEventListener("input", (ev) => {
    if (modal.kind !== "sync") return;
    modal.fileImportPassDraft = (ev.currentTarget as HTMLInputElement).value;
    modal.error = undefined;
  }, options);

  document.querySelector<HTMLTextAreaElement>("#sync-file-import-json")?.addEventListener("input", (ev) => {
    if (modal.kind !== "sync") return;
    modal.fileImportJsonDraft = (ev.currentTarget as HTMLTextAreaElement).value;
    modal.error = undefined;
  }, options);

  document.querySelector<HTMLInputElement>("#sync-file-picker")?.addEventListener("change", async (ev) => {
    const cur = modal;
    if (cur.kind !== "sync") return;
    const inputEl = ev.currentTarget as HTMLInputElement;
    const file = inputEl.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      if (modal !== cur) return;
      cur.fileImportFileName = file.name;
      cur.fileImportJsonDraft = text;
      cur.error = undefined;
      render();
    } catch (err) {
      if (modal !== cur) return;
      cur.error = t("读取备份文件失败: {0}", String(err));
      render();
    }
  }, options);

  document.querySelector("#sync-lan-start-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "sync" || cur.lanShareBusy) return;
    if ((snapshot?.accounts.length ?? 0) > 0 && cur.selectedAccountKeys.length === 0) {
      cur.error = t("请至少选择一个要同步的账号");
      render();
      return;
    }
    cur.lanShareBusy = true;
    cur.error = undefined;
    cur.copyHint = undefined;
    render();
    try {
      const info = cur.relayEnabled
        ? await invoke<LanSyncShareInfo>("start_relay_sync_share", {
            relayUrl: cur.relayUrlDraft.trim() || null,
            includeProxy: cur.includeProxy,
            accountKeys: cur.selectedAccountKeys,
          })
        : await invoke<LanSyncShareInfo>("start_lan_sync_share", {
            passphrase: cur.lanSharePassDraft.trim() || null,
            includeProxy: cur.includeProxy,
            accountKeys: cur.selectedAccountKeys,
          });
      if (modal === cur) {
        cur.lanShareInfo = info;
      }
    } catch (err) {
      if (modal === cur) cur.error = String(err);
    } finally {
      if (modal === cur) {
        cur.lanShareBusy = false;
        render();
      }
    }
  }, options);

  document.querySelector("#sync-lan-stop-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "sync") return;
    await invoke("stop_lan_sync_share").catch(() => {});
    if (modal === cur) {
      cur.lanShareInfo = null;
      cur.copyHint = undefined;
      render();
    }
  }, options);

  document.querySelector("#sync-lan-copy-uri-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "sync" || !cur.lanShareInfo) return;
    try {
      await navigator.clipboard.writeText(cur.lanShareInfo.syncUri);
      cur.copyHint = t("已复制同步串（可在另一台设备地址栏直接粘贴）");
    } catch {
      cur.copyHint = t("复制失败，请手动抄录地址与口令");
    }
    render();
  }, options);

  document.querySelector("#sync-lan-scan-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "sync" || cur.lanScanBusy || cur.lanPullBusy) return;
    cur.lanScanBusy = true;
    cur.error = undefined;
    cur.copyHint = undefined;
    cur.importSummary = null;
    render();
    try {
      const scanned = await invoke<ScanQrResult>("scan_sync_qr_code");
      if (modal !== cur || scanned.cancelled) return;
      const raw = (scanned.content || "").trim();
      if (!raw) {
        cur.error = t("未识别到有效的同步二维码内容");
        return;
      }
      if (raw.startsWith("maam-cloud-cfg://")) {
        await applyCloudConfigUri(cur, raw);
        return;
      }
      let parsedAddr = raw;
      let parsedPass = cur.lanPullPassDraft.trim();
      const hashIdx = raw.indexOf("#");
      if (hashIdx > 0) {
        parsedAddr = raw.slice(0, hashIdx).trim();
        const frag = raw.slice(hashIdx + 1).trim();
        if (frag) {
          try {
            parsedPass = decodeURIComponent(frag);
          } catch {
            parsedPass = frag;
          }
        }
      }
      cur.lanPullAddrDraft = parsedAddr;
      if (parsedPass) {
        cur.lanPullPassDraft = parsedPass;
      }
      if (!parsedPass) {
        cur.copyHint = t("已识别同步地址，请补充输入口令后点击「拉取并合并」");
        return;
      }
      cur.lanPullBusy = true;
      render();
      const res = await invoke<ImportSyncBundleResponse>("pull_lan_sync_share", {
        address: parsedAddr,
        passphrase: parsedPass,
        includeProxy: cur.includeProxy,
      });
      snapshot = res.snapshot;
      syncViewModeFromSnapshot(snapshot);
      if (modal === cur) {
        cur.importSummary = res.summary;
      }
    } catch (err) {
      if (modal === cur) cur.error = String(err);
    } finally {
      if (modal === cur) {
        cur.lanScanBusy = false;
        cur.lanPullBusy = false;
        render();
      }
    }
  }, options);

  document.querySelector("#sync-lan-pull-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "sync" || cur.lanPullBusy) return;
    if (cur.lanPullAddrDraft.trim().startsWith("maam-cloud-cfg://")) {
      await applyCloudConfigUri(cur, cur.lanPullAddrDraft.trim());
      return;
    }
    cur.lanPullBusy = true;
    cur.error = undefined;
    cur.importSummary = null;
    render();
    try {
      const res = await invoke<ImportSyncBundleResponse>("pull_lan_sync_share", {
        address: cur.lanPullAddrDraft.trim(),
        passphrase: cur.lanPullPassDraft.trim(),
        includeProxy: cur.includeProxy,
      });
      snapshot = res.snapshot;
      syncViewModeFromSnapshot(snapshot);
      if (modal === cur) {
        cur.importSummary = res.summary;
      }
    } catch (err) {
      if (modal === cur) cur.error = String(err);
    } finally {
      if (modal === cur) {
        cur.lanPullBusy = false;
        render();
      }
    }
  }, options);

  document.querySelector("#sync-file-export-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "sync" || cur.fileExportBusy) return;
    if ((snapshot?.accounts.length ?? 0) > 0 && cur.selectedAccountKeys.length === 0) {
      cur.error = t("请至少选择一个要同步的账号");
      render();
      return;
    }
    cur.fileExportBusy = true;
    cur.error = undefined;
    cur.copyHint = undefined;
    render();
    try {
      const res = await invoke<ExportSyncBundleResponse>("export_sync_bundle", {
        passphrase: cur.fileExportPassDraft,
        includeProxy: cur.includeProxy,
        accountKeys: cur.selectedAccountKeys,
      });
      if (modal === cur) {
        cur.fileExportResult = res;
      }
    } catch (err) {
      if (modal === cur) cur.error = String(err);
    } finally {
      if (modal === cur) {
        cur.fileExportBusy = false;
        render();
      }
    }
  }, options);

  document.querySelector("#sync-file-reveal-btn")?.addEventListener("click", async () => {
    if (modal.kind !== "sync" || modal.fileExportResult?.downloadId == null) return;
    await invoke("reveal_downloaded_file", {
      downloadId: modal.fileExportResult.downloadId,
    }).catch(() => {});
  }, options);

  document.querySelector("#sync-file-download-btn")?.addEventListener("click", () => {
    if (modal.kind !== "sync" || !modal.fileExportResult) return;
    const res = modal.fileExportResult;
    const blob = new Blob([res.bundleJson], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = res.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, options);

  document.querySelector("#sync-file-copy-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "sync" || !cur.fileExportResult) return;
    try {
      await navigator.clipboard.writeText(cur.fileExportResult.bundleJson);
      cur.copyHint = t("已复制密文备份内容");
    } catch {
      cur.copyHint = t("复制失败，请点击保存 .maam 文件");
    }
    render();
  }, options);

  document.querySelector("#sync-file-import-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "sync" || cur.fileImportBusy) return;
    cur.fileImportBusy = true;
    cur.error = undefined;
    cur.importSummary = null;
    render();
    try {
      const res = await invoke<ImportSyncBundleResponse>("import_sync_bundle", {
        bundleJson: cur.fileImportJsonDraft,
        passphrase: cur.fileImportPassDraft,
        includeProxy: cur.includeProxy,
      });
      snapshot = res.snapshot;
      syncViewModeFromSnapshot(snapshot);
      if (modal === cur) {
        cur.importSummary = res.summary;
      }
    } catch (err) {
      if (modal === cur) cur.error = String(err);
    } finally {
      if (modal === cur) {
        cur.fileImportBusy = false;
        render();
      }
    }
  }, options);

  const defaultProxyPoolSourceTab = (pool?: ProxyPool): "sub" | "manual" => {
    if (!pool) return "sub";
    const hasSub =
      (pool.subscriptionNodes?.length ?? 0) > 0 || Boolean(pool.subscriptionUrl?.trim());
    if (hasSub || pool.proxies.length === 0) return "sub";
    return "manual";
  };

  const openProxyPoolModal = async (opts?: { createNew?: boolean; poolId?: string; afterDelete?: boolean }) => {
    const latest = snapshot ?? state;
    const settingsDraft = isMobilePlatform(latest.platform) ? undefined :
      currentSettingsDraft(modal) ?? createSettingsDraft("pools");
    const cached = settingsDraft && settingsPoolDrafts.get(settingsDraft);
    if (!opts && cached) return setModal(cached);
    const previous = modal.kind === "proxy-pool" ? modal : undefined;
    if (previous?.settingsDraft && !opts?.afterDelete && previous.savedFields !== poolFields(previous)
      && !window.confirm(t("当前代理池有未保存的修改，放弃修改并切换？"))) return;
    const pools = latest.proxyPools ?? [];
    const targetPool = opts?.createNew ? undefined : pools.find(p => p.id === opts?.poolId) ?? pools[0];
    const selectedAccounts = targetPool
      ? latest.accounts
          .filter((a) => a.proxyPoolId === targetPool.id)
          .map((a) => ({ providerId: a.providerId, uuid: a.uuid }))
      : [];
    const relayCfg = latest.settings.relayProxy;
    const next: Extract<ModalMode, { kind: "proxy-pool" }> = {
      kind: "proxy-pool",
      poolId: targetPool ? targetPool.id : null,
      settingsDraft,
      relayOpen: previous?.relayOpen,
      relaySavedMsg: previous?.relaySavedMsg,
      nameDraft: targetPool
        ? targetPool.name
        : pools.length === 0
          ? t("默认代理池")
          : t("代理池 {0}", pools.length + 1),
      proxiesDraft: targetPool ? targetPool.proxies.join("\n") : "",
      timezoneDraft: targetPool?.timezone ?? "",
      bypassTunDraft: targetPool?.bypassTun ?? true,
      dynamicRotatingDraft: Boolean(targetPool?.dynamicRotating),
      selectedAccounts,
      sourceTab: defaultProxyPoolSourceTab(targetPool),
      subUrlDraft: targetPool?.subscriptionUrl ?? "",
      subFilterDraft: targetPool?.nodeFilter ?? "",
      subNodes: (targetPool?.subscriptionNodes ?? []).map((n) => ({ ...n })),
      relayEnabledDraft: previous?.relayEnabledDraft ?? (Boolean(relayCfg?.enabled)),
      relayPoolIdDraft: previous?.relayPoolIdDraft ?? (relayCfg?.poolId ?? ""),
      relayNodeIdDraft: previous?.relayNodeIdDraft ?? (relayCfg?.nodeId ?? ""),
      relayManualUrlDraft: previous?.relayManualUrlDraft ?? (relayCfg?.manualUrl ?? ""),
      relayBypassTunDraft: previous?.relayBypassTunDraft ?? (relayCfg?.bypassTun ?? true),
      relayEnableIpv6Draft: previous?.relayEnableIpv6Draft ?? (Boolean(relayCfg?.enableIpv6)),
    };
    if (settingsDraft) {
      next.savedFields = poolFields(next);
      settingsPoolDrafts.set(settingsDraft, next);
    }
    await setModal(next);
  };

  document.querySelector("#settings-open-proxy-pool-btn")?.addEventListener("click", () => {
    void openProxyPoolModal();
  }, options);

  if (modal.kind === "proxy-pool") {
    const poolDraft = modal;
    for (const [id, field] of [["pool-global", "relayOpen"], ["pool-advanced", "advancedOpen"]] as const) {
      const section = document.getElementById(id) as HTMLDetailsElement | null;
      section?.addEventListener("toggle", () => {
        if (section.isConnected) poolDraft[field] = section.open;
      }, options);
    }
    document.querySelector<HTMLInputElement>("#pool-search")?.addEventListener("input", (event) => {
      poolDraft.poolQuery = (event.currentTarget as HTMLInputElement).value;
      const query = poolDraft.poolQuery.trim().toLowerCase();
      const pools = new Map(state.proxyPools?.map(pool => [pool.id, pool]));
      document.querySelectorAll<HTMLButtonElement>("[data-select-pool]").forEach(btn => {
        const pool = pools.get(btn.dataset.selectPool!);
        btn.hidden = !pool || !poolMatches(pool, query);
      });
    }, options);
    document.querySelector<HTMLInputElement>("#relay-enabled-checkbox")?.addEventListener("change", (ev) => {
      if (modal.kind !== "proxy-pool" || modal.relaySaving) return;
      modal.relayEnabledDraft = (ev.currentTarget as HTMLInputElement).checked;
      modal.relayError = undefined;
      modal.relaySavedMsg = undefined;
      render();
    }, options);
    document.querySelector<HTMLSelectElement>("#relay-pool-select")?.addEventListener("change", (ev) => {
      if (modal.kind !== "proxy-pool" || modal.relaySaving) return;
      modal.relayPoolIdDraft = (ev.currentTarget as HTMLSelectElement).value;
      modal.relayNodeIdDraft = "";
      modal.relayError = undefined;
      modal.relaySavedMsg = undefined;
      render();
    }, options);
    document.querySelector<HTMLSelectElement>("#relay-node-select")?.addEventListener("change", (ev) => {
      if (modal.kind !== "proxy-pool" || modal.relaySaving) return;
      modal.relayNodeIdDraft = (ev.currentTarget as HTMLSelectElement).value;
      modal.relayError = undefined;
      modal.relaySavedMsg = undefined;
    }, options);
    document.querySelector<HTMLInputElement>("#relay-manual-url-input")?.addEventListener("input", (ev) => {
      if (modal.kind !== "proxy-pool" || modal.relaySaving) return;
      modal.relayManualUrlDraft = (ev.currentTarget as HTMLInputElement).value;
      modal.relayError = undefined;
      modal.relaySavedMsg = undefined;
    }, options);
    document.querySelector<HTMLInputElement>("#relay-bypass-tun-checkbox")?.addEventListener("change", (ev) => {
      if (modal.kind !== "proxy-pool" || modal.relaySaving) return;
      modal.relayBypassTunDraft = (ev.currentTarget as HTMLInputElement).checked;
      modal.relayError = undefined;
      modal.relaySavedMsg = undefined;
    }, options);
    document.querySelector<HTMLInputElement>("#relay-enable-ipv6-checkbox")?.addEventListener("change", (ev) => {
      if (modal.kind !== "proxy-pool" || modal.relaySaving) return;
      modal.relayEnableIpv6Draft = (ev.currentTarget as HTMLInputElement).checked;
      modal.relayError = undefined;
      modal.relaySavedMsg = undefined;
    }, options);
    document.querySelector("#relay-save-btn")?.addEventListener("click", async () => {
      const cur = modal;
      if (cur.kind !== "proxy-pool" || cur.relaySaving) return;
      cur.relaySaving = true;
      cur.relayError = undefined;
      cur.relaySavedMsg = undefined;
      render();
      try {
        const nextState = await invoke<ManagerSnapshot>("update_relay_proxy_settings", {
          enabled: cur.relayEnabledDraft,
          poolId: cur.relayPoolIdDraft.trim() || null,
          nodeId: cur.relayPoolIdDraft.trim() ? (cur.relayNodeIdDraft.trim() || null) : null,
          manualUrl: cur.relayPoolIdDraft.trim() ? null : (cur.relayManualUrlDraft.trim() || null),
          bypassTun: cur.relayBypassTunDraft,
          enableIpv6: cur.relayEnableIpv6Draft,
        });
        snapshot = nextState;
        if (modal === cur) {
          cur.relaySavedMsg = t("全局前置线路已保存");
        }
      } catch (err) {
        if (modal === cur) {
          cur.relayError = String(err);
        }
      } finally {
        cur.relaySaving = false;
        if (modal === cur) {
          render();
        }
      }
    }, options);

    document.querySelectorAll<HTMLButtonElement>("[data-select-pool]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (modal !== poolDraft || isModalCloseBlocked(modal) || poolDraft.poolId === btn.dataset.selectPool) return;
        void openProxyPoolModal({ poolId: btn.dataset.selectPool });
      }, options);
    });

    document.querySelector("#pool-new-tab-btn")?.addEventListener("click", () => {
      if (modal === poolDraft && poolDraft.poolId && !isModalCloseBlocked(modal)) {
        void openProxyPoolModal({ createNew: true });
      }
    }, options);

    document.querySelectorAll<HTMLButtonElement>("[data-pool-source-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (modal.kind !== "proxy-pool" || modal.saving || modal.testing || modal.subFetching) {
          return;
        }
        const tab = btn.dataset.poolSourceTab === "manual" ? "manual" : "sub";
        if (modal.sourceTab === tab) return;
        modal.sourceTab = tab;
        modal.error = undefined;
        render();
      }, options);
    });

    document.querySelector<HTMLInputElement>("#pool-sub-url-input")?.addEventListener("input", (ev) => {
      if (modal.kind === "proxy-pool") {
        modal.subUrlDraft = (ev.currentTarget as HTMLInputElement).value;
        modal.subError = undefined;
        modal.error = undefined;
      }
    }, options);
    document.querySelector<HTMLInputElement>("#pool-sub-filter-input")?.addEventListener("input", (ev) => {
      if (modal.kind !== "proxy-pool") return;
      modal.subFilterDraft = (ev.currentTarget as HTMLInputElement).value;
      render();
    }, options);
    document.querySelector("#pool-sub-fetch-btn")?.addEventListener("click", async () => {
      const cur = modal;
      if (cur.kind !== "proxy-pool" || cur.subFetching || cur.saving || cur.testing) return;
      const source = cur.subUrlDraft.trim();
      if (!source) {
        cur.subError = t("请先输入订阅链接或分享节点内容");
        render();
        return;
      }
      cur.subFetching = true;
      cur.subError = undefined;
      cur.error = undefined;
      render();
      try {
        let timerId: ReturnType<typeof setTimeout> | undefined;
        const fetched = await Promise.race([
          invoke<SubscriptionNode[]>("fetch_subscription_nodes", { source }),
          new Promise<never>((_, reject) => {
            timerId = setTimeout(
              () => reject(new Error(t("拉取订阅超时（30秒），请检查网络或订阅链接"))),
              30000
            );
          }),
        ]).finally(() => {
          if (timerId !== undefined) clearTimeout(timerId);
        });
        const terms = cur.subFilterDraft
          .split(/[|,，\s]+/)
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean);
        const mapped = fetched.map((n, idx) => ({
          ...n,
          enabled:
            terms.length > 0
              ? terms.some((t) => n.name.toLowerCase().includes(t))
              : idx < 40,
        }));
        if (modal === cur) {
          cur.subNodes = mapped;
          cur.subTestMap = undefined;
        }
      } catch (err) {
        if (modal === cur) cur.subError = String(err);
      } finally {
        if (modal === cur) {
          cur.subFetching = false;
          render();
        }
      }
    }, options);
    document.querySelector("#pool-sub-select-matched-btn")?.addEventListener("click", () => {
      if (modal.kind !== "proxy-pool") return;
      const terms = modal.subFilterDraft
        .split(/[|,，\s]+/)
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      modal.subNodes = modal.subNodes.map((n) => ({
        ...n,
        enabled:
          terms.length === 0 || terms.some((t) => n.name.toLowerCase().includes(t)),
      }));
      render();
    }, options);
    document.querySelector("#pool-sub-select-all-btn")?.addEventListener("click", () => {
      if (modal.kind !== "proxy-pool") return;
      modal.subNodes = modal.subNodes.map((n) => ({ ...n, enabled: true }));
      render();
    }, options);
    document.querySelector("#pool-sub-clear-btn")?.addEventListener("click", () => {
      if (modal.kind !== "proxy-pool") return;
      modal.subNodes = modal.subNodes.map((n) => ({ ...n, enabled: false }));
      render();
    }, options);
    document.querySelector("#pool-sub-keep-ok-btn")?.addEventListener("click", () => {
      if (modal.kind !== "proxy-pool") return;
      const map = modal.subTestMap ?? {};
      modal.subNodes = modal.subNodes.map((n) => ({
        ...n,
        enabled: Boolean(map[n.id]?.ok),
      }));
      render();
    }, options);
    document.querySelector("#pool-sub-sort-btn")?.addEventListener("click", () => {
      if (modal.kind !== "proxy-pool") return;
      const map = modal.subTestMap ?? {};
      const rank = (n: SubscriptionNode) => {
        const r = map[n.id];
        if (!r) return Number.MAX_SAFE_INTEGER;
        if (!r.ok) return Number.MAX_SAFE_INTEGER - 1;
        return r.latencyMs;
      };
      modal.subNodes = [...modal.subNodes].sort((a, b) => rank(a) - rank(b));
      render();
    }, options);
    document.querySelectorAll<HTMLInputElement>("[data-sub-node-id]").forEach((cb) => {
      cb.addEventListener("change", () => {
        if (modal.kind !== "proxy-pool") return;
        const nid = cb.dataset.subNodeId;
        const node = modal.subNodes.find((n) => n.id === nid);
        if (node) {
          node.enabled = cb.checked;
        }
        render();
      }, options);
    });

    document.querySelector<HTMLInputElement>("#pool-name-input")?.addEventListener("input", (e) => {
      if (modal.kind === "proxy-pool") {
        modal.nameDraft = (e.currentTarget as HTMLInputElement).value;
      }
    }, options);
    document.querySelector<HTMLTextAreaElement>("#pool-proxies-input")?.addEventListener("input", (e) => {
      if (modal.kind === "proxy-pool") {
        modal.proxiesDraft = (e.currentTarget as HTMLTextAreaElement).value;
        modal.testResults = undefined;
        const cntEl = document.querySelector("#pool-manual-count");
        if (cntEl) {
          const cnt = modal.proxiesDraft
            .split(/\r?\n/)
            .map((s) => s.trim())
            .filter((s) => s && !s.startsWith("#")).length;
          cntEl.textContent = `(${cnt})`;
        }
      }
    }, options);
    document.querySelector<HTMLInputElement>("#pool-timezone-input")?.addEventListener("input", (e) => {
      if (modal.kind === "proxy-pool") {
        modal.timezoneDraft = (e.currentTarget as HTMLInputElement).value;
      }
    }, options);
    document
      .querySelector<HTMLInputElement>("#pool-bypass-tun-checkbox")
      ?.addEventListener("change", (e) => {
        if (modal.kind === "proxy-pool") {
          modal.bypassTunDraft = (e.currentTarget as HTMLInputElement).checked;
        }
      }, options);
    document
      .querySelector<HTMLInputElement>("#pool-enable-ipv6-checkbox")
      ?.addEventListener("change", (e) => {
        if (modal.kind === "proxy-pool") {
          modal.relayEnableIpv6Draft = (e.currentTarget as HTMLInputElement).checked;
        }
      }, options);
    document
      .querySelector<HTMLInputElement>("#pool-dynamic-rotating-checkbox")
      ?.addEventListener("change", (e) => {
        if (modal.kind === "proxy-pool") {
          modal.dynamicRotatingDraft = (e.currentTarget as HTMLInputElement).checked;
        }
      }, options);
    document.querySelectorAll<HTMLButtonElement>("[data-pool-timezone-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (modal.kind !== "proxy-pool") return;
        modal.timezoneDraft = btn.dataset.poolTimezonePreset ?? "";
        render();
      }, options);
    });

    document.querySelector("#pool-select-all-btn")?.addEventListener("click", () => {
      if (modal.kind !== "proxy-pool") return;
      modal.selectedAccounts = state.accounts.map((a) => ({
        providerId: a.providerId,
        uuid: a.uuid,
      }));
      render();
    }, options);
    document.querySelector("#pool-select-unassigned-btn")?.addEventListener("click", () => {
      if (modal.kind !== "proxy-pool") return;
      modal.selectedAccounts = state.accounts
        .filter((a) => !a.proxyPoolId && !a.proxyUrl)
        .map((a) => ({ providerId: a.providerId, uuid: a.uuid }));
      render();
    }, options);
    document.querySelector("#pool-clear-select-btn")?.addEventListener("click", () => {
      if (modal.kind !== "proxy-pool") return;
      modal.selectedAccounts = [];
      render();
    }, options);

    document.querySelectorAll<HTMLInputElement>("[data-pool-account-uuid]").forEach((cb) => {
      cb.addEventListener("change", () => {
        if (modal.kind !== "proxy-pool") return;
        const uuid = cb.dataset.poolAccountUuid ?? "";
        const pid = (cb.dataset.poolAccountProvider as ProviderId) || provider.id;
        const key: AccountKey = { providerId: pid, uuid };
        if (cb.checked) {
          if (!modal.selectedAccounts.some((k) => k.providerId === key.providerId && k.uuid === key.uuid)) {
            modal.selectedAccounts = [...modal.selectedAccounts, key];
          }
        } else {
          modal.selectedAccounts = modal.selectedAccounts.filter(
            (k) => !(k.providerId === key.providerId && k.uuid === key.uuid)
          );
        }
        render();
      }, options);
    });

    document.querySelector("#pool-test-btn")?.addEventListener("click", async () => {
      const cur = modal;
      if (cur.kind !== "proxy-pool" || cur.testing || cur.subFetching) return;
      const targetTab = cur.sourceTab;
      if (targetTab === "sub") {
        if (!cur.subNodes.some((n) => n.enabled)) {
          cur.subError = t("请先勾选至少 1 个订阅节点");
          render();
          return;
        }
      } else {
        const lines = cur.proxiesDraft
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter((s) => s && !s.startsWith("#"));
        if (lines.length === 0) {
          cur.error = t("请先输入至少一条代理地址");
          render();
          return;
        }
      }
      const targetProviderId = resolveProxyPoolTestProviderId(
        cur.selectedAccounts,
        provider.id,
        targetTab === "sub",
        state.providers
      );
      cur.testing = true;
      cur.error = undefined;
      if (targetTab === "sub") {
        cur.subError = undefined;
      }
      render();
      try {
        if (targetTab === "sub") {
          const res = await invoke<ProxyPoolNodeTestResult[]>("test_proxy_pool", {
            providerId: targetProviderId,
            rawProxies: [],
            subscriptionNodes: cur.subNodes,
            bypassTun: cur.bypassTunDraft,
            enableIpv6: cur.relayEnableIpv6Draft,
          });
          if (modal === cur) {
            const nextMap: Record<string, ProxyPoolSubLatency> = {};
            for (const r of res) {
              if (r.nodeId) {
                nextMap[r.nodeId] = {
                  ok: r.ok,
                  latencyMs: r.latencyMs,
                  message: r.message,
                };
              }
            }
            cur.subTestMap = nextMap;
          }
        } else {
          const lines = cur.proxiesDraft.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
          const res = await invoke<ProxyPoolNodeTestResult[]>("test_proxy_pool", {
            providerId: targetProviderId,
            rawProxies: lines,
            subscriptionNodes: null,
            bypassTun: cur.bypassTunDraft,
            enableIpv6: cur.relayEnableIpv6Draft,
          });
          if (modal === cur) {
            cur.testResults = res;
          }
        }
      } catch (err) {
        if (modal === cur) {
          if (targetTab === "sub") {
            cur.subError = String(err);
          } else {
            cur.error = String(err);
          }
        }
      } finally {
        if (modal === cur) {
          cur.testing = false;
          render();
          if (cur.error) {
            document.querySelector("#modal-error-box")?.scrollIntoView({ block: "nearest" });
          }
        }
      }
    }, options);

    document.querySelector("#pool-assign-fastest-btn")?.addEventListener("click", async () => {
      const cur = modal;
      if (
        cur.kind !== "proxy-pool" ||
        !cur.poolId ||
        cur.saving ||
        cur.testing ||
        cur.subFetching ||
        cur.assigningFastest
      ) {
        return;
      }
      if (cur.selectedAccounts.length === 0) {
        cur.error = t("请先勾选至少 1 个需要分配节点的账号");
        render();
        return;
      }
      const manualLines = cur.proxiesDraft
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter((s) => s && !s.startsWith("#"));
      const enabledSubNodes = cur.subNodes.filter((n) => n.enabled);
      const savedPool = (state.proxyPools ?? []).find((p) => p.id === cur.poolId);
      if (!savedPool) {
        cur.error = t("请先保存代理池后再一键分配");
        render();
        return;
      }
      const savedManual = (savedPool.proxies ?? []).map((s) => s.trim()).filter(Boolean);
      const savedEnabledSubIds = (savedPool.subscriptionNodes ?? [])
        .filter((n) => n.enabled)
        .map((n) => n.id)
        .sort()
        .join(",");
      const draftEnabledSubIds = enabledSubNodes.map((n) => n.id).sort().join(",");
      const manualChanged =
        manualLines.length !== savedManual.length ||
        manualLines.some((line, idx) => line !== savedManual[idx]);
      if (manualChanged || draftEnabledSubIds !== savedEnabledSubIds) {
        cur.error = t("代理池节点有未保存修改，请先点击「保存并应用」后再一键分配");
        render();
        return;
      }
      if (manualLines.length === 0 && enabledSubNodes.length === 0) {
        cur.error = t("当前代理池没有可用节点，请先添加或勾选节点");
        render();
        return;
      }
      const targetProviderId = resolveProxyPoolTestProviderId(
        cur.selectedAccounts,
        provider.id,
        enabledSubNodes.length > 0,
        state.providers
      );
      cur.assigningFastest = true;
      cur.error = undefined;
      cur.subError = undefined;
      cur.fastestNotice = null;
      render();
      try {
        const res = await invoke<ProxyPoolNodeTestResult[]>("test_proxy_pool", {
          providerId: targetProviderId,
          rawProxies: manualLines,
          subscriptionNodes: enabledSubNodes.length > 0 ? cur.subNodes : null,
          bypassTun: cur.bypassTunDraft,
          enableIpv6: cur.relayEnableIpv6Draft,
        });
        if (modal !== cur) return;
        const nextSubMap: Record<string, ProxyPoolSubLatency> = { ...(cur.subTestMap ?? {}) };
        const manualRes: ProxyPoolNodeTestResult[] = [];
        for (const r of res) {
          if (r.nodeId) {
            nextSubMap[r.nodeId] = { ok: r.ok, latencyMs: r.latencyMs, message: r.message };
          } else {
            manualRes.push(r);
          }
        }
        cur.subTestMap = nextSubMap;
        if (manualRes.length > 0) {
          cur.testResults = manualRes;
        }
        const assignments = assignFastestNodesToAccounts(cur.selectedAccounts, res);
        if (assignments.length === 0) {
          cur.error = t("未测出可用代理节点，未修改任何账号配置");
          return;
        }
        const nextSnap = await invoke<ManagerSnapshot>("apply_fastest_proxy_nodes", {
          poolId: cur.poolId,
          assignments: assignments.map((a) => ({
            providerId: a.providerId,
            uuid: a.uuid,
            nodeId: a.nodeId,
          })),
        });
        snapshot = nextSnap;
        if (modal === cur) {
          const minMs = Math.min(...assignments.map((a) => a.latencyMs));
          const distinctCount = new Set(assignments.map((a) => a.nodeId)).size;
          cur.fastestNotice = t(
            "已为 {0} 个账号错开分配 {1} 个最快节点（最低 {2}ms）",
            assignments.length,
            distinctCount,
            minMs
          );
        }
      } catch (err) {
        if (modal === cur) {
          cur.error = String(err);
        }
      } finally {
        if (modal === cur) {
          cur.assigningFastest = false;
          render();
          if (cur.error) {
            document.querySelector("#modal-error-box")?.scrollIntoView({ block: "nearest" });
          }
        }
      }
    }, options);

    document.querySelector("#pool-delete-btn")?.addEventListener("click", async () => {
      if (modal.kind !== "proxy-pool" || !modal.poolId || isModalCloseBlocked(modal)) return;
      const target = state.proxyPools?.find(pool => pool.id === poolDraft.poolId);
      if (!target || !window.confirm(t("删除代理池「{0}」？绑定的账号将解除关联。", target.name))) return;
      modal.error = undefined;
      modal.saving = true;
      render();
      const ok = await callCommand("delete_proxy_pool", { poolId: modal.poolId });
      if (ok) {
        if (modal.settingsDraft) {
          if (modal.relayPoolIdDraft === target.id) {
            modal.relayPoolIdDraft = "";
            modal.relayNodeIdDraft = "";
            modal.relayEnabledDraft = false;
            modal.relaySavedMsg = undefined;
          }
          await openProxyPoolModal({ afterDelete: true });
        } else {
          await setModal({ kind: "none" });
        }
      } else if (modal.kind === "proxy-pool") {
        modal.saving = false;
        render();
        document.querySelector("#modal-error-box")?.scrollIntoView({ block: "nearest" });
      }
    }, options);
  }
  }

  const handleSmartSwitchProvider = async (targetPid: ProviderId) => {
    if (modal.kind !== "none" || state.conflicts.length > 0) return;
    const candidates = state.accounts.filter((a) => a.providerId === targetPid);
    if (candidates.length === 0) return;
    const ranked = [...candidates]
      .filter((a) => scoreAccountAvailability(a, findAccountPageError(state, a)).available)
      .sort((a, b) => compareAccountAvailability(a, b, state));
    const best = ranked[0];
    if (!best) {
      if (snapshot) {
        snapshot = { ...snapshot, notice: t("暂无可用在线账号，请先登录或等待同步") };
        rerenderPreservingScroll();
      }
      return;
    }
    if (isSameKey(state.activeAccount, best)) {
      if (snapshot) {
        snapshot = {
          ...snapshot,
          notice: t("当前账号已是可用余量最多的账号"),
        };
        rerenderPreservingScroll();
      }
      return;
    }
    const alreadyWarm = state.warmAccounts.some(
      (k) => k.providerId === best.providerId && k.uuid === best.uuid
    );
    await callCommand(
      "switch_account",
      { providerId: best.providerId, uuid: best.uuid },
      alreadyWarm ? null : { providerId: best.providerId, uuid: best.uuid }
    );
  };

  document.querySelector("#smart-switch-btn")?.addEventListener("click", async () => {
    await handleSmartSwitchProvider(provider.id);
  }, options);

  document.querySelectorAll<HTMLElement>("[data-smart-switch-provider]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const targetPid = (btn.dataset.smartSwitchProvider as ProviderId) || provider.id;
      await handleSmartSwitchProvider(targetPid);
    }, options);
  });

  document.querySelector("#sort-quota-btn")?.addEventListener("click", async () => {
    if (modal.kind !== "none" || state.conflicts.length > 0) return;
    const candidates = state.accounts.filter((a) => a.providerId === provider.id);
    if (candidates.length <= 1) return;
    const sorted = [...candidates].sort((a, b) => compareAccountAvailability(a, b, state));
    const orderedUuids = sorted.map((a) => a.uuid);
    const changed = orderedUuids.some((u, idx) => u !== candidates[idx].uuid);
    if (!changed) {
      if (snapshot) {
        snapshot = {
          ...snapshot,
          notice: t("当前已是按可用余量降序排列"),
        };
        rerenderPreservingScroll();
      }
      return;
    }
    await callCommand("reorder_accounts", {
      providerId: provider.id,
      orderedUuids,
    });
  }, options);

  const openOfficial = async () => {
    await callCommand("open_official_site", { providerId: provider.id });
  };
  document.querySelector("#open-site-btn")?.addEventListener("click", openOfficial, options);
  document.querySelector("#stage-open-site-btn")?.addEventListener("click", openOfficial, options);

  document.querySelector("#sync-all-btn")?.addEventListener("click", async () => {
    const btn = document.querySelector("#sync-all-btn");
    btn?.classList.add("spinning");
    try {
      await callCommand("trigger_quota_sync");
    } finally {
      setTimeout(() => btn?.classList.remove("spinning"), 650);
    }
  }, options);

  const openAddModal = async () => {
    await setModal({ kind: "add", providerId: provider.id, draft: "", proxyDraft: "", proxyViaRelayDraft: false, proxyPoolIdDraft: "", proxyPoolNodeIdDraft: "", timezoneDraft: "", cookieDraft: "" });
  };
  document.querySelector("#add-account-btn")?.addEventListener("click", openAddModal, options);

  const cueAuthModal = modal.kind === "cue-auth" ? modal : null;
  const activeDirectTarget = (() => {
    if (cueAuthModal) {
      const pid = cueAuthModal.providerId ?? "cue";
      if (pid === "api" || pid === "cli") {
        const ext = findDirectExternalAgentById(state, cueAuthModal.uuid);
        return ext
          ? {
              providerId: pid as ProviderId,
              uuid: ext.id,
              displayName: ext.name,
              isExternal: true,
              externalAgent: ext,
            }
          : null;
      }
      const acc = state.accounts.find((a) => a.providerId === pid && a.uuid === cueAuthModal.uuid);
      return acc
        ? {
            providerId: acc.providerId,
            uuid: acc.uuid,
            displayName: acc.alias,
            isExternal: false,
            account: acc,
          }
        : null;
    }
    if (!state.activeAccount) return null;
    if (state.activeAccount.providerId === "api" || state.activeAccount.providerId === "cli") {
      const ext = findDirectExternalAgentById(state, state.activeAccount?.uuid);
      return ext
        ? {
            providerId: state.activeAccount.providerId,
            uuid: ext.id,
            displayName: ext.name,
            isExternal: true,
            externalAgent: ext,
          }
        : null;
    }
    const candidate = state.accounts.find(
      (a) =>
        a.providerId === state.activeAccount?.providerId &&
        a.uuid === state.activeAccount?.uuid
    );
    if (!candidate) return null;
    if (candidate.providerId === "cue" || candidate.providerId === "xiaodou" || usesNativeDirectStage(candidate)) {
      return {
        providerId: candidate.providerId,
        uuid: candidate.uuid,
        displayName: candidate.alias,
        isExternal: false,
        account: candidate,
      };
    }
    return null;
  })();

  if (activeDirectTarget) {
    const activeCueUuid = activeDirectTarget.uuid;
    const activeDirectPid = activeDirectTarget.providerId;
    const activeDraftKey = `${activeDirectPid}:${activeCueUuid}`;
    const runCueStageAction = async (fn: () => Promise<void>) => {
      if (cueStageBusy) return;
      cueStageBusy = true;
      cueStageError = "";
      rerenderPreservingScroll();
      try {
        await fn();
      } catch (err) {
        cueStageError = String(err);
      } finally {
        cueStageBusy = false;
        rerenderPreservingScroll();
      }
    };

    document.querySelector("#direct-search-toggle-btn")?.addEventListener("click", () => {
      directSearchRevision++;
      directSearchOpen = !directSearchOpen;
      if (!directSearchOpen) {
        directSearchQuery = "";
      }
      rerenderPreservingScroll();
      if (directSearchOpen) {
        document.querySelector<HTMLInputElement>("#direct-search-input")?.focus();
      }
    }, options);
    document.querySelector<HTMLInputElement>("#direct-search-input")?.addEventListener("input", (ev) => {
      directSearchRevision++;
      directSearchQuery = (ev.currentTarget as HTMLInputElement).value;
      rerenderPreservingScroll();
    }, options);
    document.querySelector("#direct-search-clear-btn")?.addEventListener("click", () => {
      directSearchOpen = false;
      directSearchQuery = "";
      rerenderPreservingScroll();
    }, options);
    document.querySelector("#direct-export-md-btn")?.addEventListener("click", () => {
      const chat = (state.cueDirectChats ?? []).find(
        (c) => (c.providerId ?? "cue") === activeDirectPid && c.accountUuid === activeCueUuid
      );
      if (!chat || chat.messages.length === 0) return;
      void exportConversationMarkdown(
        t("{0}-对话记录.md", activeDirectTarget.displayName),
        t("{0} 单聊记录", activeDirectTarget.displayName),
        chat.messages,
        `direct:${activeDirectPid}:${activeCueUuid}:${chat.activeTopicId ?? ""}`,
        (err) => {
          cueStageError = err;
          rerenderPreservingScroll();
        }
      );
    }, options);
    document.querySelectorAll<HTMLButtonElement>("[data-save-note-direct-id]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const mid = btn.dataset.saveNoteDirectId;
        const chat = (state.cueDirectChats ?? []).find(
          (c) => (c.providerId ?? "cue") === activeDirectPid && c.accountUuid === activeCueUuid
        );
        const msg = chat?.messages.find((m) => m.id === mid);
        if (!msg?.content?.trim()) return;
        const firstLine = msg.content
          .trim()
          .split(/\r?\n/)[0]
          .replace(/^#+\s*/, "")
          .slice(0, 36);
        try {
          snapshot = await invoke<ManagerSnapshot>("upsert_note", {
            id: null,
            title: firstLine || activeDirectTarget.displayName,
            content: msg.content.trim(),
            tags: [activeDirectPid],
            pinned: false,
            sourceLabel: activeDirectTarget.displayName,
          });
          snapshot.notice = t("已收藏到笔记本");
          rerenderPreservingScroll();
        } catch (err) {
          cueStageError = String(err);
          rerenderPreservingScroll();
        }
      }, options);
    });
    document.querySelectorAll<HTMLButtonElement>("[data-resend-direct-msg-id]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (cueDirectSending || switchingTopicKey === activeDraftKey) return;
        const mid = btn.dataset.resendDirectMsgId;
        const chat = (state.cueDirectChats ?? []).find(
          (c) => (c.providerId ?? "cue") === activeDirectPid && c.accountUuid === activeCueUuid
        );
        const msg = chat?.messages.find((m) => m.id === mid);
        if (!msg) return;
        const directScrollKey = `direct:${activeDirectPid}:${activeCueUuid}`;
        cueDirectSending = true;
        cueStageError = "";
        forceChatScrollBottomKeys.add(directScrollKey);
        rerenderPreservingScroll();
        try {
          const uploadAttachments = await rebuildAttachmentsFromMessageMedia(msg.media);
          if (!msg.content.trim() && uploadAttachments.length === 0) return;
          snapshot = await invoke<ManagerSnapshot>("send_direct_message", {
            providerId: activeDirectPid,
            uuid: activeCueUuid,
            content: msg.content,
            attachments: uploadAttachments.length > 0 ? uploadAttachments : undefined,
          });
          forceChatScrollBottomKeys.add(directScrollKey);
        } catch (err) {
          cueStageError = String(err);
        } finally {
          cueDirectSending = false;
          rerenderPreservingScroll();
        }
      }, options);
    });
    document.querySelector("#ext-direct-edit-btn")?.addEventListener("click", async () => {
      const ext = activeDirectTarget.externalAgent;
      if (!ext) return;
      if (ext.id === getLocalBrainChannelId(state)) {
        await openBrainModal("model");
        return;
      }
      await openExternalAgentsModal(ext);
    }, options);

    const loadDirectFiles = async (files?: FileList | File[]) => {
      if (switchingTopicKey === activeDraftKey) return;
      if (loadingDirectAttachments.has(activeDraftKey)) {
        showInlineNotice(t("正在读取附件，请稍后再试。"));
        return;
      }
      loadingDirectAttachments.add(activeDraftKey);
      cueStageError = "";
      const onError = (msg: string) => { cueStageError = msg; };
      try {
        if (files) await appendComposerFiles(files, directAttachedFiles, activeDraftKey, onError);
        else await pickDesktopComposerFiles(directAttachedFiles, activeDraftKey, "#direct-file-input", onError);
      } finally {
        loadingDirectAttachments.delete(activeDraftKey);
        if (activeDirectPid === "api" && activeCueUuid === getLocalBrainChannelId(state)) rerenderPreservingScroll();
      }
    };
    document.querySelector("#brain-asr-btn")?.addEventListener("click", async () => {
      if (loadingDirectAttachments.has(activeDraftKey) || switchingTopicKey || cueDirectSending) return;
      const original = cueDirectDrafts[activeDraftKey] ?? "";
      const link = original.match(/https?:\/\/[^\s，。！？]+/i)?.[0];
      loadingDirectAttachments.add(activeDraftKey);
      cueStageError = "";
      rerenderPreservingScroll();
      try {
        const { analyzeMedia, mediaDraft } = await import("./modules/operations/media");
        const result = await analyzeMedia(link);
        if (!result) return;
        const current = directAttachedFiles[activeDraftKey] ?? [];
        const frames = result.frames.slice(0,6-current.length);
        if (result.frames.length && !frames.length && !result.subtitle) throw Error("请先移除部分附件");
        const question = cueDirectDrafts[activeDraftKey] ?? "";
        const prompt = question.trim() === link ? "" : question;
        const next = mediaDraft(prompt, result.subtitle, frames.length > 0);
        directAttachedFiles[activeDraftKey] = [...current,...frames];
        cueDirectDrafts[activeDraftKey] = next;
        cueStageError = [result.warning, frames.length < result.frames.length ? "附件位置不足，仅保留部分画面" : ""].filter(Boolean).join(" · ");
      } catch(err) {
        cueStageError = String(err);
      } finally {
        loadingDirectAttachments.delete(activeDraftKey);
        rerenderPreservingScroll();
      }
    },options);
    const plusBtn = document.querySelector<HTMLButtonElement>("#direct-plus-btn");
    const plusMenu = document.querySelector<HTMLElement>("#direct-plus-menu");
    const closePlusMenu = () => {
      if (!plusMenu || plusMenu.hidden) return;
      plusMenu.hidden = true;
      plusBtn?.setAttribute("aria-expanded", "false");
    };
    plusBtn?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (!plusMenu) return;
      const nextHidden = !plusMenu.hidden;
      plusMenu.hidden = nextHidden;
      plusBtn.setAttribute("aria-expanded", String(!nextHidden));
    }, options);
    plusMenu?.addEventListener("click", () => {
      closePlusMenu();
    }, options);
    if (plusMenu) {
      document.addEventListener("pointerdown", (ev) => {
        if (plusMenu.hidden) return;
        const target = ev.target as Node | null;
        if (target && (plusMenu.contains(target) || plusBtn?.contains(target))) return;
        closePlusMenu();
      }, options);
      document.addEventListener("keydown", (ev) => {
        if (ev.key === "Escape") closePlusMenu();
      }, options);
    }
    const cliPicker = document.querySelector<HTMLElement>(".cli-model-picker");
    const cliTrigger = document.querySelector<HTMLButtonElement>("#cli-model-trigger");
    const cliPopover = document.querySelector<HTMLElement>("#cli-model-popover");
    const cliSearch = document.querySelector<HTMLInputElement>("#cli-model-search");
    const closeCliPopover = () => {
      if (!cliPopover || cliPopover.hidden) return;
      cliPopover.hidden = true;
      cliTrigger?.setAttribute("aria-expanded", "false");
    };
    cliTrigger?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (!cliPopover || !cliPicker) return;
      const nextHidden = !cliPopover.hidden;
      cliPopover.hidden = nextHidden;
      cliTrigger.setAttribute("aria-expanded", String(!nextHidden));
      if (!nextHidden) {
        const cmd = cliPicker.dataset.cliCmd ?? "";
        const workdir = cliPicker.dataset.cliWorkdir ?? "";
        const cached = cliModelsCache.get(cliModelsCacheKey(cmd, workdir));
        if (cmd && (!cached || cached.length === 0)) {
          requestCliModelsInBackground(cmd, workdir || null, true);
        }
        window.setTimeout(() => cliSearch?.focus(), 0);
      }
    }, options);
    cliSearch?.addEventListener("input", () => {
      if (!cliPopover) return;
      const q = cliSearch.value.trim().toLowerCase();
      cliPopover.querySelectorAll<HTMLElement>("[data-cli-pick-model]").forEach((row) => {
        const hay = row.dataset.searchText ?? "";
        row.hidden = Boolean(q) && !hay.includes(q);
      });
    }, options);
    cliPopover?.querySelector(".cli-picker-empty")?.addEventListener("click", () => {
      if (!cliPicker) return;
      const cmd = cliPicker.dataset.cliCmd ?? "";
      const workdir = cliPicker.dataset.cliWorkdir ?? "";
      if (cmd) requestCliModelsInBackground(cmd, workdir || null, true);
    }, options);
    cliPopover?.querySelectorAll<HTMLButtonElement>("[data-cli-pick-model]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const extId = cliPicker?.dataset.extId;
        const nextModel = btn.dataset.cliPickModel ?? "";
        const curEffort = cliPicker?.dataset.activeEffort || null;
        closeCliPopover();
        if (!extId) return;
        await callCommand("update_external_agent_model", {
          id: extId,
          model: nextModel,
          reasoningEffort: curEffort,
        });
      }, options);
    });
    const effortTrack = cliPopover?.querySelector<HTMLElement>(".cli-effort-track");
    if (effortTrack && cliPicker) {
      const efforts = (effortTrack.dataset.efforts ?? "").split(",").map((s) => s.trim()).filter(Boolean);
      if (efforts.length > 0) {
        const labelEl = cliPopover?.querySelector<HTMLElement>(".cli-effort-label");
        const triggerEffortEl = cliTrigger?.querySelector<HTMLElement>(".cli-trigger-effort");
        const dots = Array.from(effortTrack.querySelectorAll<HTMLElement>(".cli-effort-dot"));
        let dragging = false;
        let lastIdx = Math.max(0, efforts.indexOf(cliPicker.dataset.activeEffort ?? ""));
        const applyIdx = (clientX: number) => {
          const rect = effortTrack.getBoundingClientRect();
          const pad = 10;
          const usable = Math.max(1, rect.width - pad * 2);
          const ratio = Math.max(0, Math.min(1, (clientX - rect.left - pad) / usable));
          const idx = efforts.length > 1 ? Math.round(ratio * (efforts.length - 1)) : 0;
          lastIdx = idx;
          const pct = efforts.length > 1 ? (idx / (efforts.length - 1)) * 100 : 0;
          effortTrack.style.setProperty("--effort-pct", `${pct.toFixed(1)}%`);
          dots.forEach((d, i) => d.classList.toggle("active", i === idx));
          const shortText = formatEffortShort(efforts[idx]);
          if (labelEl) labelEl.textContent = shortText;
          if (triggerEffortEl) triggerEffortEl.textContent = shortText;
        };
        const commitEffort = async () => {
          const extId = cliPicker.dataset.extId;
          const curModel = cliPicker.dataset.activeModel ?? "";
          const nextEffort = efforts[lastIdx] || null;
          if (!extId || nextEffort === (cliPicker.dataset.activeEffort || null)) return;
          cliPicker.dataset.activeEffort = nextEffort ?? "";
          await callCommand("update_external_agent_model", {
            id: extId,
            model: curModel,
            reasoningEffort: nextEffort,
          });
        };
        effortTrack.addEventListener("pointerdown", (ev) => {
          ev.preventDefault();
          dragging = true;
          effortTrack.setPointerCapture(ev.pointerId);
          applyIdx(ev.clientX);
        }, options);
        effortTrack.addEventListener("pointermove", (ev) => {
          if (!dragging) return;
          applyIdx(ev.clientX);
        }, options);
        effortTrack.addEventListener("pointerup", (ev) => {
          if (!dragging) return;
          dragging = false;
          if (effortTrack.hasPointerCapture(ev.pointerId)) {
            effortTrack.releasePointerCapture(ev.pointerId);
          }
          applyIdx(ev.clientX);
          void commitEffort();
        }, options);
        effortTrack.addEventListener("pointercancel", () => {
          dragging = false;
        }, options);
      }
    }
    cliPopover?.querySelectorAll<HTMLButtonElement>("[data-cli-switch-agent]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const targetId = btn.dataset.cliSwitchAgent;
        closeCliPopover();
        if (!targetId || targetId === cliPicker?.dataset.extId) return;
        await callCommand("switch_account", { providerId: "cli", uuid: targetId });
      }, options);
    });
    if (cliPopover) {
      document.addEventListener("pointerdown", (ev) => {
        if (cliPopover.hidden) return;
        const target = ev.target as Node | null;
        if (target && (cliPopover.contains(target) || cliTrigger?.contains(target))) return;
        closeCliPopover();
      }, options);
      document.addEventListener("keydown", (ev) => {
        if (ev.key === "Escape") closeCliPopover();
      }, options);
    }
    const videoInput = document.querySelector<HTMLInputElement>("#brain-video-input");
    document.querySelector("#brain-video-btn")?.addEventListener("click", () => videoInput?.click(), options);
    videoInput?.addEventListener("change", () => {
      const file = videoInput.files?.[0];
      videoInput.value = "";
      if (file && isVideo(file.name, file.type)) {
        showInlineNotice("正在本机抽取视频画面…");
        void loadDirectFiles([file]);
      }
    }, options);
    document.querySelector("#direct-attach-btn")?.addEventListener("click", () => {
      void loadDirectFiles();
    }, options);
    document.querySelector<HTMLInputElement>("#direct-file-input")?.addEventListener("change", (ev) => {
      const input = ev.currentTarget as HTMLInputElement;
      const picked = Array.from(input.files ?? []);
      input.value = "";
      if (picked.length > 0) {
        void loadDirectFiles(picked);
      }
    }, options);
    document.querySelectorAll<HTMLButtonElement>("[data-remove-attach-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (loadingDirectAttachments.has(activeDraftKey)) return;
        const idx = Number(btn.dataset.removeAttachIdx ?? "-1");
        const arr = directAttachedFiles[activeDraftKey] ?? [];
        if (idx >= 0 && idx < arr.length) {
          arr.splice(idx, 1);
          directAttachedFiles[activeDraftKey] = arr;
          rerenderPreservingScroll();
        }
      }, options);
    });

    document.querySelector("#cue-browser-login-btn")?.addEventListener("click", () => {
      void runCueStageAction(async () => {
        snapshot = await invoke<ManagerSnapshot>("start_cue_browser_login", {
          uuid: activeCueUuid,
        });
      });
    }, options);

    document.querySelector("#cue-open-ext-btn")?.addEventListener("click", async () => {
      try {
        await invoke<void>("open_external_url", {
          url: "https://cue.im/login",
        });
      } catch (err) {
        cueStageError = String(err);
        rerenderPreservingScroll();
      }
    }, options);

    const cueTokenInput = document.querySelector<HTMLTextAreaElement>("#cue-token-input");
    cueTokenInput?.addEventListener("input", () => {
      cueTokenDraft = cueTokenInput.value;
      cueStageError = "";
    }, options);

    document.querySelector("#cue-import-token-btn")?.addEventListener("click", () => {
      const raw = cueTokenDraft.trim();
      if (!raw) {
        cueStageError = t("请先粘贴 Cue Token、回调链接或 Cookie");
        rerenderPreservingScroll();
        return;
      }
      void runCueStageAction(async () => {
        snapshot = await invoke<ManagerSnapshot>("import_cue_token_or_cookies", {
          uuid: activeCueUuid,
          rawInput: raw,
        });
        cueTokenDraft = "";
        cueShowTokenPaste = false;
      });
    }, options);

    document.querySelector("#cue-toggle-paste-btn")?.addEventListener("click", () => {
      cueShowTokenPaste = !cueShowTokenPaste;
      cueStageError = "";
      rerenderPreservingScroll();
    }, options);

    document.querySelector("#cue-refresh-status-btn")?.addEventListener("click", () => {
      void runCueStageAction(async () => {
        if (activeDirectPid === "cue") {
          snapshot = await invoke<ManagerSnapshot>("refresh_cue_account_status", {
            uuid: activeCueUuid,
          });
        } else {
          snapshot = await invoke<ManagerSnapshot>("reload_account", {
            providerId: activeDirectPid,
            uuid: activeCueUuid,
          });
        }
      });
    }, options);

    const switchBackToWebView = async () => {
      if (modal.kind === "cue-auth") {
        await setModal({ kind: "none" });
      }
      const myGen = ++navSwitchGen;
      await runCueStageAction(async () => {
        const nextSnap = await invoke<ManagerSnapshot>("set_account_lightweight_chat", {
          providerId: activeDirectPid,
          uuid: activeCueUuid,
          enabled: false,
        });
        if (myGen !== navSwitchGen) return;
        snapshot = nextSnap;
        syncViewModeFromSnapshot(snapshot);
      });
    };

    document.querySelector("#direct-switch-webview-btn")?.addEventListener("click", () => {
      void switchBackToWebView();
    }, options);
    document.querySelectorAll<HTMLButtonElement>(".direct-switch-webview-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        void switchBackToWebView();
      }, options);
    });

    document.querySelectorAll<HTMLButtonElement>("[data-direct-retry-msg-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const msgId = btn.dataset.directRetryMsgId ?? "";
        if (!msgId) return;
        void runCueStageAction(async () => {
          snapshot = await invoke<ManagerSnapshot>("retry_direct_message", {
            providerId: activeDirectPid,
            uuid: activeCueUuid,
            msgId,
          });
        });
      }, options);
    });
    document.querySelectorAll<HTMLButtonElement>("[data-approve-msg-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const msgId = btn.dataset.approveMsgId ?? "";
        const decision = btn.dataset.approveDecision ?? "";
        if (!msgId || !decision) return;
        void runCueStageAction(async () => {
          snapshot = await invoke<ManagerSnapshot>("resolve_direct_approval", {
            providerId: activeDirectPid,
            uuid: activeCueUuid,
            msgId,
            decision,
          });
        });
      }, options);
    });

    document.querySelector("#cue-goto-group-btn")?.addEventListener("click", async () => {
      if (modal.kind === "cue-auth") {
        await setModal({ kind: "none" });
      }
      if (isMobilePlatform(state.platform)) {
        mobileTab = "messages";
        mobileGroupListOpen = true;
      }
      viewMode = "groups";
      rerenderPreservingScroll();
    }, options);

    document.querySelector("#cue-cancel-waiting-btn")?.addEventListener("click", async () => {
      try {
        snapshot = await invoke<ManagerSnapshot>("cancel_cue_browser_waiting", {
          uuid: activeCueUuid,
        });
        cueStageError = "";
      } catch (err) {
        cueStageError = String(err);
      }
      rerenderPreservingScroll();
    }, options);

    document.querySelector("#cue-toggle-paste-btn-close")?.addEventListener("click", () => {
      cueShowTokenPaste = false;
      cueStageError = "";
      rerenderPreservingScroll();
    }, options);

    document.querySelector("#cue-logout-btn")?.addEventListener("click", () => {
      void runCueStageAction(async () => {
        snapshot = await invoke<ManagerSnapshot>("logout_cue_account", {
          uuid: activeCueUuid,
        });
      });
    }, options);

    document.querySelector("#cue-sync-agents-btn")?.addEventListener("click", () => {
      void runCueStageAction(async () => {
        snapshot = await invoke<ManagerSnapshot>("sync_cue_agents", {
          uuid: activeCueUuid,
        });
      });
    }, options);

    document.querySelector("#cue-toggle-role-form-btn")?.addEventListener("click", () => {
      cueRoleComposerOpen = !cueRoleComposerOpen;
      cueStageError = "";
      rerenderPreservingScroll();
    }, options);

    document.querySelector("#cue-role-cancel-btn")?.addEventListener("click", () => {
      cueRoleComposerOpen = false;
      cueRoleNameDraft = "";
      cueRoleSessionDraft = "";
      cueRolePromptDraft = "";
      rerenderPreservingScroll();
    }, options);

    document.querySelector<HTMLInputElement>("#cue-role-name-input")?.addEventListener("input", (ev) => {
      cueRoleNameDraft = (ev.currentTarget as HTMLInputElement).value;
    }, options);
    document.querySelector<HTMLSelectElement>("#cue-role-session-select")?.addEventListener("change", (ev) => {
      cueRoleSessionDraft = (ev.currentTarget as HTMLSelectElement).value;
    }, options);
    document.querySelector<HTMLTextAreaElement>("#cue-role-prompt-input")?.addEventListener("input", (ev) => {
      cueRolePromptDraft = (ev.currentTarget as HTMLTextAreaElement).value;
    }, options);

    document.querySelector("#cue-role-save-btn")?.addEventListener("click", () => {
      const roleName = cueRoleNameDraft.trim();
      if (!roleName) {
        cueStageError = t("角色名称不能为空");
        rerenderPreservingScroll();
        return;
      }
      void runCueStageAction(async () => {
        if (!await changeDirectTopic(state, "cue", activeCueUuid, {
          run: () => invoke<ManagerSnapshot>("save_cue_custom_role", {
            uuid: activeCueUuid,
            roleId: null,
            name: roleName,
            sessionUid: cueRoleSessionDraft.trim() || null,
            rolePrompt: cueRolePromptDraft.trim() || null,
          }),
        })) return;
        cueRoleComposerOpen = false;
        cueRoleNameDraft = "";
        cueRoleSessionDraft = "";
        cueRolePromptDraft = "";
      });
    }, options);

    document.querySelectorAll<HTMLButtonElement>("[data-select-cue-agent]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const agentUid = btn.dataset.selectCueAgent;
        if (!agentUid) return;
        void runCueStageAction(async () => {
          await changeDirectTopic(state, "cue", activeCueUuid, {
            run: () => invoke<ManagerSnapshot>("select_cue_agent", {
              uuid: activeCueUuid,
              agentUid,
            }),
          });
        });
      }, options);
    });

    document.querySelectorAll<HTMLButtonElement>("[data-delete-cue-role]").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const roleId = btn.dataset.deleteCueRole;
        if (!roleId) return;
        void runCueStageAction(async () => {
          await changeDirectTopic(state, "cue", activeCueUuid, {
            deleting: roleId,
            run: () => invoke<ManagerSnapshot>("delete_cue_custom_role", {
              uuid: activeCueUuid,
              roleId,
            }),
          });
        });
      }, options);
    });

    document.querySelector("#xiaodou-logout-btn")?.addEventListener("click", () => {
      void runCueStageAction(async () => {
        clearXiaodouAuthDrafts();
        snapshot = await invoke<ManagerSnapshot>("logout_xiaodou_account", {
          uuid: activeCueUuid,
        });
      });
    }, options);

    document.querySelectorAll<HTMLButtonElement>("[data-xiaodou-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tab = btn.dataset.xiaodouTab as "sms" | "qr" | "cookie" | undefined;
        if (!tab || xiaodouLoginTab === tab) return;
        xiaodouLoginTab = tab;
        cueStageError = "";
        rerenderPreservingScroll();
      }, options);
    });

    document.querySelector("#xiaodou-sso-login-btn")?.addEventListener("click", () => {
      void runCueStageAction(async () => {
        snapshot = await invoke<ManagerSnapshot>("open_xiaodou_sso_login", {
          uuid: activeCueUuid,
        });
        xiaodouSmsHint = t("已打开小豆官方认证窗口，完成手机号验证码登录后将自动同步");
      });
    }, options);

    document.querySelector("#xiaodou-check-login-btn")?.addEventListener("click", () => {
      void runCueStageAction(async () => {
        snapshot = await invoke<ManagerSnapshot>("check_xiaodou_login_status", {
          uuid: activeCueUuid,
        });
        const synced = snapshot.accounts.find(
          (a) => a.providerId === "xiaodou" && a.uuid === activeCueUuid
        );
        if (synced?.authState === "authenticated") {
          clearXiaodouAuthDrafts();
        }
      });
    }, options);

    document.querySelector("#xiaodou-qr-refresh-btn")?.addEventListener("click", () => {
      void loadXiaodouQrCode(activeCueUuid);
    }, options);

    const xdCookieInput = document.querySelector<HTMLTextAreaElement>("#xiaodou-cookie-input");
    xdCookieInput?.addEventListener("input", () => {
      xiaodouCookieDraft = xdCookieInput.value;
      cueStageError = "";
    }, options);

    document.querySelector("#xiaodou-import-cookie-btn")?.addEventListener("click", () => {
      const raw = xiaodouCookieDraft.trim();
      if (!raw) {
        cueStageError = t("请先粘贴包含 sessionid / sid_tt 的 Cookie");
        rerenderPreservingScroll();
        return;
      }
      void runCueStageAction(async () => {
        snapshot = await invoke<ManagerSnapshot>("import_account_cookies", {
          providerId: "xiaodou",
          uuid: activeCueUuid,
          rawCookies: raw,
        });
        clearXiaodouAuthDrafts();
      });
    }, options);

    document.querySelector("#dot-browser-login-btn")?.addEventListener("click", () => {
      void runCueStageAction(async () => {
        snapshot = await invoke<ManagerSnapshot>("start_dot_browser_login", {
          uuid: activeCueUuid,
        });
      });
    }, options);

    document.querySelector("#dot-cancel-waiting-btn")?.addEventListener("click", () => {
      void runCueStageAction(async () => {
        snapshot = await invoke<ManagerSnapshot>("cancel_dot_browser_login", {
          uuid: activeCueUuid,
        });
      });
    }, options);

    document.querySelector("#dot-copy-oauth-url-btn")?.addEventListener("click", async () => {
      const url = snapshot?.dotOauthAuthorizeUrl;
      if (!url) return;
      try {
        await navigator.clipboard.writeText(url);
        if (snapshot) {
          snapshot = { ...snapshot, notice: t("已复制 OpenAI 授权链接，可粘贴到无痕窗口登录") };
          rerenderPreservingScroll();
        }
      } catch (err) {
        cueStageError = String(err);
        rerenderPreservingScroll();
      }
    }, options);

    document.querySelector("#dot-toggle-paste-btn")?.addEventListener("click", () => {
      dotShowManualPaste = !dotShowManualPaste;
      cueStageError = "";
      rerenderPreservingScroll();
    }, options);

    const dotCallbackInput = document.querySelector<HTMLTextAreaElement>("#dot-callback-input");
    dotCallbackInput?.addEventListener("input", () => {
      dotCallbackDraft = dotCallbackInput.value;
      cueStageError = "";
    }, options);

    document.querySelector("#dot-complete-callback-btn")?.addEventListener("click", () => {
      const raw = dotCallbackDraft.trim();
      if (!raw) {
        cueStageError = t("请先粘贴回调 URL 或 OpenAI Access Token");
        rerenderPreservingScroll();
        return;
      }
      void runCueStageAction(async () => {
        snapshot = await invoke<ManagerSnapshot>("complete_dot_oauth_callback", {
          uuid: activeCueUuid,
          input: raw,
        });
        dotCallbackDraft = "";
        dotShowManualPaste = false;
      });
    }, options);

    document.querySelector("#dot-logout-btn")?.addEventListener("click", () => {
      void runCueStageAction(async () => {
        dotCallbackDraft = "";
        dotShowManualPaste = false;
        snapshot = await invoke<ManagerSnapshot>("logout_dot_account", {
          uuid: activeCueUuid,
        });
      });
    }, options);

    const cueDirectInput = document.querySelector<HTMLTextAreaElement>("#cue-direct-input");
    document.querySelector("#direct-agent-btn")?.addEventListener("click", () => {
      const agent = activeDirectPid === "api"
        ? (activeCueUuid === getLocalBrainChannelId(state) ? "brain" : activeCueUuid)
        : activeDraftKey;
      queueChatDraft({ input: cueDirectInput?.value ?? "", agent });
      selectWorkspaceTab("agents");
    }, options);
    const directFeed = document.querySelector<HTMLElement>(`.group-messages[data-chat-scroll-key="direct:${CSS.escape(activeDraftKey)}"]`);
    directFeed?.addEventListener("click", event => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-follow-up]");
      const query = button?.dataset.followUp;
      if (!query || !cueDirectInput || cueDirectInput.disabled || cueDirectInput.readOnly) return;
      cueDirectInput.value = appendFollowUp(cueDirectInput.value, query);
      cueDirectInput.dispatchEvent(new Event("input", { bubbles: true }));
      cueDirectInput.focus();
    }, options);
    const submitCueDirect = async () => {
      if (loadingDirectAttachments.has(activeDraftKey) || cueDirectSending || switchingTopicKey === activeDraftKey || document.querySelector<HTMLButtonElement>("#cue-direct-send-btn")?.disabled) return;
      if (activeDirectPid === "gemini" && geminiModeRequest?.uuid === activeCueUuid) {
        const pending = geminiModeRequest.result;
        try {
          await pending;
        } catch {
          showInlineNotice(t("请先重新检测 Gemini 模式"));
          return;
        }
        if (pending !== geminiModeRequest?.result || options.signal.aborted || cueDirectSending) return;
      }
      const baseText = (cueDirectInput?.value ?? cueDirectDrafts[activeDraftKey] ?? "").trim();
      const files = directAttachedFiles[activeDraftKey] ?? [];
      if (!baseText && files.length === 0) return;
      const uploadAllAsBinary = activeDirectPid === "muse" || activeDirectPid === "gemini";
      const textFiles = uploadAllAsBinary ? [] : files.filter((f) => !f.isBinary && f.textContent != null);
      const binFiles = uploadAllAsBinary
        ? files.filter((f) => f.dataBase64 != null || f.textContent != null || Boolean(f.localPath))
        : files.filter((f) => f.isBinary && (f.dataBase64 != null || Boolean(f.localPath)));
      const attachBlock = textFiles
        .map((f) => {
          const ext = f.name.includes(".") ? f.name.split(".").pop()?.toLowerCase() ?? "text" : "text";
          return `${t("[附件: {0}]", f.name)}\n\`\`\`${ext}\n${(f.textContent ?? "").trimEnd()}\n\`\`\``;
        })
        .join("\n\n");
      const context = frameContext(binFiles);
      if (activeDirectPid === "api" && activeCueUuid === getLocalBrainChannelId(state) && baseText.length + attachBlock.length + context.length > 59500) {
        cueStageError = "当前内容过长，请分段发送字幕";
        rerenderPreservingScroll();
        return;
      }
      const text = [baseText || (context && VIDEO_PROMPT), attachBlock, context].filter(Boolean).join("\n\n");
      const directScrollKey = `direct:${activeDirectPid}:${activeCueUuid}`;
      cueDirectSending = true;
      cueStageError = "";
      forceChatScrollBottomKeys.add(directScrollKey);
      rerenderPreservingScroll();
      try {
        const uploadAttachments = await buildUploadAttachmentsWithPdfText(binFiles);
        snapshot = await invoke<ManagerSnapshot>("send_direct_message", {
          providerId: activeDirectPid,
          uuid: activeCueUuid,
          content: text,
          attachments: uploadAttachments.length > 0 ? uploadAttachments : undefined,
        });
        forceChatScrollBottomKeys.add(directScrollKey);
        cueDirectDrafts[activeDraftKey] = "";
        directAttachedFiles[activeDraftKey] = [];
      } catch (err) {
        cueStageError = String(err);
      } finally {
        cueDirectSending = false;
        rerenderPreservingScroll();
      }
    };

    autoResizeComposerTextarea(cueDirectInput);
    cueDirectInput?.addEventListener("input", () => {
      cueDirectDrafts[activeDraftKey] = cueDirectInput.value;
      autoResizeComposerTextarea(cueDirectInput);
    }, options);
    cueDirectInput?.addEventListener("dragover", (e) => {
      e.preventDefault();
    }, options);
    cueDirectInput?.addEventListener("drop", (e) => {
      if (e.dataTransfer?.files?.length) {
        e.preventDefault();
        void loadDirectFiles(e.dataTransfer.files);
      }
    }, options);
    cueDirectInput?.addEventListener("paste", (e) => {
      const pasted = extractClipboardFiles(e.clipboardData);
      if (pasted.length > 0) {
        e.preventDefault();
        void loadDirectFiles(pasted);
      }
    }, options);
    const cueSlashCtrl = bindSlashTemplateMenu(
      cueDirectInput,
      document.querySelector<HTMLElement>("#direct-slash-menu"),
      (nextVal) => {
        cueDirectDrafts[activeDraftKey] = nextVal;
        autoResizeComposerTextarea(cueDirectInput);
      }
    );
    cueDirectInput?.addEventListener("keydown", (e) => {
      if (isImeComposingKeyEvent(e) || e.defaultPrevented) return;
      if (e.key === "Enter" && e.shiftKey) return;
      if (cueSlashCtrl.handleKeyDown(e)) {
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        if (!e.repeat) void submitCueDirect();
      }
    }, options);
    document.querySelector("#cue-direct-send-btn")?.addEventListener("click", () => {
      void submitCueDirect();
    }, options);
    document.querySelector("#direct-topics-toggle-btn")?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      directTopicsOpen = !directTopicsOpen;
      rerenderPreservingScroll();
    }, options);
    document.querySelector("#direct-topics-close-btn")?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      directTopicsOpen = false;
      rerenderPreservingScroll();
    }, options);
    document.querySelectorAll<HTMLElement>("[data-switch-topic-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const topicId = btn.dataset.switchTopicId;
        if (!topicId) return;
        directTopicsOpen = false;
        void runCueStageAction(async () => {
          await changeDirectTopic(state, activeDirectPid, activeCueUuid, topicId);
        });
      }, options);
    });
    document.querySelectorAll<HTMLElement>("[data-delete-topic-id]").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const topicId = btn.dataset.deleteTopicId;
        if (!topicId) return;
        void runCueStageAction(async () => {
          await deleteDirectTopic(activeDirectPid, activeCueUuid, topicId);
        });
      }, options);
    });
    document.querySelector("#cue-direct-new-topic-btn")?.addEventListener("click", () => {
      directTopicsOpen = false;
      void runCueStageAction(async () => {
        await changeDirectTopic(state, activeDirectPid, activeCueUuid);
      });
    }, options);
  }

  ensureXiaodouQrLifecycle(activeDirectTarget);

  const activeHarkUuid =
    provider.id === "hark" && state.activeAccount?.providerId === "hark"
      ? state.activeAccount.uuid
      : null;

  if (activeHarkUuid) {
    const runHarkStageAction = async (fn: () => Promise<void>) => {
      if (harkStageBusy) return;
      harkStageBusy = true;
      harkStageError = "";
      rerenderPreservingScroll();
      try {
        await fn();
      } catch (err) {
        harkStageError = String(err);
      } finally {
        harkStageBusy = false;
        rerenderPreservingScroll();
      }
    };

    document.querySelector("#hark-reopen-browser-btn")?.addEventListener("click", () => {
      void runHarkStageAction(async () => {
        snapshot = await invoke<ManagerSnapshot>("reopen_hark_browser_login", {
          uuid: activeHarkUuid,
        });
      });
    }, options);

    document.querySelector("#hark-cancel-waiting-btn")?.addEventListener("click", () => {
      void runHarkStageAction(async () => {
        snapshot = await invoke<ManagerSnapshot>("cancel_hark_browser_waiting", {
          uuid: activeHarkUuid,
        });
      });
    }, options);
  }

  document.querySelector("#dismiss-notice-btn")?.addEventListener("click", () => {
    dismissDesktopNoticeNow();
  }, options);

  const topToastEl = document.querySelector("#wx-top-toast");
  if (topToastEl) {
    topToastEl.addEventListener("mouseenter", () => {
      desktopNoticeHovering = true;
      clearDesktopNoticeTimer();
    }, options);
    topToastEl.addEventListener("mouseleave", () => {
      desktopNoticeHovering = false;
      const cur = snapshot?.notice?.trim();
      if (cur) {
        scheduleDesktopNoticeDismiss(cur);
      }
    }, options);
  }

  const toastEl = document.querySelector("#download-toast");
  if (toastEl) {
    toastEl.addEventListener("mouseenter", () => {
      clearDownloadToastTimer();
    }, options);
    toastEl.addEventListener("mouseleave", () => {
      scheduleDownloadToastDismiss();
    }, options);
  }
  document.querySelector<HTMLButtonElement>("#download-reveal-btn")?.addEventListener("click", async (ev) => {
    const rawId = (ev.currentTarget as HTMLButtonElement).dataset.downloadId;
    const downloadId = rawId ? Number(rawId) : NaN;
    if (!Number.isFinite(downloadId)) return;
    try {
      await invoke<void>("reveal_downloaded_file", { downloadId });
    } catch (err) {
      if (snapshot) {
        snapshot = { ...snapshot, notice: String(err) };
        rerenderPreservingScroll();
      }
    }
  }, options);
  document.querySelector("#download-close-btn")?.addEventListener("click", () => {
    clearDownloadToastTimer();
    downloadToast = null;
    rerenderPreservingScroll();
  }, options);

  document.querySelector("#check-update-btn")?.addEventListener("click", async () => {
    if (modal.kind !== "none") return;
    if (!isMobilePlatform(state.platform)) {
      await openSettingsModal("update");
      return;
    }
    await setModal({ kind: "update" });
    await checkUpdateIfStale();
  }, options);

  document.querySelectorAll<HTMLInputElement>("[data-update-pref]").forEach((input) => {
    input.addEventListener("change", () => {
      if (!saveUpdateSetting(input.dataset.updatePref!, String(input.checked))) {
        input.checked = !input.checked;
        updateState.error = t("无法保存更新偏好");
        rerenderPreservingScroll();
      } else if (input.dataset.updatePref === downloadKey && input.checked && shouldDownloadUpdate(updateState.result)) {
        void prefetchDesktopUpdate();
      }
    }, options);
  });

  document.querySelector("#update-recheck-btn")?.addEventListener("click", async () => {
    await runCheckForUpdates(false);
  }, options);

  document.querySelector("#update-download-btn")?.addEventListener("click", prefetchDesktopUpdate, options);
  document.querySelector("#update-install-btn")?.addEventListener("click", async () => {
    await runDownloadAndInstall();
  }, options);

  document.querySelectorAll<HTMLElement>("[data-resolve-uuid]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const uuid = btn.dataset.resolveUuid;
      const keepProviderId = btn.dataset.resolveProvider;
      if (uuid && keepProviderId) {
        await callCommand("resolve_uuid_conflict", { keepProviderId, uuid });
      }
    }, options);
  });

  document.querySelectorAll<HTMLButtonElement>("[data-copy-cookie-uuid]").forEach((button) => {
    let feedbackTimer: number | undefined;
    button.addEventListener("click", async (event) => {
      event.stopPropagation();
      const uuid = button.dataset.copyCookieUuid;
      if (!uuid) return;
      const targetPid = resolveElementProviderId(button, provider.id);
      const copyKey = `${targetPid}:${uuid}`;
      if (copyingCookies.has(copyKey)) return;
      copyingCookies.add(copyKey);
      window.clearTimeout(feedbackTimer);
      const isIconBtn = button.classList.contains("copy-cookie-btn");
      const defaultText = button.dataset.origLabel ?? (button.textContent?.trim() || t("复制 Cookie"));
      if (!isIconBtn && !button.dataset.origLabel) {
        button.dataset.origLabel = defaultText;
      }
      button.classList.remove("copied");
      button.dataset.copyLabel = t("复制中…");
      if (!isIconBtn) button.textContent = t("复制中…");
      try {
        await invoke<void>("copy_account_cookie", { providerId: targetPid, uuid });
        button.dataset.copyLabel = t("已复制 Cookie");
        if (!isIconBtn) button.textContent = t("已复制 Cookie");
        button.classList.add("copied");
        feedbackTimer = window.setTimeout(() => {
          button.classList.remove("copied");
          button.dataset.copyLabel = t("复制 Cookie");
          if (!isIconBtn) button.textContent = defaultText;
        }, 1800);
      } catch (err) {
        button.dataset.copyLabel = t("复制 Cookie");
        if (!isIconBtn) button.textContent = defaultText;
        if (snapshot) {
          snapshot = { ...snapshot, notice: String(err) };
          rerenderPreservingScroll();
        }
      } finally {
        copyingCookies.delete(copyKey);
      }
    }, options);
  });

  document.querySelectorAll<HTMLElement>("[data-reload-uuid]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const uuid = btn.dataset.reloadUuid;
      if (!uuid) return;
      const targetPid = resolveElementProviderId(btn, provider.id);
      const isActive =
        snapshot?.activeAccount?.providerId === targetPid &&
        snapshot?.activeAccount?.uuid === uuid;
      const optimistic =
        isActive && isMobilePlatform(snapshot?.platform)
          ? { providerId: targetPid, uuid }
          : null;
      await callCommand("reload_account", { providerId: targetPid, uuid }, optimistic);
    }, options);
  });

  document.querySelectorAll<HTMLElement>("[data-relogin-uuid]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const uuid = btn.dataset.reloginUuid;
      if (!uuid) return;
      const targetPid = resolveElementProviderId(btn, provider.id);
      await callCommand(
        "clear_account_data",
        { providerId: targetPid, uuid },
        { providerId: targetPid, uuid }
      );
    }, options);
  });

  document.querySelectorAll<HTMLElement>("[data-rename-uuid]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const uuid = btn.dataset.renameUuid;
      const targetPid = resolveElementProviderId(btn, provider.id);
      const acc = state.accounts.find((a) => a.providerId === targetPid && a.uuid === uuid);
      if (acc) {
        await editChatAccount(acc);
      }
    }, options);
  });

  document.querySelectorAll<HTMLButtonElement>("[data-toggle-lightweight-uuid]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const uuid = btn.dataset.toggleLightweightUuid;
      if (!uuid) return;
      const targetPid = resolveElementProviderId(btn, provider.id);
      const enabled = btn.dataset.lightweightEnabled !== "1";
      cueStageError = "";
      await callCommand("set_account_lightweight_chat", {
        providerId: targetPid,
        uuid,
        enabled,
      });
    }, options);
  });

  document.querySelectorAll<HTMLElement>("[data-remove-uuid]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const uuid = btn.dataset.removeUuid;
      const targetPid = resolveElementProviderId(btn, provider.id);
      const acc = state.accounts.find((a) => a.providerId === targetPid && a.uuid === uuid);
      if (acc) {
        await setModal({ kind: "remove", account: acc });
      }
    }, options);
  });

  document.querySelectorAll<HTMLElement>(".row-ops").forEach((ops) => {
    ops.addEventListener("click", (ev) => {
      ev.stopPropagation();
    }, options);
  });

  if (desktopTab === "contacts" || isMobile) {
  document.querySelectorAll<HTMLButtonElement>("[data-move-provider-id]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      if (modal.kind !== "none" || state.conflicts.length > 0) return;
      const pid = btn.dataset.moveProviderId;
      const dir = btn.dataset.moveDir;
      if (!pid || (dir !== "up" && dir !== "down")) return;
      const enabledIds = state.providers.filter((p) => !isUnsupportedProvider(p)).map((p) => p.id);
      const disabledIds = state.providers.filter(isUnsupportedProvider).map((p) => p.id);
      const idx = enabledIds.indexOf(pid as ProviderId);
      if (idx === -1) return;
      const targetIdx = dir === "up" ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= enabledIds.length) return;
      [enabledIds[idx], enabledIds[targetIdx]] = [enabledIds[targetIdx], enabledIds[idx]];
      await callCommand("reorder_providers", {
        orderedProviderIds: [...enabledIds, ...disabledIds],
      });
    }, options);
  });

  document.querySelectorAll<HTMLButtonElement>("[data-move-uuid]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      if (modal.kind !== "none" || state.conflicts.length > 0) return;
      const uuid = btn.dataset.moveUuid;
      const dir = btn.dataset.moveDir;
      if (!uuid || (dir !== "up" && dir !== "down")) return;
      const targetPid = resolveElementProviderId(btn, provider.id);
      const ordered = state.accounts
        .filter((a) => a.providerId === targetPid)
        .map((a) => a.uuid);
      const idx = ordered.indexOf(uuid);
      if (idx === -1) return;
      const targetIdx = dir === "up" ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= ordered.length) return;
      [ordered[idx], ordered[targetIdx]] = [ordered[targetIdx], ordered[idx]];
      await callCommand("reorder_accounts", {
        providerId: targetPid,
        orderedUuids: ordered,
      });
    }, options);
  });

  document.querySelectorAll<HTMLElement>("[data-switch-uuid]:not(.wx-chat-row)").forEach((row) => {
    row.addEventListener("dragstart", (ev) => {
      if (
        row.getAttribute("draggable") !== "true" ||
        isMobilePlatform(state.platform) ||
        modal.kind !== "none" ||
        state.conflicts.length > 0 ||
        busy
      ) {
        ev.preventDefault();
        return;
      }
      const uuid = row.dataset.switchUuid;
      if (!uuid) {
        ev.preventDefault();
        return;
      }
      draggingAccountUuid = uuid;
      draggingAccountProviderId = resolveElementProviderId(row, provider.id);
      if (ev.dataTransfer) {
        ev.dataTransfer.effectAllowed = "move";
        ev.dataTransfer.setData("text/plain", uuid);
      }
      requestAnimationFrame(() => row.classList.add("dragging"));
    }, options);

    row.addEventListener("dragover", (ev) => {
      if (!draggingAccountUuid || !draggingAccountProviderId) return;
      const targetUuid = row.dataset.switchUuid;
      const targetPid = resolveElementProviderId(row, provider.id);
      if (!targetUuid || targetUuid === draggingAccountUuid || targetPid !== draggingAccountProviderId) return;
      ev.preventDefault();
      if (ev.dataTransfer) {
        ev.dataTransfer.dropEffect = "move";
      }
      const rect = row.getBoundingClientRect();
      const insertBefore = ev.clientY < rect.top + rect.height / 2;
      row.classList.toggle("drag-over-top", insertBefore);
      row.classList.toggle("drag-over-bottom", !insertBefore);
    }, options);

    row.addEventListener("dragleave", (ev) => {
      if (row.contains(ev.relatedTarget as Node | null)) return;
      row.classList.remove("drag-over-top", "drag-over-bottom");
    }, options);

    row.addEventListener("drop", async (ev) => {
      if (!draggingAccountUuid || !draggingAccountProviderId) return;
      ev.preventDefault();
      ev.stopPropagation();
      const srcUuid = draggingAccountUuid;
      const targetPid = draggingAccountProviderId;
      const targetUuid = row.dataset.switchUuid;
      const rowPid = resolveElementProviderId(row, provider.id);
      const insertBefore = row.classList.contains("drag-over-top");
      row.classList.remove("drag-over-top", "drag-over-bottom");
      if (!targetUuid || targetUuid === srcUuid || rowPid !== targetPid) return;
      const ordered = state.accounts
        .filter((a) => a.providerId === targetPid)
        .map((a) => a.uuid);
      const fromIdx = ordered.indexOf(srcUuid);
      if (fromIdx === -1) return;
      ordered.splice(fromIdx, 1);
      const toIdx = ordered.indexOf(targetUuid);
      if (toIdx === -1) return;
      ordered.splice(insertBefore ? toIdx : toIdx + 1, 0, srcUuid);
      draggingAccountUuid = null;
      draggingAccountProviderId = null;
      await callCommand("reorder_accounts", {
        providerId: targetPid,
        orderedUuids: ordered,
      });
    }, options);

    row.addEventListener("dragend", () => {
      draggingAccountUuid = null;
      draggingAccountProviderId = null;
      document
        .querySelectorAll<HTMLElement>(".account-row.dragging, .account-row.drag-over-top, .account-row.drag-over-bottom")
        .forEach((el) => {
          el.classList.remove("dragging", "drag-over-top", "drag-over-bottom");
        });
    }, options);
  });
  }

  document.querySelectorAll<HTMLElement>("[data-switch-uuid]").forEach((row) => {
    row.onmouseenter = () => {
      clearHoverPrewarmTimer();
      if (isMobilePlatform(state.platform) || modal.kind !== "none" || busy) return;
      const uuid = row.dataset.switchUuid;
      if (!uuid) return;
      const targetPid = resolveElementProviderId(row, provider.id);
      if (
        targetPid === "cue" ||
        (targetPid === "xiaodou" && state.platform !== "windows") ||
        targetPid === "dot" ||
        targetPid === "api" ||
        targetPid === "cli"
      ) {
        return;
      }
      const acc = state.accounts.find((a) => a.providerId === targetPid && a.uuid === uuid);
      if (!acc || acc.lightweightChat) return;
      if (state.platform === "windows" && (acc.authState !== "authenticated" || state.switchingAccount ||
        !["muse", "gemini", "xiaodou"].includes(targetPid))) return;
      const isActive =
        state.activeAccount?.providerId === targetPid && state.activeAccount?.uuid === uuid;
      const isWarm = state.warmAccounts.some(
        (w) => w.providerId === targetPid && w.uuid === uuid
      );
      if (isActive || (isWarm && state.platform !== "windows")) return;
      hoverPrewarmTimer = window.setTimeout(() => {
        hoverPrewarmTimer = null;
        void invoke("prewarm_account", { providerId: targetPid, uuid }).catch(() => {});
      }, state.platform === "windows" ? (isWarm ? 60 : 160) : 260);
    };

    row.onmouseleave = clearHoverPrewarmTimer;
    row.onmousedown = clearHoverPrewarmTimer;

    row.onclick = async (ev) => {
      if (
        (ev.target as HTMLElement | null)?.closest(".reorder-stack, .mob-drag-handle, [data-desktop-pin-id]") ||
        Date.now() < suppressMobileRowClickUntilMs
      ) {
        return;
      }
      clearHoverPrewarmTimer();
      const uuid = row.dataset.switchUuid;
      if (!uuid) return;
      const targetPid = resolveElementProviderId(row, provider.id);
      await openAccountSession(targetPid, uuid);
    };
  });

  if (isMobilePlatform(state.platform) && modal.kind === "none" && state.conflicts.length === 0) {
    document.querySelectorAll<HTMLButtonElement>(".mob-drag-handle").forEach((handle) => {
      let pressTimer: number | null = null;
      let startX = 0;
      let startY = 0;
      let dragActive = false;
      let dragCancelled = false;
      let dragRow: HTMLElement | null = null;
      let dragParent: HTMLElement | null = null;
      let dragPid: ProviderId | null = null;
      let dragChatId: string | null = null;
      let dragChatPinned = false;
      let dragOrigVisibleIds: string[] = [];

      const clearPressTimer = () => {
        if (pressTimer !== null) {
          window.clearTimeout(pressTimer);
          pressTimer = null;
        }
      };

      const finishDrag = async (commit: boolean) => {
        clearPressTimer();
        if (!dragActive || !dragRow || !dragParent || (!dragPid && !dragChatId)) {
          dragActive = false;
          return;
        }
        dragActive = false;
        dragRow.classList.remove("mob-dragging");
        dragParent.classList.remove("mob-drag-active");
        suppressMobileRowClickUntilMs = Date.now() + 350;

        if (dragChatId) {
          const allVisible = Array.from(dragParent.children)
            .filter((el): el is HTMLElement => el instanceof HTMLElement && Boolean(el.dataset.chatEntryId))
            .map((el) => el.dataset.chatEntryId || "")
            .filter(Boolean);
          const origVisible = dragOrigVisibleIds;
          dragRow = null;
          dragParent = null;
          dragChatId = null;
          dragOrigVisibleIds = [];
          if (
            commit &&
            allVisible.length === origVisible.length &&
            allVisible.some((id, i) => id !== origVisible[i])
          ) {
            applyChatOrderReorder(origVisible, allVisible);
            rerenderPreservingScroll();
          } else {
            rerenderPreservingScroll();
          }
          return;
        }

        const pid = dragPid!;
        const siblings = Array.from(dragParent.children).filter(
          (el): el is HTMLElement =>
            el instanceof HTMLElement &&
            el.dataset.providerId === pid &&
            Boolean(el.dataset.switchUuid)
        );
        const orderedUuids = siblings
          .map((el) => el.dataset.switchUuid || "")
          .filter(Boolean);
        const origUuids = state.accounts
          .filter((a) => a.providerId === pid)
          .map((a) => a.uuid);
        dragRow = null;
        dragParent = null;
        dragPid = null;
        if (
          commit &&
          orderedUuids.length === origUuids.length &&
          orderedUuids.some((u, i) => u !== origUuids[i])
        ) {
          await callCommand("reorder_accounts", {
            providerId: pid,
            orderedUuids,
          });
        }
      };

      handle.addEventListener("click", (ev) => {
        ev.stopPropagation();
        ev.preventDefault();
      }, options);

      handle.addEventListener(
        "touchstart",
        (ev) => {
          if (ev.touches.length !== 1 || busy) return;
          ev.stopPropagation();
          const chatId = handle.dataset.mobChatDragId;
          if (chatId) {
            const row = handle.closest<HTMLElement>("[data-chat-entry-id]");
            const parent = row?.parentElement;
            if (!row || !parent) return;
            dragRow = row;
            dragParent = parent;
            dragPid = null;
            dragChatId = chatId;
            dragChatPinned = handle.dataset.mobChatPinned === "1";
            dragOrigVisibleIds = Array.from(parent.children)
              .filter((el): el is HTMLElement => el instanceof HTMLElement && Boolean(el.dataset.chatEntryId))
              .map((el) => el.dataset.chatEntryId || "")
              .filter(Boolean);
          } else {
            const row = handle.closest<HTMLElement>("[data-switch-uuid]");
            const parent = row?.parentElement;
            const pid = handle.dataset.mobDragProvider as ProviderId | undefined;
            if (!row || !parent || !pid) return;
            dragRow = row;
            dragParent = parent;
            dragPid = pid;
            dragChatId = null;
            dragOrigVisibleIds = [];
          }
          dragActive = false;
          dragCancelled = false;
          startX = ev.touches[0].clientX;
          startY = ev.touches[0].clientY;
          clearPressTimer();
          pressTimer = window.setTimeout(() => {
            pressTimer = null;
            if (dragCancelled || !dragRow || !dragParent) return;
            dragActive = true;
            dragRow.classList.add("mob-dragging");
            dragParent.classList.add("mob-drag-active");
            try {
              navigator.vibrate?.(15);
            } catch {}
          }, 350);
        },
        { ...options, passive: true }
      );

      handle.addEventListener(
        "touchmove",
        (ev) => {
          if (ev.touches.length !== 1) return;
          const touch = ev.touches[0];
          if (!dragActive) {
            if (Math.hypot(touch.clientX - startX, touch.clientY - startY) > 8) {
              dragCancelled = true;
              clearPressTimer();
            }
            return;
          }
          ev.preventDefault();
          ev.stopPropagation();
          if (!dragRow || !dragParent || (!dragPid && !dragChatId)) return;
          const siblings = dragChatId
            ? Array.from(dragParent.children).filter(
                (el): el is HTMLElement =>
                  el instanceof HTMLElement &&
                  Boolean(el.dataset.chatEntryId) &&
                  (el.dataset.chatPinned === "1") === dragChatPinned
              )
            : Array.from(dragParent.children).filter(
                (el): el is HTMLElement =>
                  el instanceof HTMLElement &&
                  el.dataset.providerId === dragPid &&
                  Boolean(el.dataset.switchUuid)
              );
          const dragIdx = siblings.indexOf(dragRow);
          if (dragIdx === -1) return;
          const y = touch.clientY;
          for (let i = 0; i < siblings.length; i++) {
            const sib = siblings[i];
            if (sib === dragRow) continue;
            const rect = sib.getBoundingClientRect();
            const mid = rect.top + rect.height / 2;
            if (i < dragIdx && y < mid) {
              dragParent.insertBefore(dragRow, sib);
              break;
            }
            if (i > dragIdx && y > mid) {
              dragParent.insertBefore(dragRow, sib.nextElementSibling);
              break;
            }
          }
        },
        { ...options, passive: false }
      );

      handle.addEventListener("touchend", (ev) => {
        if (dragActive) {
          ev.stopPropagation();
          ev.preventDefault();
        }
        void finishDrag(true);
      }, options);

      handle.addEventListener("touchcancel", () => {
        dragCancelled = true;
        void finishDrag(false);
      }, options);
    });
  }

  document.querySelector("#desktop-control-stop-btn")?.addEventListener("click", () => {
    void invoke("stop_desktop_control").catch(() => {});
  }, options);

  if (hasModal) {
  document.querySelectorAll<HTMLButtonElement>("[data-shortcut-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "settings" || modal.saving) return;
      modal.globalShortcut = btn.dataset.shortcutPreset ?? "";
      modal.error = undefined;
      render();
    }, options);
  });

  document.querySelectorAll<HTMLButtonElement>("[data-timezone-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if ((modal.kind !== "add" && modal.kind !== "rename") || modal.saving) return;
      modal.timezoneDraft = btn.dataset.timezonePreset ?? "";
      modal.error = undefined;
      render();
    }, options);
  });

  document.querySelector<HTMLSelectElement>("#modal-proxy-pool-select")?.addEventListener("change", (ev) => {
    if (modal.kind !== "add" && modal.kind !== "rename") return;
    modal.proxyPoolIdDraft = (ev.currentTarget as HTMLSelectElement).value;
    modal.proxyPoolNodeIdDraft = "";
    modal.proxyTestResult = null;
    modal.error = undefined;
    render();
  }, options);

  document.querySelector<HTMLSelectElement>("#modal-proxy-pool-node-select")?.addEventListener("change", (ev) => {
    if (modal.kind !== "add" && modal.kind !== "rename") return;
    modal.proxyPoolNodeIdDraft = (ev.currentTarget as HTMLSelectElement).value;
    modal.proxyTestResult = null;
    modal.error = undefined;
    render();
  }, options);

  document.querySelector<HTMLInputElement>("#modal-proxy-via-relay-toggle")?.addEventListener("change", (ev) => {
    if (modal.kind !== "add" && modal.kind !== "rename") return;
    modal.proxyViaRelayDraft = (ev.currentTarget as HTMLInputElement).checked;
    modal.proxyTestResult = null;
    modal.error = undefined;
    render();
  }, options);

  document.querySelector("#proxy-rotate-session-btn")?.addEventListener("click", async () => {
    const currentModal = modal;
    if (currentModal.kind !== "rename" || currentModal.saving || currentModal.proxyTesting || currentModal.proxyRotating) {
      return;
    }
    currentModal.proxyRotating = true;
    currentModal.proxyTestResult = null;
    currentModal.error = undefined;
    render();
    try {
      const nextState = await invoke<ManagerSnapshot>("rotate_account_proxy_session", {
        providerId: currentModal.account.providerId,
        uuid: currentModal.account.uuid,
      });
      snapshot = nextState;
      syncViewModeFromSnapshot(snapshot);
      if (modal === currentModal) {
        currentModal.proxyTestResult = {
          ok: true,
          latencyMs: 0,
          statusCode: null,
          targetHost: "",
          usedProxy: true,
          message: t("已为当前账号分配新会话标识，可点击「测速查IP」验证新出口"),
        };
      }
    } catch (err) {
      if (modal === currentModal) {
        currentModal.error = String(err);
      }
    } finally {
      currentModal.proxyRotating = false;
      if (modal === currentModal) {
        render();
      }
    }
  }, options);

  document.querySelector("#proxy-pick-fastest-btn")?.addEventListener("click", async () => {
    const currentModal = modal;
    if (currentModal.kind !== "add" && currentModal.kind !== "rename") return;
    if (currentModal.saving || currentModal.proxyTesting || currentModal.proxyPickingFastest) return;
    const poolId = currentModal.proxyPoolIdDraft.trim();
    const targetPool = (state.proxyPools ?? []).find((pl) => pl.id === poolId);
    if (!targetPool) return;
    const pid =
      currentModal.kind === "add" ? currentModal.providerId : currentModal.account.providerId;
    const manualLines = (targetPool.proxies ?? [])
      .map((s) => s.trim())
      .filter((s) => s && !s.startsWith("#"));
    const subNodes = targetPool.subscriptionNodes ?? [];
    const hasSub = subNodes.some((n) => n.enabled);
    if (manualLines.length === 0 && !hasSub) {
      currentModal.error = t("当前代理池没有可用节点");
      render();
      return;
    }
    currentModal.proxyPickingFastest = true;
    currentModal.proxyTestResult = null;
    currentModal.error = undefined;
    render();
    try {
      const res = await invoke<ProxyPoolNodeTestResult[]>("test_proxy_pool", {
        providerId: pid,
        rawProxies: manualLines,
        subscriptionNodes: hasSub ? subNodes : null,
        bypassTun: targetPool.bypassTun ?? true,
        enableIpv6: state.settings.relayProxy?.enableIpv6 ?? false,
      });
      if (modal !== currentModal) return;
      const fastest = pickFastestProxyNode(res);
      if (!fastest) {
        currentModal.proxyTestResult = {
          ok: false,
          statusCode: null,
          latencyMs: 0,
          targetHost: targetPool.name,
          usedProxy: false,
          message: t("未测出可用节点，请检查代理池配置"),
        };
      } else {
        currentModal.proxyPoolNodeIdDraft = fastest.nodeId;
        currentModal.proxyTestResult = {
          ok: true,
          statusCode: 200,
          latencyMs: fastest.latencyMs,
          targetHost: targetPool.name,
          usedProxy: true,
          message: t("已自动选中最快节点：{0}", fastest.label),
        };
      }
    } catch (err) {
      if (modal === currentModal) {
        currentModal.error = String(err);
      }
    } finally {
      currentModal.proxyPickingFastest = false;
      if (modal === currentModal) {
        render();
      }
    }
  }, options);

  document.querySelector("#proxy-test-btn")?.addEventListener("click", async () => {
    const currentModal = modal;
    if (currentModal.kind !== "add" && currentModal.kind !== "rename") return;
    if (currentModal.saving || currentModal.proxyTesting || currentModal.proxyPickingFastest) return;
    const pid =
      currentModal.kind === "add" ? currentModal.providerId : currentModal.account.providerId;
    currentModal.proxyTesting = true;
    currentModal.proxyTestResult = null;
    currentModal.error = undefined;
    render();
    try {
      const res = await invoke<ProxyTestResult>("test_account_proxy", {
        providerId: pid,
        proxyUrl: currentModal.proxyDraft.trim(),
        accountUuid: currentModal.kind === "rename" ? currentModal.account.uuid : null,
        proxyPoolId: currentModal.proxyPoolIdDraft.trim() || null,
        proxyPoolNodeId: currentModal.proxyPoolNodeIdDraft.trim() || null,
        proxyViaRelay: Boolean(currentModal.proxyViaRelayDraft),
      });
      if (modal === currentModal) {
        currentModal.proxyTestResult = res;
      }
    } catch (err) {
      if (modal === currentModal) {
        currentModal.error = String(err);
      }
    } finally {
      currentModal.proxyTesting = false;
      if (modal === currentModal) {
        render();
      }
    }
  }, options);

  document.querySelector("#modal-clear-data-btn")?.addEventListener("click", async () => {
    const currentModal = modal;
    if (currentModal.kind !== "rename" || currentModal.saving) return;
    if (!currentModal.confirmClear) {
      currentModal.confirmClear = true;
      render();
      return;
    }
    currentModal.error = undefined;
    currentModal.saving = true;
    render();
    let cleared = false;
    try {
      cleared = await callCommand("clear_account_data", {
        providerId: currentModal.account.providerId,
        uuid: currentModal.account.uuid,
      });
    } finally {
      currentModal.saving = false;
      if (modal === currentModal && !cleared) {
        currentModal.confirmClear = false;
        render();
      }
    }
    if (cleared && modal === currentModal) {
      await setModal({ kind: "none" });
    }
  }, options);

  document.querySelector<HTMLInputElement>("#modal-tray-checkbox")?.addEventListener("change", (ev) => {
    if (modal.kind === "settings") {
      modal.minimizeToTray = (ev.currentTarget as HTMLInputElement).checked;
    }
  }, options);

  document.querySelector<HTMLInputElement>("#modal-auto-approve-checkbox")?.addEventListener("change", (ev) => {
    if (modal.kind === "settings") {
      modal.autoApprove = (ev.currentTarget as HTMLInputElement).checked;
    }
  }, options);
  document.querySelector<HTMLSelectElement>("#modal-translation-engine")?.addEventListener("change", (ev) => {
    if (modal.kind === "settings") {
      modal.translationEngine = (ev.currentTarget as HTMLSelectElement).value;
      render();
    }
  }, options);
  document.querySelector<HTMLSelectElement>("#modal-translation-lang")?.addEventListener("change", (ev) => {
    if (modal.kind === "settings") {
      modal.translationTargetLang = (ev.currentTarget as HTMLSelectElement).value;
    }
  }, options);
  document.querySelector<HTMLSelectElement>("#modal-translation-secondary-lang")?.addEventListener("change", (ev) => {
    if (modal.kind === "settings") {
      modal.translationSecondaryLang = (ev.currentTarget as HTMLSelectElement).value;
    }
  }, options);
  document.querySelectorAll<HTMLInputElement>("[data-translation-muse-uuid]").forEach((cb) => {
    cb.addEventListener("change", () => {
      if (modal.kind !== "settings") return;
      const uuid = (cb.dataset.translationMuseUuid || "").trim().toLowerCase();
      if (!uuid) return;
      const set = new Set(modal.translationMuseUuids.map((s) => s.trim().toLowerCase()).filter(Boolean));
      if (cb.checked) set.add(uuid);
      else set.delete(uuid);
      modal.translationMuseUuids = [...set];
    }, options);
  });

  document.querySelector<HTMLInputElement>("#modal-isolate-proxy-checkbox")?.addEventListener("change", (ev) => {
    if (modal.kind === "settings") {
      modal.isolateSameProxyKeepAlive = (ev.currentTarget as HTMLInputElement).checked;
    }
  }, options);
  document.querySelector<HTMLInputElement>("#modal-protocol-transport-checkbox")?.addEventListener("change", (ev) => {
    if (modal.kind === "settings") {
      modal.enableProtocolTransport = (ev.currentTarget as HTMLInputElement).checked;
    }
  }, options);
  document.querySelector<HTMLInputElement>("#modal-reply-notification-checkbox")?.addEventListener("change", (ev) => {
    if (modal.kind === "settings") {
      modal.replyNotificationEnabled = (ev.currentTarget as HTMLInputElement).checked;
    }
  }, options);
  document.querySelector<HTMLInputElement>("#modal-reply-sound-checkbox")?.addEventListener("change", (ev) => {
    if (modal.kind === "settings") {
      modal.replySoundEnabled = (ev.currentTarget as HTMLInputElement).checked;
      if (modal.replySoundEnabled) ensureNotifyAudioContext();
    }
  }, options);
  document.querySelector<HTMLInputElement>("#modal-reply-sound-volume")?.addEventListener("input", (ev) => {
    if (modal.kind !== "settings") return;
    const val = Math.max(10, Math.min(100, Number((ev.currentTarget as HTMLInputElement).value) || 85));
    modal.replySoundVolume = val;
    const pctEl = document.querySelector("#modal-reply-sound-volume-pct");
    if (pctEl) pctEl.textContent = `${val}%`;
  }, options);
  document.querySelectorAll<HTMLButtonElement>("[data-reply-sound-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "settings" || modal.saving) return;
      const presetId = resolveReplySoundPreset(btn.dataset.replySoundPreset).id;
      modal.replySoundPreset = presetId;
      modal.replySoundCustomName = null;
      modal.replySoundCustomDataUrl = null;
      modal.clearReplySoundCustom = true;
      modal.replySoundEnabled = true;
      modal.error = undefined;
      ensureNotifyAudioContext();
      render();
      playReplyNotificationSound(true, {
        volume: modal.replySoundVolume,
        preset: presetId,
        customDataUrl: null,
      });
    }, options);
  });
  document.querySelector("#modal-preview-sound-btn")?.addEventListener("click", () => {
    if (modal.kind !== "settings") return;
    ensureNotifyAudioContext();
    playReplyNotificationSound(true, {
      volume: modal.replySoundVolume,
      preset: modal.replySoundPreset,
      customDataUrl: modal.replySoundCustomDataUrl,
    });
  }, options);
  document.querySelector("#modal-pick-sound-btn")?.addEventListener("click", () => {
    if (modal.kind !== "settings" || modal.saving) return;
    document.querySelector<HTMLInputElement>("#modal-reply-sound-file")?.click();
  }, options);
  document.querySelector<HTMLInputElement>("#modal-reply-sound-file")?.addEventListener("change", (ev) => {
    const input = ev.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    const currentModal = modal;
    if (!file || currentModal.kind !== "settings") return;
    const isAudioMime = file.type.toLowerCase().startsWith("audio/");
    const hasAudioExt = /\.(mp3|wav|ogg|m4a|aac|flac|webm|opus)$/i.test(file.name);
    if (!isAudioMime && !hasAudioExt) {
      currentModal.error = t("请选择 MP3 / WAV / OGG / M4A 等常见音频文件");
      render();
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      currentModal.error = t("自定义通知音文件过大，请选择 2MB 以内的音频");
      render();
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (modal !== currentModal) return;
      const result = typeof reader.result === "string" ? reader.result : "";
      const b64Idx = result.indexOf(",");
      if (!result.startsWith("data:") || b64Idx === -1) {
        currentModal.error = t("读取音频文件失败，请重试");
        render();
        return;
      }
      let normalized = result;
      if (!result.startsWith("data:audio/")) {
        const ext = file.name.split(".").pop()?.toLowerCase();
        const mime =
          ext === "wav"
            ? "audio/wav"
            : ext === "ogg" || ext === "opus"
              ? "audio/ogg"
              : ext === "m4a"
                ? "audio/mp4"
                : ext === "flac"
                  ? "audio/flac"
                  : ext === "webm"
                    ? "audio/webm"
                    : "audio/mpeg";
        normalized = `data:${mime};base64,${result.slice(b64Idx + 1)}`;
      }
      currentModal.error = undefined;
      currentModal.replySoundCustomName = file.name;
      currentModal.replySoundCustomDataUrl = normalized;
      currentModal.clearReplySoundCustom = false;
      currentModal.replySoundEnabled = true;
      render();
      playReplyNotificationSound(true, {
        volume: currentModal.replySoundVolume,
        customDataUrl: normalized,
      });
    };
    reader.onerror = () => {
      if (modal !== currentModal) return;
      currentModal.error = t("读取音频文件失败，请重试");
      render();
    };
    reader.readAsDataURL(file);
  }, options);
  document.querySelector("#modal-clear-sound-btn")?.addEventListener("click", () => {
    if (modal.kind !== "settings" || modal.saving) return;
    modal.replySoundCustomName = null;
    modal.replySoundCustomDataUrl = null;
    modal.clearReplySoundCustom = true;
    modal.error = undefined;
    render();
  }, options);
  document.querySelector<HTMLInputElement>("#modal-notify-background-only-checkbox")?.addEventListener("change", (ev) => {
    if (modal.kind === "settings") {
      modal.notifyOnlyWhenBackground = (ev.currentTarget as HTMLInputElement).checked;
    }
  }, options);
  document.querySelector("#modal-test-notify-btn")?.addEventListener("click", async () => {
    const currentModal = modal;
    if (currentModal.kind !== "settings" || currentModal.saving) return;
    currentModal.error = undefined;
    if (currentModal.replySoundEnabled) {
      ensureNotifyAudioContext();
      playReplyNotificationSound(true, {
        volume: currentModal.replySoundVolume,
        preset: currentModal.replySoundPreset,
        customDataUrl: currentModal.replySoundCustomDataUrl,
      });
    }
    try {
      await invoke("test_reply_notification", {
        enablePopup: currentModal.replyNotificationEnabled,
        enableSound: false,
      });
    } catch (err) {
      if (modal === currentModal) {
        currentModal.error = String(err);
        render();
      }
    }
  }, options);
  const applyBridgeConfig = async (regenerateToken: boolean) => {
    const cur = modal;
    if (cur.kind !== "settings" || cur.bridgeSaving) return;
    cur.bridgeSaving = true;
    cur.bridgeMessage = null;
    cur.error = undefined;
    render();
    try {
      const res = await invoke<BrowserBridgeUpdateResponse>("update_browser_bridge_config", {
        enabled: cur.bridgeEnabled,
        port: Math.min(65535, Math.max(1024, Math.trunc(cur.bridgePort || 17865))),
        maxAgentSteps: Math.min(30, Math.max(1, Math.trunc(cur.bridgeMaxSteps || 12))),
        requireApprovalForSensitive: cur.bridgeRequireApproval,
        regenerateToken,
      });
      snapshot = res.snapshot;
      syncViewModeFromSnapshot(snapshot);
      if (modal === cur) {
        cur.bridgeStatus = res.status;
        cur.bridgeMessage = regenerateToken
          ? t("密钥已重置，请在扩展侧栏重新粘贴连接")
          : t("浏览器伴侣配置已更新");
      }
    } catch (err) {
      if (modal === cur) {
        cur.error = String(err);
      }
    } finally {
      if (modal === cur) {
        cur.bridgeSaving = false;
        render();
      }
    }
  };
  document.querySelector<HTMLInputElement>("#modal-bridge-enabled-checkbox")?.addEventListener("change", (ev) => {
    if (modal.kind === "settings") {
      modal.bridgeEnabled = (ev.currentTarget as HTMLInputElement).checked;
    }
  }, options);
  document.querySelector<HTMLInputElement>("#modal-bridge-port-input")?.addEventListener("input", (ev) => {
    if (modal.kind === "settings") {
      const parsed = Number.parseInt((ev.currentTarget as HTMLInputElement).value, 10);
      if (Number.isFinite(parsed)) modal.bridgePort = parsed;
    }
  }, options);
  document.querySelector<HTMLInputElement>("#modal-bridge-steps-input")?.addEventListener("input", (ev) => {
    if (modal.kind === "settings") {
      const parsed = Number.parseInt((ev.currentTarget as HTMLInputElement).value, 10);
      if (Number.isFinite(parsed)) modal.bridgeMaxSteps = parsed;
    }
  }, options);
  document.querySelector<HTMLInputElement>("#modal-bridge-approval-checkbox")?.addEventListener("change", (ev) => {
    if (modal.kind === "settings") {
      modal.bridgeRequireApproval = (ev.currentTarget as HTMLInputElement).checked;
    }
  }, options);
  document.querySelector("#modal-bridge-copy-token-btn")?.addEventListener("click", (ev) => {
    const token = snapshot?.settings.browserBridge?.token ?? "";
    void copyTextWithFlash(token, ev.currentTarget as HTMLElement);
  }, options);
  document.querySelector("#modal-bridge-regen-token-btn")?.addEventListener("click", () => {
    void applyBridgeConfig(true);
  }, options);
  document.querySelector("#modal-bridge-apply-btn")?.addEventListener("click", () => {
    void applyBridgeConfig(false);
  }, options);
  document.querySelector("#modal-bridge-copy-chrome-url-btn")?.addEventListener("click", (ev) => {
    void copyTextWithFlash("chrome://extensions", ev.currentTarget as HTMLElement);
  }, options);
  document.querySelector("#modal-bridge-open-ext-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "settings" || cur.bridgeSaving) return;
    cur.error = undefined;
    try {
      const dir = await invoke<string>("open_browser_extension_dir");
      let copied = false;
      try {
        await navigator.clipboard.writeText(dir);
        copied = true;
      } catch {
      }
      if (modal === cur) {
        cur.bridgeMessage = copied
          ? t("已定位 browser-extension 文件夹（路径已复制，可直接拖进 Chrome 扩展页）：{0}", dir)
          : t("已定位扩展文件夹：{0}", dir);
        render();
      }
    } catch (err) {
      if (modal === cur) {
        cur.error = String(err);
        render();
      }
    }
  }, options);

  bindImChannelEvents();

  document.querySelector<HTMLInputElement>("#modal-proto-capture-checkbox")?.addEventListener("change", async (ev) => {
    const enabled = (ev.currentTarget as HTMLInputElement).checked;
    await callCommand("set_protocol_capture_enabled", { enabled });
  }, options);
  document.querySelector("#modal-export-proto-capture-btn")?.addEventListener("click", async () => {
    if (modal.kind !== "settings" || modal.saving) return;
    modal.saving = true;
    modal.error = undefined;
    render();
    try {
      const res = await invoke<{
        filename: string;
        savedPath: string | null;
        appDataPath: string;
        entryCount: number;
        scriptHintCount: number;
      }>("export_protocol_capture");
      if (snapshot) {
        snapshot.notice = t("已导出抓包（{0} 条请求/帧，{1} 条脚本线索）：{2}", res.entryCount, res.scriptHintCount, res.savedPath || res.appDataPath);
      }
      await setModal({ kind: "none" });
    } catch (err) {
      if (modal.kind === "settings") {
        modal.error = String(err);
      }
    } finally {
      if (modal.kind === "settings") {
        modal.saving = false;
        render();
      }
    }
  }, options);

  document.querySelector<HTMLInputElement>("#modal-max-warm-input")?.addEventListener("input", (ev) => {
    if (modal.kind === "settings") {
      const parsed = Number.parseInt((ev.currentTarget as HTMLInputElement).value, 10);
      modal.maxWarmDesktopViews = Number.isFinite(parsed)
        ? Math.min(24, Math.max(2, parsed))
        : 10;
    }
  }, options);

  document.querySelectorAll<HTMLElement>("[data-max-warm-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "settings" || modal.saving) return;
      const parsed = Number.parseInt(btn.dataset.maxWarmPreset ?? "10", 10);
      modal.maxWarmDesktopViews = Number.isFinite(parsed)
        ? Math.min(24, Math.max(2, parsed))
        : 10;
      const input = document.querySelector<HTMLInputElement>("#modal-max-warm-input");
      if (input) input.value = String(modal.maxWarmDesktopViews);
    }, options);
  });

  document.querySelector<HTMLInputElement>("#modal-idle-reclaim-input")?.addEventListener("input", (ev) => {
    if (modal.kind === "settings") {
      const parsed = Number.parseInt((ev.currentTarget as HTMLInputElement).value, 10);
      modal.idleReclaimMins = Number.isFinite(parsed)
        ? Math.min(180, Math.max(0, parsed))
        : 30;
    }
  }, options);

  document.querySelectorAll<HTMLElement>("[data-idle-reclaim-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "settings" || modal.saving) return;
      const parsed = Number.parseInt(btn.dataset.idleReclaimPreset ?? "30", 10);
      modal.idleReclaimMins = Number.isFinite(parsed)
        ? Math.min(180, Math.max(0, parsed))
        : 30;
      const input = document.querySelector<HTMLInputElement>("#modal-idle-reclaim-input");
      if (input) input.value = String(modal.idleReclaimMins);
    }, options);
  });

  document.querySelector("#modal-batch-lightweight-on-btn")?.addEventListener("click", async () => {
    const currentModal = modal;
    if (currentModal.kind !== "settings" || currentModal.saving) return;
    currentModal.saving = true;
    render();
    try {
      await callCommand("batch_set_lightweight_chat", { enabled: true });
    } finally {
      if (modal === currentModal) {
        currentModal.saving = false;
        render();
      }
    }
  }, options);

  document.querySelector("#modal-batch-lightweight-off-btn")?.addEventListener("click", async () => {
    const currentModal = modal;
    if (currentModal.kind !== "settings" || currentModal.saving) return;
    currentModal.saving = true;
    render();
    try {
      await callCommand("batch_set_lightweight_chat", { enabled: false });
    } finally {
      if (modal === currentModal) {
        currentModal.saving = false;
        render();
      }
    }
  }, options);

  document.querySelector<HTMLInputElement>("#modal-sync-interval-input")?.addEventListener("input", (ev) => {
    if (modal.kind === "settings") {
      const parsed = Number.parseInt((ev.currentTarget as HTMLInputElement).value, 10);
      modal.silentSyncIntervalMins = Number.isFinite(parsed)
        ? Math.min(120, Math.max(0, parsed))
        : 0;
    }
  }, options);

  document.querySelectorAll<HTMLElement>("[data-sync-interval-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "settings" || modal.saving) return;
      const parsed = Number.parseInt(btn.dataset.syncIntervalPreset ?? "15", 10);
      modal.silentSyncIntervalMins = Number.isFinite(parsed)
        ? Math.min(120, Math.max(0, parsed))
        : 15;
      const input = document.querySelector<HTMLInputElement>("#modal-sync-interval-input");
      if (input) input.value = String(modal.silentSyncIntervalMins);
    }, options);
  });

  document.querySelectorAll<HTMLButtonElement>("[data-add-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "add" || modal.saving) return;
      modal.batchMode = btn.dataset.addMode === "batch";
      modal.error = undefined;
      render();
    }, options);
  });

  document.querySelector("#modal-batch-file-btn")?.addEventListener("click", () => {
    if (modal.kind !== "add" || modal.saving) return;
    document.querySelector<HTMLInputElement>("#modal-batch-cookie-files")?.click();
  }, options);

  document.querySelector<HTMLInputElement>("#modal-batch-cookie-files")?.addEventListener("change", async (ev) => {
    const currentModal = modal;
    if (currentModal.kind !== "add" || currentModal.saving) return;
    const files = Array.from((ev.currentTarget as HTMLInputElement).files ?? []);
    if (files.length === 0) return;
    const loaded: BatchCookieItemDraft[] = [];
    for (const f of files) {
      const text = await f.text();
      if (!text.trim()) continue;
      const baseName = f.name.replace(/\.(json|txt)$/i, "").trim();
      loaded.push({ alias: baseName, rawCookies: text.trim() });
    }
    if (modal === currentModal) {
      currentModal.batchFiles = [...(currentModal.batchFiles ?? []), ...loaded];
      currentModal.batchResult = null;
      currentModal.error = undefined;
      render();
    }
  }, options);

  document.querySelector("#modal-batch-file-clear")?.addEventListener("click", () => {
    if (modal.kind !== "add" || modal.saving) return;
    modal.batchFiles = [];
    modal.batchResult = null;
    render();
  }, options);

  document.querySelector<HTMLTextAreaElement>("#modal-batch-cookie-input")?.addEventListener("input", (ev) => {
    if (modal.kind !== "add") return;
    modal.batchTextDraft = (ev.currentTarget as HTMLTextAreaElement).value;
    modal.batchResult = null;
    if (modal.error) {
      modal.error = undefined;
      document.querySelector("#modal-error-box")?.remove();
    }
    const items = parseBatchCookieItems(modal.batchTextDraft ?? "", modal.batchFiles ?? []);
    const hint = document.querySelector("#modal-batch-count-hint");
    if (hint) {
      hint.textContent = t("已识别 {0} 个待导入账号（将统一应用上方代理与时区设置，备注留空自动提取登录邮箱）", String(items.length));
    }
    const confirmBtn = document.querySelector<HTMLButtonElement>("#modal-confirm-btn");
    if (confirmBtn && modal.batchMode && !modal.saving) {
      confirmBtn.textContent = t("开始批量导入 ({0} 个)", String(items.length));
    }
  }, options);

  document.querySelector<HTMLTextAreaElement>("#modal-cookie-import-input")?.addEventListener("input", (ev) => {
    if (modal.kind === "add" || modal.kind === "rename") {
      modal.cookieDraft = (ev.currentTarget as HTMLTextAreaElement).value;
      if (modal.error) {
        modal.error = undefined;
        document.querySelector("#modal-error-box")?.remove();
      }
    }
  }, options);

  document.querySelector("#modal-import-cookie-btn")?.addEventListener("click", async () => {
    const currentModal = modal;
    if (currentModal.kind !== "rename" || currentModal.saving || currentModal.cookieImporting) return;
    const raw = (currentModal.cookieDraft ?? "").trim();
    if (!raw) {
      currentModal.error = t("请先粘贴要导入的 Cookie 内容");
      render();
      return;
    }
    currentModal.error = undefined;
    currentModal.saving = true;
    currentModal.cookieImporting = true;
    render();
    let imported = false;
    try {
      imported = await callCommand("import_account_cookies", {
        providerId: currentModal.account.providerId,
        uuid: currentModal.account.uuid,
        rawCookies: raw,
      });
    } finally {
      currentModal.saving = false;
      currentModal.cookieImporting = false;
      if (modal === currentModal && !imported) {
        render();
      }
    }
    if (imported && modal === currentModal) {
      await setModal({ kind: "none" });
    }
  }, options);

  document.querySelectorAll<HTMLButtonElement>("[data-ext-kind]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "external-agents" || modal.saving) return;
      const nextKind = btn.dataset.extKind as ExternalAgentKind | undefined;
      if (nextKind && modal.formKind !== nextKind) {
        modal.formKind = nextKind;
        modal.error = undefined;
        render();
      }
    }, options);
  });

  document.querySelectorAll<HTMLButtonElement>("[data-brain-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "brain" || modal.saving) return;
      const next = btn.dataset.brainTab as "model" | "computer" | "mcp" | "gateway" | undefined;
      if (next && modal.tab !== next) {
        modal.tab = next;
        modal.error = undefined;
        rerenderPreservingScroll();
      }
    }, options);
  });

  document.querySelectorAll<HTMLButtonElement>("[data-brain-preset-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "brain" || modal.saving) return;
      const pid = btn.dataset.brainPresetId ?? "";
      const preset = BRAIN_MODEL_PRESETS.find((p) => p.presetId === pid);
      if (!preset) return;
      if (!modal.nameDraft.trim()) modal.nameDraft = preset.name;
      updateBrainUrl(modal, preset.baseUrl);
      modal.modelDraft = preset.model;
      modal.providerPresetDraft = preset.presetId;
      modal.supportsVisionDraft = preset.supportsVision;
      modal.fetchedModels = [];
      modal.error = undefined;
      rerenderPreservingScroll();
    }, options);
  });

  document.querySelectorAll<HTMLInputElement>("[data-brain-account-key]").forEach((input) => {
    input.addEventListener("change", () => {
      if (modal.kind !== "brain" || modal.saving) return;
      const key = input.dataset.brainAccountKey?.trim();
      if (!key) return;
      if (input.checked) {
        if (!modal.localBrainKeysDraft.includes(key)) {
          modal.localBrainKeysDraft = [...modal.localBrainKeysDraft, key];
        }
      } else {
        modal.localBrainKeysDraft = modal.localBrainKeysDraft.filter((k) => k !== key);
      }
      rerenderPreservingScroll();
    }, options);
  });

  document.querySelector("#brain-keys-select-all-btn")?.addEventListener("click", () => {
    if (modal.kind !== "brain" || modal.saving || !snapshot) return;
    const next = new Set(modal.localBrainKeysDraft);
    document.querySelectorAll<HTMLInputElement>("[data-brain-account-key]").forEach(input => {
      const key = input.dataset.brainAccountKey;
      if (key && snapshot && resolveLocalBrainTarget(snapshot, key)) next.add(key);
    });
    modal.localBrainKeysDraft = Array.from(next);
    rerenderPreservingScroll();
  }, options);

  document.querySelector("#brain-keys-clear-btn")?.addEventListener("click", () => {
    if (modal.kind !== "brain" || modal.saving) return;
    if (modal.localBrainKeysDraft.length === 0) return;
    modal.localBrainKeysDraft = [];
    rerenderPreservingScroll();
  }, options);

  document.querySelector<HTMLSelectElement>("#brain-strategy")?.addEventListener("change", ev => {
    if (modal.kind !== "brain" || modal.saving) return;
    modal.brainStrategy = (ev.currentTarget as HTMLSelectElement).value === "round_robin" ? "round_robin" : "priority";
    rerenderPreservingScroll();
  }, options);
  document.querySelector<HTMLSelectElement>("#brain-primary")?.addEventListener("change", ev => {
    if (modal.kind !== "brain" || modal.saving) return;
    const key = (ev.currentTarget as HTMLSelectElement).value;
    modal.localBrainKeysDraft = [key, ...modal.localBrainKeysDraft.filter(k => k !== key)];
    rerenderPreservingScroll();
  }, options);

  document
    .querySelectorAll<HTMLInputElement>(
      "#brain-name-input, #brain-url-input, #brain-key-input, #brain-model-input"
    )
    .forEach((input) => {
      input.addEventListener("input", () => {
        if (modal.kind !== "brain") return;
        if (input.id === "brain-name-input") modal.nameDraft = input.value;
        else if (input.id === "brain-url-input") updateBrainUrl(modal, input.value);
        else if (input.id === "brain-key-input") {
          modal.apiKeyDraft = input.value;
          modal.modelRevision++;
          modal.fetchedModels = [];
          document.querySelector("#brain-model-select")?.remove();
        }
        else if (input.id === "brain-model-input") modal.modelDraft = input.value;
        if (modal.error) {
          modal.error = undefined;
          document.querySelector("#modal-error-box")?.remove();
        }
      }, options);
    });

  document.querySelector("#brain-fetch-models-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "brain" || cur.saving || cur.fetchingModels) return;
    const revision = cur.modelRevision;
    cur.fetchingModels = true;
    cur.error = undefined;
    rerenderPreservingScroll();
    try {
      const models = await invoke<string[]>("fetch_openai_models", {
        baseUrl: cur.baseUrlDraft.trim(),
        apiKey: cur.apiKeyDraft.trim(),
      });
      if (modal === cur && revision === cur.modelRevision) {
        cur.fetchedModels = models;
        if (!cur.modelDraft.trim() && models.length > 0) {
          cur.modelDraft = models[0];
        }
      }
    } catch (err) {
      if (modal === cur && revision === cur.modelRevision) cur.error = String(err);
    } finally {
      cur.fetchingModels = false;
      if (modal === cur) rerenderPreservingScroll();
    }
  }, options);

  document.querySelector<HTMLSelectElement>("#brain-model-select")?.addEventListener("change", (ev) => {
    if (modal.kind !== "brain") return;
    const picked = (ev.currentTarget as HTMLSelectElement).value.trim();
    if (picked) {
      modal.modelDraft = picked;
      const inp = document.querySelector<HTMLInputElement>("#brain-model-input");
      if (inp) inp.value = picked;
    }
  }, options);

  document.querySelector<HTMLInputElement>("#brain-vision-checkbox")?.addEventListener("change", (ev) => {
    if (modal.kind !== "brain") return;
    modal.supportsVisionDraft = (ev.currentTarget as HTMLInputElement).checked;
  }, options);

  document.querySelector("#brain-open-direct-btn")?.addEventListener("click", async () => {
    if (modal.kind !== "brain" || modal.saving) return;
    const channelId = getLocalBrainChannelId(state);
    cueStageError = "";
    viewMode = "provider";
    await setModal({ kind: "none" });
    const ok = await callCommand("switch_account", { providerId: "api", uuid: channelId }, null);
    if (ok && isMobilePlatform(state.platform)) {
      await setModal({ kind: "cue-auth", providerId: "api", uuid: channelId });
    }
  }, options);

  document.querySelector("#brain-open-external-btn")?.addEventListener("click", () => {
    if (modal.kind !== "brain" || modal.saving) return;
    void openExternalAgentsModal();
  }, options);

  document.querySelector("#brain-save-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "brain" || cur.saving) return;
    const hasModelInput = Boolean(cur.baseUrlDraft.trim() || cur.modelDraft.trim() || cur.apiKeyDraft.trim());
    if (hasModelInput && (!cur.baseUrlDraft.trim() || !cur.modelDraft.trim())) {
      cur.tab = "model";
      cur.error = t("请填写完整的 Base URL 和模型名称");
      rerenderPreservingScroll();
      return;
    }
    cur.saving = true;
    cur.error = undefined;
    rerenderPreservingScroll();
    try {
      const isDesktop = !isMobilePlatform(state.platform);
      const customKey = "api:" + getLocalBrainChannelId(state);
      const keys = new Set(cur.localBrainKeysDraft.filter(key =>
        resolveLocalBrainTarget(state, key) || state.accounts.some(acc =>
          supportsBrainAccount(state, acc) && makeBrainKeyForAccount(acc.providerId, acc.uuid) === key)));

      if (!hasModelInput) keys.delete(customKey);
      else if (!cur.hadCustomModel) keys.add(customKey);
      const brainModel = hasModelInput || cur.hadCustomModel ? {
        name: cur.nameDraft.trim() || (isDesktop ? t("内置大脑") : t("本机内置大脑")),
        baseUrl: cur.baseUrlDraft.trim(),
        apiKey: cur.apiKeyDraft.trim(),
        model: cur.modelDraft.trim(),
        providerPreset: cur.providerPresetDraft,
        supportsVision: cur.supportsVisionDraft,
      } : null;
      const routing = {
        localBrainAgentKeys: [...keys],
        localBrainStrategy: cur.brainStrategy,
        localBrainAgentId: null,
      };
      const prev = snapshot?.settings.computerUse;
      snapshot = await invoke<ManagerSnapshot>("update_computer_use_settings", {
        settings: {
          enabled: isDesktop ? cur.cuEnabledDraft : prev?.enabled ?? false,
          approvalMode: isDesktop ? cur.cuApprovalModeDraft : prev?.approvalMode ?? "auto_gui_ask_shell",
          maxSteps: isDesktop ? cur.cuMaxStepsDraft : prev?.maxSteps ?? 0,
          appBlocklist: isDesktop ? cur.cuBlocklistDraft.split(/\r?\n/).map(s => s.trim()).filter(Boolean) : prev?.appBlocklist ?? [],
          appAllowlist: prev?.appAllowlist ?? [],
          allowRemoteControl: isDesktop ? cur.cuAllowRemoteControlDraft : prev?.allowRemoteControl ?? false,
          ...routing,
        },
        brainModel,
      });
      if (modal === cur) {
        await closeCurrentModal();
        window.dispatchEvent(new Event("agent-settings-changed"));
        showInlineNotice(t("模型与调度配置已保存"));
      }
    } catch (err) {
      if (modal === cur) cur.error = String(err);
    } finally {
      cur.saving = false;
      if (modal === cur) rerenderPreservingScroll();
    }
  }, options);

  document.querySelectorAll<HTMLButtonElement>("[data-ext-preset-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "external-agents" || modal.saving) return;
      const idx = Number(btn.dataset.extPresetIdx ?? "-1");
      const preset = EXTERNAL_AGENT_PRESETS[idx];
      if (!preset) return;
      modal.formKind = preset.kind;
      modal.nameDraft = preset.name;
      modal.baseUrlDraft = preset.baseUrl ?? "";
      modal.modelDraft = preset.model ?? "";
      modal.commandDraft = preset.command ?? "";
      modal.argsDraft = preset.args ?? "";
      modal.providerPresetDraft = preset.presetId;
      modal.supportsVisionDraft = preset.supportsVision;
      modal.fetchedModels = [];
      modal.error = undefined;
      render();
    }, options);
  });

  document.querySelector("#ext-agent-fetch-models-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "external-agents" || cur.saving || cur.fetchingModels) return;
    cur.fetchingModels = true;
    cur.error = undefined;
    rerenderPreservingScroll();
    try {
      if (cur.formKind === "local_cli") {
        const list = await invoke<CliModelInfo[]>("list_local_cli_models", {
          command: cur.commandDraft.trim(),
          workdir: cur.workdirDraft.trim() || null,
          refresh: true,
        });
        if (modal === cur) {
          cur.cliModels = list;
          cur.fetchedModels = list.map((m) => m.id);
          cliModelsCache.set(cliModelsCacheKey(cur.commandDraft, cur.workdirDraft), list);
          if (!cur.modelDraft.trim() && list.length > 0) {
            cur.modelDraft = (list.find((m) => m.isDefault) ?? list[0]).id;
          }
        }
      } else {
        const models = await invoke<string[]>("fetch_openai_models", {
          baseUrl: cur.baseUrlDraft.trim(),
          apiKey: cur.apiKeyDraft.trim(),
        });
        if (modal === cur) {
          cur.fetchedModels = models;
          if (!cur.modelDraft.trim() && models.length > 0) {
            cur.modelDraft = models[0];
          }
        }
      }
    } catch (err) {
      if (modal === cur) cur.error = String(err);
    } finally {
      cur.fetchingModels = false;
      if (modal === cur) rerenderPreservingScroll();
    }
  }, options);

  document.querySelector<HTMLSelectElement>("#ext-agent-model-select")?.addEventListener("change", (ev) => {
    if (modal.kind !== "external-agents") return;
    const picked = (ev.currentTarget as HTMLSelectElement).value.trim();
    if (picked) {
      modal.modelDraft = picked;
      const inp = document.querySelector<HTMLInputElement>("#ext-agent-model-input");
      if (inp) inp.value = picked;
      if (modal.formKind === "local_cli") rerenderPreservingScroll();
    }
  }, options);

  document.querySelector<HTMLSelectElement>("#ext-agent-effort-select")?.addEventListener("change", (ev) => {
    if (modal.kind !== "external-agents") return;
    modal.reasoningEffortDraft = (ev.currentTarget as HTMLSelectElement).value.trim();
  }, options);

  document.querySelector<HTMLInputElement>("#ext-agent-vision-checkbox")?.addEventListener("change", (ev) => {
    if (modal.kind !== "external-agents") return;
    modal.supportsVisionDraft = (ev.currentTarget as HTMLInputElement).checked;
  }, options);

  document.querySelector<HTMLInputElement>("#ext-agent-cu-checkbox")?.addEventListener("change", (ev) => {
    if (modal.kind !== "external-agents") return;
    modal.enableComputerUseDraft = (ev.currentTarget as HTMLInputElement).checked;
  }, options);

  document.querySelector<HTMLInputElement>("#cu-enabled-checkbox")?.addEventListener("change", (ev) => {
    if (modal.kind !== "brain") return;
    modal.cuEnabledDraft = (ev.currentTarget as HTMLInputElement).checked;
  }, options);

  document.querySelector<HTMLInputElement>("#cu-remote-control-checkbox")?.addEventListener("change", (ev) => {
    if (modal.kind !== "brain") return;
    modal.cuAllowRemoteControlDraft = (ev.currentTarget as HTMLInputElement).checked;
  }, options);

  document.querySelector<HTMLSelectElement>("#cu-approval-select")?.addEventListener("change", (ev) => {
    if (modal.kind !== "brain") return;
    modal.cuApprovalModeDraft = (ev.currentTarget as HTMLSelectElement).value as ComputerUseApprovalMode;
  }, options);

  document.querySelector<HTMLInputElement>("#cu-max-steps-input")?.addEventListener("input", (ev) => {
    if (modal.kind !== "brain") return;
    const raw = (ev.currentTarget as HTMLInputElement).value.trim();
    if (!raw) {
      modal.cuMaxStepsDraft = 0;
      return;
    }
    const val = Number(raw);
    if (Number.isFinite(val)) modal.cuMaxStepsDraft = Math.max(0, Math.min(100, Math.round(val)));
  }, options);

  document.querySelector<HTMLTextAreaElement>("#cu-blocklist-input")?.addEventListener("input", (ev) => {
    if (modal.kind !== "brain") return;
    modal.cuBlocklistDraft = (ev.currentTarget as HTMLTextAreaElement).value;
  }, options);

  document.querySelector("#cu-refresh-perms-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "brain") return;
    try {
      const perms = await invoke<DesktopPermissionStatus>("check_desktop_control_permissions");
      if (modal === cur) {
        cur.cuPerms = perms;
        rerenderPreservingScroll();
      }
    } catch (err) {
      if (modal === cur) {
        cur.error = String(err);
        rerenderPreservingScroll();
      }
    }
  }, options);

  document.querySelector("#cu-open-screen-perm-btn")?.addEventListener("click", () => {
    void invoke("open_desktop_permission_settings", { kind: "screen_recording" }).catch(() => {});
  }, options);

  document.querySelector("#cu-open-ax-perm-btn")?.addEventListener("click", () => {
    void invoke("open_desktop_permission_settings", { kind: "accessibility" }).catch(() => {});
  }, options);

  document.querySelector<HTMLInputElement>("#mcp-local-enabled")?.addEventListener("change", (ev) => {
    if (modal.kind !== "brain") return;
    modal.localMcpEnabledDraft = (ev.currentTarget as HTMLInputElement).checked;
  }, options);
  document.querySelector<HTMLInputElement>("#mcp-local-port")?.addEventListener("input", (ev) => {
    if (modal.kind !== "brain") return;
    const val = Number((ev.currentTarget as HTMLInputElement).value);
    if (Number.isFinite(val)) modal.localMcpPortDraft = Math.round(val);
  }, options);
  const saveLocalMcp = async (regenerateToken: boolean, museEnabled?: boolean, geminiEnabled?: boolean) => {
    const cur = modal;
    if (cur.kind !== "brain" || cur.saving) return;
    cur.saving = true;
    cur.error = undefined;
    rerenderPreservingScroll();
    try {
      const st = await invoke<LocalMcpStatus>("update_local_mcp_server", {
        enabled: cur.localMcpEnabledDraft,
        port: Math.max(1024, Math.min(65535, cur.localMcpPortDraft || 19732)),
        regenerateToken,
        museEnabled,
        geminiEnabled,
      });
      if (modal === cur) {
        cur.localMcpStatus = st;
        if (geminiEnabled !== undefined) {
          if (st.geminiError || (geminiEnabled && st.lastError)) cur.error = st.geminiError || st.lastError || undefined;
          return;
        }
        if (museEnabled !== undefined) {
          if (st.museError || (museEnabled && st.lastError)) cur.error = st.museError || st.lastError || undefined;
          return;
        }
        cur.localMcpEnabledDraft = st.enabled;
        cur.localMcpPortDraft = st.port;
        showInlineNotice(regenerateToken ? t("本地 MCP 密钥已重置") : t("本地 MCP 服务配置已保存"));
      }
    } catch (err) {
      if (modal === cur) cur.error = String(err);
    } finally {
      cur.saving = false;
      if (modal === cur) rerenderPreservingScroll();
    }
  };
  document.querySelector<HTMLInputElement>("#mcp-muse-enabled")?.addEventListener("change", (ev) => {
    void saveLocalMcp(false, (ev.currentTarget as HTMLInputElement).checked);
  }, options);
  document.querySelector("#mcp-muse-copy")?.addEventListener("click", (ev) => {
    if (modal.kind !== "brain") return;
    const st = modal.localMcpStatus;
    if (!st?.museRunning || !st.museToken) return;
    const config = { mcpServers: { "diehao-muse": {
      type: "http", url: st.endpoint, headers: { Authorization: `Bearer ${st.museToken}` },
    } } };
    void copyTextWithFlash(JSON.stringify(config, null, 2), ev.currentTarget as HTMLButtonElement);
  }, options);
  if (modal.kind === "brain") {
    const current = modal;
    bindGeminiEditor(current.geminiEditor, () => {
      if (modal === current) rerenderPreservingScroll();
    }, options);
  }
  document.querySelector<HTMLInputElement>("#mcp-gemini-enabled")?.addEventListener("change", (ev) => {
    void saveLocalMcp(false, undefined, (ev.currentTarget as HTMLInputElement).checked);
  }, options);
  document.querySelector("#mcp-gemini-copy")?.addEventListener("click", (ev) => {
    if (modal.kind !== "brain") return;
    const st = modal.localMcpStatus;
    if (!st?.geminiRunning || !st.geminiToken) return;
    const config = { mcpServers: { "diehao-gemini": {
      type: "http", url: st.endpoint, headers: { Authorization: `Bearer ${st.geminiToken}` },
    } } };
    void copyTextWithFlash(JSON.stringify(config, null, 2), ev.currentTarget as HTMLButtonElement);
  }, options);
  document.querySelector("#mcp-local-save-btn")?.addEventListener("click", () => {
    void saveLocalMcp(false);
  }, options);
  document.querySelector("#mcp-local-regen-btn")?.addEventListener("click", () => {
    void saveLocalMcp(true);
  }, options);
  document.querySelector("#mcp-local-copy-cfg-btn")?.addEventListener("click", (ev) => {
    if (modal.kind !== "brain") return;
    const st = modal.localMcpStatus;
    const endpoint = st?.endpoint || `http://127.0.0.1:${modal.localMcpPortDraft || 19732}/mcp`;
    const token = st?.token || "";
    const jsonSnippet = JSON.stringify(
      {
        mcpServers: {
          "diehao-desktop": {
            type: "http",
            url: endpoint,
            headers: token ? { Authorization: `Bearer ${token}` } : {},
          },
        },
      },
      null,
      2
    );
    void copyTextWithFlash(jsonSnippet, ev.currentTarget as HTMLButtonElement);
    showInlineNotice(t("已复制 MCP 配置 JSON"));
  }, options);

  document.querySelectorAll<HTMLButtonElement>("[data-mcp-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "brain" || modal.saving) return;
      const kind = btn.dataset.mcpPreset;
      if (kind === "playwright") {
        modal.mcpNameDraft = "Playwright";
        modal.mcpTransportDraft = "stdio";
        modal.mcpCommandDraft = "npx";
        modal.mcpArgsDraft = "-y @playwright/mcp@latest";
      } else if (kind === "filesystem") {
        modal.mcpNameDraft = "Filesystem";
        modal.mcpTransportDraft = "stdio";
        modal.mcpCommandDraft = "npx";
        modal.mcpArgsDraft = "-y @modelcontextprotocol/server-filesystem ~/Desktop";
      } else if (kind === "http") {
        modal.mcpNameDraft = "HTTP MCP";
        modal.mcpTransportDraft = "http";
        modal.mcpUrlDraft = "http://127.0.0.1:8931/mcp";
        modal.mcpTokenDraft = "";
      }
      modal.error = undefined;
      rerenderPreservingScroll();
    }, options);
  });

  document.querySelector<HTMLSelectElement>("#mcp-srv-transport")?.addEventListener("change", (ev) => {
    if (modal.kind !== "brain") return;
    modal.mcpTransportDraft = (ev.currentTarget as HTMLSelectElement).value as McpTransportKind;
    rerenderPreservingScroll();
  }, options);
  document
    .querySelectorAll<HTMLInputElement>("#mcp-srv-name, #mcp-srv-cmd, #mcp-srv-args, #mcp-srv-url, #mcp-srv-token")
    .forEach((inp) => {
      inp.addEventListener("input", () => {
        if (modal.kind !== "brain") return;
        if (inp.id === "mcp-srv-name") modal.mcpNameDraft = inp.value;
        else if (inp.id === "mcp-srv-cmd") modal.mcpCommandDraft = inp.value;
        else if (inp.id === "mcp-srv-args") modal.mcpArgsDraft = inp.value;
        else if (inp.id === "mcp-srv-url") modal.mcpUrlDraft = inp.value;
        else if (inp.id === "mcp-srv-token") modal.mcpTokenDraft = inp.value;
      }, options);
    });

  document.querySelector("#mcp-srv-add-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "brain" || cur.saving) return;
    cur.saving = true;
    cur.error = undefined;
    rerenderPreservingScroll();
    try {
      const cfg: McpServerConfig = {
        id: "",
        name: cur.mcpNameDraft.trim(),
        enabled: true,
        transport: cur.mcpTransportDraft,
        command: cur.mcpCommandDraft.trim(),
        args: cur.mcpArgsDraft.trim() ? cur.mcpArgsDraft.trim().split(/\s+/) : [],
        url: cur.mcpUrlDraft.trim(),
        bearerToken: cur.mcpTokenDraft.trim(),
      };
      snapshot = await invoke<ManagerSnapshot>("upsert_mcp_server", { config: cfg });
      if (modal === cur) {
        cur.mcpNameDraft = "";
        cur.mcpCommandDraft = "";
        cur.mcpArgsDraft = "";
        cur.mcpUrlDraft = "";
        cur.mcpTokenDraft = "";
      }
    } catch (err) {
      if (modal === cur) cur.error = String(err);
    } finally {
      cur.saving = false;
      if (modal === cur) rerenderPreservingScroll();
    }
  }, options);

  document.querySelectorAll<HTMLInputElement>("[data-mcp-toggle-id]").forEach((cb) => {
    cb.addEventListener("change", async () => {
      const cur = modal;
      if (cur.kind !== "brain" || cur.saving) return;
      const id = cb.dataset.mcpToggleId;
      const srv = state.settings.mcpServers?.find((s) => s.id === id);
      if (!srv) return;
      try {
        snapshot = await invoke<ManagerSnapshot>("upsert_mcp_server", {
          config: { ...srv, enabled: cb.checked },
        });
        if (modal === cur) rerenderPreservingScroll();
      } catch (err) {
        if (modal === cur) {
          cur.error = String(err);
          rerenderPreservingScroll();
        }
      }
    }, options);
  });

  document.querySelectorAll<HTMLButtonElement>("[data-mcp-test-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const cur = modal;
      if (cur.kind !== "brain") return;
      const id = btn.dataset.mcpTestId;
      const srv = state.settings.mcpServers?.find((s) => s.id === id);
      if (!srv || cur.mcpTestingId) return;
      cur.mcpTestingId = srv.id;
      cur.error = undefined;
      rerenderPreservingScroll();
      try {
        const res = await invoke<McpToolTestResult>("test_mcp_server", { config: srv });
        if (modal === cur) cur.mcpTestResults[srv.id] = res;
      } catch (err) {
        if (modal === cur) {
          cur.mcpTestResults[srv.id] = { ok: false, tools: [], error: String(err) };
        }
      } finally {
        if (modal === cur) {
          cur.mcpTestingId = null;
          rerenderPreservingScroll();
        }
      }
    }, options);
  });

  document.querySelectorAll<HTMLButtonElement>("[data-mcp-del-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const cur = modal;
      if (cur.kind !== "brain" || cur.saving) return;
      const id = btn.dataset.mcpDelId;
      if (!id) return;
      try {
        snapshot = await invoke<ManagerSnapshot>("delete_mcp_server", { id });
        if (modal === cur) rerenderPreservingScroll();
      } catch (err) {
        if (modal === cur) {
          cur.error = String(err);
          rerenderPreservingScroll();
        }
      }
    }, options);
  });

  const persistLocalGateway = async (
    poolsOverride?: LocalGatewayPool[],
    regenerateKey = false,
    successNotice?: string
  ): Promise<boolean> => {
    const cur = modal;
    if (cur.kind !== "brain" || cur.saving) return false;
    cur.saving = true;
    cur.error = undefined;
    rerenderPreservingScroll();
    try {
      const existingGw = snapshot?.settings.localGateway;
      const cfg: LocalGatewayConfig = {
        enabled: cur.gwEnabledDraft,
        port: Math.max(1024, Math.min(65535, cur.gwPortDraft || 19735)),
        allowLan: cur.gwAllowLanDraft,
        apiKey: cur.gwStatus?.apiKey || existingGw?.apiKey || "",
        pools: poolsOverride ?? existingGw?.pools ?? [],
      };
      const st = await invoke<LocalGatewayStatus>("plugin:pro|update_local_gateway_config", {
        config: cfg,
        regenerateKey,
      });
      snapshot = await invoke<ManagerSnapshot>("get_manager_state");
      if (modal === cur) {
        cur.gwStatus = st;
        cur.gwEnabledDraft = st.enabled;
        cur.gwPortDraft = st.port;
        cur.gwAllowLanDraft = st.allowLan;
        showInlineNotice(successNotice || (regenerateKey ? t("网关密钥已重置") : t("网关配置已保存")));
      }
      return true;
    } catch (err) {
      if (modal === cur) cur.error = String(err);
      return false;
    } finally {
      cur.saving = false;
      if (modal === cur) rerenderPreservingScroll();
    }
  };

  document.querySelector<HTMLInputElement>("#gw-enabled-checkbox")?.addEventListener("change", (ev) => {
    if (modal.kind !== "brain") return;
    modal.gwEnabledDraft = (ev.currentTarget as HTMLInputElement).checked;
  }, options);
  document.querySelector<HTMLInputElement>("#gw-allow-lan-checkbox")?.addEventListener("change", (ev) => {
    if (modal.kind !== "brain") return;
    modal.gwAllowLanDraft = (ev.currentTarget as HTMLInputElement).checked;
  }, options);
  document.querySelector<HTMLInputElement>("#gw-port-input")?.addEventListener("input", (ev) => {
    if (modal.kind !== "brain") return;
    const val = Number((ev.currentTarget as HTMLInputElement).value);
    if (Number.isFinite(val)) modal.gwPortDraft = Math.round(val);
  }, options);
  document.querySelector("#gw-save-btn")?.addEventListener("click", () => {
    void persistLocalGateway(undefined, false);
  }, options);
  document.querySelector("#gw-regen-key-btn")?.addEventListener("click", () => {
    void persistLocalGateway(undefined, true);
  }, options);
  document.querySelector("#gw-toggle-key-btn")?.addEventListener("click", () => {
    if (modal.kind !== "brain") return;
    modal.gwShowKey = !modal.gwShowKey;
    rerenderPreservingScroll();
  }, options);
  document.querySelector("#gw-copy-url-btn")?.addEventListener("click", (ev) => {
    if (modal.kind !== "brain") return;
    const url = modal.gwStatus?.baseUrl || `http://127.0.0.1:${modal.gwPortDraft || 19735}/v1`;
    void copyTextWithFlash(url, ev.currentTarget as HTMLButtonElement);
    showInlineNotice(t("已复制网关 Base URL"));
  }, options);
  document.querySelector("#gw-copy-key-btn")?.addEventListener("click", (ev) => {
    if (modal.kind !== "brain") return;
    const key = modal.gwStatus?.apiKey || state.settings.localGateway?.apiKey || "";
    if (!key) {
      showInlineNotice(t("请先点击「保存网关配置」生成密钥"));
      return;
    }
    void copyTextWithFlash(key, ev.currentTarget as HTMLButtonElement);
    showInlineNotice(t("已复制网关 API Key"));
  }, options);
  document.querySelector("#gw-copy-curl-btn")?.addEventListener("click", (ev) => {
    if (modal.kind !== "brain") return;
    const base = modal.gwStatus?.baseUrl || `http://127.0.0.1:${modal.gwPortDraft || 19735}/v1`;
    const key = modal.gwStatus?.apiKey || state.settings.localGateway?.apiKey || "YOUR_API_KEY";
    const poolAlias = state.settings.localGateway?.pools.find((p) => p.enabled)?.modelAlias || "muse-pool";
    const snippet = `curl ${base}/chat/completions \\\n  -H "Authorization: Bearer ${key}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"${poolAlias}","stream":true,"messages":[{"role":"user","content":"你好，请简短自我介绍"}]}'`;
    void copyTextWithFlash(snippet, ev.currentTarget as HTMLButtonElement);
    showInlineNotice(t("已复制 curl 调用示例"));
  }, options);

  document.querySelector<HTMLInputElement>("#gw-pool-name-input")?.addEventListener("input", (ev) => {
    if (modal.kind !== "brain") return;
    modal.gwPoolNameDraft = (ev.currentTarget as HTMLInputElement).value;
  }, options);
  document.querySelector<HTMLInputElement>("#gw-pool-alias-input")?.addEventListener("input", (ev) => {
    if (modal.kind !== "brain") return;
    modal.gwPoolAliasDraft = (ev.currentTarget as HTMLInputElement).value;
  }, options);
  document.querySelector<HTMLSelectElement>("#gw-pool-strategy-select")?.addEventListener("change", (ev) => {
    if (modal.kind !== "brain") return;
    modal.gwPoolStrategyDraft = (ev.currentTarget as HTMLSelectElement).value as GatewayRoutingStrategy;
  }, options);
  document.querySelectorAll<HTMLInputElement>("[data-gw-account-key]").forEach((cb) => {
    cb.addEventListener("change", () => {
      if (modal.kind !== "brain" || modal.saving) return;
      const k = cb.dataset.gwAccountKey?.trim();
      if (!k) return;
      if (cb.checked) {
        if (!modal.gwPoolKeysDraft.includes(k)) {
          modal.gwPoolKeysDraft = [...modal.gwPoolKeysDraft, k];
        }
      } else {
        modal.gwPoolKeysDraft = modal.gwPoolKeysDraft.filter((x) => x !== k);
      }
      rerenderPreservingScroll();
    }, options);
  });
  document.querySelector("#gw-pool-select-all-btn")?.addEventListener("click", () => {
    if (modal.kind !== "brain" || modal.saving) return;
    modal.gwPoolKeysDraft = state.accounts
      .filter((a) => BRAIN_PROTOCOL_PROVIDERS.has(a.providerId) && a.authState !== "logged_out")
      .map((a) => makeBrainKeyForAccount(a.providerId, a.uuid));
    rerenderPreservingScroll();
  }, options);
  document.querySelector("#gw-pool-clear-btn")?.addEventListener("click", () => {
    if (modal.kind !== "brain" || modal.saving || modal.gwPoolKeysDraft.length === 0) return;
    modal.gwPoolKeysDraft = [];
    rerenderPreservingScroll();
  }, options);
  document.querySelector("#gw-pool-cancel-edit-btn")?.addEventListener("click", () => {
    if (modal.kind !== "brain" || modal.saving) return;
    modal.gwEditingPoolId = null;
    modal.gwPoolNameDraft = "";
    modal.gwPoolAliasDraft = "";
    modal.gwPoolStrategyDraft = "round_robin";
    modal.gwPoolKeysDraft = [];
    modal.error = undefined;
    rerenderPreservingScroll();
  }, options);
  document.querySelector("#gw-pool-submit-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "brain" || cur.saving) return;
    const alias = cur.gwPoolAliasDraft.trim();
    const name = cur.gwPoolNameDraft.trim() || alias;
    if (!alias) {
      cur.error = t("请填写对外 Model 别名（如 muse-pool）");
      rerenderPreservingScroll();
      return;
    }
    if (cur.gwPoolKeysDraft.length === 0) {
      cur.error = t("请至少勾选 1 个已登录协议账号");
      rerenderPreservingScroll();
      return;
    }
    const oldPools = [...(snapshot?.settings.localGateway?.pools ?? [])];
    const nextPool: LocalGatewayPool = {
      id: cur.gwEditingPoolId || `pool-${Date.now().toString(36)}`,
      name,
      modelAlias: alias,
      enabled: true,
      strategy: cur.gwPoolStrategyDraft,
      accountKeys: [...cur.gwPoolKeysDraft],
    };
    const idx = cur.gwEditingPoolId ? oldPools.findIndex((p) => p.id === cur.gwEditingPoolId) : -1;
    if (idx >= 0) {
      nextPool.enabled = oldPools[idx].enabled;
      oldPools[idx] = nextPool;
    } else {
      oldPools.push(nextPool);
    }
    const ok = await persistLocalGateway(
      oldPools,
      false,
      idx >= 0 ? t("网关账号池已更新") : t("已添加网关账号池")
    );
    if (ok && modal === cur) {
      cur.gwEditingPoolId = null;
      cur.gwPoolNameDraft = "";
      cur.gwPoolAliasDraft = "";
      cur.gwPoolStrategyDraft = "round_robin";
      cur.gwPoolKeysDraft = [];
      rerenderPreservingScroll();
    }
  }, options);

  document.querySelectorAll<HTMLInputElement>("[data-gw-pool-toggle-id]").forEach((cb) => {
    cb.addEventListener("change", async () => {
      if (modal.kind !== "brain" || modal.saving) return;
      const id = cb.dataset.gwPoolToggleId;
      const oldPools = snapshot?.settings.localGateway?.pools ?? [];
      const nextPools = oldPools.map((p) => (p.id === id ? { ...p, enabled: cb.checked } : p));
      await persistLocalGateway(nextPools, false, t("网关账号池状态已更新"));
    }, options);
  });
  document.querySelectorAll<HTMLButtonElement>("[data-gw-pool-edit-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "brain" || modal.saving) return;
      const id = btn.dataset.gwPoolEditId;
      const pool = snapshot?.settings.localGateway?.pools.find((p) => p.id === id);
      if (!pool) return;
      modal.gwEditingPoolId = pool.id;
      modal.gwPoolNameDraft = pool.name;
      modal.gwPoolAliasDraft = pool.modelAlias;
      modal.gwPoolStrategyDraft = pool.strategy;
      modal.gwPoolKeysDraft = [...pool.accountKeys];
      modal.error = undefined;
      rerenderPreservingScroll();
    }, options);
  });
  document.querySelectorAll<HTMLButtonElement>("[data-gw-pool-del-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (modal.kind !== "brain" || modal.saving) return;
      const id = btn.dataset.gwPoolDelId;
      const nextPools = (snapshot?.settings.localGateway?.pools ?? []).filter((p) => p.id !== id);
      if (modal.gwEditingPoolId === id) {
        modal.gwEditingPoolId = null;
      }
      await persistLocalGateway(nextPools, false, t("已删除网关账号池"));
    }, options);
  });
  document.querySelectorAll<HTMLButtonElement>("[data-gw-pool-test-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const cur = modal;
      if (cur.kind !== "brain" || cur.gwPoolTestingId) return;
      const id = btn.dataset.gwPoolTestId;
      if (!id) return;
      cur.gwPoolTestingId = id;
      cur.error = undefined;
      rerenderPreservingScroll();
      try {
        const res = await invoke<LocalGatewayPoolTestResult>("plugin:pro|test_local_gateway_pool", {
          poolId: id,
        });
        if (modal === cur) cur.gwPoolTestResults[id] = res;
      } catch (err) {
        if (modal === cur) {
          cur.gwPoolTestResults[id] = {
            ok: false,
            latencyMs: 0,
            error: String(err),
          };
        }
      } finally {
        if (modal === cur) {
          cur.gwPoolTestingId = null;
          rerenderPreservingScroll();
        }
      }
    }, options);
  });

  document.querySelectorAll<HTMLButtonElement>("[data-ext-direct-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (modal.kind !== "external-agents" || modal.saving) return;
      const eid = btn.dataset.extDirectId;
      const ext = (state.externalAgents ?? []).find((a) => a.id === eid);
      if (!ext) return;
      const pid: ProviderId = ext.kind === "openai_api" ? "api" : "cli";
      cueStageError = "";
      viewMode = "provider";
      await setModal({ kind: "none" });
      const ok = await callCommand("switch_account", { providerId: pid, uuid: ext.id }, null);
      if (ok && isMobilePlatform(state.platform)) {
        await setModal({ kind: "cue-auth", providerId: pid, uuid: ext.id });
      }
    }, options);
  });

  document.querySelectorAll<HTMLButtonElement>("[data-edit-ext-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "external-agents" || modal.saving) return;
      const eid = btn.dataset.editExtId;
      const ext = (state.externalAgents ?? []).find((a) => a.id === eid);
      if (!ext) return;
      modal.editingId = ext.id;
      modal.formKind = ext.kind;
      modal.nameDraft = ext.name;
      modal.baseUrlDraft = ext.baseUrl;
      modal.apiKeyDraft = ext.apiKey;
      modal.modelDraft = ext.model;
      modal.reasoningEffortDraft = ext.reasoningEffort ?? "";
      modal.commandDraft = ext.command;
      modal.argsDraft = ext.args.join(" ");
      modal.workdirDraft = ext.workdir ?? "";
      modal.providerPresetDraft = ext.providerPreset ?? "";
      modal.supportsVisionDraft = Boolean(ext.supportsVision);
      modal.enableComputerUseDraft = Boolean(ext.enableComputerUse);
      modal.fetchedModels = [];
      modal.cliModels = ext.kind === "local_cli" ? (cliModelsCache.get(cliModelsCacheKey(ext.command, ext.workdir)) ?? []) : [];
      if (modal.cliModels.length > 0) modal.fetchedModels = modal.cliModels.map((m) => m.id);
      modal.error = undefined;
      render();
    }, options);
  });

  document.querySelectorAll<HTMLButtonElement>("[data-delete-ext-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (modal.kind !== "external-agents" || modal.saving) return;
      const eid = btn.dataset.deleteExtId;
      if (!eid) return;
      const currentModal = modal;
      currentModal.saving = true;
      currentModal.error = undefined;
      render();
      try {
        const deleted = await callCommand("delete_external_agent", { id: eid });
        if (deleted && modal === currentModal && currentModal.editingId === eid) {
          currentModal.editingId = null;
          currentModal.nameDraft = "";
          currentModal.baseUrlDraft = "";
          currentModal.apiKeyDraft = "";
          currentModal.modelDraft = "";
          currentModal.commandDraft = "";
          currentModal.argsDraft = "";
          currentModal.workdirDraft = "";
        }
      } finally {
        currentModal.saving = false;
        render();
      }
    }, options);
  });

  document.querySelector("#ext-agent-cancel-edit-btn")?.addEventListener("click", () => {
    if (modal.kind !== "external-agents" || modal.saving) return;
    modal.editingId = null;
    modal.nameDraft = "";
    modal.baseUrlDraft = "";
    modal.apiKeyDraft = "";
    modal.modelDraft = "";
    modal.commandDraft = "";
    modal.argsDraft = "";
    modal.workdirDraft = "";
    modal.error = undefined;
    render();
  }, options);

  document
    .querySelector<HTMLInputElement>("#modal-lightweight-toggle")
    ?.addEventListener("change", (ev) => {
      if (modal.kind !== "rename") return;
      modal.lightweightChat = (ev.target as HTMLInputElement).checked;
    }, options);

  document
    .querySelectorAll<HTMLInputElement>(
      "#ext-agent-name-input, #ext-agent-url-input, #ext-agent-key-input, #ext-agent-model-input, #ext-agent-cmd-input, #ext-agent-args-input, #ext-agent-workdir-input"
    )
    .forEach((input) => {
      input.addEventListener("input", () => {
        if (modal.kind !== "external-agents") return;
        if (input.id === "ext-agent-name-input") modal.nameDraft = input.value;
        else if (input.id === "ext-agent-url-input") modal.baseUrlDraft = input.value;
        else if (input.id === "ext-agent-key-input") modal.apiKeyDraft = input.value;
        else if (input.id === "ext-agent-model-input") modal.modelDraft = input.value;
        else if (input.id === "ext-agent-cmd-input") modal.commandDraft = input.value;
        else if (input.id === "ext-agent-args-input") modal.argsDraft = input.value;
        else if (input.id === "ext-agent-workdir-input") modal.workdirDraft = input.value;
        if (modal.error) {
          modal.error = undefined;
          document.querySelector("#modal-error-box")?.remove();
        }
      }, options);
    });

  document.querySelector("#ext-agent-save-btn")?.addEventListener("click", async () => {
    if (modal.kind !== "external-agents" || modal.saving) return;
    const currentModal = modal;
    currentModal.saving = true;
    currentModal.error = undefined;
    render();
    try {
      const args = currentModal.argsDraft.trim()
        ? currentModal.argsDraft.trim().split(/\s+/)
        : [];
      const saved = await callCommand("upsert_external_agent", {
        id: currentModal.editingId,
        kind: currentModal.formKind,
        name: currentModal.nameDraft.trim(),
        baseUrl: currentModal.baseUrlDraft.trim(),
        apiKey: currentModal.apiKeyDraft.trim(),
        model: currentModal.modelDraft.trim(),
        command: currentModal.commandDraft.trim(),
        args,
        workdir: currentModal.workdirDraft.trim() || null,
        providerPreset: currentModal.providerPresetDraft || null,
        supportsVision: currentModal.supportsVisionDraft,
        enableComputerUse: currentModal.enableComputerUseDraft,
        reasoningEffort: currentModal.reasoningEffortDraft.trim() || null,
      });
      if (saved && modal === currentModal) {
        currentModal.editingId = null;
        currentModal.nameDraft = "";
        currentModal.baseUrlDraft = "";
        currentModal.apiKeyDraft = "";
        currentModal.modelDraft = "";
        currentModal.reasoningEffortDraft = "";
        currentModal.commandDraft = "";
        currentModal.argsDraft = "";
        currentModal.workdirDraft = "";
        currentModal.providerPresetDraft = "";
        currentModal.supportsVisionDraft = false;
        currentModal.enableComputerUseDraft = false;
        currentModal.fetchedModels = [];
        currentModal.cliModels = [];
      }
    } finally {
      currentModal.saving = false;
      render();
    }
  }, options);

  document
    .querySelectorAll<HTMLInputElement>(
      "#modal-alias-input, #modal-proxy-input, #modal-timezone-input, #modal-shortcut-input, #modal-group-name-input"
    )
    .forEach((input) => {
      input.addEventListener("input", () => {
        if (modal.kind === "add" || modal.kind === "rename") {
          if (input.id === "modal-proxy-input") {
            modal.proxyDraft = input.value;
            modal.proxyTestResult = null;
            document.querySelector("#proxy-test-result")?.remove();
          } else if (input.id === "modal-timezone-input") {
            modal.timezoneDraft = input.value;
          } else {
            modal.draft = input.value;
          }
          if (modal.error) {
            modal.error = undefined;
            document.querySelector("#modal-error-box")?.remove();
          }
        } else if (modal.kind === "group") {
          modal.nameDraft = input.value;
          if (modal.error) {
            modal.error = undefined;
            document.querySelector("#modal-error-box")?.remove();
          }
        } else if (modal.kind === "settings") {
          modal.globalShortcut = input.value;
          if (modal.error) {
            modal.error = undefined;
            document.querySelector("#modal-error-box")?.remove();
          }
        }
      }, options);
      input.addEventListener("keydown", async (ev) => {
        if (ev.key === "Enter" && !isImeComposingKeyEvent(ev)) {
          ev.preventDefault();
          document.querySelector<HTMLButtonElement>("#modal-confirm-btn")?.click();
        } else if (ev.key === "Escape") {
          if (
            (modal.kind === "add" ||
              modal.kind === "rename" ||
              modal.kind === "group" ||
              modal.kind === "settings") &&
            modal.saving
          ) {
            return;
          }
          ev.preventDefault();
          ev.stopPropagation();
          await setModal({ kind: "none" });
        }
      }, options);
    });

  document.querySelector("#modal-cancel-btn")?.addEventListener("click", async () => {
    if (isModalCloseBlocked(modal)) return;
    await closeCurrentModal();
  }, options);

  document.querySelector("#modal-confirm-btn")?.addEventListener("click", async () => {
    const currentModal = modal;
    if (currentModal.kind === "add" || currentModal.kind === "rename") {
      if (currentModal.saving) return;
      const supportsProxy = supportsAccountProxy(state.platform);
      const alias = currentModal.draft.trim();
      const proxyPoolId = supportsProxy ? currentModal.proxyPoolIdDraft.trim() : undefined;
      const proxyPoolNodeId =
        supportsProxy && proxyPoolId ? currentModal.proxyPoolNodeIdDraft.trim() : undefined;
      const proxyUrl =
        supportsProxy && !proxyPoolId ? currentModal.proxyDraft.trim() : undefined;
      const timezone = currentModal.timezoneDraft.trim();

      if (currentModal.kind === "add" && currentModal.batchMode) {
        const items = parseBatchCookieItems(
          currentModal.batchTextDraft ?? "",
          currentModal.batchFiles ?? []
        );
        if (items.length === 0) {
          currentModal.error = t("请先粘贴批量 Cookie 或选择 Cookie 文件");
          render();
          return;
        }
        if (items.length > 100) {
          currentModal.error = t("单次批量导入最多支持 100 个账号");
          render();
          return;
        }
        currentModal.error = undefined;
        currentModal.batchResult = null;
        currentModal.saving = true;
        render();
        const proxyViaRelay = supportsProxy && !proxyPoolId ? Boolean(currentModal.proxyViaRelayDraft) : undefined;
        let done = false;
        try {
          const res = await invoke<BatchImportAccountsUiResult & { snapshot: ManagerSnapshot }>(
            "plugin:pro|batch_import_accounts",
            {
              providerId: currentModal.providerId,
              items,
              proxyUrl: proxyUrl ?? "",
              timezone,
              proxyPoolId: proxyPoolId || undefined,
              proxyPoolNodeId: proxyPoolNodeId || undefined,
              proxyViaRelay,
            }
          );
          snapshot = res.snapshot;
          syncViewModeFromSnapshot(snapshot);
          currentModal.batchResult = {
            total: res.total,
            succeeded: res.succeeded,
            failed: res.failed,
            results: res.results,
          };
          done = res.failed === 0;
        } catch (err) {
          currentModal.error = String(err);
        } finally {
          currentModal.saving = false;
          if (modal === currentModal) {
            render();
            if (!done) {
              document.querySelector("#modal-error-box")?.scrollIntoView({ block: "nearest" });
            }
          }
        }
        if (done && modal === currentModal) {
          await setModal({ kind: "none" });
        }
        return;
      }

      currentModal.error = undefined;
      currentModal.saving = true;
      render();
      let saved = false;
      try {
        const rawCookies = (currentModal.cookieDraft ?? "").trim();
        const proxyViaRelay = supportsProxy && !proxyPoolId ? Boolean(currentModal.proxyViaRelayDraft) : undefined;
        saved = currentModal.kind === "add"
          ? await callCommand("add_account", {
            providerId: currentModal.providerId,
            alias,
            proxyUrl: proxyUrl ?? "",
            timezone,
            rawCookies: rawCookies || undefined,
            proxyPoolId: proxyPoolId || undefined,
            proxyPoolNodeId: proxyPoolNodeId || undefined,
            proxyViaRelay,
          })
          : await callCommand("rename_account", {
            providerId: currentModal.account.providerId,
            uuid: currentModal.account.uuid,
            alias,
            proxyUrl: proxyUrl ?? "",
            timezone,
            proxyPoolId: supportsProxy ? proxyPoolId ?? "" : undefined,
            proxyPoolNodeId: supportsProxy ? proxyPoolNodeId ?? "" : undefined,
            proxyViaRelay,
          });
        if (
          saved &&
          currentModal.kind === "rename" &&
          (supportsWebProtocolSwitch(currentModal.account.providerId) ||
            currentModal.account.providerId === "dot") &&
          Boolean(currentModal.lightweightChat) !== Boolean(currentModal.account.lightweightChat)
        ) {
          saved = await callCommand("set_account_lightweight_chat", {
            providerId: currentModal.account.providerId,
            uuid: currentModal.account.uuid,
            enabled: Boolean(currentModal.lightweightChat),
          });
        }
        if (saved && currentModal.kind === "rename" && rawCookies) {
          saved = await callCommand("import_account_cookies", {
            providerId: currentModal.account.providerId,
            uuid: currentModal.account.uuid,
            rawCookies,
          });
        }
      } finally {
        currentModal.saving = false;
        if (modal === currentModal && !saved) {
          render();
          document.querySelector("#modal-error-box")?.scrollIntoView({ block: "nearest" });
        }
      }
      if (saved && modal === currentModal) {
        await setModal({ kind: "none" });
      }
    } else if (currentModal.kind === "settings") {
      if (currentModal.saving || currentModal.pickingDownloadDirectory) return;
      currentModal.error = undefined;
      currentModal.saving = true;
      render();
      let saved = false;
      try {
        const curBridge = snapshot?.settings.browserBridge;
        const bridgeChanged =
          Boolean(snapshot) &&
          !isMobilePlatform(snapshot!.platform) &&
          (Boolean(curBridge?.enabled) !== currentModal.bridgeEnabled ||
            (curBridge?.port ?? 17865) !== currentModal.bridgePort ||
            (curBridge?.maxAgentSteps ?? 12) !== currentModal.bridgeMaxSteps ||
            (curBridge?.requireApprovalForSensitive ?? true) !==
              currentModal.bridgeRequireApproval);
        saved = await callCommand("update_app_settings", {
          minimizeToTray: currentModal.minimizeToTray,
          globalShortcut: currentModal.globalShortcut.trim(),
          autoApprove: currentModal.autoApprove,
          isolateSameProxyKeepAlive: currentModal.isolateSameProxyKeepAlive,
          maxWarmDesktopViews: currentModal.maxWarmDesktopViews,
          idleReclaimMins: currentModal.idleReclaimMins,
          silentSyncIntervalMins: currentModal.silentSyncIntervalMins,
          enableProtocolTransport: currentModal.enableProtocolTransport,
          uiZoomPercent: currentModal.uiZoomPercent,
          replyNotificationEnabled: currentModal.replyNotificationEnabled,
          replySoundEnabled: currentModal.replySoundEnabled,
          replySoundPreset: currentModal.replySoundPreset,
          replySoundVolume: currentModal.replySoundVolume,
          replySoundCustomName: currentModal.clearReplySoundCustom
            ? null
            : currentModal.replySoundCustomName,
          replySoundCustomDataUrl: currentModal.clearReplySoundCustom
            ? null
            : currentModal.replySoundCustomDataUrl,
          clearReplySoundCustom: currentModal.clearReplySoundCustom,
          notifyOnlyWhenBackground: currentModal.notifyOnlyWhenBackground,
          downloadDirectory: !isMobilePlatform(state.platform) &&
            currentModal.downloadDirectory !== (snapshot?.settings.downloadDirectory ?? "")
            ? currentModal.downloadDirectory
            : undefined,
          translationEngine: currentModal.translationEngine,
          translationTargetLang: currentModal.translationTargetLang,
          translationSecondaryLang: currentModal.translationSecondaryLang,
          translationMuseUuids: currentModal.translationMuseUuids,
        });
        if (saved && bridgeChanged) {
          try {
            const bridgeRes = await invoke<BrowserBridgeUpdateResponse>(
              "update_browser_bridge_config",
              {
                enabled: currentModal.bridgeEnabled,
                port: currentModal.bridgePort,
                maxAgentSteps: currentModal.bridgeMaxSteps,
                requireApprovalForSensitive: currentModal.bridgeRequireApproval,
                regenerateToken: false,
              }
            );
            snapshot = bridgeRes.snapshot;
            currentModal.bridgeStatus = bridgeRes.status;
          } catch (bridgeErr) {
            currentModal.error = String(bridgeErr);
            saved = false;
          }
        }
      } finally {
        currentModal.saving = false;
        if (modal === currentModal) {
          render();
          if (!saved) document.querySelector("#modal-error-box")?.scrollIntoView({ block: "nearest" });
        }
      }
    } else if (currentModal.kind === "proxy-pool") {
      if (isModalCloseBlocked(currentModal)) return;
      const lines = currentModal.proxiesDraft
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      currentModal.error = undefined;
      currentModal.saving = true;
      render();
      let saved = false;
      try {
        saved = await callCommand("save_proxy_pool", {
          id: currentModal.poolId,
          name: currentModal.nameDraft.trim(),
          rawProxies: lines,
          timezone: currentModal.timezoneDraft.trim() || null,
          accountKeys: currentModal.selectedAccounts,
          subscriptionUrl: currentModal.subUrlDraft.trim() || null,
          nodeFilter: currentModal.subFilterDraft.trim() || null,
          subscriptionNodes:
            currentModal.subNodes.length > 0 ? currentModal.subNodes : null,
          bypassTun: currentModal.bypassTunDraft,
          dynamicRotating: currentModal.dynamicRotatingDraft,
          enableIpv6: currentModal.settingsDraft ? null : currentModal.relayEnableIpv6Draft,
        });
      } finally {
        currentModal.saving = false;
        if (modal === currentModal && !saved) {
          render();
          document.querySelector("#modal-error-box")?.scrollIntoView({ block: "nearest" });
        }
      }
      if (saved && modal === currentModal) {
        if (currentModal.settingsDraft) {
          if (!currentModal.poolId) {
            const priorIds = new Set(state.proxyPools?.map(pool => pool.id));
            const created = snapshot?.proxyPools?.find(pool => !priorIds.has(pool.id) && pool.name === currentModal.nameDraft.trim());
            currentModal.poolId = created?.id ?? null;
          }
          currentModal.poolQuery = "";
          currentModal.savedFields = poolFields(currentModal);
          showInlineNotice(t("代理池已保存"));
        } else {
          await setModal({ kind: "none" });
        }
        void refreshProxyHealth(provider.id);
      }
    } else if (currentModal.kind === "remove") {
      await setModal({ kind: "none" });
      await callCommand("remove_account", {
        providerId: currentModal.account.providerId,
        uuid: currentModal.account.uuid,
      });
    }
  }, options);
  }

  const openDashboardModal = async () => {
    if (modal.kind !== "none") return;
    await setModal({
      kind: "dashboard",
      providerFilter: dashboardProviderFilter,
      statusFilter: dashboardStatusFilter,
      refreshingAll: dashboardRefreshingAll,
    });
  };

  const openCustomProviderModal = async () => {
    if (modal.kind !== "none") return;
    await setModal({
      kind: "custom-provider",
      nameDraft: "",
      shortNameDraft: "",
      entryUrlDraft: "",
      allowedHostsDraft: "",
    });
  };

  const openPromptTemplatesModal = async () => {
    if (modal.kind !== "none") return;
    await setModal({
      kind: "prompt-templates",
      editingId: null,
      shortcutDraft: "",
      titleDraft: "",
      contentDraft: "",
    });
  };

  document.querySelector("#open-dashboard-btn")?.addEventListener("click", () => {
    void openDashboardModal();
  }, options);
  document.querySelector("#open-custom-provider-btn")?.addEventListener("click", () => {
    void openCustomProviderModal();
  }, options);
  document.querySelector("#open-prompt-templates-btn")?.addEventListener("click", () => {
    if (isMobilePlatform(state.platform)) void openPromptTemplatesModal();
    else selectWorkspaceTab("skills");
  }, options);
  document.querySelector("#direct-template-btn")?.addEventListener("click", () => {
    if (isMobilePlatform(state.platform)) void openPromptTemplatesModal();
    else selectWorkspaceTab("skills");
  }, options);
  document.querySelector("#group-template-btn")?.addEventListener("click", () => {
    if (isMobilePlatform(state.platform)) void openPromptTemplatesModal();
    else selectWorkspaceTab("skills");
  }, options);
  document.querySelector("#direct-note-btn")?.addEventListener("click", () => {
    if (modal.kind !== "none") return;
    void setModal({ kind: "note-picker", target: "direct", query: "" });
  }, options);
  document.querySelector("#group-note-btn")?.addEventListener("click", () => {
    if (modal.kind !== "none") return;
    void setModal({ kind: "note-picker", target: "group", query: "" });
  }, options);
  document.querySelector("#open-notes-mobile-btn")?.addEventListener("click", () => {
    if (modal.kind !== "none") return;
    void setModal({ kind: "notes-mobile", query: "" });
  }, options);
  document.querySelector("#notes-new-btn")?.addEventListener("click", () => editNote(), options);
  document.querySelectorAll<HTMLElement>("[data-open-note-id]").forEach((el) => {
    el.addEventListener("click", () => {
      const note = state.notes?.find(n => n.id === el.dataset.openNoteId);
      if (note) editNote(note);
    }, options);
  });
  document.querySelectorAll<HTMLInputElement>("[data-ai-note-access-toggle]").forEach((cb) => {
    cb.addEventListener("change", async () => {
      const enabled = cb.checked;
      try {
        snapshot = await invoke<ManagerSnapshot>("set_ai_note_access", { enabled });
        snapshot.notice = enabled
          ? t("已开启 AI 读写全局笔记本")
          : t("已关闭 AI 读写全局笔记本");
        rerenderPreservingScroll();
      } catch (err) {
        cb.checked = !enabled;
        if (snapshot) {
          snapshot.notice = String(err);
          rerenderPreservingScroll();
        }
      }
    }, options);
  });
  document.querySelectorAll<HTMLButtonElement>("[data-ai-note-open]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nid = btn.dataset.aiNoteOpen;
      if (!nid) return;
      const note = (state.notes ?? []).find((n) => n.id === nid);
      if (!note) {
        if (snapshot) {
          snapshot.notice = t("该笔记已被移除");
          rerenderPreservingScroll();
        }
        return;
      }
      void setModal({
        kind: "note-editor",
        noteId: note.id,
        titleDraft: note.title,
        contentDraft: note.content,
        tagsDraft: (note.tags ?? []).join(", "),
        pinnedDraft: note.pinned,
        sourceLabelDraft: note.sourceLabel ?? null,
        previewMode: true,
      });
    }, messageBindings.forTarget(btn));
  });
  document.querySelectorAll<HTMLButtonElement>("[data-ai-note-approve], [data-ai-note-reject]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const approve = Boolean(btn.dataset.aiNoteApprove);
      const actionId = btn.dataset.aiNoteApprove || btn.dataset.aiNoteReject;
      const scope = btn.dataset.aiNoteScope;
      const targetId = btn.dataset.aiNoteTarget;
      const msgId = btn.dataset.aiNoteMsg;
      if (!actionId || !scope || !targetId || !msgId) return;
      try {
        snapshot = await invoke<ManagerSnapshot>("resolve_ai_note_action", {
          scope,
          targetId,
          msgId,
          actionId,
          approve,
        });
        rerenderPreservingScroll();
      } catch (err) {
        if (snapshot) {
          snapshot.notice = String(err);
          rerenderPreservingScroll();
        }
      }
    }, messageBindings.forTarget(btn));
  });
  document.querySelectorAll<HTMLButtonElement>("[data-ai-note-undo]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const actionId = btn.dataset.aiNoteUndo;
      const scope = btn.dataset.aiNoteScope;
      const targetId = btn.dataset.aiNoteTarget;
      const msgId = btn.dataset.aiNoteMsg;
      if (!actionId || !scope || !targetId || !msgId) return;
      try {
        snapshot = await invoke<ManagerSnapshot>("undo_ai_note_action", {
          scope,
          targetId,
          msgId,
          actionId,
        });
        snapshot.notice = t("已撤销 AI 笔记修改");
        rerenderPreservingScroll();
      } catch (err) {
        if (snapshot) {
          snapshot.notice = String(err);
          rerenderPreservingScroll();
        }
      }
    }, messageBindings.forTarget(btn));
  });
  document.querySelectorAll<HTMLElement>("[data-delete-custom-provider]").forEach((btn) => {
    btn.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      const providerId = btn.dataset.deleteCustomProvider;
      if (!providerId) return;
      if (modal.kind === "custom-provider") {
        if (modal.saving) return;
        modal.saving = true;
        modal.error = undefined;
        render();
        try {
          snapshot = await invoke<ManagerSnapshot>("delete_custom_provider", { providerId });
          syncViewModeFromSnapshot(snapshot);
        } catch (err) {
          if (modal.kind === "custom-provider") modal.error = String(err);
        } finally {
          if (modal.kind === "custom-provider") {
            modal.saving = false;
            render();
          }
        }
      } else {
        await callCommand("delete_custom_provider", { providerId });
      }
    }, options);
  });
  if (hasModal) {
  document.querySelector<HTMLInputElement>("#notes-mobile-search-input")?.addEventListener("input", (ev) => {
    if (modal.kind === "notes-mobile") {
      modal.query = (ev.currentTarget as HTMLInputElement).value;
      render();
    }
  }, options);
  document.querySelector<HTMLInputElement>("#note-picker-search-input")?.addEventListener("input", (ev) => {
    if (modal.kind === "note-picker") {
      modal.query = (ev.currentTarget as HTMLInputElement).value;
      render();
    }
  }, options);
  document.querySelectorAll<HTMLButtonElement>("[data-pick-note-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (modal.kind !== "note-picker") return;
      const note = (state.notes ?? []).find((n) => n.id === btn.dataset.pickNoteId);
      if (!note) return;
      const snippet = `[${t("笔记")}: ${note.title}]\n${note.content}`;
      if (state.activeAccount) {
        const key = `${state.activeAccount.providerId}:${state.activeAccount.uuid}`;
        const cur = cueDirectDrafts[key] ?? "";
        cueDirectDrafts[key] = cur.trim() ? `${cur}\n\n${snippet}` : snippet;
      }
      await setModal({ kind: "none" });
    }, options);
  });
  document.querySelector<HTMLInputElement>("#note-title-input")?.addEventListener("input", (ev) => {
    if (modal.kind === "note-editor") modal.titleDraft = (ev.currentTarget as HTMLInputElement).value;
  }, options);
  document.querySelector<HTMLInputElement>("#note-tags-input")?.addEventListener("input", (ev) => {
    if (modal.kind === "note-editor") modal.tagsDraft = (ev.currentTarget as HTMLInputElement).value;
  }, options);
  document.querySelector<HTMLTextAreaElement>("#note-content-input")?.addEventListener("input", (ev) => {
    if (modal.kind === "note-editor") {
      const val = (ev.currentTarget as HTMLTextAreaElement).value;
      modal.contentDraft = val;
      const isEmpty = !val.trim();
      const copyBtn = document.querySelector<HTMLButtonElement>("#note-copy-btn");
      if (copyBtn) copyBtn.disabled = isEmpty;
      const insertBtn = document.querySelector<HTMLButtonElement>("#note-insert-chat-btn");
      if (insertBtn) insertBtn.disabled = isEmpty;
      const pushBtn = document.querySelector<HTMLButtonElement>("#note-push-group-ctx-btn");
      if (pushBtn) pushBtn.disabled = Boolean(modal.saving) || isEmpty;
    }
  }, options);
  document.querySelector("#note-pin-toggle-btn")?.addEventListener("click", () => {
    if (modal.kind !== "note-editor" || modal.saving) return;
    modal.pinnedDraft = !modal.pinnedDraft;
    render();
  }, options);
  document.querySelector("#note-preview-toggle-btn")?.addEventListener("click", () => {
    if (modal.kind !== "note-editor") return;
    modal.previewMode = !modal.previewMode;
    render();
  }, options);
  document.querySelector("#note-copy-btn")?.addEventListener("click", (ev) => {
    if (modal.kind !== "note-editor") return;
    void copyTextWithFlash(modal.contentDraft, ev.currentTarget as HTMLElement);
  }, options);
  document.querySelector("#note-export-md-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "note-editor" || cur.saving || !cur.noteId) return;
    cur.saving = true;
    cur.error = undefined;
    render();
    try {
      const res = await invoke<{ savedPath: string | null }>("export_note_markdown", { noteId: cur.noteId });
      if (res.savedPath) showInlineNotice(t("已导出至：{0}", res.savedPath));
    } catch (err) {
      if (modal === cur) cur.error = String(err);
    } finally {
      if (modal === cur) {
        cur.saving = false;
        render();
      }
    }
  }, options);
  document.querySelector("#note-insert-chat-btn")?.addEventListener("click", async () => {
    if (modal.kind !== "note-editor") return;
    const title = modal.titleDraft.trim() || t("笔记");
    const snippet = `[${title}]\n${modal.contentDraft.trim()}`;
    if (state.activeAccount) {
      const key = `${state.activeAccount.providerId}:${state.activeAccount.uuid}`;
      const cur = cueDirectDrafts[key] ?? "";
      cueDirectDrafts[key] = cur.trim() ? `${cur}\n\n${snippet}` : snippet;
    }
    await setModal({ kind: "none" });
  }, options);
  document.querySelector("#note-delete-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "note-editor" || cur.saving || !cur.noteId) return;
    cur.saving = true;
    cur.error = undefined;
    render();
    try {
      snapshot = await invoke<ManagerSnapshot>("delete_note", { noteId: cur.noteId });
      await setModal({ kind: "none" });
    } catch (err) {
      if (modal === cur) cur.error = String(err);
    } finally {
      if (modal === cur) {
        cur.saving = false;
        render();
      }
    }
  }, options);
  document.querySelector("#note-save-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "note-editor" || cur.saving) return;
    cur.saving = true;
    cur.error = undefined;
    render();
    try {
      const tags = cur.tagsDraft
        .split(/[,，、\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      snapshot = await invoke<ManagerSnapshot>("upsert_note", {
        id: cur.noteId,
        title: cur.titleDraft,
        content: cur.contentDraft,
        tags,
        pinned: cur.pinnedDraft,
        sourceLabel: cur.sourceLabelDraft,
      });
      await setModal({ kind: "none" });
    } catch (err) {
      if (modal === cur) cur.error = String(err);
    } finally {
      if (modal === cur) {
        cur.saving = false;
        render();
      }
    }
  }, options);

  document.querySelectorAll<HTMLButtonElement>("[data-custom-site-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "custom-provider" || modal.saving) return;
      const idx = Number(btn.dataset.customSitePreset ?? "-1");
      const preset = CUSTOM_SITE_PRESETS[idx];
      if (!preset) return;
      modal.nameDraft = preset.name;
      modal.shortNameDraft = preset.shortName;
      modal.entryUrlDraft = preset.entryUrl;
      modal.allowedHostsDraft = preset.allowedHosts;
      modal.error = undefined;
      render();
    }, options);
  });
  document.querySelector<HTMLInputElement>("#custom-site-name")?.addEventListener("input", (ev) => {
    if (modal.kind === "custom-provider") modal.nameDraft = (ev.currentTarget as HTMLInputElement).value;
  }, options);
  document.querySelector<HTMLInputElement>("#custom-site-short")?.addEventListener("input", (ev) => {
    if (modal.kind === "custom-provider") modal.shortNameDraft = (ev.currentTarget as HTMLInputElement).value;
  }, options);
  document.querySelector<HTMLInputElement>("#custom-site-url")?.addEventListener("input", (ev) => {
    if (modal.kind === "custom-provider") modal.entryUrlDraft = (ev.currentTarget as HTMLInputElement).value;
  }, options);
  document.querySelector<HTMLInputElement>("#custom-site-hosts")?.addEventListener("input", (ev) => {
    if (modal.kind === "custom-provider") modal.allowedHostsDraft = (ev.currentTarget as HTMLInputElement).value;
  }, options);
  document.querySelector("#custom-site-save-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "custom-provider" || cur.saving) return;
    cur.saving = true;
    cur.error = undefined;
    render();
    try {
      const hosts = cur.allowedHostsDraft
        .split(/[\s,，]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      snapshot = await invoke<ManagerSnapshot>("add_custom_provider", {
        name: cur.nameDraft.trim(),
        shortName: cur.shortNameDraft.trim(),
        entryUrl: cur.entryUrlDraft.trim(),
        allowedHosts: hosts,
      });
      syncViewModeFromSnapshot(snapshot);
      if (modal === cur) {
        cur.nameDraft = "";
        cur.shortNameDraft = "";
        cur.entryUrlDraft = "";
        cur.allowedHostsDraft = "";
      }
    } catch (err) {
      if (modal === cur) cur.error = String(err);
    } finally {
      if (modal === cur) {
        cur.saving = false;
        render();
      }
    }
  }, options);

  document.querySelector<HTMLInputElement>("#tpl-shortcut-input")?.addEventListener("input", (ev) => {
    if (modal.kind === "prompt-templates") modal.shortcutDraft = (ev.currentTarget as HTMLInputElement).value;
  }, options);
  document.querySelector<HTMLInputElement>("#tpl-title-input")?.addEventListener("input", (ev) => {
    if (modal.kind === "prompt-templates") modal.titleDraft = (ev.currentTarget as HTMLInputElement).value;
  }, options);
  document.querySelector<HTMLTextAreaElement>("#tpl-content-input")?.addEventListener("input", (ev) => {
    if (modal.kind === "prompt-templates") modal.contentDraft = (ev.currentTarget as HTMLTextAreaElement).value;
  }, options);
  document.querySelector("#tpl-cancel-edit-btn")?.addEventListener("click", () => {
    if (modal.kind !== "prompt-templates" || modal.saving) return;
    modal.editingId = null;
    modal.shortcutDraft = "";
    modal.titleDraft = "";
    modal.contentDraft = "";
    modal.error = undefined;
    render();
  }, options);
  document.querySelectorAll<HTMLButtonElement>("[data-edit-tpl-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "prompt-templates" || modal.saving) return;
      const tpl = (state.promptTemplates ?? []).find((t) => t.id === btn.dataset.editTplId);
      if (!tpl) return;
      modal.editingId = tpl.id;
      modal.shortcutDraft = tpl.shortcut;
      modal.titleDraft = tpl.title;
      modal.contentDraft = tpl.content;
      modal.error = undefined;
      render();
    }, options);
  });
  document.querySelectorAll<HTMLButtonElement>("[data-delete-tpl-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const cur = modal;
      if (cur.kind !== "prompt-templates" || cur.saving) return;
      const id = btn.dataset.deleteTplId;
      if (!id) return;
      cur.saving = true;
      cur.error = undefined;
      render();
      try {
        snapshot = await invoke<ManagerSnapshot>("delete_prompt_template", { id });
        if (cur.editingId === id) {
          cur.editingId = null;
          cur.shortcutDraft = "";
          cur.titleDraft = "";
          cur.contentDraft = "";
        }
      } catch (err) {
        if (modal === cur) cur.error = String(err);
      } finally {
        if (modal === cur) {
          cur.saving = false;
          render();
        }
      }
    }, options);
  });
  document.querySelector("#tpl-save-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "prompt-templates" || cur.saving) return;
    cur.saving = true;
    cur.error = undefined;
    render();
    try {
      snapshot = await invoke<ManagerSnapshot>("save_prompt_template", {
        id: cur.editingId,
        shortcut: cur.shortcutDraft.trim(),
        title: cur.titleDraft.trim(),
        content: cur.contentDraft.trim(),
      });
      if (modal === cur) {
        cur.editingId = null;
        cur.shortcutDraft = "";
        cur.titleDraft = "";
        cur.contentDraft = "";
      }
    } catch (err) {
      if (modal === cur) cur.error = String(err);
    } finally {
      if (modal === cur) {
        cur.saving = false;
        render();
      }
    }
  }, options);

  document.querySelectorAll<HTMLButtonElement>("[data-dash-status]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "dashboard") return;
      const next = btn.dataset.dashStatus as "all" | "alerts" | "available" | undefined;
      if (!next) return;
      dashboardStatusFilter = next;
      modal.statusFilter = next;
      render();
    }, options);
  });
  document.querySelectorAll<HTMLButtonElement>("[data-dash-provider]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "dashboard") return;
      const next = btn.dataset.dashProvider ?? "all";
      dashboardProviderFilter = next;
      modal.providerFilter = next;
      render();
    }, options);
  });
  document.querySelector("#dash-refresh-all-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "dashboard" || cur.refreshingAll) return;
    dashboardRefreshingAll = true;
    cur.refreshingAll = true;
    render();
    try {
      snapshot = await invoke<ManagerSnapshot>("trigger_quota_sync");
    } catch {
    } finally {
      dashboardRefreshingAll = false;
      if (modal === cur) {
        cur.refreshingAll = false;
        render();
      }
    }
  }, options);
  document.querySelectorAll<HTMLElement>("[data-dash-switch-provider]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const pid = btn.dataset.dashSwitchProvider as ProviderId | undefined;
      const uuid = btn.dataset.dashSwitchUuid;
      if (!pid || !uuid) return;
      await setModal({ kind: "none" });
      viewMode = "provider";
      clearUnreadForTarget(unreadKeyForAccount(pid, uuid));
      const ok = await callCommand("switch_account", { providerId: pid, uuid });
      if (ok && isMobilePlatform(state.platform)) {
        const refreshed = snapshot?.accounts.find((a) => a.providerId === pid && a.uuid === uuid);
        if (usesNativeDirectStage(refreshed)) {
          await setModal({ kind: "cue-auth", providerId: pid, uuid });
        }
      }
    }, options);
  });
  }

  if (desktopSearchQuery.trim() || mobileMessagesQuery.trim()) {
  document.querySelectorAll<HTMLElement>("[data-jump-hit-provider]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const pid = btn.dataset.jumpHitProvider as ProviderId | undefined;
      const uuid = btn.dataset.jumpHitUuid;
      const topicId = btn.dataset.jumpHitTopic;
      const msgId = btn.dataset.jumpMsgId;
      if (!pid || !uuid || !msgId) return;
      if (topicId) {
        if (cueStageBusy) return;
        cueStageBusy = true;
        try {
          if (!await changeDirectTopic(state, pid, uuid, topicId)) return;
        } catch (err) {
          showInlineNotice(String(err));
          return;
        } finally {
          cueStageBusy = false;
          rerenderPreservingScroll();
        }
      }
      pendingScrollMessageId = msgId;
      desktopSearchQuery = "";
      mobileMessagesQuery = "";
      clearUnreadForTarget(unreadKeyForAccount(pid, uuid));
      directTopicsOpen = false;
      await callCommand("switch_account", { providerId: pid, uuid });
      if (isMobilePlatform(state.platform)) {
        const refreshed = snapshot?.accounts.find((a) => a.providerId === pid && a.uuid === uuid);
        const ext = (snapshot?.externalAgents ?? []).find((e) => e.id === uuid);
        if (usesNativeDirectStage(refreshed) || ext) {
          await setModal({ kind: "cue-auth", providerId: pid, uuid });
        }
      }
    }, options);
  });
  }

  if (hasModal) {
  document.querySelectorAll<HTMLButtonElement>("[data-appearance-theme]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const m = btn.dataset.appearanceTheme as ThemeMode | undefined;
      if (m) setThemeMode(m);
    }, options);
  });
  document.querySelectorAll<HTMLButtonElement>("[data-appearance-accent]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const accent = btn.dataset.appearanceAccent;
      if (accent) updateAppearanceConfig({ accent });
    }, options);
  });
  document.querySelector<HTMLInputElement>("#appearance-custom-accent")?.addEventListener("input", (ev) => {
    const val = (ev.currentTarget as HTMLInputElement).value;
    if (/^#[0-9a-fA-F]{6}$/.test(val)) {
      updateAppearanceConfig({ accent: val }, false);
      document.querySelectorAll<HTMLElement>("[data-appearance-accent]").forEach((el) => {
        el.classList.remove("active");
        if (el.hasAttribute("aria-pressed")) el.setAttribute("aria-pressed", "false");
        el.textContent = "";
      });
    }
  }, options);
  document.querySelector<HTMLInputElement>("#appearance-perf-mode")?.addEventListener("change", (ev) => {
    updateAppearanceConfig({ performanceMode: Boolean((ev.currentTarget as HTMLInputElement).checked) }, false);
  }, options);
  }

  document.querySelectorAll<HTMLElement>("[data-open-external]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const url = btn.dataset.openExternal;
      if (!url) return;
      await invoke("open_external_url", { url }).catch(() => {});
    }, options);
  });

  if (modal.kind === "command-palette") {
  document.querySelector<HTMLInputElement>("#cmd-palette-input")?.addEventListener("input", (ev) => {
    if (modal.kind === "command-palette") {
      modal.query = (ev.currentTarget as HTMLInputElement).value;
      render();
    }
  }, options);

  document.querySelectorAll<HTMLButtonElement>("[data-cmd-action]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const act = btn.dataset.cmdAction;
      const payload = btn.dataset.cmdPayload || "";
      await setModal({ kind: "none" });
      if (act === "switch-account") {
        const [pid, uuid] = payload.split("::");
        if (pid && uuid) {
          revealConversation();
          viewMode = "provider";
          await callCommand("switch_account", { providerId: pid, uuid });
        }
      } else if (act === "open-appearance") {
        await openSettingsModal("appearance");
      } else if (act === "cycle-theme") {
        cycleThemeMode();
      } else if (act && snapshot && !isMobilePlatform(snapshot.platform)) {
        const extCtx = buildDesktopExtensionContext(snapshot);
        for (const ext of getDesktopExtensions()) {
          if (await ext.handleCommandAction?.(act, payload, extCtx)) {
            break;
          }
        }
      }
    }, options);
  });
  }

  if (!isMobilePlatform(state.platform)) {
    const extCtx = buildDesktopExtensionContext(state);
    for (const ext of getDesktopExtensions()) {
      ext.bindEvents?.(extCtx);
    }
  }

  bindChatMessageScrollTracking();
}

function groupModalVisualSignature(s: ManagerSnapshot): string {
  return JSON.stringify({
    selectedProviderId: s.selectedProviderId,
    activeGroupId: s.activeGroupId,
    notice: s.notice,
    conflicts: s.conflicts,
    providers: s.providers.map((p) => [p.id, p.enabled, p.shortName]),
    accounts: s.accounts.map((a) => [
      a.providerId,
      a.uuid,
      a.alias,
      a.authState,
      a.avatarUrl,
      a.cookieExpiresAtMs,
      a.cookieSessionOnly,
    ]),
    accountErrors: s.accountErrors,
    externalAgents: (s.externalAgents ?? []).map((e) => [
      e.id,
      e.kind,
      e.name,
      e.model,
      e.command,
    ]),
    groupChats: s.groupChats.map((g) => {
      const lastMsg = g.messages[g.messages.length - 1];
      return [
        g.id,
        g.name,
        g.members.length,
        g.messages.length,
        lastMsg ? [lastMsg.id, lastMsg.status, lastMsg.content.length] : null,
      ];
    }),
  });
}

function brainModalVisualSignature(s: ManagerSnapshot): string {
  return JSON.stringify({
    accounts: s.accounts.map((a) => [a.providerId, a.uuid, a.alias, a.authState]),
    externalAgents: (s.externalAgents ?? []).map((e) => [
      e.id,
      e.name,
      e.kind,
      e.model,
      e.hostDeviceId ?? "",
    ]),
    mcpServers: (s.settings.mcpServers ?? []).map((m) => [m.id, m.name, m.enabled, m.transport]),
    remoteControlSyncAllowed: Boolean(s.remoteControlSyncAllowed),
  });
}

function syncModalVisualSignature(s: ManagerSnapshot): string {
  const wd = s.settings.webdav;
  const sh = s.selfHostedSyncStatus;
  return JSON.stringify({
    accountsCount: s.accounts.length,
    webdav: wd
      ? [
          wd.provider,
          wd.url,
          wd.username,
          wd.autoSyncEnabled,
          wd.lastSyncAtMs,
          wd.lastSyncStatus,
        ]
      : null,
    selfHosted: sh
      ? [sh.connected, sh.connecting, sh.latestSeq, sh.lastError]
      : null,
  });
}

function externalAgentsModalVisualSignature(s: ManagerSnapshot): string {
  return JSON.stringify(
    (s.externalAgents ?? []).map((e) => [e.id, e.kind, e.name, e.baseUrl, e.model, e.command, e.hostDeviceId ?? ""])
  );
}

const INPUT_FORM_MODAL_KINDS: ReadonlySet<ModalMode["kind"]> = new Set([
  "add",
  "rename",
  "settings",
  "custom-provider",
  "prompt-templates",
  "proxy-pool",
  "group-knowledge",
  "note-editor",
]);

function shouldDeferStateChangedWhileModalOpen(
  prevSnapshot: ManagerSnapshot | null,
  nextSnapshot: ManagerSnapshot
): boolean {
  if (suppressStateChangedRenderDuringSetModal) return true;
  if (modal.kind === "none") return false;
  if (
    modal.kind === "group" &&
    !modal.saving &&
    prevSnapshot &&
    groupModalVisualSignature(prevSnapshot) === groupModalVisualSignature(nextSnapshot)
  ) {
    return true;
  }
  if (
    modal.kind === "brain" &&
    !modal.saving &&
    prevSnapshot &&
    brainModalVisualSignature(prevSnapshot) === brainModalVisualSignature(nextSnapshot)
  ) {
    return true;
  }
  if (modal.kind === "sync") {
    const ae = document.activeElement;
    const focusedInsideModal = Boolean(
      ae &&
        (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.tagName === "SELECT") &&
        ae.closest(".inline-modal")
    );
    if (focusedInsideModal) return true;
    if (prevSnapshot && syncModalVisualSignature(prevSnapshot) === syncModalVisualSignature(nextSnapshot)) {
      return true;
    }
    return false;
  }
  if (modal.kind === "external-agents") {
    const ae = document.activeElement;
    const focusedInsideModal = Boolean(
      ae &&
        (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.tagName === "SELECT") &&
        ae.closest(".inline-modal")
    );
    if (focusedInsideModal) return true;
    if (
      prevSnapshot &&
      externalAgentsModalVisualSignature(prevSnapshot) === externalAgentsModalVisualSignature(nextSnapshot)
    ) {
      return true;
    }
    return false;
  }
  if (INPUT_FORM_MODAL_KINDS.has(modal.kind)) {
    const ae = document.activeElement;
    const focusedInsideModal = Boolean(
      ae &&
        (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.tagName === "SELECT") &&
        ae.closest(".inline-modal")
    );
    const mobileIdleSheet = isMobilePlatform(nextSnapshot.platform) && !isModalCloseBlocked(modal);
    if (focusedInsideModal || mobileIdleSheet) {
      return true;
    }
  }
  return false;
}

async function bootstrap(): Promise<void> {
  if (getLanguage() === "en") {
    await ensureLanguageResources("en");
  }
  document.addEventListener(
    "compositionstart",
    () => {
      imeComposing = true;
    },
    true
  );
  const finishComposition = (): void => {
    if (!imeComposing) return;
    imeComposing = false;
    lastCompositionEndMs = Date.now();
    if (pendingRenderAfterComposition) {
      pendingRenderAfterComposition = false;
      queueMicrotask(() => render());
    }
  };
  document.addEventListener("compositionend", finishComposition, true);
  document.addEventListener("focusout", finishComposition, true);

  await listen<[string, string, string]>("manager-stream-text", ({ payload: [key, id, content] }) => {
    if (!snapshot) return;
    const group = snapshot.groupChats.find((entry) => `group:${entry.id}` === key);
    const chat = group ? undefined : snapshot.cueDirectChats?.find(
      (entry) => `direct:${entry.providerId ?? "cue"}:${entry.accountUuid}` === key
    );
    const message = (group ?? chat)?.messages.find((entry) => entry.id === id)
      ?? chat?.archivedTopics?.flatMap((topic) => topic.messages).find((entry) => entry.id === id);
    if (!message || message.status !== "streaming") return;
    message.content = content;
    const container = document.querySelector<HTMLElement>(`.group-messages[data-chat-scroll-key="${CSS.escape(key)}"]`);
    if (!container) return;
    const query = (group ? groupSearchQuery : directSearchQuery).trim().toLowerCase();
    const row = container.querySelector<HTMLElement>(`.group-msg[data-msg-id="${CSS.escape(id)}"]`);
    const matches = !query || matchesChatSearch(message, query);
    if (!matches && !row) return;
    const body = row?.querySelector<HTMLElement>(".group-msg-text");
    // Rebuild search counts and empty states only when a result enters or leaves the list.
    if (!body || !matches || (query && (imeComposing || !content.trim() || message.noteActions?.length))) {
      if (imeComposing) pendingRenderAfterComposition = true;
      else rerenderPreservingScroll();
      return;
    }
    patchHtml(body, renderMessageTextWithMentions(content, group ? computeGroupMemberAliasesForRender(snapshot, group) : [], group ? undefined : "stream"));
    followStreamingText(container, key);
  }, { target: "manager" });

  const chatReadModel = new ReadModelSync();
  void listen("chat-read-model-changed", () => {
    void chatReadModel.sync(snapshot).catch(() => {});
  }, { target: "manager" });

  await listen<ManagerSnapshot>("manager-state-changed", (event) => {
    snapshotEventSeq += 1;
    const prevSnapshot = snapshot;
    const nextSnapshot = event.payload;
    if (imeComposing) {
      const ae = document.activeElement;
      if (!ae || (ae.tagName !== "INPUT" && ae.tagName !== "TEXTAREA")) {
        imeComposing = false;
        pendingRenderAfterComposition = false;
      }
    }
    if (shouldDeferStateChangedWhileModalOpen(prevSnapshot, nextSnapshot)) {
      snapshot = nextSnapshot;
      syncViewModeFromSnapshot(snapshot);
      if (snapshot.activeAccount || !snapshot.switchingAccount) {
        optimisticSwitching = null;
      }
      return;
    }
    if (imeComposing) {
      snapshot = nextSnapshot;
      syncViewModeFromSnapshot(snapshot);
      if (snapshot.activeAccount || !snapshot.switchingAccount) {
        optimisticSwitching = null;
      }
      pendingRenderAfterComposition = true;
      return;
    }
    if (
      modal.kind === "none" &&
      !hasActiveExtensionModal() &&
      prevSnapshot
    ) {
      const nextCtx = buildDesktopExtensionContext(nextSnapshot);
      if (getDesktopExtensions().some((ext) => ext.patchOnSnapshot?.(prevSnapshot, nextCtx))) {
        snapshot = nextSnapshot;
        syncAndroidDocumentZoom(clampUiZoomPercent(snapshot.settings.uiZoomPercent));
        syncViewModeFromSnapshot(snapshot);
        if (snapshot.activeAccount || !snapshot.switchingAccount) {
          optimisticSwitching = null;
        }
        patchDesktopUnreadBadgesInDom(snapshot);
        return;
      }
    }
    saveScrollPosition();
    snapshot = nextSnapshot;
    syncAndroidDocumentZoom(clampUiZoomPercent(snapshot.settings.uiZoomPercent));
    syncViewModeFromSnapshot(snapshot);
    if (snapshot.activeAccount || !snapshot.switchingAccount) {
      optimisticSwitching = null;
    }
    render();
    restoreScrollPosition();
  });

  await listen<DownloadNoticeEvent>("download-event", (event) => {
    downloadToast = event.payload;
    clearDownloadToastTimer();
    rerenderPreservingScroll();
    scheduleDownloadToastDismiss();
  });

  const navigateNotificationTarget = async (target: NotificationClickTarget) => {
    if (!target) return;
    if (modal.kind !== "none") {
      await setModal({ kind: "none" });
    }
    if ((target.kind === "direct" || target.kind === "alert") && target.providerId && target.accountUuid) {
      const pid = target.providerId as ProviderId;
      clearUnreadForTarget(unreadKeyForAccount(pid, target.accountUuid));
      viewMode = "provider";
      directTopicsOpen = false;
      if (snapshot && !isMobilePlatform(snapshot.platform)) {
        revealConversation();
      }
      const ok = await callCommand("switch_account", {
        providerId: pid,
        uuid: target.accountUuid,
      });
      if (ok && snapshot && isMobilePlatform(snapshot.platform)) {
        const refreshed = snapshot.accounts.find(
          (a) => a.providerId === pid && a.uuid === target.accountUuid
        );
        const ext = findDirectExternalAgentById(snapshot, target.accountUuid);
        if (usesNativeDirectStage(refreshed) || ext) {
          await setModal({ kind: "cue-auth", providerId: pid, uuid: target.accountUuid });
        }
      }
    }
  };

  await listen<NotificationClickTarget>("notification-open-target", (event) => {
    void navigateNotificationTarget(event.payload);
  });

  await listen<AiReplyNotificationPayload>("ai-reply-notify", (event) => {
    const p = event.payload;
    const isFocused = Boolean(p.windowFocused) || document.hasFocus();
    const viewingSameGroup = Boolean(
      snapshot &&
        p.kind === "group" &&
        p.groupId &&
        viewMode === "groups" &&
        snapshot.activeGroupId === p.groupId &&
        (!isMobilePlatform(snapshot.platform) || !mobileGroupListOpen)
    );
    const viewingSameDirect = Boolean(
      snapshot &&
        p.kind === "direct" &&
        p.providerId &&
        p.accountUuid &&
        viewMode === "provider" &&
        snapshot.activeAccount?.providerId === p.providerId &&
        snapshot.activeAccount?.uuid === p.accountUuid &&
        (!isMobilePlatform(snapshot.platform) || modal.kind === "cue-auth")
    );
    const extNotifyTarget: ExtensionUnreadTarget | null =
      p.kind === "group" && p.groupId
        ? { kind: "group", groupId: p.groupId }
        : p.kind === "direct" && p.providerId && p.accountUuid
          ? { kind: "account", providerId: p.providerId, uuid: p.accountUuid }
          : null;
    const viewingInFocusedExtPane = Boolean(
      snapshot &&
        !isMobilePlatform(snapshot.platform) &&
        extNotifyTarget &&
        getDesktopExtensions().some((ext) => ext.isSourceFocused?.(extNotifyTarget))
    );
    if (p.kind !== "test") {
      const shouldAddUnread =
        isFocused && viewingInFocusedExtPane
          ? false
          : p.kind === "group"
            ? !(isFocused && viewingSameGroup)
            : p.kind === "direct"
              ? !(isFocused && viewingSameDirect)
              : false;
      if (shouldAddUnread) {
        const useInPlaceExtUnread = Boolean(
          snapshot &&
            !isMobilePlatform(snapshot.platform) &&
            findDesktopExtensionTab(desktopTab)?.fullWidthStage
        );
        if (p.kind === "group" && p.groupId) {
          incrementUnreadForTarget(unreadKeyForGroup(p.groupId));
          if (useInPlaceExtUnread && snapshot) {
            patchDesktopUnreadBadgesInDom(snapshot);
            const extCtx = buildDesktopExtensionContext(snapshot);
            getDesktopExtensions().forEach((ext) => ext.refreshUnreadIndicators?.(extCtx));
          } else {
            rerenderPreservingScroll();
          }
        } else if (p.kind === "direct" && p.providerId && p.accountUuid) {
          incrementUnreadForTarget(unreadKeyForAccount(p.providerId, p.accountUuid));
          if (useInPlaceExtUnread && snapshot) {
            patchDesktopUnreadBadgesInDom(snapshot);
            const extCtx = buildDesktopExtensionContext(snapshot);
            getDesktopExtensions().forEach((ext) => ext.refreshUnreadIndicators?.(extCtx));
          } else {
            rerenderPreservingScroll();
          }
        }
      }
    }
    if (p.kind !== "test" && p.onlyWhenBackground && isFocused && (viewingSameGroup || viewingSameDirect || viewingInFocusedExtPane)) {
      return;
    }
    if (p.playSound) {
      playReplyNotificationSound(p.kind === "test");
    }
  });

  await listen<DesktopControlProgressPayload>("desktop-control-progress", (event) => {
    const evt = event.payload;
    desktopControlProgress = evt.active ? evt : null;
    const existing = document.querySelector<HTMLElement>("#desktop-control-bar");
    if (evt.active) {
      if (existing) {
        const textEl = existing.querySelector<HTMLElement>(".desktop-control-text");
        if (textEl) {
          const label = formatDesktopControlLabel(evt);
          textEl.textContent = label;
          textEl.title = label;
        }
      } else {
        rerenderPreservingScroll();
      }
    } else if (existing) {
      existing.remove();
    }
  });

  await listen<UpdateProgressEvent>("update-progress", (event) => {
    const evt = event.payload;
    updateState.progress = evt;
    if (evt.stage === "error") {
      updateState.error = evt.message;
    }
    if (!updatePageVisible(modal)) {
      return;
    }
    const barEl = document.querySelector<HTMLElement>("#update-progress-bar");
    const textEl = document.querySelector<HTMLElement>("#update-progress-text");
    const pctEl = document.querySelector<HTMLElement>("#update-progress-pct");
    if (barEl && textEl && pctEl && lastRenderedUpdateStage === evt.stage && evt.stage !== "error") {
      textEl.textContent = tBackend(evt.message);
      pctEl.textContent = formatProgressSummary(evt);
      if (evt.percent === null) {
        barEl.classList.add("indeterminate");
        barEl.style.width = "";
      } else {
        barEl.classList.remove("indeterminate");
        barEl.style.width = `${Math.max(0, Math.min(100, evt.percent))}%`;
      }
      return;
    }
    lastRenderedUpdateStage = evt.stage;
    rerenderPreservingScroll();
  });

  document.addEventListener("click", (ev) => {
    const target = ev.target as HTMLElement | null;
    const copyCode = target?.closest<HTMLButtonElement>(".md-copy-code-btn");
    if (copyCode) {
      const code = copyCode.closest(".md-code-block")?.querySelector("code")?.textContent;
      if (code) void copyTextWithFlash(code, copyCode);
      return;
    }
    const historyButton = target?.closest<HTMLButtonElement>("button[data-history-owner]");
    if (historyButton) {
      void loadHistory(historyButton);
      return;
    }
    const anchor = target?.closest<HTMLAnchorElement>(".about-page a[href], a.md-link[href], a.group-media-file[href], a.group-media-img-link[href], .group-media-doc-ops a[href], .modal-footer a.btn[href]");
    if (!anchor) return;
    const href = anchor.getAttribute("href") ?? "";
    if (/^https?:\/\//i.test(href)) {
      ev.preventDefault();
      void invoke("open_external_url", { url: href });
    }
  });

  window.addEventListener("keydown", async (ev) => {
    if (statusPopoverOpen()) return;
    if (currentSettingsDraft(modal) && ev.key === "/" && !ev.isComposing &&
        !ev.ctrlKey && !ev.altKey && !ev.metaKey &&
        !(ev.target instanceof Element && ev.target.closest("input,textarea,select,[contenteditable]"))) {
      const search = document.querySelector<HTMLInputElement>("#settings-search");
      if (search?.offsetWidth) {
        ev.preventDefault();
        search.focus();
        return;
      }
    }
    if (
      snapshot &&
      !isMobilePlatform(snapshot.platform) &&
      (ev.metaKey || ev.ctrlKey) &&
      !ev.altKey
    ) {
      if (!ev.shiftKey && ev.key.toLowerCase() === "k") {
        ev.preventDefault();
        if (isModalCloseBlocked(modal)) return;
        if (modal.kind === "command-palette") {
          await setModal({ kind: "none" });
        } else {
          await setModal({ kind: "command-palette", query: "" });
          document.querySelector<HTMLInputElement>("#cmd-palette-input")?.focus();
        }
        return;
      }
      const isZoomIn =
        ev.key === "=" || ev.key === "+" || ev.code === "Equal" || ev.code === "NumpadAdd";
      const isZoomOut =
        ev.key === "-" || ev.key === "_" || ev.code === "Minus" || ev.code === "NumpadSubtract";
      const isZoomReset = ev.key === "0" || ev.code === "Digit0" || ev.code === "Numpad0";
      if ((isZoomIn || isZoomOut || isZoomReset) && (!ev.shiftKey || isZoomIn)) {
        ev.preventDefault();
        const draft = currentSettingsDraft(modal);
        const baseZoom = draft?.uiZoomPercent ?? clampUiZoomPercent(snapshot.settings.uiZoomPercent);
        const nextZoom = isZoomReset
          ? 100
          : clampUiZoomPercent(baseZoom + (isZoomIn ? UI_ZOOM_STEP : -UI_ZOOM_STEP));
        if (draft) {
          draft.uiZoomPercent = nextZoom;
          const slider = document.querySelector<HTMLInputElement>("#modal-ui-zoom-slider");
          if (slider) slider.value = String(nextZoom);
          const pctEl = document.querySelector("#modal-ui-zoom-pct");
          if (pctEl) pctEl.textContent = `${nextZoom}%`;
          document.querySelectorAll<HTMLButtonElement>("[data-ui-zoom-preset]").forEach((btn) => {
            btn.classList.toggle("active", Number(btn.dataset.uiZoomPreset) === nextZoom);
          });
        }
        void applyFrontendUiZoom(nextZoom, true);
        return;
      }
    }
    if (modal.kind !== "none") {
      if (ev.key === "Escape" && !isModalCloseBlocked(modal)) {
        ev.preventDefault();
        await closeCurrentModal();
      }
      return;
    }
    if (ev.key === "Escape" && closeActiveExtensionModal()) {
      ev.preventDefault();
      rerenderPreservingScroll();
      return;
    }
    const target = ev.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.isContentEditable)
    ) {
      return;
    }
    if ((ev.metaKey || ev.ctrlKey) && !ev.shiftKey && !ev.altKey) {
      const digit = parseInt(ev.key, 10);
      if (!isNaN(digit) && digit >= 1 && digit <= 9) {
        ev.preventDefault();
        if (!snapshot) return;
        const providerAccounts = snapshot.accounts.filter(
          (a) => a.providerId === snapshot!.selectedProviderId
        );
        const targetAcc = providerAccounts[digit - 1];
        if (targetAcc && !isSameKey(snapshot.activeAccount, targetAcc)) {
          const alreadyWarm = snapshot.warmAccounts.some(
            (k) =>
              k.providerId === targetAcc.providerId && k.uuid === targetAcc.uuid
          );
          await callCommand(
            "switch_account",
            { providerId: targetAcc.providerId, uuid: targetAcc.uuid },
            alreadyWarm ? null : { providerId: targetAcc.providerId, uuid: targetAcc.uuid }
          );
        }
        return;
      }
      if (
        ev.key === "ArrowUp" ||
        ev.key === "ArrowDown" ||
        ev.key === "[" ||
        ev.key === "]"
      ) {
        ev.preventDefault();
        if (!snapshot) return;
        const providerAccounts = snapshot.accounts.filter(
          (a) => a.providerId === snapshot!.selectedProviderId
        );
        if (providerAccounts.length <= 1) return;
        const curIdx = providerAccounts.findIndex((a) =>
          isSameKey(snapshot!.activeAccount, a)
        );
        const delta = ev.key === "ArrowUp" || ev.key === "[" ? -1 : 1;
        const nextIdx =
          (curIdx + delta + providerAccounts.length) % providerAccounts.length;
        const targetAcc = providerAccounts[nextIdx];
        if (targetAcc && !isSameKey(snapshot.activeAccount, targetAcc)) {
          const alreadyWarm = snapshot.warmAccounts.some(
            (k) =>
              k.providerId === targetAcc.providerId && k.uuid === targetAcc.uuid
          );
          await callCommand(
            "switch_account",
            { providerId: targetAcc.providerId, uuid: targetAcc.uuid },
            alreadyWarm ? null : { providerId: targetAcc.providerId, uuid: targetAcc.uuid }
          );
        }
      }
    }
  });

  try {
    snapshot = await invoke<ManagerSnapshot>("get_manager_state");
    void chatReadModel.sync(snapshot).catch(() => {});
  } catch (error) {
    const root = document.getElementById("app");
    const errText = String(error);
    if (root) {
      root.innerHTML = `
        <div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box;">
          <div style="max-width:520px;width:100%;background:var(--wx-panel-bg,#fff);border:1px solid var(--wx-border,rgba(0,0,0,0.12));border-radius:var(--control-r);padding:22px 24px;box-shadow:0 12px 32px rgba(0,0,0,0.08);">
            <div style="font-size:16px;font-weight:700;margin-bottom:8px;">${tHtml("本地账号数据加载失败")}</div>
            <div style="font-size:12.5px;color:var(--wx-text-sub,#666);line-height:1.55;margin-bottom:12px;">
              ${tHtml("为防止数据被覆盖，应用已停止写入并保留原有 accounts.db / accounts.json.bak 文件。请确认没有其他进程占用或检查磁盘权限后重试。")}
            </div>
            <pre style="margin:0 0 14px;padding:10px 12px;border-radius:var(--control-r);background:rgba(220,38,38,0.08);color:#b91c1c;font-size:12px;white-space:pre-wrap;word-break:break-word;">${escapeHtml(errText)}</pre>
            <div style="display:flex;gap:8px;justify-content:flex-end;">
              <button id="boot-copy-err-btn" class="btn" type="button">${btnLabel(uiIcons.ICON_COPY, "复制错误信息")}</button>
              <button id="boot-retry-btn" class="btn primary" type="button">${btnLabel(uiIcons.ICON_REFRESH, "重试加载")}</button>
            </div>
          </div>
        </div>
      `;
      document.getElementById("boot-retry-btn")?.addEventListener("click", () => {
        window.location.reload();
      });
      document.getElementById("boot-copy-err-btn")?.addEventListener("click", () => {
        void navigator.clipboard?.writeText(errText);
      });
    }
    return;
  }
  document.documentElement.dataset.platform = snapshot.platform;
  syncAndroidDocumentZoom(clampUiZoomPercent(snapshot.settings.uiZoomPercent));
  applyTheme();
  applyAppearance();
  applyChatFontSize();
  await syncNativeLanguage();
  syncViewModeFromSnapshot(snapshot);
  if (isMobilePlatform(snapshot.platform)) {
    const syncIosViewport = () => {
      const vv = window.visualViewport;
      if (!vv) return;
      const activeEl = document.activeElement as HTMLElement | null;
      const hasEditableFocus = Boolean(
        activeEl &&
          (activeEl.tagName === "INPUT" ||
            activeEl.tagName === "TEXTAREA" ||
            activeEl.isContentEditable)
      );
      const keyboardVisible = hasEditableFocus && vv.height < window.innerHeight - 150;
      if (keyboardVisible) {
        document.documentElement.classList.add("ios-kb-open");
        document.documentElement.style.setProperty("--ios-vv-height", `${Math.round(vv.height)}px`);
        document.documentElement.style.setProperty(
          "--ios-vv-top",
          `${Math.max(0, Math.round(vv.offsetTop))}px`
        );
      } else {
        document.documentElement.classList.remove("ios-kb-open");
        document.documentElement.style.removeProperty("--ios-vv-height");
        document.documentElement.style.removeProperty("--ios-vv-top");
      }
    };
    const handleRotateOrResize = () => {
      window.scrollTo(0, 0);
      syncIosViewport();
    };
    syncIosViewport();
    window.visualViewport?.addEventListener("resize", syncIosViewport);
    window.visualViewport?.addEventListener("scroll", syncIosViewport);
    window.addEventListener("resize", handleRotateOrResize);
    window.addEventListener("pageshow", handleRotateOrResize);
    window.addEventListener("orientationchange", () => {
      handleRotateOrResize();
      window.setTimeout(handleRotateOrResize, 120);
      window.setTimeout(handleRotateOrResize, 350);
    });
    document.addEventListener("focusin", () => {
      window.setTimeout(syncIosViewport, 80);
    });
    document.addEventListener("focusout", () => {
      window.setTimeout(handleRotateOrResize, 60);
    });
  }
  clearUnreadForActiveSelection(snapshot);
  if (!isMobilePlatform(snapshot.platform)) {
    for (const ext of getDesktopExtensions()) {
      ext.init?.({
        rerender: rerenderPreservingScroll,
        syncOverlay: syncDesktopOverlayActive,
      });
    }
  }
  render();
  syncDesktopLeftPaneWidthToBackend(true);
  scheduleDesktopLayoutSyncAfterZoom();
  if (!isMobilePlatform(snapshot.platform) && isDesktopSplitSocialActive()) {
    const socialTab = findSplitExtensionTab();
    socialTab?.onSplitActivate?.(buildDesktopExtensionContext(snapshot));
  }
  let lastDesktopDrawerEligible = canShowDesktopDrawer();
  let lastDesktopSplitEligible = isDesktopSplitSocialActive();
  let lastDockCapacity = Math.floor((computeDockNavAvailableHeight() + 6) / 48);
  const handleDesktopLayoutChange = () => {
    if (!snapshot || isMobilePlatform(snapshot.platform)) return;
    invalidateDockNavHeightCache();
    const nextEligible = canShowDesktopDrawer();
    const nextSplitEligible = isDesktopSplitSocialActive();
    const wasSplitEligible = lastDesktopSplitEligible;
    const nextDockCapacity = Math.floor((computeDockNavAvailableHeight() + 6) / 48);
    if (
      nextEligible !== lastDesktopDrawerEligible ||
      nextSplitEligible !== lastDesktopSplitEligible ||
      nextDockCapacity !== lastDockCapacity
    ) {
      lastDesktopDrawerEligible = nextEligible;
      lastDesktopSplitEligible = nextSplitEligible;
      lastDockCapacity = nextDockCapacity;
      rerenderPreservingScroll();
      if (nextSplitEligible && !wasSplitEligible) {
        findSplitExtensionTab()?.onSplitActivate?.(buildDesktopExtensionContext(snapshot));
      }
    } else {
      applyDesktopSidebarDom();
    }
    syncDesktopLeftPaneWidthToBackend(false);
  };
  window.addEventListener("resize", handleDesktopLayoutChange);
  window.visualViewport?.addEventListener("resize", handleDesktopLayoutChange);
  requestAnimationFrame(handleDesktopLayoutChange);
  void refreshProxyHealth(snapshot.selectedProviderId);
  showUpgradeNotes();
  setTimeout(() => {
    void runCheckForUpdates(true);
  }, 3000);
  window.setInterval(() => {
    void maybeAutoCheckForUpdates();
  }, 30 * 60 * 1000);
  window.addEventListener("focus", () => {
    if (clearUnreadForActiveSelection(snapshot)) {
      rerenderPreservingScroll();
    }
    void maybeAutoCheckForUpdates();
  });
  window.addEventListener("blur", () => {
    hideQuotaHoverPopover();
  });
  document.addEventListener("mousedown", () => {
    hideQuotaHoverPopover();
  });
  document.addEventListener(
    "scroll",
    (ev) => {
      if (!activeQuotaHoverKey || Date.now() < suppressQuotaScrollHideUntil) return;
      const target = ev.target as HTMLElement | null;
      if (target && target.closest?.(".wx-list-scroll, .account-list")) {
        hideQuotaHoverPopover();
      }
    },
    true
  );
  document.addEventListener("mouseover", (ev) => {
    if (!snapshot || isMobilePlatform(snapshot.platform)) return;
    const strip = (ev.target as HTMLElement | null)?.closest<HTMLElement>(
      "[data-quota-hover-provider][data-quota-hover-uuid]"
    );
    if (!strip) return;
    showQuotaHoverPopover(strip);
  });
  document.addEventListener("mouseout", (ev) => {
    if (!activeQuotaHoverKey) return;
    const strip = (ev.target as HTMLElement | null)?.closest<HTMLElement>(
      "[data-quota-hover-provider][data-quota-hover-uuid]"
    );
    if (!strip || !strip.isConnected) return;
    const rel = ev.relatedTarget as HTMLElement | null;
    if (rel && strip.contains(rel)) return;
    hideQuotaHoverPopover();
  });

  window.addEventListener("online", () => {
    void maybeAutoCheckForUpdates();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      if (clearUnreadForActiveSelection(snapshot)) {
        rerenderPreservingScroll();
      }
      void maybeAutoCheckForUpdates();
    }
  });
}

let imQrPollSeq = 0;
let imStatusPollTimer: number | null = null;

function stopImStatusPolling(): void {
  if (imStatusPollTimer !== null) {
    window.clearInterval(imStatusPollTimer);
    imStatusPollTimer = null;
  }
}

function startImStatusPolling(targetModal: Extract<ModalMode, { kind: "settings" }>): void {
  stopImStatusPolling();
  imStatusPollTimer = window.setInterval(() => {
    if (modal !== targetModal || modal.kind !== "settings" || isMobilePlatform(snapshot?.platform ?? "")) {
      stopImStatusPolling();
      return;
    }
    if (modal.tab !== "integrations") return;
    void invoke<ImChannelRuntimeStatus[]>("get_im_channel_statuses")
      .then((list) => {
        if (modal !== targetModal || modal.kind !== "settings" || modal.tab !== "integrations") return;
        if (JSON.stringify(list) !== JSON.stringify(targetModal.imStatuses ?? [])) {
          targetModal.imStatuses = list;
          render();
        }
      })
      .catch(() => {});
  }, 2000);
}

function parseWhitelistInput(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[\n,，]+/)
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );
}

function createDraftImChannel(kind: ImChannelKind, state: ManagerSnapshot): ImChannelConfig {
  const firstAcc = state.accounts.find((a) => a.authState === "authenticated") ?? state.accounts[0];
  const firstExt = state.externalAgents[0];
  const fallbackAcc: AccountKey | null = firstAcc
    ? { providerId: firstAcc.providerId, uuid: firstAcc.uuid }
    : firstExt
    ? { providerId: firstExt.kind === "openai_api" ? "api" : "cli", uuid: firstExt.id }
    : null;
  return {
    id: "",
    name: kind === "wechat_ilink" ? t("微信 iLink 助手") : t("QQ 机器人"),
    kind,
    enabled: false,
    targetKind: "direct",
    targetGroupId: null,
    targetAccount: fallbackAcc,
    replyMode: "summary",
    allowAllSenders: false,
    allowedSenders: [],
    wechatBaseUrl: "https://ilinkai.weixin.qq.com",
    wechatBotToken: "",
    wechatBotId: "",
    wechatUserId: "",
    wechatUpdatesBuf: "",
    qqAppId: "",
    qqClientSecret: "",
    qqSandbox: false,
  };
}

function renderImChannelsSettingsCard(
  m: Extract<ModalMode, { kind: "settings" }>,
  state: ManagerSnapshot
): string {
  const channels = state.settings.imChannels ?? [];
  const statusMap = new Map<string, ImChannelRuntimeStatus>();
  for (const st of m.imStatuses ?? []) {
    statusMap.set(st.id, st);
  }
  const saving = Boolean(m.saving) || Boolean(m.imSaving);

  const directOptions: { val: string; label: string }[] = [];
  for (const acc of state.accounts) {
    const prov = state.providers.find((p) => p.id === acc.providerId);
    const pname = prov ? localizeProviderShortName(prov) : acc.providerId;
    directOptions.push({
      val: `${acc.providerId}::${acc.uuid}`,
      label: `${pname} · ${localizeAccountAlias(acc.alias)}`,
    });
  }
  for (const ext of state.externalAgents) {
    const pid = ext.kind === "openai_api" ? "api" : "cli";
    directOptions.push({
      val: `${pid}::${ext.id}`,
      label: `${ext.kind === "openai_api" ? "API" : "CLI"} · ${ext.name}`,
    });
  }

  const listHtml = channels.length
    ? `<div class="im-channel-list">
        ${channels
          .map((ch) => {
            const st = statusMap.get(ch.id);
            const pillCls = st?.connected ? "ok" : st?.lastError ? "err" : "";
            const pillTxt = st?.stateLabel || (ch.enabled ? t("正在运行") : t("已停用"));
            const kindLbl = ch.kind === "wechat_ilink" ? t("微信 iLink") : t("QQ 机器人");
            let targetDesc = t("绑定：未选择目标");
            if (ch.targetKind === "direct" && ch.targetAccount) {
              const k = `${ch.targetAccount.providerId}::${ch.targetAccount.uuid}`;
              const matched = directOptions.find((d) => d.val === k);
              targetDesc = t("绑定：单聊「{0}」", matched ? matched.label : k);
            }
            const lastSender = st?.lastSenderId ?? "";
            const canQuickAllow =
              Boolean(lastSender) &&
              !ch.allowAllSenders &&
              !ch.allowedSenders.includes(lastSender);
            return `
              <div class="im-channel-item">
                <div class="im-channel-item-head">
                  <div class="im-channel-item-meta">
                    <strong>${escapeHtml(ch.name)}</strong>
                    <span class="shortcut-status-pill">${escapeHtml(kindLbl)}</span>
                    <span class="shortcut-status-pill ${pillCls}" title="${escapeHtml(st?.lastError ?? "")}">${escapeHtml(pillTxt)}</span>
                  </div>
                  <div class="bridge-actions-row">
                    <button class="btn mini-test-btn" data-im-toggle-id="${escapeHtml(ch.id)}" type="button" ${saving ? "disabled" : ""}>${ch.enabled ? t("停用") : t("启用")}</button>
                    <button class="btn mini-test-btn" data-im-edit-id="${escapeHtml(ch.id)}" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_EDIT, "编辑")}</button>
                    <button class="btn mini-test-btn danger" data-im-del-id="${escapeHtml(ch.id)}" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_TRASH, "删除")}</button>
                  </div>
                </div>
                <div class="im-channel-item-meta">
                  <span>${escapeHtml(targetDesc)}</span>
                  <span>·</span>
                  <span>${tHtml("已处理 {0} 条", st?.handledCount ?? 0)}</span>
                  ${
                    lastSender
                      ? `<span>·</span><span>${tHtml("最近访客：{0}", escapeHtml(lastSender))}</span>`
                      : ""
                  }
                  ${
                    canQuickAllow
                      ? `<button class="btn mini-test-btn" data-im-allow-id="${escapeHtml(ch.id)}" data-im-allow-sender="${escapeHtml(lastSender)}" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_SHIELD, "加入白名单")}</button>`
                      : ""
                  }
                </div>
                ${st?.lastError ? `<div class="modal-hint error-hint">${escapeHtml(st.lastError)}</div>` : ""}
              </div>
            `;
          })
          .join("")}
      </div>`
    : `<div class="modal-hint">${tHtml("暂未配置外部消息通道。接入后可在微信或 QQ 里直接给群灵账号发指令并接收回复。")}</div>`;

  const ed = m.imEditing;
  const editorHtml = ed
    ? (() => {
        const isWx = ed.kind === "wechat_ilink";
        const edTitle = ed.id
          ? t("编辑通道：{0}", ed.name)
          : t("新建通道：{0}", isWx ? t("微信 iLink") : t("QQ 机器人"));
        const targetSelectHtml =
            `<select id="modal-im-target-select" class="modal-input" ${saving ? "disabled" : ""}>
              ${ed.targetAccount ? "" : '<option value="" selected disabled>请选择账号</option>'}
                ${
                  directOptions.length
                    ? directOptions
                        .map((d) => {
                          const cur = ed.targetAccount
                            ? `${ed.targetAccount.providerId}::${ed.targetAccount.uuid}`
                            : "";
                          return `<option value="${escapeHtml(d.val)}" ${cur === d.val ? "selected" : ""}>${escapeHtml(d.label)}</option>`;
                        })
                        .join("")
                    : `<option value="">${tHtml("未发现可用账号")}</option>`
                }
              </select>`;

        const wxHtml = `
          <div class="bridge-actions-row">
            <button id="modal-im-wx-qr-btn" class="btn mini-test-btn" type="button" ${saving || m.imWechatQrPolling ? "disabled" : ""}>${
              m.imWechatQrPolling
                ? t("正在获取二维码...")
                : ed.wechatBotToken
                ? t("重新扫码")
                : t("微信扫码绑定")
            }</button>
            <span class="shortcut-status-pill ${ed.wechatBotToken ? "ok" : ""}">${
              ed.wechatBotToken ? tHtml("微信已登录") : tHtml("尚未扫码绑定")
            }</span>
            ${ed.wechatUserId ? `<span class="modal-hint">${escapeHtml(ed.wechatUserId)}</span>` : ""}
          </div>
          ${
            m.imWechatQr
              ? `<div class="im-qr-box">
                  <img src="${escapeHtml(m.imWechatQr.qrSvgDataUrl)}" alt="WeChat QR" />
                  <div>
                    <div class="modal-hint">${escapeHtml(m.imWechatQrStatus || t("请使用微信扫描上方二维码"))}</div>
                  </div>
                </div>`
              : m.imWechatQrStatus
              ? `<div class="modal-hint ok-hint">${escapeHtml(m.imWechatQrStatus)}</div>`
              : ""
          }
          <div>
            <label class="bridge-sub-label" for="modal-im-wx-url-input">${tHtml("iLink 服务地址（默认官方）")}</label>
            <input id="modal-im-wx-url-input" class="modal-input" type="text" value="${escapeHtml(ed.wechatBaseUrl)}" ${saving ? "disabled" : ""} />
          </div>
        `;

        const qqHtml = `
          <div class="bridge-grid">
            <div>
              <label class="bridge-sub-label" for="modal-im-qq-appid-input">${tHtml("AppID")}</label>
              <input id="modal-im-qq-appid-input" class="modal-input" type="text" value="${escapeHtml(ed.qqAppId)}" ${saving ? "disabled" : ""} />
            </div>
            <div>
              <label class="bridge-sub-label" for="modal-im-qq-secret-input">${tHtml("AppSecret")}</label>
              <input id="modal-im-qq-secret-input" class="modal-input" type="password" value="${escapeHtml(ed.qqClientSecret)}" ${saving ? "disabled" : ""} />
            </div>
          </div>
          <label class="setting-row" for="modal-im-qq-sandbox-checkbox">
            <span class="setting-label">${tHtml("使用 QQ 沙箱环境")}</span>
            <input id="modal-im-qq-sandbox-checkbox" class="setting-checkbox" type="checkbox" ${ed.qqSandbox ? "checked" : ""} ${saving ? "disabled" : ""} />
          </label>
        `;

        return `
          <div class="im-channel-editor">
            <div class="setting-field-head">
              <strong>${escapeHtml(edTitle)}</strong>
              <button id="modal-im-cancel-edit-btn" class="btn mini-test-btn" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_CHEVRON_UP, "收起")}</button>
            </div>
            <div class="bridge-grid">
              <div>
                <label class="bridge-sub-label" for="modal-im-name-input">${tHtml("通道名称")}</label>
                <input id="modal-im-name-input" class="modal-input" type="text" value="${escapeHtml(ed.name)}" ${saving ? "disabled" : ""} />
              </div>
            </div>
            <div class="bridge-grid">
              <div>
                <label class="bridge-sub-label" for="modal-im-target-select">${tHtml("目标账号")}</label>
                ${targetSelectHtml}
              </div>
            </div>
            <label class="setting-row" for="modal-im-enabled-checkbox">
              <span class="setting-label">${tHtml("启用该外部消息通道")}</span>
              <input id="modal-im-enabled-checkbox" class="setting-checkbox" type="checkbox" ${ed.enabled ? "checked" : ""} ${saving ? "disabled" : ""} />
            </label>
            ${isWx ? wxHtml : qqHtml}
            <label class="setting-row" for="modal-im-allow-all-checkbox">
              <span class="setting-label">${tHtml("放行所有发送者（关闭则仅限白名单，建议仅测试开启）")}</span>
              <input id="modal-im-allow-all-checkbox" class="setting-checkbox" type="checkbox" ${ed.allowAllSenders ? "checked" : ""} ${saving ? "disabled" : ""} />
            </label>
            <div>
              <label class="bridge-sub-label" for="modal-im-whitelist-input">${tHtml("发送者白名单（每行一个或逗号分隔 openid / wxid）")}</label>
              <textarea id="modal-im-whitelist-input" class="modal-input" rows="2" ${saving ? "disabled" : ""}>${escapeHtml(ed.allowedSenders.join("\n"))}</textarea>
            </div>
            <div class="bridge-actions-row">
              <button id="modal-im-save-btn" class="btn mini-test-btn primary" type="button" ${saving ? "disabled" : ""}>${busyBtnLabel(m.imSaving, "保存中...", uiIcons.ICON_SAVE, "保存通道")}</button>
            </div>
          </div>
        `;
      })()
    : "";

  return `
    <div class="setting-field bridge-settings-card">
      <div class="setting-field-head">
        <span class="modal-desc">${tHtml("外部消息通道（微信 iLink / QQ 机器人）")}</span>
        <div class="bridge-actions-row">
          <button id="modal-im-add-wx-btn" class="btn mini-test-btn" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_PLUS, "+ 添加微信 iLink")}</button>
          <button id="modal-im-add-qq-btn" class="btn mini-test-btn" type="button" ${saving ? "disabled" : ""}>${btnLabel(uiIcons.ICON_PLUS, "+ 添加 QQ 机器人")}</button>
        </div>
      </div>
      ${listHtml}
      ${editorHtml}
      ${m.imMessage ? `<div class="modal-hint ok-hint">${escapeHtml(m.imMessage)}</div>` : ""}
    </div>
  `;
}

async function saveImChannelFromSettings(
  cur: Extract<ModalMode, { kind: "settings" }>,
  cfg: ImChannelConfig,
  noticeMsg: string,
  closeEditor: boolean
): Promise<void> {
  cur.imSaving = true;
  cur.error = undefined;
  cur.imMessage = null;
  render();
  try {
    const res = await invoke<ImChannelSaveResponse>("save_im_channel", { channel: cfg });
    snapshot = res.snapshot;
    if (modal === cur) {
      cur.imStatuses = res.statuses;
      cur.imMessage = noticeMsg;
      if (closeEditor) {
        imQrPollSeq += 1;
        cur.imEditing = null;
        cur.imWechatQr = null;
        cur.imWechatQrStatus = null;
        cur.imWechatQrPolling = false;
      }
      window.setTimeout(() => {
        if (modal !== cur || modal.kind !== "settings") return;
        void invoke<ImChannelRuntimeStatus[]>("get_im_channel_statuses")
          .then((list) => {
            if (modal === cur && modal.kind === "settings" && JSON.stringify(list) !== JSON.stringify(cur.imStatuses ?? [])) {
              cur.imStatuses = list;
              render();
            }
          })
          .catch(() => {});
      }, 500);
    }
  } catch (err) {
    if (modal === cur) {
      cur.error = String(err);
    }
  } finally {
    if (modal === cur) {
      cur.imSaving = false;
      render();
    }
  }
}

function bindImChannelEvents(): void {
  const options = { signal: workspaceBindings.signal };
  const openEditorForKind = (kind: ImChannelKind) => {
    if (modal.kind !== "settings" || !snapshot) return;
    imQrPollSeq += 1;
    modal.imEditing = createDraftImChannel(kind, snapshot);
    modal.imWechatQr = null;
    modal.imWechatQrStatus = null;
    modal.imWechatQrPolling = false;
    modal.error = undefined;
    render();
  };

  document.querySelector("#modal-im-add-wx-btn")?.addEventListener("click", () => {
    openEditorForKind("wechat_ilink");
  }, options);
  document.querySelector("#modal-im-add-qq-btn")?.addEventListener("click", () => {
    openEditorForKind("qq_bot");
  }, options);

  document.querySelectorAll<HTMLElement>("[data-im-edit-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "settings" || !snapshot) return;
      const found = (snapshot.settings.imChannels ?? []).find((c) => c.id === btn.dataset.imEditId);
      if (!found) return;
      imQrPollSeq += 1;
      modal.imEditing = { ...found, targetKind: "direct", targetGroupId: null,
        targetAccount: found.targetKind === "direct" ? found.targetAccount : null, allowedSenders: [...found.allowedSenders] };
      modal.imWechatQr = null;
      modal.imWechatQrStatus = null;
      modal.imWechatQrPolling = false;
      modal.error = undefined;
      render();
    }, options);
  });

  document.querySelectorAll<HTMLElement>("[data-im-toggle-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "settings" || !snapshot || modal.imSaving) return;
      const found = (snapshot.settings.imChannels ?? []).find((c) => c.id === btn.dataset.imToggleId);
      if (!found) return;
      const next = { ...found, enabled: !found.enabled, allowedSenders: [...found.allowedSenders] };
      void saveImChannelFromSettings(modal, next, t("已保存通道「{0}」", next.name), false);
    }, options);
  });

  document.querySelectorAll<HTMLElement>("[data-im-allow-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (modal.kind !== "settings" || !snapshot || modal.imSaving) return;
      const found = (snapshot.settings.imChannels ?? []).find((c) => c.id === btn.dataset.imAllowId);
      const sid = btn.dataset.imAllowSender ?? "";
      if (!found || !sid) return;
      const nextList = Array.from(new Set([...found.allowedSenders, sid]));
      const next = { ...found, allowedSenders: nextList };
      void saveImChannelFromSettings(modal, next, t("已将 {0} 加入白名单并保存", sid), false);
    }, options);
  });

  document.querySelectorAll<HTMLElement>("[data-im-del-id]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const cur = modal;
      if (cur.kind !== "settings" || cur.imSaving) return;
      const cid = btn.dataset.imDelId ?? "";
      if (!cid) return;
      cur.imSaving = true;
      cur.error = undefined;
      render();
      try {
        const res = await invoke<ImChannelSaveResponse>("delete_im_channel", { channelId: cid });
        snapshot = res.snapshot;
        if (modal === cur) {
          cur.imStatuses = res.statuses;
          if (cur.imEditing?.id === cid) cur.imEditing = null;
          cur.imMessage = t("已删除通道");
        }
      } catch (err) {
        if (modal === cur) cur.error = String(err);
      } finally {
        if (modal === cur) {
          cur.imSaving = false;
          render();
        }
      }
    }, options);
  });

  document.querySelector("#modal-im-cancel-edit-btn")?.addEventListener("click", () => {
    if (modal.kind !== "settings") return;
    imQrPollSeq += 1;
    modal.imEditing = null;
    modal.imWechatQr = null;
    modal.imWechatQrStatus = null;
    modal.imWechatQrPolling = false;
    render();
  }, options);

  document.querySelector<HTMLInputElement>("#modal-im-name-input")?.addEventListener("input", (ev) => {
    if (modal.kind === "settings" && modal.imEditing) {
      modal.imEditing.name = (ev.currentTarget as HTMLInputElement).value;
    }
  }, options);
  document.querySelector<HTMLSelectElement>("#modal-im-target-select")?.addEventListener("change", (ev) => {
    if (modal.kind !== "settings" || !modal.imEditing) return;
    const val = (ev.currentTarget as HTMLSelectElement).value;
    if (val.includes("::")) {
      const idx = val.indexOf("::");
      modal.imEditing.targetAccount = {
        providerId: val.slice(0, idx),
        uuid: val.slice(idx + 2),
      };
    }
  }, options);
  document.querySelector<HTMLInputElement>("#modal-im-enabled-checkbox")?.addEventListener("change", (ev) => {
    if (modal.kind === "settings" && modal.imEditing) {
      modal.imEditing.enabled = (ev.currentTarget as HTMLInputElement).checked;
    }
  }, options);
  document.querySelector<HTMLInputElement>("#modal-im-allow-all-checkbox")?.addEventListener("change", (ev) => {
    if (modal.kind === "settings" && modal.imEditing) {
      modal.imEditing.allowAllSenders = (ev.currentTarget as HTMLInputElement).checked;
    }
  }, options);
  document.querySelector<HTMLTextAreaElement>("#modal-im-whitelist-input")?.addEventListener("input", (ev) => {
    if (modal.kind === "settings" && modal.imEditing) {
      modal.imEditing.allowedSenders = parseWhitelistInput(
        (ev.currentTarget as HTMLTextAreaElement).value
      );
    }
  }, options);
  document.querySelector<HTMLInputElement>("#modal-im-wx-url-input")?.addEventListener("input", (ev) => {
    if (modal.kind === "settings" && modal.imEditing) {
      modal.imEditing.wechatBaseUrl = (ev.currentTarget as HTMLInputElement).value;
    }
  }, options);
  document.querySelector<HTMLInputElement>("#modal-im-qq-appid-input")?.addEventListener("input", (ev) => {
    if (modal.kind === "settings" && modal.imEditing) {
      modal.imEditing.qqAppId = (ev.currentTarget as HTMLInputElement).value;
    }
  }, options);
  document.querySelector<HTMLInputElement>("#modal-im-qq-secret-input")?.addEventListener("input", (ev) => {
    if (modal.kind === "settings" && modal.imEditing) {
      modal.imEditing.qqClientSecret = (ev.currentTarget as HTMLInputElement).value;
    }
  }, options);
  document.querySelector<HTMLInputElement>("#modal-im-qq-sandbox-checkbox")?.addEventListener("change", (ev) => {
    if (modal.kind === "settings" && modal.imEditing) {
      modal.imEditing.qqSandbox = (ev.currentTarget as HTMLInputElement).checked;
    }
  }, options);

  document.querySelector("#modal-im-wx-qr-btn")?.addEventListener("click", async () => {
    const cur = modal;
    if (cur.kind !== "settings" || !cur.imEditing || cur.imWechatQrPolling) return;
    const seq = ++imQrPollSeq;
    cur.imWechatQrPolling = true;
    cur.error = undefined;
    cur.imWechatQrStatus = t("正在获取二维码...");
    render();
    try {
      const start = await invoke<ImWechatQrStartResult>("start_wechat_ilink_qr_login", {
        baseUrl: cur.imEditing.wechatBaseUrl || "https://ilinkai.weixin.qq.com",
      });
      if (modal !== cur || imQrPollSeq !== seq || !cur.imEditing) return;
      cur.imWechatQr = start;
      cur.imWechatQrPolling = false;
      cur.imWechatQrStatus = t("请使用微信扫描上方二维码");
      render();

      for (let i = 0; i < 45; i++) {
        if (modal !== cur || imQrPollSeq !== seq || !cur.imEditing) return;
        const poll = await invoke<ImWechatQrPollResult>("poll_wechat_ilink_qr_login", {
          baseUrl: start.baseUrl,
          qrcode: start.qrcode,
        });
        if (modal !== cur || imQrPollSeq !== seq || !cur.imEditing) return;
        const prevStatusMsg: string | null | undefined = cur.imWechatQrStatus;
        if (poll.message) cur.imWechatQrStatus = poll.message;
        if (poll.status === "confirmed" && poll.botToken) {
          cur.imEditing.wechatBotToken = poll.botToken;
          if (poll.botId) cur.imEditing.wechatBotId = poll.botId;
          if (poll.userId) {
            cur.imEditing.wechatUserId = poll.userId;
            if (!cur.imEditing.allowedSenders.includes(poll.userId)) {
              cur.imEditing.allowedSenders.push(poll.userId);
            }
          }
          if (poll.baseUrl) cur.imEditing.wechatBaseUrl = poll.baseUrl;
          cur.imEditing.enabled = true;
          cur.imWechatQr = null;
          render();
          return;
        }
        if (poll.status === "expired") {
          cur.imWechatQr = null;
          render();
          return;
        }
        if (cur.imWechatQrStatus !== prevStatusMsg) {
          render();
        }
        await new Promise((r) => setTimeout(r, 800));
      }
      if (modal === cur && imQrPollSeq === seq) {
        cur.imWechatQr = null;
        cur.imWechatQrStatus = t("二维码已过期，请重新生成");
        render();
      }
    } catch (err) {
      if (modal === cur && imQrPollSeq === seq) {
        cur.imWechatQrPolling = false;
        cur.error = String(err);
        render();
      }
    }
  }, options);

  document.querySelector("#modal-im-save-btn")?.addEventListener("click", () => {
    if (modal.kind !== "settings" || !modal.imEditing || modal.imSaving) return;
    const wlEl = document.querySelector<HTMLTextAreaElement>("#modal-im-whitelist-input");
    if (wlEl) {
      modal.imEditing.allowedSenders = parseWhitelistInput(wlEl.value);
    }
    const ed = { ...modal.imEditing, allowedSenders: [...modal.imEditing.allowedSenders] };
    if (ed.enabled && ed.kind === "wechat_ilink" && !ed.wechatBotToken.trim()) {
      modal.error = t("请先扫描微信二维码完成绑定");
      render();
      return;
    }
    void saveImChannelFromSettings(modal, ed, t("已保存通道「{0}」", ed.name), true);
  }, options);
}

(window as unknown as { __maamHandleAndroidBack?: () => boolean }).__maamHandleAndroidBack =
  (): boolean => {
    if (mobileQuickMenuOpen) {
      mobileQuickMenuOpen = false;
      render();
      return true;
    }
    if (modal.kind === "cue-auth") {
      if (directTopicsOpen) {
        directTopicsOpen = false;
        rerenderPreservingScroll();
        return true;
      }
      if (directSearchOpen) {
        directSearchOpen = false;
        directSearchQuery = "";
        rerenderPreservingScroll();
        return true;
      }
    }
    if (modal.kind !== "none") {
      if (isModalCloseBlocked(modal)) {
        return true;
      }
      void closeCurrentModal();
      return true;
    }
    if (snapshot && isMobilePlatform(snapshot.platform)) {
      const showGroupStage =
        viewMode === "groups" &&
        !mobileGroupListOpen &&
        Boolean(
          snapshot.activeGroupId &&
            snapshot.groupChats.some((g) => g.id === snapshot!.activeGroupId)
        );
      if (showGroupStage) {
        if (mobileGroupToolsOpen) {
          mobileGroupToolsOpen = false;
          rerenderPreservingScroll();
          return true;
        }
        if (groupSearchOpen) {
          groupSearchOpen = false;
          groupSearchQuery = "";
          rerenderPreservingScroll();
          return true;
        }
        mobileGroupToolsOpen = false;
        groupSearchOpen = false;
        mobileGroupListOpen = true;
        render();
        return true;
      }
      if (mobileTab !== "messages") {
        if (mobileTab === "contacts" && mobileContactQuery.trim().length > 0) {
          mobileContactQuery = "";
          render();
          return true;
        }
        mobileTab = "messages";
        mobileQuickMenuOpen = false;
        render();
        return true;
      }
      if (mobileMessagesQuery.trim().length > 0) {
        mobileMessagesQuery = "";
        render();
        return true;
      }
    }
    return false;
  };

void bootstrap();
