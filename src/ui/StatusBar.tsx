import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Check, Copy, Eraser, Logs, MemoryStick, Plug, Server, Settings, X } from "lucide-react";
import { t } from "../i18n";
import { formatMemory, isFailure, listenerState, type RuntimeStatus } from "./runtimeStatus";
import "./statusBar.css";

const states = { on: "运行中", muse: "运行中", off: "未启动", error: "异常", unknown: "暂不可用" };
const sources: Record<string, string> = {
  local: "本地 MCP", external: "外部 MCP", muse: "Muse", gemini: "Gemini", direct: "单聊", group: "群聊",
};
const actions: Record<string, string> = {
  started: "已启动", stopped: "已停止", connected: "连接成功", connectFailed: "连接失败",
  bindFailed: "端口绑定失败", running: "执行中", done: "已完成", failed: "执行失败",
  rejected: "已拒绝", waiting: "等待确认",
};

function CopyAddress({ address }: { address: string }) {
  const [result, setResult] = useState<"ok" | "error" | null>(null);
  useEffect(() => {
    if (!result) return;
    const timer = window.setTimeout(() => setResult(null), 1600);
    return () => window.clearTimeout(timer);
  }, [result]);
  const label = result === "ok" ? t("已复制") : result ? t("复制失败，请手动复制配置串") : t("复制");
  return <button className="mcp-copy" title={label} aria-label={label + " " + address}
    onClick={async () => {
      try {
        await navigator.clipboard.writeText(address);
        setResult("ok");
      } catch {
        setResult("error");
      }
    }}>
    {result === "ok" ? <Check size={14}/> : result ? <X className="runtime-error" size={14}/> : <Copy size={14}/>}
  </button>;
}

type ServiceRow = {
  id: string; name: string; enabled: boolean; origin: string; port: string;
};

