import { Thumbnail } from "./bridge";
import { MediaPreview } from "./MediaPreview";
import React, { useEffect, useMemo, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  BarChart3,
  RefreshCw,
  Download,
  Captions,
  AudioLines,
  FileText,
  Film,
  Play,
  Search,
  UserRound,
  Sparkles,
} from "lucide-react";
import { IconButton } from "./IconButton";
import { Output } from "./panels";
import { box as api } from "./bridge";
const platforms = { douyin: "抖音", shipinhao: "视频号", tencent: "视频号" };
const types = {
  video: "下载",
  subtitle: "字幕",
  text: "文案",
  audio: "音频",
  prompt: "提示词",
  clean: "纯人声",
  vocals: "人声",
  background: "伴奏",
};
const stamp = (ms) =>
  new Date(ms).toLocaleDateString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
  });
export const historyDefaults = { q: "", source: "", filter: "", page: 0 };
function InlineRecord({ item, authors, mode }) {
  const [record, setRecord] = useState<any>(null);
  useEffect(() => {
    let active = true;
    api("rpc", [
      "parser",
      authors ? "get_author_detail" : "get_video_detail",
      authors ? { author_key: item.id } : { item_id: item.id },
    ])
      .then((data) => {
        if (active) setRecord(data);
      })
      .catch(() => {
        if (active) setRecord({ error: "读取失败，请刷新记录后重试" });
      });
    return () => {
      active = false;
    };
  }, [item.id, authors]);
  if (!record) return <small>读取中…</small>;
  if (record.error) return <p>{record.error}</p>;
  if (mode === "report")
    return (
      <div className="historyTranscript">
        {record.analysis_md || "暂无报告"}
      </div>
    );
  return authors ? (
    <>
      <b>热门作品 · 按互动得分排序</b>
      {(record.videos || []).slice(0, 10).map((w, i) => (
        <div className="historyRank" key={i}>
          <span>
            {i + 1}. {w.title}
          </span>
          <small>
            点赞 {w.stats?.like ?? "—"} · 评论 {w.stats?.comment ?? "—"}
          </small>
        </div>
      ))}
      {!record.videos?.length && <p>暂无作品</p>}
    </>
  ) : (
    <>
      <b>{item.title}</b>
      <p className="historyTranscript">
        {record.transcript_txt || record.transcript_srt || "暂无转写文案"}
      </p>
      {record.video_prompt && (
        <div className="historyTranscript">{record.video_prompt}</div>
      )}
    </>
  );
}
export function AnalysisHistory({
  authors = false,
  reports = [],
  version,
  filters,
  change,
  analyze = undefined,
  prompt = undefined,
  detail,
  platformNames,
}) {
  const [preview, setPreview] = useState<any>(null);
  const [items, setItems] = useState<any[]>([]),
    [tick, reload] = useState(0),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [notice, notify] = useState(""),
    [busy, setBusy] = useState(""),
    [expanded, expand] = useState(""),
    [mode, setMode] = useState("detail");
  const refresh = () => reload((n) => n + 1);
  useEffect(() => {
    let ok = true;
    setLoading(true);
    setError("");
    api("analysisHistory", authors ? "authors" : "videos")
      .then((data) => {
        if (ok) setItems(data || []);
      })
      .catch(() => {
        if (ok) setError("读取失败，请刷新重试");
      })
      .finally(() => {
        if (ok) setLoading(false);
      });
    return () => {
      ok = false;
    };
  }, [authors, tick, version]);
  const { q, source, filter, page } = filters;
  const update = (patch) => {
    change((old) => ({ ...old, page: 0, ...patch }));
    expand("");
    notify("");
  };
  const rows = useMemo(() => {
    const records = authors
      ? [
          ...reports.map((r, i) => ({
            id: "report" + i,
            title: r.input || "作者报告",
            report: r,
            platform:
              r.platform ||
              Object.keys(platformNames).find((p) =>
                r.input?.startsWith(platformNames[p] + " · "),
              ),
            time: Date.parse(r.date) || 0,
          })),
          ...items.map((x) => ({
            ...x,
            id: x.author_key,
            title: x.author || x.author_key,
            platform: x.platform === "shipinhao" ? "tencent" : x.platform,
            time: x.updated_at * 1000,
          })),
        ].sort((a, b) => b.time - a.time)
      : items;
    const query = q.toLowerCase().trim();
    return records.filter(
      (x) =>
        (!source || source === x.platform) &&
        (!query ||
          [x.title, x.author, x.id, x.report?.result].some((s) =>
            s?.toLowerCase().includes(query),
          )) &&
        (!filter ||
          (authors
            ? filter === "report"
              ? !!x.report
              : filter === "archive"
                ? !x.report
                : filter === "analysis"
                  ? x.has_analysis
                  : x.transcript_count > 0
            : filter === "missing"
              ? !x.files.subtitle
              : !!x.files[filter])),
    );
  }, [items, reports, q, source, filter, authors, platformNames]);
  const pages = Math.max(1, Math.ceil(rows.length / 8)),
    current = Math.min(page, pages - 1);
  const save = async (x, kind) => {
    setBusy(x.id);
    notify("");
    try {
      if (!x.files[kind]) {
        notify(
          kind === "audio"
            ? "正在提取音频…"
            : "正在本机生成字幕和文案…",
        );
        const r = await api("prepareMedia", { id: x.id, kind });
        if (!r.ok) throw Error(r.error || "生成失败");
        refresh();
      }
      notify(
        (await api("saveMedia", { id: x.id, kind }))
          ? types[kind] + "已保存"
          : "",
      );
    } catch (e) {
      notify(
        String(e.message).replace(
          /^Error invoking remote method 'box': Error: /,
          "",
        ),
      );
    } finally {
      setBusy("");
    }
  };
  const options = authors
    ? {
        archive: "作者档案",
        report: "本地报告",
        analysis: "已有分析",
        transcript: "已有转写",
      }
    : {
        video: "有视频",
        subtitle: "有字幕",
        missing: "缺字幕",
        audio: "有音频",
        prompt: "有提示词",
        vocals: "已分轨",
      };
  const title = authors ? "作者记录" : "解析历史";
  return (
    <div className="historyBlock" aria-label={title}>
      {preview && (
        <MediaPreview
          {...preview}
          close={() => setPreview(null)}
          refresh={refresh}
          prompt={prompt}
        />
      )}
      <div className="historyBar">
        <strong>
          {title} <small>{rows.length}</small>
        </strong>
        <label className="historySearch">
          <Search size={14} />
          <input
            type="search"
            aria-label={"搜索" + title}
            placeholder={
              authors ? "搜索作者、档案或报告" : "搜索标题、作者或 ID"
            }
            value={q}
            onChange={(e) => update({ q: e.target.value })}
          />
        </label>
        <select
          aria-label={title + "平台"}
          value={source}
          onChange={(e) => update({ source: e.target.value })}
        >
          <option value="">全部平台</option>
          {Object.entries(
            authors ? platformNames : { douyin: "抖音", tencent: "视频号" },
          ).map(([id, name]) => (
            <option key={id} value={id}>
              {String(name)}
            </option>
          ))}
        </select>
        <select
          aria-label={title + "筛选"}
          value={filter}
          onChange={(e) => update({ filter: e.target.value })}
        >
          <option value="">全部类型</option>
          {Object.entries(options).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <IconButton
          label={"刷新" + title}
          icon={RefreshCw}
          disabled={loading}
          onClick={refresh}
        />
      </div>
      {(notice || error) && <p role="status">{notice || error}</p>}
      {!rows.length && (
        <p className="historyBlank">
          {loading
            ? "正在读取…"
            : q || filter || source
              ? "没有匹配的记录"
              : "暂无" + title}
        </p>
      )}
      {rows.slice(current * 8, current * 8 + 8).map((x) => {
        const toggle = (type = "detail") => {
          expand(expanded === x.id && mode === type ? "" : x.id);
          setMode(type);
        };
        const view = (initial) => setPreview({ item: x, initial });
        const open = () => (authors ? toggle() : view("title"));
        const media = (kind, Icon?, label = types[kind]) => (
          <button
            key={kind}
            disabled={!!busy || (!x.files[kind] && !x.files.video)}
            onClick={() => save(x, kind)}
          >
            {Icon && <Icon size={14} />}
            {label}
          </button>
        );
        return (
          <React.Fragment key={x.id}>
            <div className="historyRow">
              <div className="historyIdentity">
                {!authors && x.files.video ? (
                  <button
                    className="historyFrame framePlay"
                    aria-label="播放视频"
                    onClick={() => view("play")}
                  >
                    <Thumbnail
                      frame
                      id={x.id}
                      key={x.time}
                      alt=""
                      onError={(e) => (e.currentTarget.hidden = true)}
                    />
                    <Play size={18} fill="currentColor" />
                  </button>
                ) : (
                  <span className="historyFrame">
                    {authors ? (
                      x.report ? (
                        <FileText size={17} />
                      ) : (
                        <UserRound size={17} />
                      )
                    ) : (
                      <Film size={16} />
                    )}
                  </span>
                )}
                <button className="historyCopy" onClick={open}>
                  <b title={x.title}>{x.title}</b>
                  <small>
                    {[
                      platformNames[x.platform] || platforms[x.platform],
                      authors
                        ? x.report
                          ? "本地报告"
                          : x.video_count +
                            " 个作品 · " +
                            x.transcript_count +
                            " 条转写"
                        : x.author,
                      x.report?.date || (x.time && stamp(x.time)),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                </button>
              </div>
              <div className="historyActions">
                {authors ? (
                  x.report ? (
                    <button onClick={open}>
                      {expanded === x.id ? <ChevronUp size={14} /> : <FileText size={14} />}
                      {expanded === x.id ? "收起" : "查看报告"}
                    </button>
                  ) : (
                    <>
                      <button onClick={open}>
                        {expanded === x.id && mode === "detail" ? (
                          <ChevronUp size={14} />
                        ) : (
                          <BarChart3 size={14} />
                        )}
                        {expanded === x.id && mode === "detail"
                          ? "收起"
                          : "详情与排行"}
                      </button>
                      <button
                        onClick={() => analyze(x.id, x.platform, x.title)}
                      >
                        <Sparkles size={14} />
                        {x.has_analysis ? "重新分析" : "生成报告"}
                      </button>
                      {x.has_analysis && (
                        <button onClick={() => toggle("report")}>
                          {expanded === x.id && mode === "report" ? (
                            <ChevronUp size={14} />
                          ) : (
                            <FileText size={14} />
                          )}
                          {expanded === x.id && mode === "report"
                            ? "收起报告"
                            : "查看报告"}
                        </button>
                      )}
                    </>
                  )
                ) : (
                  <>
                    {media("video", Download)}
                    <button onClick={() => view("subtitle")}>
                      <Captions size={14} />
                      字幕
                    </button>
                    <button onClick={() => view("text")}>
                      <FileText size={14} />
                      文案
                    </button>
                    {media(
                      "audio",
                      AudioLines,
                      x.files.audio ? "音频" : "提取音频",
                    )}
                    {["clean", "vocals", "background"]
                      .filter((k) => x.files[k])
                      .map((k) => media(k))}
                    <button onClick={() => view("prompt")}>
                      <Sparkles size={14} />
                      提示词
                    </button>
                  </>
                )}
              </div>
            </div>
            {expanded === x.id && (
              <div className="historyReport">
                {!x.report ? (
                  <InlineRecord authors={authors} item={x} mode={mode} />
                ) : (
                  <Output
                    raw={x.report.result}
                    detail={(kind, id) => detail(id, kind)}
                    choose={() => {}}
                    ids=""
                    retry={undefined}
                  />
                )}
              </div>
            )}
          </React.Fragment>
        );
      })}
      {!!rows.length && (
        <div className="historyPager">
          <small>共 {rows.length} 条</small>
          <IconButton
            label="上一页"
            icon={ChevronLeft}
            disabled={!current}
            onClick={() => update({ page: current - 1 })}
          />
          <span>
            {current + 1} / {pages}
          </span>
          <IconButton
            label="下一页"
            icon={ChevronRight}
            disabled={current + 1 >= pages}
            onClick={() => update({ page: current + 1 })}
          />
        </div>
      )}
    </div>
  );
}
