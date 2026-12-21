import { DialogAction } from "./ToolDialog";
import React, { useState } from "react";
import { dailyChanges } from "virtual:operations-data";

const signed = new Intl.NumberFormat("zh-CN", { signDisplay: "exceptZero" });
const short = new Intl.NumberFormat("zh-CN", {
  notation: "compact",
  maximumFractionDigits: 1,
});
const label = (v) => (v == null ? "—" : signed.format(v));

function Line({ points, field, title, color, hover, setHover, unit }) {
  const values = points.map((p) => p[field]).filter(Number.isFinite);
  const hi = Math.max(0, ...values),
    lo = Math.min(0, ...values);
  const x = (i) =>
    points.length === 1 ? 219 : 50 + (338 * i) / (points.length - 1);
  const y = (v) => (hi === lo ? 76 : 20 + ((hi - v) * 108) / (hi - lo));
  const lastValid = points.reduce((i, p, j) => (p[field] == null ? i : j), -1);
  const n = hover ?? (lastValid < 0 ? points.length - 1 : lastValid);
  const current = points[n];
  const cursor = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const t = (((e.clientX - rect.left) / rect.width) * 408 - 50) / 338;
    setHover(Math.round(Math.max(0, Math.min(1, t)) * (points.length - 1)));
  };
  return (
    <div
      className="dailyChart"
      style={{ "--series": color } as React.CSSProperties}
    >
      <div className="dailyHeader">
        <span>{title}</span>
        <small>{current?.date}</small>
      </div>
      <b>{label(current?.[field])}</b> <small>{unit}</small>
      {points.length ? (
        <svg
          viewBox="0 0 408 158"
          role="img"
          aria-label={title + "折线图"}
          onPointerMove={cursor}
          onPointerLeave={() => setHover(null)}
        >
          {!values.length && (
            <>
              {[20, 74, 128].map((y) => (
                <path
                  key={y}
                  d={"M24 " + y + "H396"}
                  stroke="currentColor"
                  opacity=".1"
                  strokeDasharray="4 4"
                />
              ))}
              <text x="209" y="60" textAnchor="middle">
                等待相邻两天的采集数据
              </text>
            </>
          )}
          {values.length > 0 &&
            [...new Set([hi, 0, lo])].map((v) => (
              <g key={v}>
                <path
                  d={"M50 " + y(v) + "H389"}
                  stroke="currentColor"
                  opacity={v === 0 ? 0.26 : 0.12}
                  strokeDasharray={v === 0 ? undefined : "4 4"}
                />
                <text x="42" y={y(v) + 4} textAnchor="end">
                  {short.format(v)}
                </text>
              </g>
            ))}
          <path
            d={points
              .map((p, i) =>
                p[field] == null
                  ? ""
                  : (points[i - 1]?.[field] == null ? "M" : "L") +
                    x(i) +
                    " " +
                    y(p[field]),
              )
              .join(" ")}
            fill="none"
            stroke={color}
            strokeWidth="2.6"
            strokeLinejoin="round"
          />
          {hover != null && (
            <path
              d={"M" + x(n) + " 10V134"}
              stroke="currentColor"
              opacity=".25"
            />
          )}
          {points.map((p, i) => (
            <g key={p.date}>
              {p[field] != null &&
                (n === i ||
                  points.length <= 31 ||
                  points[i + 1]?.[field] == null ||
                  points[i - 1]?.[field] == null) && (
                  <circle
                    cx={x(i)}
                    cy={y(p[field])}
                    r={i === n ? 5 : 3}
                    fill={color}
                    stroke="var(--bg)"
                    strokeWidth="1.3"
                  >
                    <title>{p.date + " " + label(p[field])}</title>
                  </circle>
                )}
              {(i === points.length - 1 ||
                (i % Math.ceil(points.length / 6) === 0 &&
                  points.length - 1 - i >= Math.ceil(points.length / 10))) && (
                <text x={x(i)} y="151" textAnchor="middle">
                  {points.length > 180 ? p.date.slice(2, 7) : p.date.slice(5)}
                </text>
              )}
            </g>
          ))}
        </svg>
      ) : (
        <p>所选日期暂无已结算日报</p>
      )}
    </div>
  );
}

export function DailyChart({ days, start, end, enabled }) {
  const [hover, setHover] = useState<number | null>(null);
  const official = days.some((d) => d.daily?.official);
  const points = dailyChanges(days, start, end);
  const viewsLabel = official ? "新增播放" : "阅读增量";
  const sum = (field) =>
    points.reduce((total, p) => total + (p[field] ?? 0), 0);
  const count = points.filter((p) => p.fans != null && p.reads != null).length;
  const selected = points[hover] ? hover : null;
  return (
    <>
      <div className="dailyHeader">
        <h2>{official ? "视频号日报" : "每日增量"}</h2>
        <small>{enabled ? (/Macintosh/.test(navigator.userAgent) ? "每日 23:50 自动同步" : "每日 23:50 同步，请保持运营后台运行") : "每日同步未开启"}</small>
      </div>
      {official && count > 0 && (
        <div className="periodSummary">
          <small>
            {points[0].date} 至 {points.at(-1).date} · {count} 天
          </small>
          <span>
            净涨粉 <b>{label(sum("fans"))}</b>
          </span>
          <span>
            新增播放 <b>{sum("reads").toLocaleString("zh-CN")}</b>
          </span>
        </div>
      )}
      <div className="dailyPair">
        <Line
          {...{ points, hover: selected, setHover }}
          title="净涨粉"
          unit="人"
          field="fans"
          color="#19967f"
        />
        <Line
          {...{ points, hover: selected, setHover }}
          title={viewsLabel}
          unit="次"
          field="reads"
          color="#5484da"
        />
      </div>
      <small>
        {official
          ? "来自视频号后台日报，按北京时间统计至已结算日期。新增播放与作品累计阅读分开统计。"
          : "按本机日期比较相邻两天的最新记录。缺少可比数据时留空。"}
      </small>
      {points.length > 0 && (
        <DialogAction title="每日明细">
          {() => (
            <table>
              <thead>
                <tr>
                  <th>日期</th>
                  <th>净涨粉</th>
                  <th>{viewsLabel}</th>
                </tr>
              </thead>
              <tbody>
                {points
                  .slice()
                  .reverse()
                  .map((p) => (
                    <tr key={p.date}>
                      <td>{p.date}</td>
                      <td>{label(p.fans)}</td>
                      <td>{label(p.reads)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          )}
        </DialogAction>
      )}
    </>
  );
}
