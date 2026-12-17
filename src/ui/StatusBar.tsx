import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Logs, MemoryStick, X } from "lucide-react";
import { t } from "../i18n";
import { formatMemory, isFailure, listenerState, type RuntimeStatus } from "./runtimeStatus";
import "./statusBar.css";

const states = { on: "运行中", muse: "运行中", off: "未启动", error: "异常", unknown: "暂不可用" };
const sources: Record<string, string> = {
  local: "本地 MCP", external: "外部 MCP", muse: "Muse", direct: "单聊", group: "群聊",
};
const actions: Record<string, string> = {
  started: "已启动", stopped: "已停止", connected: "连接成功", connectFailed: "连接失败",
  bindFailed: "端口绑定失败", running: "执行中", done: "已完成", failed: "执行失败",
  rejected: "已拒绝", waiting: "等待确认",
};

export function StatusBar() {
  const [panel, setPanel] = useState<"mcp" | "logs" | null>(null);
  const [status, setStatus] = useState<RuntimeStatus | null>(null);
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearFailed, setClearFailed] = useState(false);
  const request = useRef<Promise<RuntimeStatus> | null>(null);
  const includeLogs = panel === "logs";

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

  useEffect(() => {
    if (!panel) return;
    function close(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.defaultPrevented && !event.isComposing
        && !document.querySelector('dialog[open], [aria-modal="true"]')) setPanel(null);
    }
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [panel]);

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
  const memory = status?.memory ? t("叠境进程树专用工作集（含 WebView2）") : t("内存暂不可用");
  return <footer className="runtime-bar">
    {panel && <section className="runtime-panel" aria-label={includeLogs ? t("本次运行日志") : t("本地 MCP")}>
      <header>
        <strong>{includeLogs ? t("本次运行日志") : t("本地 MCP")}</strong>
        {includeLogs && <>
          <button aria-pressed={!errorsOnly} onClick={() => setErrorsOnly(false)}>{t("全部")}</button>
          <button aria-pressed={errorsOnly} onClick={() => setErrorsOnly(true)}>{t("错误")}</button>
          <button className="runtime-clear" disabled={clearing || !status?.logs?.length}
            onClick={clearLogs}>{clearFailed ? t("清空失败，重试") : t("清空")}</button>
        </>}
        <button aria-label={t("关闭")} onClick={() => setPanel(null)}><X size={14}/></button>
      </header>
      {includeLogs ? <div className="runtime-events" tabIndex={0}>
        {!rows?.length && <p>{!status ? t("暂不可用") : !rows ? t("加载中…") :
          errorsOnly ? t("暂无错误") : t("本次运行暂无记录")}</p>}
        {rows?.map(({ time, source, action, name }, index) =>
          <div className="runtime-event" key={time + "-" + index}>
            <time>{new Date(time).toLocaleTimeString([], { hour12: false })}</time>
            <span>{t(sources[source] ?? source)}</span>
            <span>{name === "tool" ? t("工具调用") : name}</span>
            <span className={isFailure(action) ? "runtime-error" : ""}>{t(actions[action] ?? action)}</span>
          </div>)}
      </div> : <p>{t(states[state])}{state === "muse" && t("（仅 Muse）")}
        {status && <> · 127.0.0.1:{status.port}</>} · {external}</p>}
    </section>}
    <div className="runtime-line">
      <button aria-expanded={panel === "mcp"} onClick={() => setPanel(panel === "mcp" ? null : "mcp")}>
        <i data-state={state}/>MCP {t(states[state])}
      </button>
      <span className="runtime-external">{external}</span>
      <span className="runtime-memory" title={memory}><MemoryStick size={14}/>
        <span>{t("内存")}</span>{formatMemory(status?.memory)}</span>
      <button aria-expanded={includeLogs} onClick={() => setPanel(includeLogs ? null : "logs")}>
        <Logs size={13}/>{t("日志")}
      </button>
    </div>
  </footer>;
}
