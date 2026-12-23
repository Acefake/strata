import React, { useMemo } from "react";
import { LoaderCircle, RefreshCw, Sparkles } from "lucide-react";
import { Cover } from "./HomeStats";

export function VideoSummary({ work, works, label }) {
  const comparisons = useMemo(() => {
    if (!work?.metrics) return [];
    const peers = works.filter(
      (w) =>
        w.binding === work.binding &&
        w.platform === work.platform &&
        w.id === work.id &&
        w.state === "已发表" &&
        w.work &&
        w.metrics,
    );
    return ["阅读", "播放", "点赞", "评论", "分享", "收藏"]
      .filter((k) => Number.isFinite(work.metrics[k]))
      .map((k) => {
        const values = peers.map((w) => w.metrics[k]).filter(Number.isFinite);
        return {
          k,
          value: work.metrics[k],
          size: values.length,
          rank: values.filter((n) => n > work.metrics[k]).length + 1,
        };
      });
  }, [work, works]);
  if (!work) return null;
  return (
    <div className="videoSummary">
      <div className="row">
        <Cover work={work} />
        <div className="grow">
          <b>{work.fields.title || "未命名作品"}</b>
          <p>
            {label} · {work.state} · {work.date}
          </p>
        </div>
      </div>
      {!!comparisons.length && work.state === "已发表" && (
        <>
          <div className="videoMetrics">
            {comparisons.map(({ k, value, size, rank }) => (
              <div key={k}>
                <small>{k}</small>
                <b>{value.toLocaleString("zh-CN")}</b>
                <small>
                  第 {rank} / {size} 名
                </small>
              </div>
            ))}
          </div>
          <small>
            按同一账号已同步的已发表作品排名，相同数值并列，缺失值不参与。
          </small>
        </>
      )}
    </div>
  );
}

export function WorkAnalysis({ work, works, label, analyze }) {
  const [goal, setGoal] = React.useState("");
  const [report, setReport] = React.useState("");
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  async function generate(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const { title, desc, note, tags, digest } = work.fields;
      const result = await analyze({
        title,
        desc,
        note,
        tags,
        digest,
        platform: work.platform,
        state: work.state,
        metrics: work.metrics,
        goal: goal.trim(),
      });
      if (result?.error) setError(result.error);
      if (result?.report) setReport(result.report);
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <VideoSummary work={work} works={works} label={label} />
      <form onSubmit={generate}>
        <label>
          分析重点
          <textarea
            placeholder="选填，例如怎样改标题和开场，能让更多人看下去？"
            value={goal}
            maxLength={1500}
            onChange={(event) => setGoal(event.target.value)}
          />
        </label>
        <div className="row">
          <small className="grow">
            根据作品标题、文案和已有互动数据生成建议。
          </small>
          <button className="primary" disabled={busy}>
            {busy ? (
              <LoaderCircle size={14} className="btn-spin" />
            ) : report ? (
              <RefreshCw size={14} />
            ) : (
              <Sparkles size={14} />
            )}
            {busy ? "分析中…" : report ? "重新分析" : "开始分析"}
          </button>
        </div>
      </form>
      {error && <p role="alert">{error}</p>}
      {report && <div className="workReport">{report}</div>}
    </section>
  );
}
