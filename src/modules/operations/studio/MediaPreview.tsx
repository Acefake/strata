import { convertFileSrc } from "@tauri-apps/api/core";
import React, { useState, useEffect, useRef } from "react";
import { Copy, Download, Play, Sparkles } from "lucide-react";
import { ToolDialog } from "./ToolDialog";
const labels = {
  title: "标题与信息",
  text: "文案",
  subtitle: "字幕",
  prompt: "提示词",
};
import { box as api } from "./bridge";
function subtitleParts(raw: string) {
  return raw
    .trim()
    .split(/\r?\n\s*\r?\n/)
    .map((block) => {
      const match = block.match(
        /^(?:\d+\s+)?(\d+):(\d+):(\d+)[,.](\d+)\s*-->[^\n]*\n([\s\S]*)/,
      );
      if (!match) return { label: "", seconds: 0, text: block };
      return {
        label: match[1] + ":" + match[2] + ":" + match[3],
        seconds:
          +match[1] * 3600 +
          +match[2] * 60 +
          +match[3] +
          Number("0." + match[4]),
        text: match[5].trim(),
      };
    });
}
export function MediaPreview({ item, initial, close, refresh, prompt }) {
  const [tab, select] = useState(initial === "play" ? "title" : initial),
    [playing, play] = useState(initial === "play"),
    [content, setContent] = useState<any>(null),
    [status, say] = useState(""),
    [busy, setBusy] = useState(""),
    [failed, fail] = useState(false);
  const video = useRef<HTMLVideoElement>(null),
    seek = useRef(0);
  const id = item.id;
  // convertFileSrc encodes path separators. Keep the parser's two path segments.
  const [folder, clip] = id.split("/");
  useEffect(() => {
    let active = true;
    api("mediaContent", { id })
      .then((data) => {
        if (active) setContent(data);
      })
      .catch(() => {
        if (active) say("读取失败，请刷新记录后重试");
      });
    return () => {
      active = false;
    };
  }, [id]);
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      say("已复制");
    } catch {
      say("复制失败，请选中文字后手动复制");
    }
  }
  const generate = async () => {
    setBusy(tab);
    say("");
    try {
      const r =
        tab === "prompt"
          ? await prompt(id)
          : await api("prepareMedia", { id, kind: tab });
      if (r?.error || r?.status === "error") throw Error(r.error || "生成失败");
      const data = await api("mediaContent", { id });
      if (!data?.[tab]) throw Error("暂未生成" + labels[tab]);
      setContent(data);
      refresh();
    } catch (e) {
      say(e.message || "生成失败");
    } finally {
      setBusy("");
    }
  };
  const save = async () => {
    try {
      if (await api("saveMedia", { id, kind: tab })) say("已保存");
    } catch {
      say("保存失败，请重试");
    }
  };
  function jump(seconds: number) {
    seek.current = seconds;
    if (!playing) play(true);
    else if (video.current) {
      video.current.currentTime = seconds;
      video.current.play().catch(() => say("请点击播放"));
    }
  }
  const raw = content?.[tab] || "";
  const cues = tab === "subtitle" && raw ? subtitleParts(raw) : [];
  const info = content
    ? [
        ["标题", content.title],
        ["描述", content.description !== content.title && content.description],
        ["作者", item.author],
        ["分享链接", content.share],
        ["作品 ID", content.videoId],
      ].filter(([, v]) => typeof v === "string" && v.trim())
    : [];
  return (
    <ToolDialog title="视频预览与复制" close={close}>
      <div className={"mediaPreview" + (playing ? " withPlayer" : "")}>
        {playing && (
          <div className="previewPlayer">
            {failed ? (
              <p>此视频无法播放，请下载后使用本地播放器打开。</p>
            ) : (
              <video
                ref={video}
                src={convertFileSrc(folder, "stratavideo") + (clip ? "/" + encodeURIComponent(clip) : "")}
                controls
                autoPlay
                playsInline
                onLoadedMetadata={(e) => {
                  if (seek.current) e.currentTarget.currentTime = seek.current;
                }}
                onError={() => fail(true)}
              />
            )}
          </div>
        )}
        <div className="previewPane">
          <nav aria-label="内容分类">
            {Object.entries(labels).map(([key, label]) => (
              <button
                key={key}
                aria-pressed={key === tab}
                onClick={() => {
                  select(key);
                  say("");
                }}
              >
                {label}
              </button>
            ))}
            {!playing && item.files.video && (
              <button onClick={() => jump(0)}>
                <Play size={14} />
                播放
              </button>
            )}
          </nav>
          <div className="previewTools">
            {tab === "title" ? (
              <button
                className="primary"
                disabled={!info.length}
                onClick={() =>
                  copy(info.map(([k, v]) => k + "：" + v).join("\n"))
                }
              >
                <Copy size={14} />
                复制全部信息
              </button>
            ) : raw ? (
              <>
                <button className="primary" onClick={() => copy(raw)}>
                  <Copy size={14} />
                  复制{labels[tab]}
                </button>
                {tab === "subtitle" && (
                  <button
                    onClick={() => copy(cues.map((c) => c.text).join("\n"))}
                  >
                    <Copy size={14} />
                    仅复制文字
                  </button>
                )}
                <button onClick={save}>
                  <Download size={14} />
                  下载{labels[tab]}
                </button>
              </>
            ) : null}
            <span role="status">
              {busy ? "正在生成" + labels[busy] + "…" : status}
            </span>
          </div>
          <div key={tab} className="previewBody">
            {!content ? (
              !status && "正在读取…"
            ) : tab === "title" ? (
              info.map(([k, v]) => (
                <div key={k} className="previewInfo">
                  <div>
                    <small>{k}</small>
                    <p>{v}</p>
                  </div>
                  <button aria-label={"复制" + k} onClick={() => copy(v)}>
                    <Copy size={14} />
                    复制
                  </button>
                </div>
              ))
            ) : !raw ? (
              <div className="previewEmpty">
                <p>暂无{labels[tab]}</p>
                {item.files.video && (
                  <button disabled={!!busy} onClick={generate}>
                    <Sparkles size={14} />
                    生成{labels[tab]}
                  </button>
                )}
              </div>
            ) : tab === "subtitle" ? (
              cues.map((c, i) => (
                <div className="previewCue" key={i}>
                  {c.label && (
                    <button
                      disabled={!item.files.video}
                      onClick={() => jump(c.seconds)}
                    >
                      {c.label}
                    </button>
                  )}
                  <p>{c.text}</p>
                  <button
                    aria-label={"复制第" + (i + 1) + "条字幕"}
                    onClick={() => copy(c.text)}
                  >
                    <Copy size={14} />
                  </button>
                </div>
              ))
            ) : (
              <div className="previewRaw">{raw}</div>
            )}
          </div>
        </div>
      </div>
    </ToolDialog>
  );
}
