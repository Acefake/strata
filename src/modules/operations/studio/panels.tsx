import { DialogAction } from "./ToolDialog";
import { IconButton } from "./IconButton";
import {
  QrCode,
  RotateCw,
  FileVideo,
  UserRound,
  Plug,
  Square,
  ScanSearch,
  X,
  UserPlus,
  Database,
  CheckCircle2,
  CheckCheck,
  ExternalLink,
  PowerOff,
} from "lucide-react";
import React, { useEffect, useState } from "react";
import { box as call } from "./bridge";
export const canScan = (p) =>
  [
    "tencent",
    "douyin",
    "xiaohongshu",
    "kuaishou",
    "weibo",
    "baijiahao",
    "alipay",
    "bilibili",
    "hupu",
  ].includes(p);
const ended = (q) =>
  !q || ["cancelled", "timeout", "failed", "succeeded"].includes(q.status);
function Status({ qr, cancel }) {
  if (!qr) return null;
  return (
    <div className="scan" role="status">
      {qr.image && <img alt="登录二维码" className="qr" src={qr.image} />}
      <b>
        {
          {
            starting: "正在获取登录二维码…",
            waiting_scan: "等待扫码",
            scanned: "已扫码，请在手机确认",
            succeeded: "授权成功",
            refreshing: "正在刷新二维码…",
            timeout: "已过期",
            failed: "授权失败",
            cancelled: "已取消",
          }[qr.status]
        }
      </b>
      {!ended(qr) && <button onClick={cancel}><X size={14} />取消扫码</button>}
    </div>
  );
}
export function Scan({ x, notify, onLogin }) {
  const [qr, set] = useState<any>(null);
  useEffect(() => {
    let live = true;
    call("qrStatus", x)
      .then((q) => {
        if (live && !ended(q)) set(q);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [x.binding]);
  useEffect(() => {
    if (ended(qr)) return;
    const timer = setInterval(
      () =>
        call("qrStatus", x)
          .then((state) => {
            set(state);
            if (state?.status === "succeeded") onLogin(x);
          })
          .catch(() => set(null)),
      qr.status === "starting" ? 80 : 700,
    );
    return () => clearInterval(timer);
  }, [qr?.status, x.binding]);
  return (
    <>
      <IconButton
        icon={QrCode}
        label="重新扫码"
        disabled={!ended(qr)}
        onClick={async () => {
          try {
            if (await call("qr", x)) set({ status: "starting" });
          } catch (e) {
            notify(String(e));
          }
        }}
      />
      <Status
        qr={qr}
        cancel={() => call("cancel", x).catch((e) => notify(String(e)))}
      />
    </>
  );
}
export function AddAccount({
  platform,
  picker,
  manual,
  manualMode,
  setManualMode,
  migrate,
  refresh,
  notify,
  accounts,
  bind,
}) {
  const [alias, A] = useState(""),
    [qr, Q] = useState<any>(null),
    [found, F] = useState<any>(null),
    [marked, M] = useState<string[]>([]),
    [pages, P] = useState({}),
    [waiting, W] = useState(false);
  const token = (x) => x.platform + "/" + x.id;
  const eligible = canScan(platform);
  const safe = async (fn) => {
    W(true);
    try {
      await fn();
    } catch (e) {
      notify(String(e));
    } finally {
      W(false);
    }
  };
  useEffect(() => {
    let live = true;
    call("addStatus").then((q) => {
      if (live && !ended(q)) Q(q);
      if (
        live &&
        q?.status === "succeeded" &&
        !accounts.some((x) => x.binding === q.binding)
      )
        refresh(q.binding);
    });
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (ended(qr)) return;
    let live = true;
    const timer = setInterval(
      async () => {
        try {
          const state = await call("addStatus");
          if (!live) return;
          Q(state);
          if (state?.status === "succeeded") {
            A("");
            await refresh(state.binding);
          }
        } catch (e) {
          notify(String(e));
        }
      },
      qr.status === "starting" ? 80 : 350,
    );
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [qr?.binding, qr?.status]);
  const owner = accounts.find((a) => a.binding === qr?.binding);
  return (
    <>
      <div className="row addAccount">
        {picker}
        {eligible && !manualMode ? (
          <>
            <input
              placeholder="显示备注名（选填）"
              value={alias}
              maxLength={80}
              onChange={(e) => A(e.target.value)}
            />
            <button
              className="primary"
              disabled={waiting || !ended(qr)}
              onClick={() =>
                safe(async () => Q(await call("startAdd", { platform, alias })))
              }
            >
              <QrCode size={14} />
              扫码添加账号
            </button>
          </>
        ) : (
          manual
        )}
        {eligible && (
          <button onClick={() => setManualMode(!manualMode)}>
            {manualMode ? <QrCode size={14} /> : <UserPlus size={14} />}
            {manualMode ? "返回扫码" : "手动添加"}
          </button>
        )}
        <button onClick={migrate} title="选择旧 SAU 数据库副本">
          <Database size={14} />
          迁移账号
        </button>
        <IconButton
          icon={ScanSearch}
          label="扫描原 SAU 已有账号"
          disabled={waiting}
          onClick={() =>
            safe(async () => {
              F(await call("discoverAccounts"));
              M([]);
            })
          }
        />
      </div>
      <Status
        qr={qr}
        cancel={() => safe(async () => Q(await call("cancelAdd", qr.binding)))}
      />
      {owner?.platform === "tencent" && !owner.remote && !owner.off && (
        <div className="row">
          视频号授权成功，请核对昵称与平台 ID。
          <button onClick={() => bind(owner)}><CheckCircle2 size={14} />立即核验绑定</button>
        </div>
      )}
      {found && (
        <section>
          <h2>可关联账号 · {found.length}</h2>
          {found.length === 0 ? (
            <p>未找到尚未关联的账号。</p>
          ) : (
            <>
              <div className="row">
                <button
                  onClick={() =>
                    M(marked.length === found.length ? [] : found.map(token))
                  }
                >
                  <CheckCheck size={14} />
                  {marked.length === found.length ? "取消全选" : "全选"}
                </button>
                <button
                  disabled={!marked.length || waiting}
                  onClick={() =>
                    safe(async () => {
                      await call(
                        "importAccounts",
                        found
                          .filter((x) => marked.includes(token(x)))
                          .map((x) => ({
                            ...x,
                            pageId: pages[token(x)] || "",
                          })),
                      );
                      F(null);
                      await refresh();
                    })
                  }
                >
                  导入所选（{marked.length}）
                </button>
              </div>
              {found.map((x) => (
                <label className="row" key={token(x)}>
                  <input
                    type="checkbox"
                    checked={marked.includes(token(x))}
                    onChange={(e) =>
                      M(
                        e.target.checked
                          ? [...marked, token(x)]
                          : marked.filter((y) => y !== token(x)),
                      )
                    }
                  />
                  {token(x)}
                  {x.platform === "facebook-page" && (
                    <input
                      placeholder="主页数字 ID"
                      onChange={(e) =>
                        P({ ...pages, [token(x)]: e.target.value })
                      }
                    />
                  )}
                </label>
              ))}
            </>
          )}
        </section>
      )}
    </>
  );
}
const compactNumber = new Intl.NumberFormat("zh", { notation: "compact" });
export function Chart({ points, metric, plotHeight = 96 }) {
  if (!points.length) return <p>所选日期暂无采样</p>;
  const vals = points.map((x) => x[metric]).filter(Number.isFinite),
    hi = Math.max(1, ...vals),
    lo = Math.min(0, ...vals);
  const bottom = plotHeight + 21;
  const y = (v) => bottom - ((v - lo) * plotHeight) / (hi - lo),
    dx = 536 / points.length;
  return (
    <svg
      className="chart"
      viewBox={`0 0 600 ${bottom + 33}`}
      role="img"
      aria-label={metric + "趋势"}
    >
      {[hi, lo].map((v) => (
        <g key={v}>
          <path
            d={"M50 " + y(v) + "H596"}
            stroke="currentColor"
            opacity=".17"
          />
          <text x="2" y={y(v)}>
            {compactNumber.format(v)}
          </text>
        </g>
      ))}
      {points.map((p, i) => {
        const v = p[metric],
          x = 52 + dx * (i + 0.5);
        return (
          <g key={p.date}>
            <title>{p.date + " · " + metric + " " + (v ?? "缺失")}</title>
            <rect
              x={x - dx / 2}
              width={dx}
              height={bottom + 3}
              fill="transparent"
            />
            {v == null ? (
              <text x={x} y={bottom / 2} textAnchor="middle">
                —
              </text>
            ) : (
              <>
                <rect
                  rx="3"
                  x={x - Math.min(15, dx * 0.35)}
                  y={Math.min(y(v), y(0))}
                  width={Math.min(30, dx * 0.7)}
                  height={Math.max(2, Math.abs(y(v) - y(0)))}
                  fill={v < 0 ? "#c16c5c" : "#239981"}
                />
                {v === 0 && (
                  <text x={x} y={y(0) - 6} textAnchor="middle">
                    0
                  </text>
                )}
              </>
            )}
            {i % Math.ceil(points.length / 7) === 0 && (
              <text x={x} y={bottom + 24} textAnchor="middle">
                {p.date.slice(5)}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
export function Output({ raw, detail, choose, ids, retry }) {
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    data = raw;
  }
  const names = {
    videos: "作品",
    authors: "作者",
    author: "作者",
    title: "标题",
    stats: "互动",
    transcript_txt: "口播文案",
    transcript_srt: "SRT 字幕",
    has_audio: "音轨状态",
    has_video: "视频状态",
    prompt_md: "分镜提示词",
    transcript: "口播文案",
    srt: "字幕",
    srt_text: "字幕",
    keyframes: "关键帧",
    audio_paths: "音轨",
    analysis_md: "分析报告",
    report_md: "对比报告",
    meta: "元数据",
    likes: "点赞",
    comments: "评论",
    shares: "分享",
    views: "播放",
    has_transcript: "已有转写",
    platform: "平台",
    status: "状态",
    error: "失败原因",
    items: "结果",
    top: "热门作品",
    prompt: "提示词",
  };
  function view(x, depth = 0): any {
    if (x == null) return "—";
    if (typeof x === "string" && x.startsWith("data:image/jpeg;base64,"))
      return <img className="frame" src={x} />;
    if (typeof x !== "object")
      return typeof x === "boolean"
        ? x
          ? "是"
          : "否"
        : String(x)
            .split("\n")
            .map((l, i) =>
              /^#+ /.test(l) ? (
                <h3 key={i}>{l.replace(/^#+ /, "")}</h3>
              ) : (
                <span key={i}>
                  {l}
                  <br />
                </span>
              ),
            );
    if (Array.isArray(x))
      return x.length
        ? x.map((v, i) => (
            <div className="entry" key={i}>
              {view(v, depth + 1)}
            </div>
          ))
        : "暂无记录";
    const id = x.sec_uid || x.profile_url;
    if (x.item_id && x.meta) {
      return (
        <div className="parsedVideo">
          <div className="row">
            <b className="grow">{x.title || x.item_id}</b>
            <small>{x.author}</small>
            <IconButton
              icon={FileVideo}
              label="视频详情"
              onClick={() => detail("video", x.item_id)}
            />
          </div>
          {x.stats && (
            <div className="row">
              {Object.entries(x.stats).map(
                ([k, value]) =>
                  value != null && (
                    <span key={k}>
                      {names[k] || k} {String(value)}
                    </span>
                  ),
              )}
            </div>
          )}
          {x.audio_warning && <p>{x.audio_warning}</p>}
          {x.transcript_txt && (
            <>
              <b>口播文案</b>
              <div className="transcript">{x.transcript_txt}</div>
            </>
          )}
          {[
            ["字幕", x.transcript_srt],
            ["分镜提示词", x.video_prompt],
            ["关键帧", x.keyframes],
            ["音轨", x.audio_paths],
            ["视频文件", x.video_path],
            ["原始信息", x.meta],
          ].map(([label, value]) =>
            value && (!Array.isArray(value) || value.length > 0) ? (
              <DialogAction key={label} title={label}>
                {() => view(value, depth + 1)}
              </DialogAction>
            ) : null,
          )}
        </div>
      );
    }
    return (
      <div>
        {(x.title || x.author) && <h3>{x.title || x.author}</h3>}
        <div className="row">
          {id && (
            <label className="row">
              <input
                type="checkbox"
                checked={ids.split("\n").includes(id)}
                onChange={(e) => choose(id, e.target.checked)}
              />
              加入对比
            </label>
          )}
          {x.item_id && (
            <IconButton
              label="视频详情"
              icon={FileVideo}
              onClick={() => detail("video", x.item_id)}
            />
          )}
          {(x.author_key || x.key) && (
            <IconButton
              label="作者详情"
              icon={UserRound}
              onClick={() => detail("author", x.author_key || x.key)}
            />
          )}
          {retry && x.error && x.url && (
            <IconButton
              label="重试该条"
              icon={RotateCw}
              onClick={() => retry(x.url)}
            />
          )}
        </div>
        {Object.entries(x)
          .filter(
            ([k]) =>
              !["title", "item_id", "sec_uid", "key", "author_key"].includes(k),
          )
          .map(([k, v]) => (
            <div className="field" key={k}>
              <small>{names[k] || k}</small>
              <div>{view(v, depth + 1)}</div>
            </div>
          ))}
      </div>
    );
  }
  return <section className="output">{view(data)}</section>;
}
export function Services({ rpc, toggleWeb }) {
  const [info, I] = useState<any>({ online: [], logs: [], tools: {} });
  useEffect(() => {
    const refresh = () => call("services").then(I);
    refresh();
    const t = setInterval(refresh, 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <>
      <div className="row">
        <button onClick={toggleWeb}>
          {info.webManager ? <PowerOff size={14} /> : <ExternalLink size={14} />}
          {info.webManager ? "关闭本机管理页" : "打开本机管理页"}
        </button>
        <small>仅本机访问，关闭浏览器窗口后自动停止。</small>
      </div>
      {info.browser === false && <p>未检测到 Chrome 或 Edge，扫码授权和浏览器解析需要安装浏览器。</p>}
      {["sau", "parser"].map((s, i) => (
        <article key={s}>
          <div className="row">
            <b className="grow">{i ? "video-parser" : "social-auto-upload"}</b>
            {info.online.includes(s) ? "运行中" : "已停止"}
            <IconButton
              label="发现工具"
              icon={ScanSearch}
              onClick={() => rpc(s, "启动")}
            />
            <IconButton
              label="连接测试"
              icon={Plug}
              onClick={() => rpc(s, i ? "list_authors" : "list_accounts")}
            />
            <IconButton
              label="停止"
              icon={Square}
              onClick={() => rpc(s, "停止")}
            />
          </div>
          <p>{info.tools[s]?.join(" · ") || "启动服务后显示工具列表"}</p>
          <DialogAction title="接入配置">
            <pre>
              {JSON.stringify(
                {
                  mcpServers: {
                    [s]: {
                      command: info[s]?.command,
                      args: info[s]?.args,
                      env: info[s]?.env,
                    },
                  },
                },
                null,
                2,
              )}
            </pre>
            <p>
              {i
                ? (info.parser?.bundled ? "使用内置解析器，通过标准输入输出连接。" : "使用 YYBOX_ROOT 指定的外部解析器。")
                : (info.sau?.bundled ? "内置账号服务通过标准输入输出连接，仅提供查询和校验。" : "使用外部账号服务。")}
            </p>
          </DialogAction>
        </article>
      ))}
      <h2>最近调用</h2>
      {info.logs.map((x, i) => (
        <p key={i}>
          {x.time}　{x.s} · {x.n}　{x.state}
        </p>
      ))}
    </>
  );
}