export function StatusBar({ servers, onSettings }: { servers: ServiceRow[]; onSettings: () => void }) {
  const [includeLogs, setIncludeLogs] = useState(false);
  const [status, setStatus] = useState<RuntimeStatus | null>(null);
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearFailed, setClearFailed] = useState(false);
  const request = useRef<Promise<RuntimeStatus> | null>(null);

  useEffect(() => {
    let disposed = false;
    let busy = false;
    async function refresh() {
      if (document.hidden || busy || clearing) return;
      busy = true;
      try {
        // Wait for the previous panel's query before requesting a different payload.
        await request.current?.catch(() => {});
        if (disposed || document.hidden) return;
        request.current = invoke<RuntimeStatus>("get_runtime_status", { includeLogs });
        const next = await request.current;
        if (!disposed) setStatus(next);
      } catch {
        if (!disposed) setStatus(null);
      } finally {
        busy = false;
      }
    }
    void refresh();
    const timer = window.setInterval(refresh, 5000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [includeLogs, clearing]);

  const supportsPopover = "showPopover" in HTMLElement.prototype;
  const logPanel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (supportsPopover || !logPanel.current) return;
    const panel = logPanel.current;
    panel.dispatchEvent(new Event("toggle"));
    if (!includeLogs) return;
    function dismiss(event: KeyboardEvent | PointerEvent) {
      if (event instanceof KeyboardEvent ? event.key === "Escape" :
        event.target instanceof Element && !event.target.closest("#runtime-log-dialog, [aria-controls=runtime-log-dialog]")) {
        setIncludeLogs(false);
      }
    }
    window.addEventListener("keydown", dismiss);
    document.addEventListener("pointerdown", dismiss);
    return () => {
      window.removeEventListener("keydown", dismiss);
      document.removeEventListener("pointerdown", dismiss);
    };
  }, [includeLogs, supportsPopover]);

  async function clearLogs() {
    setClearing(true);
    setClearFailed(false);
    try {
      await invoke("clear_runtime_logs");
      setStatus(old => old && { ...old, logs: [] });
    } catch {
      setClearFailed(true);
    } finally {
      setClearing(false);
    }
  }

  const state = listenerState(status);
  const rows = status?.logs?.filter(row => !errorsOnly || isFailure(row.action));
  const external = t("外部已启用 {0}", status?.external ?? "—");
  const memory = status?.memory ? t("群灵进程树专用工作集（含 WebView2）") : t("内存暂不可用");
  const address = status ? `127.0.0.1:${status.port}` : "";
  return <>
    {supportsPopover && <div id="mcp-status-dialog" popover="auto" role="dialog" aria-labelledby="mcp-status-title"
      className="mcp-popover">
      <header>
        <Plug size={16}/><strong id="mcp-status-title">MCP</strong>
        <span>{external}</span>
        <button aria-label={t("设置")} title={t("MCP 扩展")} onClick={e => {
          e.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover();
          onSettings();
        }}><Settings size={15}/></button>
      </header>
      <div className="mcp-rows">
        <div className="mcp-row">
          <b>{status?.port ?? "—"}</b>
          <div><strong>{t("本地 MCP")}</strong><small>{address || "—"}</small></div>
          <span className={status?.failed ? "runtime-error" : ""}>
            {t(states[state])}{state === "muse" && t("（仅 Muse）")}
          </span>
          {address && <CopyAddress address={address}/>}
        </div>
        {servers.length > 0 && <div className="mcp-group"><Server size={14}/>{t("外部 MCP")}<span>{servers.length}</span></div>}
        {servers.map(server => <div key={server.id} className="mcp-row">
          <b>{server.port}</b>
          <div><strong title={server.name}>{server.name}</strong>{server.origin && <small title={server.origin}>{server.origin}</small>}</div>
          <span>{server.enabled ? t("已启用") : t("已禁用")}</span>
          {server.origin && <CopyAddress address={server.origin}/>}
        </div>)}
      </div>
    </div>}
    <footer className="runtime-bar">
      <section id="runtime-log-dialog" ref={logPanel} className="runtime-panel" role="dialog"
        popover={supportsPopover ? "auto" : undefined} hidden={!supportsPopover && !includeLogs}
        onToggle={supportsPopover ? event => setIncludeLogs(event.newState === "open") : undefined} aria-label={t("本次运行日志")}>
        <header>
          <strong>{t("本次运行日志")}</strong>
          <button aria-pressed={!errorsOnly} onClick={() => setErrorsOnly(false)}>{t("全部")}</button>
          <button aria-pressed={errorsOnly} onClick={() => setErrorsOnly(true)}>{t("错误")}</button>
          <button className="runtime-clear" disabled={clearing || !status?.logs?.length}
            onClick={clearLogs}><Eraser size={13}/>{clearFailed ? t("清空失败，重试") : t("清空")}</button>
          <button aria-label={t("关闭")} onClick={() => supportsPopover ? logPanel.current?.hidePopover() : setIncludeLogs(false)}><X size={14}/></button>
        </header>
        <div className="runtime-events" tabIndex={0}>
          {!rows?.length && <p>{!status ? t("暂不可用") : !rows ? t("加载中…") :
            errorsOnly ? t("暂无错误") : t("本次运行暂无记录")}</p>}
          {rows?.map(({ time, source, action, name }, index) =>
            <div className="runtime-event" key={time + "-" + index}>
              <time>{new Date(time).toLocaleTimeString([], { hour12: false })}</time>
              <span>{t(sources[source] ?? source)}</span>
              <span>{name === "tool" ? t("工具调用") : name}</span>
              <span className={isFailure(action) ? "runtime-error" : ""}>{t(actions[action] ?? action)}</span>
            </div>)}
        </div>
      </section>
      <div className="runtime-line">
        <button aria-haspopup="dialog" popoverTarget={supportsPopover ? "mcp-status-dialog" : undefined} onClick={supportsPopover ? undefined : onSettings}>
          <i data-state={state}/>MCP {t(states[state])}
        </button>
        <span className="runtime-external">{external}</span>
        <span className="runtime-memory" title={memory}><MemoryStick size={14}/>
          <span>{t("内存")}</span>{formatMemory(status?.memory)}</span>
        <button aria-haspopup="dialog" aria-expanded={includeLogs} aria-controls="runtime-log-dialog"
          popoverTarget={supportsPopover ? "runtime-log-dialog" : undefined}
          onClick={supportsPopover ? undefined : () => setIncludeLogs(!includeLogs)}>
          <Logs size={13}/>{t("日志")}
        </button>
      </div>
    </footer>
  </>;
}
