import {
  useEffect,
  useRef,
  useState,
  useLayoutEffect,
  lazy,
  Suspense,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { Film, RefreshCw, Upload } from "lucide-react";
import {
  belongs,
  metrics,
  parseWorkspace,
  reports,
  values,
  type WorkspaceData,
} from "./data";
import { sampleVideo, videoPrompt, type Frame } from "./video";
import { analyzeMedia, mediaDraft } from "./media";
import "./operations.css";
import { createPortal } from "react-dom";
import studioCss from "../../../operations-ui/style.css?raw";
const Studio = lazy(() =>
  import("virtual:operations-studio").then((m) => ({ default: m.Studio })),
);

export type OperationsProps = {
  back: () => void;
  draft: (prompt: string, frames: Frame[]) => Promise<void>;
};
export function Operations({ back, draft }: OperationsProps) {
  const [data, setData] = useState<WorkspaceData>();
  const [index, setIndex] = useState(0);
  const [query, setQuery] = useState("");
  const [metric, setMetric] = useState("阅读");
  const [sort, setSort] = useState("日期");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [frames, setFrames] = useState<Frame[]>([]);
  const [prompt, setPrompt] = useState(videoPrompt);
  const [link, setLink] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [source, setSource] = useState("");
  const [warning, setWarning] = useState("");
  const host = useRef<HTMLDivElement>(null);
  const [root, setRoot] = useState<ShadowRoot>();
  const [initial, setInitial] = useState<unknown>();
  const [studioError, setStudioError] = useState("");
  useLayoutEffect(() => {
    const node = host.current!;
    setRoot(node.shadowRoot ?? node.attachShadow({ mode: "open" }));
  }, []);
  function startStudio() {
    setStudioError("");
    invoke("operations_call", { op: "load", data: null })
      .then(setInitial)
      .catch((e) => setStudioError(String(e)));
  }
  const processMedia = (url?: string) =>
    run(async () => {
      const media = await analyzeMedia(url);
      if (!media) return;
      setFrames(media.frames);
      setSource(media.title);
      setWarning(media.warning);
      setSubtitle(media.subtitle);
      setPrompt(
        media.frames.length
          ? videoPrompt
          : "请整理录音的要点，按时间标出关键内容。",
      );
    });
  const input = useRef<HTMLInputElement>(null);
  const video = useRef<HTMLInputElement>(null);
  const version = useRef(0);
  async function load(file?: File) {
    const request = ++version.current;
    if (input.current) input.current.dataset.copy = file ? "yes" : "";
    setStatus("正在读取…");
    try {
      if (file && file.size > 32 * 1024 * 1024) throw Error("工作区超过 32 MB");
      const next = parseWorkspace(
        file
          ? JSON.parse(await file.text())
          : await invoke("read_yybox_workspace"),
      );
      if (version.current !== request) return;
      setData(next);
      setIndex(0);
      setStatus(
        (file ? file.name : "本机 yybox") +
          " · 只读 · " +
          next.accounts.length +
          " 个账号",
      );
    } catch (e) {
      if (version.current === request) {
        setData(undefined);
        setStatus(String(e));
      }
    }
  }
  useEffect(() => {
    startStudio();
    void load();
    const refresh = () => {
      if (!input.current?.dataset.copy) void load();
    };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  const account = data?.accounts[index];
  const groups = account
    ? reports(data!.rows.filter((r) => belongs(r, account)))
    : [];
  const works = account ? data!.works.filter((w) => belongs(w, account)) : [];
  const visible = works
    .filter((w) => String(w.fields?.title || w.work).includes(query.trim()))
    .sort((a, b) =>
      sort === "日期"
        ? (b.date || "").localeCompare(a.date || "")
        : (b.metrics?.[sort] ?? -1) - (a.metrics?.[sort] ?? -1),
    );
  return (
    <div ref={host} className="operations-host">
      {root &&
        createPortal(
          <>
            <style>{studioCss}</style>
            {initial ? (
              <Suspense fallback={<slot />}>
                <Studio
                  init={initial}
                  back={back}
                  onOverview={() => {
                    if (!input.current?.dataset.copy) void load();
                  }}
                />
              </Suspense>
            ) : (
              <slot />
            )}
          </>,
          root,
        )}
      <main className="skill-center ops">
        <div className="sk-page">
          <h1>大脑分析</h1>
          {studioError && (
            <p role="alert">
              {studioError}{" "}
              <button onClick={startStudio}>重新连接运营后台</button>
            </p>
          )}
          <section>
            <div className="ops-line">
              <strong>音视频分析</strong>
              <button
                className="ops-primary"
                disabled={busy}
                onClick={() => processMedia()}
              >
                选择音视频并转写
              </button>
              <input
                type="file"
                ref={video}
                accept="video/*"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file)
                    void run(async () => {
                      setFrames([]);
                      setSubtitle("");
                      setSource(file.name);
                      setWarning("");
                      setPrompt(videoPrompt);
                      setFrames(await sampleVideo(file));
                    });
                }}
              />
              <button disabled={busy} onClick={() => video.current?.click()}>
                <Film />
                仅抽画面
              </button>
            </div>
            <form
              className="ops-line"
              onSubmit={(e) => {
                e.preventDefault();
                if (link.trim() && !busy) void processMedia(link.trim());
              }}
            >
              <input
                aria-label="分享链接"
                style={{ flex: 1 }}
                placeholder="粘贴抖音或微信视频号分享链接"
                value={link}
                onChange={(e) => setLink(e.target.value)}
              />
              <button disabled={busy || !link.trim()}>解析并转写</button>
            </form>
            <p>
              AudioSmith 在本机生成字幕。视频最多抽取 6
              帧，发送时模型会收到保留的字幕、图片和问题。
            </p>
            {warning && <p role="alert">{warning}</p>}
            {source && <p>{source}</p>}
            {(frames.length > 0 || subtitle || source) && (
              <>
                {subtitle && (
                  <label>
                    时间轴字幕 · 可编辑
                    <textarea
                      rows={6}
                      aria-label="时间轴字幕"
                      value={subtitle}
                      onChange={(e) => setSubtitle(e.target.value)}
                    />
                  </label>
                )}
                <div className="ops-frames">
                  {frames.map((f) => (
                    <img
                      key={f.name}
                      src={f.previewDataUrl}
                      alt={f.videoTime}
                      title={f.videoTime}
                    />
                  ))}
                </div>
                <textarea
                  aria-label="分析要求"
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                />
                <button
                  className="ops-primary"
                  disabled={busy || (!frames.length && !subtitle.trim())}
                  onClick={() =>
                    run(() =>
                      draft(
                        mediaDraft(prompt, subtitle, frames.length > 0),
                        frames,
                      ),
                    )
                  }
                >
                  放入内置大脑草稿
                </button>
              </>
            )}
            {busy && <p role="status">正在处理，请保持此页面打开…</p>}
            {error && <p role="alert">{error}</p>}
          </section>
          <div className="ops-line">
            <span>{status}</span>
            <button onClick={() => load()}>
              <RefreshCw />
              读取本机
            </button>
            <input
              ref={input}
              type="file"
              hidden
              accept=".json"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void load(file);
              }}
            />
            <button onClick={() => input.current?.click()}>
              <Upload />
              打开工作区副本
            </button>
          </div>
          {account && (
            <>
              <div className="ops-line">
                <strong>账号概览</strong>
                <select
                  aria-label="运营账号"
                  value={index}
                  onChange={(e) => setIndex(Number(e.target.value))}
                >
                  {data!.accounts.map((a, i) => (
                    <option key={i} value={i}>
                      {a.alias || a.id} · {a.platform}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="趋势指标"
                  value={metric}
                  onChange={(e) => setMetric(e.target.value)}
                >
                  {metrics.map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              </div>
              {groups.map(([latest, ...rest], i) => {
                const days = [latest, ...rest].slice(0, 30).reverse();
                const val = (r: typeof latest) =>
                  typeof r[metric] === "number" ? Number(r[metric]) : null;
                const max = Math.max(1, ...days.map((d) => val(d) ?? 0));
                return (
                  <section key={i}>
                    <div className="ops-line">
                      <strong>{latest.scope}</strong>
                      {latest.source} · {latest.date}
                    </div>
                    <div className="ops-line">
                      {values(latest).map((v) => (
                        <b key={v}>{v}</b>
                      ))}
                    </div>
                    {days.some((d) => val(d) != null) && (
                      <>
                        <div className="ops-chart">
                          {days.map((d) => (
                            <i
                              key={d.date}
                              title={d.date + " · " + (val(d) ?? "未知")}
                              style={{
                                height:
                                  val(d) == null
                                    ? 0
                                    : Math.max(2, (100 * (val(d) ?? 0)) / max) +
                                      "%",
                              }}
                            />
                          ))}
                        </div>
                        <p>
                          {metric} · {days[0].date} 至 {latest.date}
                        </p>
                      </>
                    )}
                  </section>
                );
              })}
              <div className="ops-line">
                <strong>作品 · {visible.length}</strong>
                <input
                  placeholder="搜索作品"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                <select
                  aria-label="作品排序"
                  value={sort}
                  onChange={(e) => setSort(e.target.value)}
                >
                  {["日期", ...metrics.slice(0, -1)].map((m) => (
                    <option value={m} key={m}>
                      {m}降序
                    </option>
                  ))}
                </select>
              </div>
              {visible.length > 0 && (
                <button
                  disabled={busy}
                  onClick={() =>
                    run(() =>
                      draft(
                        "请根据以下作品分析作者的选题与表现，分来源比较，区分缺失值与零，给出三个新选题。以下为作品数据。\n" +
                          visible
                            .slice(0, 20)
                            .map((w) =>
                              [
                                w.date,
                                w.source,
                                w.fields?.title || w.work,
                                ...values(w.metrics),
                              ].join(" · "),
                            )
                            .join("\n"),
                        [],
                      ),
                    )
                  }
                >
                  将当前前 {Math.min(visible.length, 20)} 条放入大脑草稿
                </button>
              )}
              {visible.map((w, i) => (
                <article key={i}>
                  <strong>{w.fields?.title || w.work}</strong>
                  <p>
                    {[w.date, w.state, w.source, ...values(w.metrics)]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </article>
              ))}
            </>
          )}
        </div>
      </main>
    </div>
  );
}
