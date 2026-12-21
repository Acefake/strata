import { Operations, type OperationsProps } from "../modules/operations/Operations";
import { lazy, Suspense, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { flushSync } from "react-dom";
import {
  ChartNoAxesCombined, ArrowLeft, NotebookPen, PanelLeft, ChevronLeft, Settings, Blocks,
  Bot, Command, Laptop, SlidersVertical, Minus, Plus, Square, UserRound, X,
} from "lucide-react";
import { t } from "../i18n";
import { WorkspaceDialog } from "./WorkspaceDialog";
import { StatusBar } from "./StatusBar";
import { HtmlRegion } from "./HtmlRegion";
import { Notebook, type NotebookProps } from "./Notebook";
import { SkillCenter, type SkillsProps } from "./SkillCenter";
import "./utilities.css";

import { Button, ListColumn, type ColumnProps } from "./Controls";

const AgentWorkspace = lazy(() => import("../agent-workspace/AgentWorkspace").then(m => ({ default: m.AgentWorkspace })));

type Bar = {
  platform: string; logo: string; tab: string; tabs: { id: string; label: string }[];
  split: string; remoteCount: number;
  mcp: React.ComponentProps<typeof StatusBar>;
  loggedIn: boolean; username: string; pro: boolean; update: boolean;
  onTab: (id: string) => void;
  listVisible: boolean; listToggle: boolean; expandLeft: boolean;
  rail: {
    filter: string; groupStatus: string; unreadTotal: number; navAriaLabel: string; domainSwitchHtml: string; navItemsHtml: string;
    pagerHtml: string; brainActive: boolean; computerUse: boolean; configurable: boolean; settingsTitle: string; warn: boolean;
  };
};

function ConversationTabs({ bar }: { bar: Bar }) {
  const { tab, rail } = bar;
  const contacts = tab === "contacts";
  const groups = !contacts && rail.filter === "group";
  return <nav className="conversation-tabs" aria-label={t("消息")}>
    <Button data-chat-filter="all" data-desktop-tab="chats" aria-pressed={!contacts && !groups}>
      {t("消息")}
      <span className="conversation-indicator" key={rail.unreadTotal}>
        {rail.unreadTotal > 0 && <span className="wx-badge-dot">{rail.unreadTotal > 99 ? "99+" : rail.unreadTotal}</span>}
      </span>
    </Button>
    <Button data-chat-filter="group" aria-pressed={groups}>
      {t("群聊")}
      <span className="conversation-indicator" key={rail.groupStatus}>
        {rail.groupStatus && <span className={"lg-dock-dot " + rail.groupStatus} aria-hidden="true"/>}
      </span>
    </Button>
    <Button data-desktop-tab="contacts" aria-pressed={contacts} onClick={() => bar.onTab("contacts")}>
      {t("通讯录")}
    </Button>
  </nav>;
}

function NavigationRail({ bar, revision }: { bar: Bar; revision: number }) {
  const { rail, tab, onTab } = bar;
  const account = bar.loggedIn ? t("管理叠境账号：{0}", bar.username) : t("登录或注册叠境账号");
  const shortcut = bar.platform === "macos" ? "⌘K" : "Ctrl K";
  return <aside className="wx-rail wx-left-rail lg-dock-rail" data-wx-drag="1">
    <nav className="workspace-nav" aria-label={t("主导航")}>
      <Button id="glass-cmd-palette-btn" className="wx-rail-btn" icon={Command}
        label={t("打开快速命令与搜索") + " · " + shortcut}/>
      {(!bar.listToggle || (tab !== "chats" && tab !== "contacts")) &&
        <Button data-chat-filter="all" icon={ArrowLeft} className="wx-rail-btn" label={t("返回消息列表")}/>}
      {([["agents", Bot, t("Agent 工作台")], ["notes", NotebookPen, t("笔记本")], ["skills", Blocks, t("技能中心")], ["operations", ChartNoAxesCombined, t("运营中心")]] as const).map(([id, icon, label]) =>
        <Button key={id} icon={icon} label={label} data-desktop-tab={id} aria-pressed={tab === id}
          className={"wx-rail-btn" + (tab === id ? " active" : "")} onClick={() => onTab(id)}/>)}
      <span className="rail-divider" aria-hidden="true"/>
      <Button id="rail-brain-btn" label={t("内置大脑 · 接入第三方模型与控制电脑")}
        className={"wx-rail-btn" + (rail.brainActive ? " active" : "")}>
        <img src="/logos/brain.svg" width="26" height="26" alt="" draggable={false}/>
        {rail.computerUse && <span className="brain-rail-dot" aria-hidden="true"/>}
      </Button>
    </nav>
    {rail.domainSwitchHtml && <div key={"domain-" + revision} className="contents" dangerouslySetInnerHTML={{__html: rail.domainSwitchHtml}}/>}
    <nav key={revision} className="wx-rail-nav" aria-label={rail.navAriaLabel} dangerouslySetInnerHTML={{__html: rail.navItemsHtml}}/>
    {rail.pagerHtml && <div key={"pager-" + revision} className="contents" dangerouslySetInnerHTML={{__html: rail.pagerHtml}}/>}
    <div className="wx-rail-footer">
      {rail.configurable && <Button id="chat-filter-config-btn" icon={SlidersVertical}
        label={t("自定义分类显示与排序")} className="wx-rail-util-btn"/>}
      <Button id="settings-btn" icon={Settings} label={rail.settingsTitle} className="wx-rail-util-btn">
        {rail.warn && <span className="warn-dot" aria-hidden="true"/>}
      </Button>
      <Button id="open-account-btn" className="wx-rail-util-btn rail-account" label={account} icon={UserRound}>
        {bar.loggedIn && <span className="rail-initial">{bar.username[0]?.toUpperCase() || "U"}</span>}
        {bar.pro && bar.loggedIn && <span className="rail-online" aria-hidden="true"/>}
      </Button>
    </div>
  </aside>;
}

function TitleBar({ bar, revision }: { bar: Bar; revision: number }) {
  return <header className="glass-topbar" data-wx-drag="1">
    <div className="glass-topbar-left" data-wx-drag="1">
      <span className="inline-flex" role="img" aria-label={t("叠境")} dangerouslySetInnerHTML={{__html: bar.logo}} />
      {bar.expandLeft && <Button className="glass-icon-pill" data-expand-split-side="left"
        icon={PanelLeft} label={t("展开左侧 AI 内容")}/>}
      <nav className="lg-topbar-nav-chips">
        {bar.tabs.map(tab => <Button key={tab.id} data-desktop-tab={tab.id}
          className={bar.tab === tab.id ? "lg-topbar-chip active" : "lg-topbar-chip"}
          aria-pressed={bar.tab === tab.id} onClick={() => bar.onTab(tab.id)}>{tab.label}</Button>)}
        {bar.split && <span key={revision} className="contents" dangerouslySetInnerHTML={{__html: bar.split}} />}
      </nav>
      {bar.remoteCount > 0 && <span className="inline-flex items-center gap-[4px]"><Laptop size={16}/>{bar.remoteCount}</span>}
    </div>
    <div className="glass-topbar-right">
      {bar.update && <Button id="check-update-btn" className="lg-topbar-chip active" title={t("发现新版本")}>{t("更新")}</Button>}
      {bar.platform === "windows" && <div className="wx-win-controls">
        <Button id="win-minimize-btn" className="wx-win-btn" label={t("最小化")} icon={Minus}/>
        <Button id="win-maximize-btn" className="wx-win-btn" label={t("最大化 / 还原")} icon={Square}/>
        <Button id="win-close-btn" className="wx-win-btn close" label={t("关闭")} icon={X}/>
      </div>}
    </div>
  </header>;
}

type Empty = { noAccounts: boolean; id: string; name: string; shortName: string; logo: string };

function AccountEmpty({ provider }: { provider: Empty }) {
  const label = t("新增 {0} 账号", provider.shortName);
  return <main className="wx-stage">
    <div className="right-placeholder">
      <div className="stage-card">
        <div className="stage-logo-tile" dangerouslySetInnerHTML={{__html: provider.logo}} />
        <h1 className="placeholder-title">{provider.name}</h1>
        <p className="placeholder-desc">{provider.noAccounts ? t("添加账号即可开始对话") : t("选择已有账号，或添加新账号。")}</p>
        <Button id="stage-add-btn" data-desktop-quick-add={provider.id} icon={Plus} className="btn primary" label={label}>{label}</Button>
      </div>
    </div>
  </main>;
}

type WorkspaceProps = {
  operations?: OperationsProps;
  skills?: SkillsProps;
  dialogOwner: object;
  bar?: Bar; column?: ColumnProps; notebook?: NotebookProps; mobileChat?: boolean; content: string; right?: string; empty?: Empty;
  overlays: string; dialog: string; onClose: () => void; blocked: boolean;
};

function Workspace({ bar, column, notebook, operations, skills, mobileChat, content, right, empty, overlays, dialog, onClose, blocked, revision, dialogKey }: WorkspaceProps & { revision: number; dialogKey: number }) {
  const shell = bar ? "desktop-shell wx-desktop is-" + bar.platform
    : "mobile-shell wx-mobile" + (mobileChat ? "" : " mobile-im-shell");
  // Legacy view fragments still own their event bindings and streaming DOM patches.
  const fragment = (slot: string, html: string): ReactNode =>
    <div key={slot + revision} className="contents" dangerouslySetInnerHTML={{__html: html}} />;
  const owner = content.match(/data-chat-owner="([^"]+)"/)?.[1];
  const stage = owner ? <HtmlRegion key={"chat-" + owner} content={content}/> : fragment(bar ? "stage" : "mobile", content);
  const showTitleBar = Boolean(
    bar && (
      bar.platform !== "macos"
      || bar.expandLeft
      || bar.tabs.length > 0
      || bar.split
      || bar.remoteCount > 0
      || bar.update
    )
  );
  return <div className={shell}>
    {bar && <>
      {bar.platform === "windows" && <div className="wx-top-edge-drag" data-wx-drag="1" aria-hidden="true"/>}
      {showTitleBar && <TitleBar bar={bar} revision={revision}/>}
    </>}
    {bar ? <div className="wx-workspace-body" data-workspace-tab={bar.tab}>
      <NavigationRail bar={bar} revision={revision}/>
      {column && <ListColumn {...column} revision={revision} key={bar.tab}
        navigation={(bar.tab === "chats" || bar.tab === "contacts") && <ConversationTabs bar={bar}/>}/>}
      {column && bar.listToggle && <div className="list-edge">
        <Button className="list-toggle" data-toggle-desktop-pane="list" icon={ChevronLeft}
          label={bar.listVisible ? t("收起左侧列表") : t("展开左侧列表")} aria-expanded={bar.listVisible}/>
      </div>}
      {content && stage}
      {notebook && <Notebook key={"notes-" + revision} {...notebook}/>}
      {operations && <Operations {...operations}/>}
      {bar.tab === "agents" && <Suspense fallback={<p>正在加载工作台…</p>}><AgentWorkspace/></Suspense>}
      {skills && <SkillCenter {...skills}/>}
      {empty && <AccountEmpty key={revision} provider={empty}/>}
      {right && fragment("right", right)}
    </div> : stage}
    {bar && <StatusBar {...bar.mcp}/>}
    {overlays && fragment("overlays", overlays)}
    {dialog && <WorkspaceDialog key={dialogKey} html={dialog} onClose={onClose} blocked={blocked}/>}
  </div>;
}

let root: Root | undefined;
let generation = 0;
let dialogOwner: object | undefined;
let dialogKey = 0;
export function renderWorkspace(container: HTMLElement, props: WorkspaceProps) {
  const app = root ??= createRoot(container);
  if (dialogOwner !== props.dialogOwner) {
    dialogOwner = props.dialogOwner;
    dialogKey++;
  }
  // Only legacy controls with their own imperative lifecycle need a fresh mount.
  flushSync(() => app.render(<Workspace revision={++generation} dialogKey={dialogKey} {...props}/>));
}
