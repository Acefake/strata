import { Button } from "../../../ui/Controls";
import { AnalysisHistory, historyDefaults } from "./AnalysisHistory";
import { isExternalReport, sampleReport } from "virtual:operations-data";
import { WorkAnalysis } from "./VideoSummary";
import { DialogAction, ToolDialog, WorkDetails } from "./ToolDialog";
import { HomeStats, Cover } from "./HomeStats";
import { IconButton } from "./IconButton";
import { AddAccount, canScan } from "./panels";
import { Chart, Output, Services, Scan } from "./panels";
import React, { useState, useEffect, useRef, useMemo } from "react";

import {
  Sparkles,
  Activity as ActivityIcon,
  BadgeCheck,
  CalendarX2,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Ellipsis,
  ExternalLink,
  Eye,
  FilePenLine,
  FileUp,
  Info,
  Download,
  FileText,
  FolderOpen,
  History,
  LogIn,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Trophy,
  type LucideIcon,
  Users,
  Clapperboard,
  CalendarDays,
  PenLine,
  Library,
  ScanLine,
  Settings,
  Compass,
  LayoutDashboard,
} from "lucide-react";
import original from "../../../../src-tauri/operations/studio/schema.json";
const schema = {
  ...original,
  tiktok: {
    "upload-video": {
      file: [true],
      title: [true],
      tags: [false],
      schedule: [false],
    },
  },
};
import { metrics, trend, totals } from "virtual:operations-data";
import { box } from "./bridge";
const pages = [
  "工作台",
  "账号管理",
  "作品管理",
  "AI 分析",
  "视频解析",
  "作者分析",
  "选题素材",
  "发布编辑",
  "发布日历",
  "服务设置",
  "作品详情",
  "赛道对比",
];
const analysisPages = [4, 5, 11];
const worksPages = [2, 8];
const workAnalysisTool = 3;
const icons = [
  LayoutDashboard,
  Users,
  Clapperboard,
  Sparkles,
  ScanLine,
  Compass,
  Library,
  PenLine,
  CalendarDays,
  Settings,
];
const platforms = Object.keys(schema),
  names =
    "抖音 快手 小红书 哔哩哔哩 视频号 支付宝生活号 微博 虎扑 Facebook Facebook主页 Instagram YouTube 百家号 大鱼号 雪球 知乎 微信公众号 TikTok".split(
      " ",
    );
if (platforms.length !== 18 || names.length !== 18)
  throw Error("平台配置不完整");
const platformNames = Object.fromEntries(
  platforms.map((p, i) => [p, names[i]]),
);
const key = (a) => a.platform + "/" + a.id;
const today = (days = 0) => {
  let d = new Date();
  d.setDate(d.getDate() - days);
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
};
const select = (v, set, items, labels = items) => (
  <select value={v} onChange={(e) => set(e.target.value)}>
    {items.map((x, i) => (
      <option key={x} value={x}>
        {labels[i]}
      </option>
    ))}
  </select>
);
const btn = (text, fn, primary = false) => (
  <button className={primary ? "primary" : ""} onClick={fn}>
    {text}
  </button>
);
const iconBtn = (icon: LucideIcon, label: string, onClick: () => void) => (
  <IconButton icon={icon} label={label} onClick={onClick} />
);

function Paged({ items, children, size = 20 }) {
  const [index, setIndex] = useState(0);
  const last = Math.max(0, Math.ceil(items.length / size) - 1);
  const current = Math.min(index, last);
  const controls = items.length > size && (
    <div className="row">
      <IconButton
        icon={ChevronLeft}
        label="上一页"
        disabled={!current}
        onClick={() => setIndex(current - 1)}
      />
      <small>
        第 {current + 1} / {last + 1} 页 · 共 {items.length} 条
      </small>
      <IconButton
        icon={ChevronRight}
        label="下一页"
        disabled={current === last}
        onClick={() => setIndex(current + 1)}
      />
    </div>
  );
  return (
    <>
      {controls}
      {items.slice(current * size, (current + 1) * size).map(children)}
    </>
  );
}
function SampleDetails({ data, start, end, metric, works }) {
  const [weekly, setWeekly] = useState("日");
  const trends = useMemo(
    () =>
      trend(data, metric, start, end, weekly === "周").filter(
        (group) => group.points.length,
      ),
    [data, metric, start, end, weekly],
  );
  const titles = useMemo(() => {
    const map = new Map<string, string>();
    if (data.length) {
      const account = key(data[0]);
      for (const work of works)
        if (work.work && work.state !== "本地草稿" && key(work) === account)
          map.set(work.work, work.fields.title);
    }
    return map;
  }, [data, works]);
  return (
    <div className="sampleDetails">
      <div className="row">
        {select(weekly, setWeekly, ["日", "周"], ["按日", "按周"])}
        {!trends.length && <small>所选日期内暂无采样。</small>}
      </div>
      <Paged key={JSON.stringify([start, end, weekly, metric])} items={trends}>
        {({ name, points, last, delta, previous }) => {
          const sample = points[0];
          const columns = metrics.filter(
            (k) => k === metric || points.some((point) => point[k] != null),
          );
          return (
            <article className="trendReport" key={name}>
              <div className="trendHeader">
                <b>
                  {sample.work
                    ? titles.get(sample.work) || sample.work
                    : sample.scope}
                </b>
                <div className="trendNumbers">
                  <span>
                    {metric} <strong>{last?.toLocaleString() ?? "—"}</strong>
                  </span>
                  <span>
                    变化 {delta > 0 ? "+" : ""}
                    {delta?.toLocaleString() ?? "—"}
                  </span>
                  <span>上期末 {previous?.toLocaleString() ?? "—"}</span>
                </div>
              </div>
              <div className="trendBody">
                {points.some((point) => point[metric] != null) ? (
                  <Chart
                    points={points}
                    metric={metric}
                    plotHeight={points.length > 4 ? 204 : 112}
                  />
                ) : (
                  <p>暂无{metric}采样，请切换指标。</p>
                )}
                <div
                  className="scroll"
                  tabIndex={0}
                  aria-label={name + "采样明细"}
                >
                  <table>
                    <thead>
                      <tr>
                        <th>采样日期</th>
                        {columns.map((k) => (
                          <th key={k} aria-current={metric === k || undefined}>
                            {k}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {points.map((x) => (
                        <tr key={x.date}>
                          <td>{x.date}</td>
                          {columns.map((k) => (
                            <td key={k}>{x[k]?.toLocaleString() ?? "—"}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </article>
          );
        }}
      </Paged>
    </div>
  );
}

export function Studio({
  init,
  onOverview,
  children,
}: {
  init: any;
  back?: () => void;
  onOverview: () => void;
  children?: React.ReactNode;
}) {
  const main = useRef<HTMLElement>(null);
  const [manualMode, setManualMode] = useState(false);
  const [overview, setOverview] = useState(true);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const [db, set] = useState(init),
    ref = useRef(init),
    [page, go] = useState(0),
    [editorOpen, setEditorOpen] = useState(false),
    [editBinding, setEditBinding] = useState(""),
    [editorKey, setEditorKey] = useState("new"),
    buffers = useRef(new Map<string, any>()),
    [tool, setTool] = useState<number | null>(null),
    [selectedWork, setSelectedWork] = useState<any>(null),
    [videoFilters, setVideoFilters] = useState(historyDefaults),
    [authorFilters, setAuthorFilters] = useState(historyDefaults),
    [historyVersion, refreshHistory] = useState(0),
    [authorPlatform, setAuthorPlatform] = useState("douyin"),
    [historyOpen, setHistoryOpen] = useState(false),
    [authorText, setAuthorText] = useState(""),
    [nicheText, setNicheText] = useState(""),
    [nicheGoal, setNicheGoal] = useState(""),
    [toolInput, setToolInput] = useState(""),
    [feedback, setFeedback] = useState<
      Record<
        number,
        {
          msg?: string;
          result?: string;
          title?: string;
          caption?: string;
          opened?: boolean;
        }
      >
    >({}),
    [platform, P] = useState("douyin"),
    [id, I] = useState(""),
    [account, A] = useState(""),
    [scope, S] = useState(""),
    [q, Q] = useState(""),
    [status, H] = useState(""),
    [action, T] = useState("upload-video"),
    [fields, F] = useState<any>({}),
    [edit, E] = useState(""),
    [input, U] = useState(""),
    [workJson, setWorkJson] = useState(""),
    [importError, setImportError] = useState(""),
    [asset, L] = useState({ title: "", path: "", source: "", links: "" }),
    [start, B] = useState(today(init.rows.some((r) => r.official) ? 30 : 6)),
    [end, D] = useState(today()),
    [metric, M] = useState(
      init.accounts.some((x) => x.platform === "tencent") ? "阅读" : "播放",
    ),
    [flags, G] = useState<any>({}),
    [legacy, Legacy] = useState<any>(null);
  const [style, Style] = useState("general"),
    [frames, Frames] = useState(6),
    [keyword, Keyword] = useState(""),
    [limitQuery, LimitQuery] = useState(20),
    [snapshots, Snapshot] = useState<any>({}),
    [activity, Activity] = useState<any>({}),
    running = useRef(new Set<string>());
  const context = tool ?? (editorOpen ? 7 : page);
  const {
    msg = "",
    result = "",
    title: resultTitle = "",
    caption = "",
    opened = false,
  } = feedback[context] || {};
  const feedbackFor = (id, patch) =>
    setFeedback((old) => ({ ...old, [id]: { ...old[id], ...patch } }));
  const say = (msg) => feedbackFor(context, { msg });
  const show = (
    result,
    title = pages[context] + "结果",
    caption = context === 5 ? authorText : nicheText,
  ) => feedbackFor(context, { result, title, caption, opened: !!result });
  const analysis = analysisPages.includes(context);
  const closeResult = () => feedbackFor(context, { opened: false });
  const openTool = (id: number) => setTool(id);
  const closeTool = () => setTool(null);
  const save = (patch) => {
    const next = { ...ref.current, ...patch };
    ref.current = next;
    set(next);
    return box("save", patch)
      .then(() => true)
      .catch(async () => {
        say("保存失败，已重新读取");
        const state = await box("load");
        set(state);
        ref.current = state;
        return false;
      });
  };
  const nav = (i) => {
    if (i === 7) {
      openEditor();
      return;
    }
    setEditorOpen(false);
    setOverview(false);
    main.current?.scrollTo(0, 0);
    go(i);

    setTool(null);
    if (!analysisPages.includes(i)) feedbackFor(i, { msg: "", result: "" });
    if (!([2, 8].includes(page) && [2, 8].includes(i))) Q("");
    U("");
  };
  const { accounts, works, assets, rows } = db,
    a = accounts.find((x) => key(x) === account),
    owner = accounts.find((x) => x.binding === editBinding),
    ops = Object.keys(schema[owner?.platform] || {}),
    spec = schema[owner?.platform]?.[action] || {};
  const choose = (k) => {
    A(k);
    if (k.startsWith("tencent/")) M("阅读");
    if (k && scope && k.split("/")[0] !== scope) S("");
  };
  function selectOwner(binding: string) {
    const target = accounts.find((x) => x.binding === binding);
    setEditBinding(binding);
    Targets([]);
    T(Object.keys(schema[target?.platform] || {})[0] || "");
    F({});
    E("");
  }
  function openEditor(work?: any) {
    const id = work?.uid || "new";
    const previous = buffers.current.get(id);
    const target = work
      ? accounts.find((x) => key(x) === key(work))
      : a && !a.off
        ? a
        : accounts.filter((x) => !x.off).length === 1
          ? accounts.find((x) => !x.off)
          : null;
    const restored =
      previous && accounts.some((x) => x.binding === previous.binding)
        ? previous
        : null;
    setEditorKey(id);
    setEditBinding(restored?.binding || target?.binding || "");
    Targets([]);
    T(
      restored?.action ||
        work?.action ||
        Object.keys(schema[target?.platform] || {})[0] ||
        "",
    );
    F(restored?.fields || work?.fields || {});
    E(restored?.uid || work?.uid || "");
    feedbackFor(7, {
      msg: restored ? "已恢复本次会话中未保存的内容" : "",
      result: "",
    });
    setEditorOpen(true);
  }
  function closeEditor() {
    const saved = works.find((w) => w.uid === edit);
    if (
      owner &&
      Object.keys(fields).length &&
      (!saved || saved.fields !== fields || saved.action !== action)
    ) {
      buffers.current.set(editorKey, {
        fields,
        action,
        binding: editBinding,
        uid: edit,
      });
    } else buffers.current.delete(editorKey);
    setEditorOpen(false);
  }
  const picker = select(
    account,
    choose,
    ["", ...accounts.map(key)],
    [
      [0, 2].includes(page) ? "全部账号" : "选择账号",
      ...accounts.map((x) =>
        [0, 2].includes(page)
          ? names[platforms.indexOf(x.platform)] +
            " · " +
            (x.alias || x.remote || x.id) +
            (x.off ? "（停用）" : "")
          : (x.alias || x.id) + " · " + key(x),
      ),
    ],
  );
  const filter = (x) =>
    (!scope || x.platform === scope) && (!account || key(x) === account);
  const filters = (
    <>
      {select(
        scope,
        (v) => {
          S(v);
          choose("");
        },
        ["", ...platforms],
        ["全部平台", ...names],
      )}
      {picker}
    </>
  );
  const task = async (fn, title?: string, caption?: string) => {
    say("处理中…");
    try {
      const r = await fn();
      if (analysis) refreshHistory((n) => n + 1);
      say(
        r?.error || r?.status === "error"
          ? "服务返回错误，请查看结果"
          : "已完成",
      );
      if (r != null)
        show(
          typeof r === "string" ? r : JSON.stringify(r, null, 2),
          title,
          caption,
        );
      return r;
    } catch (e) {
      say(e instanceof Error ? e.message : String(e));
      return null;
    }
  };
  const [goal, Goal] = useState(""),
    [ids, Ids] = useState("");
  const api = (route, body = {}) =>
    task(async () => {
      let r = await box("api", [route, body]);
      if (r.task_id) {
        const id = r.task_id;
        for (let i = 0; i < 300; i++) {
          say("任务 " + id + " 处理中…");
          await new Promise((ok) => setTimeout(ok, 2000));
          r = await box("api", ["tasks/" + id]);
          if (
            !["running", "queued", "pending", "processing"].includes(r.status)
          )
            break;
        }
      }
      if (["running", "queued", "pending", "processing"].includes(r.status))
        throw Error("超时，状态未知");
      return r;
    });
  const rpc = (s, n, p = {}) =>
    task(
      () => box("rpc", [s, n, p]),
      {
        list_parsed_videos: "解析历史",
        list_authors: "作者档案",
        get_video_detail: "视频详情",
        get_author_detail: "作者详情与排行",
        fetch_douyin_author: "作者主页",
      }[n],
      (p as any).author_key,
    );
  const [remote, R] = useState(""),
    [pageId, PageId] = useState(""),
    [targets, Targets] = useState<string[]>([]),
    [theme, Theme] = useState("default");
  const mutate = async (op, d) => {
    try {
      const next = await box(op, d);
      ref.current = next;
      set(next);
    } catch (e) {
      say(e instanceof Error ? e.message : String(e));
    }
  };
  const update = (x, patch) => mutate("edit", { binding: x.binding, patch });
  const canSync = (x) =>
    x && !x.off && ["douyin", "tencent"].includes(x.platform);
  function resetWorkFilters() {
    Q("");
    H("");
    Day("");
    Kind("");
    Limit(25);
  }
  function openWorks(x) {
    if (!canSync(x)) return;
    choose(key(x));
    resetWorkFilters();
    nav(2);
    sync(x);
  }
  async function sync(x) {
    if (!canSync(x) || running.current.has(x.binding)) return;
    running.current.add(x.binding);
    const report = (phase, text) =>
      Activity((old) => ({ ...old, [x.binding]: { phase, text } }));
    report(
      "busy",
      x.platform === "tencent" && !x.remote
        ? "正在核对视频号身份，请在弹窗中确认昵称和平台 ID…"
        : "正在读取平台作品…",
    );
    try {
      const r = await box("sync", x);
      if (!r) {
        report("idle", "你已取消身份确认，尚未导入作品。");
        return;
      }
      if (!ref.current.accounts.some((y) => y.binding === x.binding && !y.off))
        return;
      if (r.unverified) {
        Snapshot((old) => ({ ...old, [x.binding]: r }));
        report(
          "done",
          r.items.length
            ? "已读取 " +
                r.items.length +
                " 条抖音作品 · 本次只读，切换页面后仍可查看"
            : "平台本次未返回可见作品，可打开后台核对。",
        );
        return;
      }
      M("阅读");
      const { workspace, imported } = r;
      ref.current = workspace;
      set(workspace);
      report(
        "done",
        imported
          ? "已同步 " + imported + " 条历史作品 · " + r.covers + " 张封面"
          : "本次没有可导入的作品，可打开后台核对。",
      );
    } catch (error) {
      const reason = String(error);
      const message = reason.includes("账号繁忙")
        ? "账号正在执行其他任务，请稍后重试。"
        : reason.includes("已绑定")
          ? "这个视频号已关联，请切换到原账号。"
          : reason.includes("身份")
            ? "平台身份校验失败，请核对账号后重新扫码。"
            : "未能读取作品，请检查网络或重新扫码。已保存的作品仍可查看。";
      report("error", message);
      if (x.platform === "douyin") return;
      await update(x, {
        syncError: "同步失败，旧值已过期，请核对平台 ID 与授权",
        attempt: (x.attempt || 0) + 1,
        syncAt: Date.now() + Math.min(3600000, 60000 * 2 ** (x.attempt || 0)),
      });
    } finally {
      running.current.delete(x.binding);
    }
  }
  async function check(x, op = "keep") {
    try {
      await box(op, x);
      update(x, {
        state: op === "login" ? "已登录，待巡检" : "有效",
        last: new Date().toLocaleString(),
        next: Date.now() + 3600000,
      });
    } catch {
      update(x, {
        state: "失败，请检查授权或服务",
        next: Date.now() + 3600000,
      });
    }
  }
  useEffect(() => {
    let previous = today();
    const timer = setInterval(() => {
      const now = today();
      if (previous !== now && end === previous) {
        const span = Math.round(
          (Date.parse(end) - Date.parse(start)) / 86400000,
        );
        if (Number.isFinite(span) && span >= 0) B(today(span));
        D(now);
      }
      previous = now;
    }, 30000);
    return () => clearInterval(timer);
  }, [start, end]);
  useEffect(() => {
    let timer = setInterval(() => {
      if (!running.current.size)
        box("dailyInbox")
          .then((next) => {
            if (next) {
              ref.current = next;
              set(next);
              Activity({});
            }
          })
          .catch(() => say("每日同步数据尚未载入"));
      for (const x of ref.current.accounts)
        if (x.auto && !x.off && x.next <= Date.now()) {
          update(x, { next: Date.now() + 3600000 });
          check(x);
        }
    }, 60000);
    return () => clearInterval(timer);
  }, []);
  const draft = {
    binding: owner?.binding,
    platform: owner?.platform,
    id: owner?.id,
    action,
    fields,
    uid: edit || crypto.randomUUID(),
    state: "本地草稿",
    date: today(),
  };
  const [day, Day] = useState(""),
    [kind, Kind] = useState(""),
    [limit, Limit] = useState(25);
  const jobs = [
    draft,
    ...accounts
      .filter(
        (x) =>
          !x.off &&
          x.platform === owner?.platform &&
          x.binding !== owner.binding &&
          targets.includes(x.binding),
      )
      .map((x) => ({ ...draft, id: x.id, binding: x.binding })),
  ];
  const workIndex = useMemo(() => {
    const states = new Set<string>(),
      slots = new Map<string, number>();
    for (const w of works) {
      states.add(w.state);
      if (w.fields.schedule) {
        const slot = key(w) + "/" + w.fields.schedule;
        slots.set(slot, (slots.get(slot) || 0) + 1);
      }
    }
    return {
      states: [...states],
      slots,
      search: new WeakMap(),
      sorted: null as any[] | null,
    };
  }, [works]);
  const list = useMemo(() => {
    if (page !== 2 && page !== 8) return [];
    const sorted = (workIndex.sorted ??= [...works].sort((x, y) =>
      (x.fields.schedule || "").localeCompare(y.fields.schedule || ""),
    ));
    const visible = [];
    for (const x of sorted) {
      if (
        !filter(x) ||
        (kind && kind !== x.action) ||
        (status && status !== x.state) ||
        (page === 8 && !x.fields.schedule) ||
        (day &&
          !String(page === 8 ? x.fields.schedule : x.date).startsWith(day))
      )
        continue;
      if (q) {
        let text = workIndex.search.get(x);
        if (text === undefined) {
          text = JSON.stringify(x.fields);
          workIndex.search.set(x, text);
        }
        if (!text.includes(q)) continue;
      }
      visible.push(x);
      if (visible.length > limit) break;
    }
    return visible;
  }, [workIndex, page, scope, account, kind, status, day, q, limit]);
  const empty = (t, n, i) => (
    <div className="empty">
      <div className="brand">
        <Clapperboard size={24} />
      </div>
      <p>{t}</p>
      {btn(n, () => nav(i), true)}
    </div>
  );
  const officialStart =
    page === 0 && rows.find((r) => r.official && filter(r))?.date;
  const range = (
    <div className="row">
      <div className="periodOptions">
        <button
          aria-pressed={start === today(1) && end === today(1)}
          onClick={() => {
            B(today(1));
            D(today(1));
          }}
        >
          昨日
        </button>
        {(officialStart ? [7, 30, 90] : [1, 7, 30]).map((n) => (
          <button
            key={n}
            aria-pressed={
              start === today(officialStart ? n : n - 1) && end === today()
            }
            onClick={() => {
              B(today(officialStart ? n : n - 1));
              D(today());
            }}
          >
            {n === 1 ? "今日" : "近 " + n + " 日"}
          </button>
        ))}
        {officialStart &&
          btn("全部日报", () => {
            B(officialStart);
            D(today());
          })}
      </div>
      <span className="dateRange">
        <input
          aria-label="开始日期"
          type="date"
          value={start}
          onChange={(e) => B(e.target.value)}
        />
        至
        <input
          aria-label="结束日期"
          type="date"
          value={end}
          onChange={(e) => D(e.target.value)}
        />
      </span>
    </div>
  );
  const manageWork = (work, action: "hide" | "edit-schedule", target = "") =>
    task(async () => {
      const owner = accounts.find((account) => key(account) === key(work));
      const result = await box("manage", {
        ...owner,
        work: work.work,
        action,
        target,
      });
      if (result?.state) await sync(owner);
      return result;
    });
  const [samples, Samples] = useState("");
  const data = useMemo(() => {
    const owners = new Set(accounts.map(key));
    return rows.filter((x) => filter(x) && owners.has(key(x)));
  }, [accounts, rows, scope, account]);
  const summary = useMemo(() => totals(data, metric, end), [data, metric, end]);
  const [reportError, setReportError] = useState("");
  const authorReports = useMemo(
    () => db.reports.filter(isExternalReport),
    [db.reports],
  );
  const hasArchive = ["douyin", "tencent"].includes(authorPlatform);
  const readAuthor = (event) => {
    event.preventDefault();
    const url = authorText.trim();
    if (!url) return say("请粘贴作者主页链接");
    if (hasArchive && !/^https?:\/\//i.test(url)) return searchAuthors(url);
    if (authorPlatform === "douyin")
      return rpc("parser", "fetch_douyin_author", { url });
    return task(
      () => box("publicAuthor", { platform: authorPlatform, url }),
      "公开主页分析",
      names[platforms.indexOf(authorPlatform)] + " · 主页",
    );
  };
  const searchAuthors = (query) =>
    setAuthorFilters({ ...historyDefaults, source: authorPlatform, q: query });
  const historyProps = {
    version: historyVersion,
    platformNames,
    detail: (id, kind) =>
      kind === "video"
        ? rpc("parser", "get_video_detail", { item_id: id })
        : rpc("parser", "get_author_detail", { author_key: id }),
  };
  const covered =
    page === 0
      ? new Set(
          data
            .filter(
              (x) => x.date >= start && x.date <= end && x[metric] != null,
            )
            .map(key),
        ).size
      : 0;
  const labels = useMemo(
    () =>
      new Map<string, string>(
        accounts.map((x) => [
          key(x),
          names[platforms.indexOf(x.platform)] +
            " · " +
            (x.alias || x.remote || x.id),
        ]),
      ),
    [accounts],
  );
  const sources = accounts.filter((x) => filter(x) && canSync(x));
  const source = sources.length === 1 ? sources[0] : null;
  const progress = source && activity[source.binding];
  const snapshot = source && snapshots[source.binding];
  const visibleSamples = snapshot
    ? snapshot.items.filter((r) => {
        const date = r.date?.match(/^(\d{4})年(\d{1,2})月(\d{1,2})日/);
        return (
          (!q || r.title?.includes(q)) &&
          (!day ||
            (date &&
              (
                date[1] +
                "-" +
                date[2].padStart(2, "0") +
                "-" +
                date[3].padStart(2, "0")
              ).startsWith(day))) &&
          (!status || r.status === status || r.visibility === status) &&
          (!kind || kind === "upload-video")
        );
      })
    : [];
  const states = snapshot
    ? [
        ...new Set([
          ...workIndex.states,
          ...snapshot.items
            .map((r) => r.status || r.visibility)
            .filter(Boolean),
        ]),
      ]
    : workIndex.states;
  const analyzeWork = (work) => {
    setSelectedWork(work);
    openTool(workAnalysisTool);
  };
  const parseOptions = {
    transcribe: !flags.meta_only && (flags.transcribe ?? true),
    separate_audio: !flags.meta_only && !!flags.separate_audio,
    meta_only: !!flags.meta_only,
  };
  const parseLink = async (url) => {
    const item = await box("rpc", [
      "parser",
      "parse_video",
      { url, ...parseOptions },
    ]);

    return item?.error ? { url, error: item.error } : item;
  };
  const videoPanel = (page === 4 || tool === 4) && (
    <section className="analysisPanel">
      <div className="analysisHeading">
        <b>分享链接</b>
      </div>
      <textarea
        placeholder="粘贴抖音或视频号链接、分享文案，支持多条"
        value={toolInput}
        onChange={(e) => setToolInput(e.target.value)}
      />
      <div className="row">
        {["transcribe", "separate_audio", "meta_only"].map((k, i) => (
          <label key={k}>
            <input
              type="checkbox"
              checked={parseOptions[k]}
              disabled={k !== "meta_only" && parseOptions.meta_only}
              onChange={(e) => G({ ...flags, [k]: e.target.checked })}
            />
            {["转写", "分离音轨", "仅元数据"][i]}
          </label>
        ))}
      </div>
      <div className="row">
        {btn(
          "开始解析",
          () =>
            task(async () => {
              const out = [];
              const links = (
                toolInput.match(/https?:\/\/[^\s，。！？；、<>「」【】]+/gi) ||
                []
              ).map((link) => link.replace(/[.,;!?）)]+$/, ""));
              if (!links.length) throw Error("请粘贴抖音或视频号分享链接");
              setVideoFilters(historyDefaults);
              for (const url of links)
                try {
                  say("正在解析第 " + (out.length + 1) + " 条");
                  out.push(await parseLink(url));
                } catch (e) {
                  if (links.length === 1) throw e;
                  out.push({ url, error: e instanceof Error ? e.message : String(e) });
                }
              return out.some((row) => row?.error) ? out : null;
            }),
          true,
        )}
        {btn("登录元宝", () => task(() => box("yuanbaoLogin", {}), "视频号解析授权"))}
        {iconBtn(FolderOpen, "查看本地视频元数据", () =>
          task(() => box("inspect", {})),
        )}
        {iconBtn(ActivityIcon, "服务状态", () =>
          task(async () => {
            const { audio, missing, models } = await box("api", ["status", {}]);
            if (missing?.length) return "已连接 video-parser。媒体处理缺少 " + missing.join("、") + "。";
            return audio?.online
              ? "已连接 video-parser 和 AudioSmith。"
              : models?.speech || models?.stems
                ? "已连接 video-parser。本地转写" + (models.speech ? "已就绪" : "未下载") + "，人声分离" + (models.stems ? "已就绪" : "未下载") + "。"
                : "已连接 video-parser。AudioSmith 未连接，可下载本地音频模型。";
          }, "视频解析服务状态"),
        )}
        <DialogAction title="本地音频模型">
          {(close) => (
            <>
              <p>未连接 AudioSmith 时，可使用本地模型生成分段字幕，或将人声与背景音分成两轨。</p>
              <div className="row">
                {btn("下载转写模型 · 163 MB", () => {
                  close();
                  return task(() => box("api", ["install-model", "speech"]));
                })}
                {btn("下载分轨模型 · 35 MB", () => {
                  close();
                  return task(() => box("api", ["install-model", "stems"]));
                })}
              </div>
            </>
          )}
        </DialogAction>
      </div>
      <p>抖音解析需要 Chrome 或 Edge，视频号下载需登录元宝。</p>
      <div className="row inlineTools">
        <strong>分镜提示词</strong>
        {select(
          style,
          Style,
          ["general", "cn_kling_jimeng", "en_veo_sora"],
          ["综合风格", "中文 · 可灵 / 即梦", "英文 · Veo / Sora"],
        )}
        <label>
          关键帧数量
          <input
            type="number"
            min="3"
            max="10"
            value={frames}
            onChange={(e) => Frames(+e.target.value)}
          />
        </label>
      </div>
      <AnalysisHistory
        {...historyProps}
        filters={videoFilters}
        change={setVideoFilters}
        prompt={(id) =>
          box("api", [
            "extract-prompt",
            { id, prompt_style: style, num_frames: frames },
          ])
        }
      />
    </section>
  );
  const output = analysis
    ? result && (
        <button
          aria-haspopup="dialog"
          onClick={() => feedbackFor(context, { opened: true })}
        >
          查看上次结果
        </button>
      )
    : result && (
        <>
          <h2>结果</h2>
          <pre>{result}</pre>
          {iconBtn(ChevronUp, "收起", () => show(""))}
        </>
      );
  const resultDialog = analysis && result && opened && (
    <ToolDialog title={resultTitle || "分析结果"} close={closeResult}>
      {(context === 5 || context === 11) && (
        <button
          onClick={async () => {
            if (
              await save({
                reports: [
                  ...db.reports,
                  {
                    kind: context,
                    platform: context === 5 ? authorPlatform : undefined,
                    input: caption || resultTitle,
                    result,
                    date: new Date().toLocaleString(),
                  },
                ],
              })
            )
              say("已保存到本地报告");
          }}
        >
          <Save size={16} />
          保存本地版本
        </button>
      )}
      {msg && msg !== "已完成" && <p role="status">{msg}</p>}
      <Output
        raw={result}
        ids={ids}
        choose={(id, on) =>
          Ids(
            [
              ...new Set([
                ...ids.split("\n").filter((x) => x && x !== id),
                ...(on ? [id] : []),
              ]),
            ]
              .slice(0, 8)
              .join("\n"),
          )
        }
        detail={(kind, id) => {
          if (kind === "author") setAuthorText(id);
          kind === "video"
            ? rpc("parser", "get_video_detail", { item_id: id })
            : rpc("parser", "get_author_detail", { author_key: id });
        }}
        retry={(url) => task(() => parseLink(url), "视频解析结果")}
      />
    </ToolDialog>
  );
  const reportDialog = historyOpen && (
    <ToolDialog title="本地报告" close={() => setHistoryOpen(false)}>
      {!db.reports.filter((r) => r.kind === 11).length && (
        <p>暂无保存的报告。</p>
      )}
      {db.reports
        .filter((r) => r.kind === 11)
        .slice()
        .reverse()
        .map((r, i) => (
          <button
            className="savedReport"
            key={i}
            onClick={() => {
              setHistoryOpen(false);
              show(r.result, "本地报告", r.input);
            }}
          >
            <span>{r.input || "分析报告"}</span>
            <small>{r.date}</small>
          </button>
        ))}
    </ToolDialog>
  );
  const parentPage = analysisPages.includes(page)
    ? 4
    : worksPages.includes(page)
      ? 2
      : page;
  const tabs =
    parentPage === 4
      ? analysisPages
      : parentPage === 2
        ? worksPages
        : [];
  const menuItem = (i: number) => {
    const Icon = icons[i];
    return (
      <Button
        key={i}
        data-page={i}
        className={!overview && parentPage === i ? "active" : ""}
        aria-current={!overview && parentPage === i ? "page" : undefined}
        aria-haspopup={i === 9 ? "dialog" : undefined}
        onClick={() => (i === 9 ? openTool(9) : nav(i))}
      >
        <Icon size={17} strokeWidth={1.8} />
        <span>{i === 4 ? "视频分析" : pages[i]}</span>
      </Button>
    );
  };
  const showEmptyWorks =
    page === 2 && !accounts.length && !works.length && !q && !status && !kind && !day;
  const showEmptyCalendar =
    page === 8 && !works.length && !q && !status && !kind && !day;
  return (
    <div className="operations-host">
      <aside
        aria-label="运营中心"
        className={"ops-sidebar" + (sidebarCollapsed ? " is-collapsed" : "")}
      >
        <div className="ops-sidebar-head">
          <h2 className="sidebarBrand">运营中心</h2>
        </div>
        <nav className="ops-sidebar-nav" aria-label="运营中心页面">
          <Button
            className={overview ? "active" : ""}
            aria-current={overview ? "page" : undefined}
            onClick={() => {
              setOverview(true);
              onOverview();
            }}
          >
            <Sparkles size={17} />
            <span>大脑分析</span>
          </Button>
          {[0, 1, 2, 4].map(menuItem)}
        </nav>
        <div className="sideSettings">{menuItem(9)}</div>
      </aside>
      <div className="ops-list-edge">
        <Button
          className="list-toggle"
          icon={ChevronLeft}
          label={sidebarCollapsed ? "展开运营导航" : "收起运营导航"}
          aria-expanded={!sidebarCollapsed}
          onClick={() => setSidebarCollapsed((v) => !v)}
        />
      </div>
      {overview && children}
      <main hidden={overview} ref={main}>
        <header className="ops-stage-head">
          <h1>{parentPage === 4 ? "视频分析" : pages[parentPage]}</h1>
          {parentPage === 2 && (
            <>
              <DialogAction title="导入作品 JSON">
                {(close) => (
                  <>
                    <textarea
                      aria-label="作品 JSON"
                      placeholder="粘贴作品 JSON 数组"
                      value={workJson}
                      onChange={(e) => {
                        setWorkJson(e.target.value);
                        setImportError("");
                      }}
                    />
                    {importError && <p role="alert">{importError}</p>}
                    {btn(
                      "导入",
                      async () => {
                        try {
                          const map = new Map(works.map((x) => [x.uid, x]));
                          for (const x of JSON.parse(workJson)) {
                            if (
                              !accounts.some((y) => key(y) === key(x)) ||
                              !x.work ||
                              !schema[x.platform][x.action] ||
                              typeof x.fields?.title !== "string" ||
                              typeof x.state !== "string" ||
                              typeof x.date !== "string" ||
                              Object.values(x.fields).some(
                                (v) =>
                                  !["string", "boolean"].includes(typeof v),
                              ) ||
                              (x.fields.schedule != null &&
                                typeof x.fields.schedule !== "string")
                            )
                              throw Error("请核对作品 ID、账号与标题");
                            const uid = JSON.stringify([key(x), x.work]);
                            map.set(uid, { ...x, uid });
                          }
                          if (await save({ works: [...map.values()] })) {
                            setWorkJson("");
                            setImportError("");
                            close();
                          } else setImportError("保存失败，请重试");
                        } catch (error) {
                          setImportError(String(error));
                        }
                      },
                      true,
                    )}
                  </>
                )}
              </DialogAction>
            </>
          )}
          {parentPage !== 4 && (
            <button
              className="primary"
              aria-haspopup="dialog"
              onClick={() => openEditor()}
            >
              <Plus size={16} />
              {buffers.current.has("new") ? "继续编辑" : "新建作品"}
            </button>
          )}
        </header>
        {tabs.length > 0 && (
          <nav className="sectionTabs" aria-label={pages[parentPage] + "视图"}>
            {parentPage === 2 ? (
              <>
                <button
                  data-view={2}
                  aria-current={page === 2 ? "page" : undefined}
                  onClick={() => {
                    if (page !== 2) nav(2);
                  }}
                >
                  作品列表
                </button>
                <button
                  data-tool="6"
                  aria-haspopup="dialog"
                  onClick={() => openTool(6)}
                >
                  选题素材
                </button>
                <button
                  data-tool="7"
                  aria-haspopup="dialog"
                  onClick={() => openEditor()}
                >
                  发布编辑
                </button>
                <button
                  data-view={8}
                  aria-current={page === 8 ? "page" : undefined}
                  onClick={() => {
                    if (page !== 8) nav(8);
                  }}
                >
                  发布日历
                </button>
              </>
            ) : (
              tabs.map((i) => (
                <button
                  key={i}
                  data-view={i}
                  aria-current={page === i ? "page" : undefined}
                  onClick={() => {
                    if (i !== page) nav(i);
                  }}
                >
                  {pages[i]}
                </button>
              ))
            )}
          </nav>
        )}
        <div className="ops-stage-body">
          {!tool &&
            !editorOpen &&
            msg &&
            !([0, 5].includes(page) && msg === "已完成") && (
              <p role="status">{msg}</p>
            )}
          {page === 1 && (
            <>
              <section className="ops-card ops-add-card">
                <AddAccount
                  platform={platform}
                  picker={select(
                    platform,
                    (value) => {
                      P(value);
                      setManualMode(false);
                    },
                    platforms,
                    names,
                  )}
                  manualMode={manualMode}
                  setManualMode={setManualMode}
                  migrate={() =>
                    task(async () => {
                      Legacy(await box("legacy"));
                    })
                  }
                  refresh={async (binding) => {
                    const next = await box("load");
                    ref.current = next;
                    set(next);
                    if (binding)
                      openWorks(next.accounts.find((x) => x.binding === binding));
                  }}
                  notify={say}
                  accounts={accounts}
                  bind={openWorks}
                  manual={
                <>
                  <input
                    placeholder="SAU 账号标识"
                    value={id}
                    onChange={(e) => I(e.target.value)}
                  />
                  <input
                    placeholder="平台 ID 或 TikTok 用户名"
                    value={remote}
                    onChange={(e) => R(e.target.value)}
                  />
                  {platform === "facebook-page" && (
                    <input
                      placeholder="主页数字 ID"
                      value={pageId}
                      onChange={(e) => PageId(e.target.value)}
                    />
                  )}
                  {btn(
                    "添加账号",
                    () => {
                      if (
                        !/^[-a-zA-Z0-9_]{1,60}$/.test(id) ||
                        accounts.some((x) => key(x) === platform + "/" + id)
                      )
                        return say("请输入唯一英文、数字、横线或下划线标识");
                      mutate("add", { platform, id, remote, pageId });
                      R("");
                      PageId("");
                      I("");
                    },
                    true,
                  )}
                </>
              }
            />
            {legacy && (
              <section>
                <div className="row">
                  <strong>旧 SAU 数据库</strong>
                  <button onClick={() => Legacy(null)}>关闭</button>
                </div>
                <p>
                  仅导入文件引用。账号须逐一核对并重新授权，不读取授权文件。
                </p>
                {legacy.accounts.map((x) => (
                  <div className="row" key={x.legacyId}>
                    {x.platform} · {x.alias} · #{x.legacyId}
                    {btn("核对关联", () => {
                      P(x.platform);
                      setManualMode(true);
                      I("legacy_" + x.legacyId);
                    })}
                  </div>
                ))}
                {btn("导入 " + legacy.files.length + " 个文件引用", () =>
                  save({
                    assets: [
                      ...assets,
                      ...legacy.files
                        .filter(
                          (x) =>
                            !assets.some(
                              (y) => y.uid === "legacy-" + x.legacyId,
                            ),
                        )
                        .map((x) => ({
                          uid: "legacy-" + x.legacyId,
                          title: x.title,
                          path: x.path || "",
                          source: "旧库",
                          links: "",
                        })),
                    ],
                  }),
                )}
              </section>
            )}
                <p className="ops-add-note">
                  自动巡检仅在应用运行时每小时执行，失效后需重新授权。
                </p>
              </section>
              {!accounts.length && !legacy && (
                <div className="empty empty-subtle">
                  <div className="brand">
                    <Users size={24} />
                  </div>
                  <p>选择平台并扫码登录，或切换手动添加以绑定已有账号。</p>
                </div>
              )}
              {accounts.map((x) => (
              <article className="accountRow" key={key(x)}>
                <div className="row accountInfo">
                  <b>{key(x)}</b>
                  <small>
                    {x.remote || "平台身份未核验"} {x.pageId} {x.lastSync}{" "}
                    {x.syncError}
                  </small>
                  <input
                    placeholder="显示别名"
                    value={x.alias || ""}
                    onChange={(e) => update(x, { alias: e.target.value })}
                  />
                  {x.off ? "已停用" : x.state || "待授权"}
                </div>
                {(x.last || x.auto) && (
                  <small className="checkTime">
                    {x.last && "最近成功 " + x.last}{" "}
                    {x.auto && "下次 " + new Date(x.next).toLocaleString()}
                  </small>
                )}
                <div className="row accountActions">
                  {!x.off &&
                    x.platform === "tencent" &&
                    x.remote &&
                    iconBtn(BadgeCheck, "核验平台身份", () =>
                      mutate("bind", x),
                    )}
                  {!x.off && canScan(x.platform) && (
                    <Scan x={x} notify={say} onLogin={openWorks} />
                  )}{" "}
                  {!x.off && (
                    <>
                      {["douyin", "tencent"].includes(x.platform) &&
                        iconBtn(RefreshCw, "同步并查看作品", () =>
                          openWorks(x),
                        )}
                      {x.platform === "tencent" &&
                        x.remote &&
                        btn(x.autoSync ? "关闭每日同步" : "开启每日同步", () =>
                          update(x, {
                            autoSync: !x.autoSync,
                            syncAt: Date.now(),
                          }),
                        )}
                      {[
                        "tencent",
                        "douyin",
                        "xiaohongshu",
                        "kuaishou",
                        "bilibili",
                        "wechat",
                        "zhihu",
                        "weibo",
                        "youtube",
                      ].includes(x.platform) &&
                        iconBtn(ExternalLink, "打开后台", () =>
                          task(() => box("open", x)),
                        )}
                      {!canScan(x.platform) &&
                        iconBtn(LogIn, "打开登录窗口", () => check(x, "login"))}
                      {iconBtn(ShieldCheck, "巡检", () => check(x))}
                    </>
                  )}
                  <DialogAction title="更多操作" icon={Ellipsis}>
                    <p>{x.alias || key(x)}</p>
                    <div className="row">
                      {!x.off && (
                        <>
                          {canScan(x.platform) &&
                            iconBtn(LogIn, "打开登录窗口", () =>
                              check(x, "login"),
                            )}
                          {btn("取消任务", () => task(() => box("cancel", x)))}

                          {btn(x.auto ? "关闭自动巡检" : "开启自动巡检", () =>
                            update(x, {
                              auto: !x.auto,
                              next: Date.now() + 60000,
                            }),
                          )}
                        </>
                      )}
                      {btn(x.off ? "启用" : "停用", () =>
                        update(x, { off: !x.off }),
                      )}
                      {btn(
                        "解除关联",
                        () =>
                          confirm("仅移除本地关联，保留原授权与历史。") &&
                          mutate("detach", x).then(() => choose("")),
                      )}
                    </div>
                  </DialogAction>
                </div>
              </article>
            ))}
          </>
        )}
        {(page === 2 || page === 8) && (
          <>
            {!showEmptyWorks && !showEmptyCalendar && (
              <div className="row workFilters">
                {filters}
                <input
                  type="search"
                  aria-label="搜索作品"
                  placeholder="搜索作品"
                  value={q}
                  onChange={(e) => Q(e.target.value)}
                />
                {select(
                  kind,
                  Kind,
                  ["", "upload-video", "upload-note", "upload-article"],
                  ["全部类型", "视频", "图文", "文章"],
                )}
                <input
                  type="month"
                  value={day.slice(0, 7)}
                  onChange={(e) => Day(e.target.value)}
                />
                <input
                  type="date"
                  value={day.length === 10 ? day : ""}
                  onChange={(e) => Day(e.target.value)}
                />
                {day && iconBtn(CalendarX2, "清除日期", () => Day(""))}
                {select(status, H, ["", ...states], ["全部状态", ...states])}
              </div>
            )}
            {showEmptyWorks ? (
              <div className="empty">
                <div className="brand">
                  <Clapperboard size={24} />
                </div>
                <strong>还没有关联的运营账号</strong>
                <p>
                  扫码登录后即可读取抖音或视频号作品，也可以直接导入作品 JSON
                  或新建本地草稿。
                </p>
                {btn("添加账号", () => nav(1), true)}
              </div>
            ) : page === 2 && (
              <section className="workSource">
                {!accounts.length ? (
                  <>
                    {btn("添加账号", () => nav(1), true)}
                    <span>扫码登录后即可读取抖音或视频号作品。</span>
                  </>
                ) : source ? (
                  <>
                    <div className="grow">
                      <b>
                        {names[platforms.indexOf(source.platform)]} ·{" "}
                        {source.alias || source.remote || source.id}
                      </b>
                      <div role="status">
                        {progress?.text ||
                          (source.platform === "tencent" && !source.remote
                            ? "首次同步需要确认视频号身份。确认后会自动加载历史作品和封面。"
                            : source.syncError ||
                              (source.lastSync
                                ? "上次同步 " + source.lastSync
                                : "读取平台作品和互动数据，保留本地草稿。"))}
                      </div>
                    </div>
                    {source.platform === "tencent" && !source.remote ? (
                      <button
                        className="primary"
                        disabled={progress?.phase === "busy"}
                        onClick={() => openWorks(source)}
                      >
                        确认身份并同步
                      </button>
                    ) : (
                      <IconButton
                        icon={RefreshCw}
                        label={
                          progress?.phase === "error" ? "重新同步" : "同步作品"
                        }
                        className="primary"
                        disabled={progress?.phase === "busy"}
                        onClick={() => openWorks(source)}
                      />
                    )}
                    {iconBtn(ExternalLink, "打开后台", () =>
                      task(() => box("open", source)),
                    )}
                  </>
                ) : a?.off ? (
                  <>账号已停用。{iconBtn(Users, "管理账号", () => nav(1))}</>
                ) : sources.length ? (
                  <>
                    选择要同步的账号
                    {sources.map((x) => (
                      <button key={x.binding} onClick={() => openWorks(x)}>
                        {names[platforms.indexOf(x.platform)]} ·{" "}
                        {x.alias || x.remote || x.id}
                      </button>
                    ))}
                  </>
                ) : (
                  <>
                    该平台暂不支持自动读取作品，可导入作品记录。
                    {iconBtn(Users, "管理账号", () => nav(1))}
                  </>
                )}
              </section>
            )}
            {page === 2 && snapshot && (
              <section>
                <h2>抖音可见作品</h2>
                <p>平台未返回稳定作品 ID，仅供查看，不计入累计报表。</p>
                <Paged
                  items={visibleSamples}
                  key={JSON.stringify([source.binding, q, kind, status, day])}
                >
                  {(r, i) => (
                    <article key={i}>
                      <div className="row">
                        <b className="grow">{r.title}</b>
                        {iconBtn(Sparkles, "AI 分析", () =>
                          analyzeWork({
                            ...source,
                            fields: { title: r.title },
                            state: r.status || r.visibility || "状态未知",
                            date: r.date,
                            metrics: {
                              播放: r.metrics?.views,
                              点赞: r.metrics?.likes,
                              评论: r.metrics?.comments,
                              分享: r.metrics?.shares,
                              收藏: r.metrics?.saves,
                              完播率: r.metrics?.completion,
                            },
                          }),
                        )}
                      </div>
                      <p>
                        {r.date} · {r.status || r.visibility || "状态未知"}
                      </p>
                      <div className="row">
                        {[
                          "views",
                          "likes",
                          "comments",
                          "shares",
                          "saves",
                          "completion",
                        ].map((k, j) => (
                          <span key={k}>
                            {
                              [
                                "播放",
                                "点赞",
                                "评论",
                                "分享",
                                "收藏",
                                "完播率",
                              ][j]
                            }{" "}
                            {r.metrics?.[k] ?? "—"}
                          </span>
                        ))}
                      </div>
                    </article>
                  )}
                </Paged>
              </section>
            )}
            {page === 2 && snapshot && list.length > 0 && <h2>本地作品</h2>}
            {canSync(a) && (
              <div className="row inlineTools">
                <strong>后台作品</strong>
                {[
                  "list_works",
                  "list_scheduled",
                  ...(a.platform === "tencent" ? ["list_drafts"] : []),
                ].map((n, i) => (
                  <button
                    key={n}
                    onClick={() =>
                      rpc("sau", n, {
                        platform: a.platform,
                        account: a.id,
                        binding: a.binding,
                      })
                    }
                  >
                    {["读取已发", "读取定时", "读取草稿"][i]}
                  </button>
                ))}
              </div>
            )}
            {page === 8 && (
              <p>
                本机时区 {Intl.DateTimeFormat().resolvedOptions().timeZone} ·
                本地计划不会自动提交
              </p>
            )}
            {!list.length &&
              (page === 8 || !visibleSamples.length) &&
              (q || status || kind || day ? (
                <p>没有符合条件的作品。{btn("清除筛选", resetWorkFilters)}</p>
              ) : page === 8 ? (
                empty("暂无本地作品", "创建草稿", 7)
              ) : null)}
            {list.slice(0, limit).map((x) => (
              <article key={x.uid} className={x.cover ? "withCover" : ""}>
                <Cover work={x} />
                <div className="row">
                  <b className="grow">{x.fields.title || "未命名"}</b>
                  {x.state}
                  {x.platform === "tencent" &&
                    x.work &&
                    x.state === "已发表" &&
                    btn("隐藏", () => manageWork(x, "hide"))}
                  {x.platform === "tencent" &&
                    x.work &&
                    x.state === "已定时" && (
                      <form
                        className="reschedule"
                        onSubmit={(event) => {
                          event.preventDefault();
                          const time = event.currentTarget.elements.namedItem(
                            "time",
                          ) as HTMLInputElement;
                          manageWork(
                            x,
                            "edit-schedule",
                            time.value.replace("T", " "),
                          );
                        }}
                      >
                        <small>北京时间</small>
                        <input
                          type="datetime-local"
                          name="time"
                          required
                          aria-label="改期时间（北京时间）"
                          title="北京时间"
                        />
                        <button type="submit">改期</button>
                        {iconBtn(CalendarX2, "撤销定时并保留草稿", () =>
                          manageWork(x, "edit-schedule"),
                        )}
                      </form>
                    )}
                  <div className="iconGroup">
                    {iconBtn(Eye, "详情", () => {
                      setSelectedWork(x);
                      openTool(10);
                    })}
                    {iconBtn(Sparkles, "AI 分析", () => analyzeWork(x))}
                    {iconBtn(PenLine, "续编", () => openEditor(x))}
                    {iconBtn(Copy, "复制", () =>
                      save({
                        works: [
                          ...works,
                          { ...x, uid: crypto.randomUUID(), state: "本地草稿" },
                        ],
                      }),
                    )}
                  </div>
                </div>
                <p>
                  {labels.get(key(x)) || key(x)} ·{" "}
                  {{
                    "upload-video": "视频",
                    "upload-note": "图文",
                    "upload-article": "文章",
                  }[x.action] || x.action}{" "}
                  · {x.fields.schedule || x.date}{" "}
                  {x.fields.schedule &&
                    workIndex.slots.get(key(x) + "/" + x.fields.schedule) > 1 &&
                    "时间冲突"}
                </p>
                {x.metrics && (
                  <div className="row">
                    {["阅读", "点赞", "评论", "分享", "收藏"].map(
                      (k) =>
                        x.metrics[k] != null && (
                          <small key={k}>
                            {k} {x.metrics[k]}
                          </small>
                        ),
                    )}
                  </div>
                )}
              </article>
            ))}
            {list.length > limit && btn("加载更多", () => Limit(limit + 25))}
          </>
        )}
        {page === 0 &&
          !accounts.length &&
          empty("连接第一个平台账号，开始管理作品。", "添加账号", 1)}
        {page === 0 && accounts.length > 0 && (
          <div className="accountBoard">
            <div className="row boardTools">
              {filters}
              {select(metric, M, metrics)}
              <small>
                覆盖 {covered} / {accounts.filter(filter).length} 个账号
              </small>
              <div className="iconGroup">
                {a &&
                  !a.off &&
                  ["douyin", "tencent"].includes(a.platform) &&
                  iconBtn(RefreshCw, "刷新账号样本", () => sync(a))}
                <DialogAction title="统计口径" icon={Info}>
                  <p>
                    各来源和作品分别统计。视频号 readCount
                    计为阅读，粉丝按关注关系统计。周视图取每周最后一次采样。变化为截止日与起始日前一天的差值，缺少数据时显示
                    —。
                  </p>
                </DialogAction>
                <DialogAction title="导入后台报表" icon={FileUp}>
                  {(close) => (
                    <>
                      <p>
                        请粘贴平台报表的 JSON 数组，保留原始统计口径。字段见
                        README。
                      </p>
                      <textarea
                        aria-label="后台报表 JSON"
                        value={input}
                        onChange={(e) => {
                          U(e.target.value);
                          setReportError("");
                        }}
                      />
                      {reportError && <p role="alert">{reportError}</p>}
                      {btn(
                        "校验并导入",
                        async () => {
                          try {
                            const next = await box(
                              "importRows",
                              JSON.parse(input),
                            );
                            ref.current = next;
                            set(next);
                            U("");
                            setReportError("");
                            close();
                          } catch (error) {
                            setReportError(String(error));
                          }
                        },
                        true,
                      )}
                    </>
                  )}
                </DialogAction>
              </div>
            </div>
            {range}
            {summary
              .filter((x) => x.count > 1)
              .map((x) => (
                <div className="boardTotal" key={x.name}>
                  <small>
                    {x.name} · {x.count} 个账号
                  </small>
                  <span>
                    {metric}小计 <b>{x.value.toLocaleString()}</b>
                  </span>
                </div>
              ))}
            <HomeStats
              accounts={accounts}
              renderSamples={(samples) => (
                <DialogAction title="采样明细">
                  <SampleDetails
                    data={samples}
                    start={start}
                    end={end}
                    metric={metric}
                    works={works}
                  />
                </DialogAction>
              )}
              data={data}
              labels={labels}
              start={start}
              end={end}
              metric={metric}
              chooseMetric={M}
              seeWorks={() => {
                resetWorkFilters();
                nav(2);
              }}
            />
            {data.some((x) => x.importId) && (
              <DialogAction title="清理导入记录">
                {() => (
                  <Paged items={data.filter((x) => x.importId)} size={50}>
                    {(x) => (
                      <div className="row" key={x.importId}>
                        {x.date} · {key(x)} · {x.source}
                        {btn("删除此行", () =>
                          mutate("clearRows", { importId: x.importId }),
                        )}
                        {btn("清理该批次", () =>
                          mutate("clearRows", { batch: x.batch }),
                        )}
                      </div>
                    )}
                  </Paged>
                )}
              </DialogAction>
            )}
          </div>
        )}
        {page === 4 && videoPanel}
        {page === 5 && (
          <section className="authorPanel">
            <div className="analysisHeading">
              <b>作者主页</b>
            </div>
            <form className="row" onSubmit={readAuthor}>
              <select
                aria-label="作者平台"
                disabled={msg.includes("处理中")}
                value={authorPlatform}
                onChange={(e) => {
                  setAuthorPlatform(e.target.value);
                  setAuthorText("");
                  feedbackFor(5, { msg: "", result: "" });
                }}
              >
                {platforms.map((p, i) => (
                  <option key={p} value={p}>
                    {names[i]}
                  </option>
                ))}
              </select>
              <input
                className="grow"
                aria-label="作者主页"
                placeholder={
                  hasArchive
                    ? "作者昵称、档案标识或主页链接"
                    : "粘贴作者主页链接（https://）"
                }
                value={authorText}
                onChange={(e) => setAuthorText(e.target.value)}
              />
              <button
                type="submit"
                className="primary"
                disabled={msg.includes("处理中")}
              >
                {hasArchive &&
                authorText.trim() &&
                !/^https?:\/\//i.test(authorText.trim()) ? (
                  <>
                    <Search size={16} />
                    搜索档案
                  </>
                ) : (
                  <>
                    <Download size={16} />
                    读取主页
                  </>
                )}
              </button>
            </form>
            {hasArchive && (
              <>
                <form
                  className="row"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!authorText.trim())
                      return say("请先选择作者或填写档案标识");
                    api("author/analyze", {
                      author_key: authorText.trim(),
                      custom_goal: goal,
                    });
                  }}
                >
                  <input
                    className="grow"
                    aria-label="分析目标"
                    value={goal}
                    placeholder="档案分析目标，例如近期高互动作品的选题"
                    onChange={(e) => Goal(e.target.value)}
                  />
                  <button type="submit">
                    <FileText size={16} />
                    生成报告
                  </button>
                </form>
              </>
            )}
            <DialogAction title="分析授权样本">
              {(close) => (
                <>
                  <p>按作者和来源分别统计。平台标识为 {authorPlatform}。</p>
                  <textarea
                    aria-label="作者授权样本"
                    value={samples}
                    onChange={(e) => Samples(e.target.value)}
                    placeholder={JSON.stringify([
                      {
                        platform: authorPlatform,
                        author: "作者",
                        work: "作品ID",
                        title: "作品标题",
                        source: "授权导出",
                        点赞: 120,
                      },
                    ])}
                  />
                  <button
                    onClick={() => {
                      close();
                      task(
                        () => sampleReport(authorPlatform, samples),
                        "作者样本报告",
                        names[platforms.indexOf(authorPlatform)] +
                          " · 授权样本",
                      );
                    }}
                  >
                    分析样本
                  </button>
                </>
              )}
            </DialogAction>
            <AnalysisHistory
              {...historyProps}
              authors
              reports={authorReports}
              filters={authorFilters}
              change={setAuthorFilters}
              analyze={(id, platform) => {
                setAuthorPlatform(platform);
                setAuthorText(id);
                api("author/analyze", { author_key: id, custom_goal: goal });
              }}
            />
          </section>
        )}
        {page === 11 && (
          <section className="analysisPanel">
            <div className="analysisHeading">
              <b>抖音赛道搜索</b>
              {btn("历史赛道", () => api("niches"))}
            </div>
            <div className="row">
              <input
                className="grow"
                placeholder="输入赛道关键词"
                value={nicheText}
                onChange={(e) => setNicheText(e.target.value)}
              />
              <button
                className="primary"
                onClick={() =>
                  rpc("parser", "search_douyin_authors", {
                    keyword: nicheText.trim(),
                    limit: 30,
                  })
                }
              >
                <Search size={16} />
                搜索作者
              </button>
            </div>
            <label>
              对比作者（最多 8 位）
              <textarea
                value={ids}
                placeholder="勾选搜索结果中的作者，或粘贴主页链接、sec_uid，每行一位"
                onChange={(e) => Ids(e.target.value)}
              />
            </label>
            <label>
              对比目标
              <input
                value={nicheGoal}
                onChange={(e) => setNicheGoal(e.target.value)}
              />
            </label>
            {btn(
              "生成赛道对比",
              () => {
                const urls = [
                  ...new Set(
                    ids
                      .split("\n")
                      .map((s) => s.trim())
                      .filter(Boolean),
                  ),
                ];
                if (!urls.length || urls.length > 8)
                  return say("请选择 1 至 8 位作者");
                return api("niche/batch-analyze", {
                  keyword: nicheText,
                  authors: urls.map((profile_url) => ({ profile_url })),
                  custom_goal: nicheGoal,
                  include_compare: true,
                });
              },
              true,
            )}
          </section>
        )}
        {page === 11 && (
          <button onClick={() => setHistoryOpen(true)}>
            <History size={16} />
            本地报告
          </button>
        )}
        {!tool && !editorOpen && output}
        </div>
      </main>
      {editorOpen && (
        <ToolDialog
          title={editorKey === "new" ? "发布编辑" : "续编作品"}
          close={closeEditor}
        >
          {!tool && msg && <p role="status">{msg}</p>}
          <section className="editorPane">
            <div className="row">
              {select(
                editBinding,
                selectOwner,
                ["", ...accounts.map((x) => x.binding)],
                [
                  "选择发布账号",
                  ...accounts.map(
                    (x) => labels.get(key(x)) + (x.off ? "（停用）" : ""),
                  ),
                ],
              )}
              {owner &&
                select(
                  action,
                  (v) => {
                    T(v);
                    F({});
                  },
                  ops,
                  ops.map(
                    (x) =>
                      ({
                        "upload-video": "视频",
                        "upload-note": "图文",
                        "upload-article": "文章",
                      })[x] || x,
                  ),
                )}
              <button aria-haspopup="dialog" onClick={() => openTool(6)}>
                <Library size={16} />
                选题素材
              </button>
              <button aria-haspopup="dialog" onClick={() => openTool(4)}>
                <ScanLine size={16} />
                视频解析
              </button>
            </div>
            {!owner ? (
              accounts.length ? (
                <p>请选择发布账号，再填写作品信息。</p>
              ) : (
                empty("添加账号后即可编辑作品", "账号管理", 1)
              )
            ) : owner.off ? (
              <p>账号已停用</p>
            ) : (
              <>
                <p>
                  * 为必填，图片每行一个路径，标签以逗号分隔。排期使用本机时间
                  YYYY-MM-DD HH:mm。
                </p>
                {["douyin", "tencent"].includes(owner.platform) && (
                  <div className="row inlineTools">
                    <strong>创作灵感</strong>
                    <input
                      placeholder="关键词"
                      aria-label="活动关键词"
                      value={keyword}
                      onChange={(e) => Keyword(e.target.value)}
                    />
                    <input
                      type="number"
                      min="1"
                      max="50"
                      aria-label="活动数量"
                      value={limitQuery}
                      onChange={(e) => LimitQuery(+e.target.value)}
                    />
                    {btn("查询活动", () =>
                      rpc("sau", "list_inspirations", {
                        platform: owner.platform,
                        account: owner.id,
                        binding: owner.binding,
                        keyword,
                        limit: limitQuery,
                      }),
                    )}
                  </div>
                )}
                <div className="grid">
                  {Object.entries(spec).map(
                    ([k, [required, flag, choices]]: any) => (
                      <label key={k}>
                        {({
                          "thumbnail-landscape": "横版封面",
                          "thumbnail-portrait": "竖版封面",
                          "product-link": "商品链接",
                          "product-title": "商品标题",
                          declaration: "内容声明",
                          collection: "合集",
                          inspiration: "活动",
                          "entry-url": "活动入口",
                          "short-title": "短标题",
                          original: "原创",
                          category: "分类",
                          "content-label": "内容标签",
                          "content-file": "文章文件",
                          "prepare-only": "仅准备",
                          visibility: "可见性",
                          playlist: "播放列表",
                          author: "作者",
                          cover: "封面",
                          digest: "摘要",
                          originality: "原创声明",
                          "no-broadcast": "不群发",
                          title: "标题",
                          file: "视频文件",
                          tags: "标签",
                          desc: "描述",
                          schedule: "定时",
                          draft: "平台草稿",
                          thumbnail: "封面",
                          images: "图片",
                          note: "正文",
                        }[k] || k) + (required ? " *" : "")}
                        <div className="filepick">
                          {flag ? (
                            <input
                              type="checkbox"
                              checked={!!fields[k]}
                              onChange={(e) =>
                                F({ ...fields, [k]: e.target.checked })
                              }
                            />
                          ) : choices ? (
                            select(
                              fields[k] || "",
                              (v) => F({ ...fields, [k]: v }),
                              ["", ...choices],
                            )
                          ) : ["images", "note", "desc"].includes(k) ? (
                            <textarea
                              value={fields[k] || ""}
                              onChange={(e) =>
                                F({ ...fields, [k]: e.target.value })
                              }
                            />
                          ) : (
                            <input
                              value={fields[k] || ""}
                              onChange={(e) =>
                                F({ ...fields, [k]: e.target.value })
                              }
                            />
                          )}
                          {/file|thumbnail|images|cover$/.test(k) &&
                            iconBtn(FolderOpen, "浏览", async () =>
                              F({ ...fields, [k]: await box("pick") }),
                            )}
                        </div>
                      </label>
                    ),
                  )}
                </div>
                <div className="row">
                  {iconBtn(Save, "保存草稿", () => {
                    const copy = works.find((x) => x.uid === edit)?.work
                      ? { ...draft, uid: crypto.randomUUID() }
                      : draft;
                    save({
                      works: [...works.filter((x) => x.uid !== copy.uid), copy],
                    });
                    E(copy.uid);
                    say("已保存");
                  })}
                  {btn("预演参数", () => task(() => box("preview", draft)))}
                </div>
                <h2>发布与排期</h2>
                <div className="row">
                  {accounts
                    .filter(
                      (x) =>
                        !x.off &&
                        x.platform === owner.platform &&
                        x.binding !== owner.binding,
                    )
                    .map((x) => (
                      <label key={x.binding} className="row">
                        <input
                          type="checkbox"
                          checked={targets.includes(x.binding)}
                          onChange={(e) =>
                            Targets(
                              e.target.checked
                                ? [...targets, x.binding]
                                : targets.filter((t) => t !== x.binding),
                            )
                          }
                        />
                        {key(x)} · {x.remote || "未绑定平台 ID"}
                      </label>
                    ))}
                  <p>
                    本次共 {jobs.length}{" "}
                    个账号。视频号自动核验并回读。其余注册平台提交后需人工核验，TikTok
                    仅可预演。
                  </p>
                  {btn("批量预演", () =>
                    task(() => Promise.all(jobs.map((j) => box("preview", j)))),
                  )}
                  {owner.platform !== "tiktok" &&
                    (owner.platform !== "tencent" || owner.remote) &&
                    btn(
                      "复核并执行",
                      () => task(() => box("batch", jobs)),
                      true,
                    )}
                </div>
              </>
            )}
            <div className="row inlineTools">
              <strong>本地文章渲染</strong>
              <input
                aria-label="文章主题"
                value={theme}
                onChange={(e) => Theme(e.target.value)}
              />
              {btn("查看主题", () => task(() => box("themes")))}
              {btn("选择文章并生成 HTML", () =>
                task(() => box("render", theme)),
              )}
            </div>
          </section>
          {!tool && output}
        </ToolDialog>
      )}
      {tool !== null && (
        <ToolDialog
          key={tool}
          title={tool === 10 ? "作品详情" : pages[tool]}
          close={closeTool}
        >
          {msg && <p role="status">{msg}</p>}
          {tool === 10 && selectedWork && (
            <WorkDetails
              work={selectedWork}
              account={labels.get(key(selectedWork))}
            />
          )}
          {tool === workAnalysisTool && selectedWork && (
            <WorkAnalysis
              work={selectedWork}
              works={works}
              label={labels.get(key(selectedWork))}
              analyze={(body) => box("api", ["work/analyze", body])}
            />
          )}
          {tool === 4 && videoPanel}
          {tool === 6 && (
            <section>
              {Object.keys(asset)
                .filter((k) => k !== "uid")
                .map((k, i) => (
                  <label key={k}>
                    {
                      [
                        "选题",
                        "成片或素材路径",
                        "来源链接",
                        "关联作品 ID 或版本（逗号分隔）",
                      ][i]
                    }
                    <input
                      value={asset[k]}
                      onChange={(e) => L({ ...asset, [k]: e.target.value })}
                    />
                  </label>
                ))}
              <div className="row">
                {iconBtn(FolderOpen, "选择文件", async () =>
                  L({ ...asset, path: await box("pick") }),
                )}
                {btn(
                  "保存素材",
                  () => {
                    if (!asset.title) return say("请输入选题");
                    save({
                      assets: [
                        ...assets.filter((x) => x.uid !== asset["uid"]),
                        { uid: crypto.randomUUID(), ...asset },
                      ],
                    });
                    L({ title: "", path: "", source: "", links: "" });
                  },
                  true,
                )}
              </div>
              {assets.map((x) => (
                <article key={x.uid}>
                  <div className="row">
                    <b className="grow">{x.title}</b>
                    {editorOpen &&
                      owner &&
                      ((spec.file && x.path && !fields.file) ||
                        (spec.title && !fields.title)) &&
                      btn(
                        "带入编辑器",
                        () => {
                          F({
                            ...fields,
                            ...(spec.file && x.path && !fields.file
                              ? { file: x.path }
                              : {}),
                            ...(spec.title && !fields.title
                              ? { title: x.title }
                              : {}),
                          });
                          closeTool();
                        },
                        true,
                      )}
                    {x.path &&
                      iconBtn(FolderOpen, "查看本地视频元数据", () =>
                        task(() => box("inspect", { file: x.path })),
                      )}
                    {x.source &&
                      btn("解析", () => {
                        setToolInput(x.source);
                        feedbackFor(4, { msg: "", result: "" });
                        openTool(4);
                      })}
                    {iconBtn(FilePenLine, "编辑与重定位", () => L(x))}
                  </div>
                  <p>
                    {x.path} {x.source} {x.links}
                  </p>
                </article>
              ))}
            </section>
          )}
          {tool === 9 && (
            <section>
              <h2>本地 MCP 服务</h2>
              <Services rpc={rpc} toggleWeb={() => task(() => box("webManager", {}))} />{" "}
              <p>
                通过 stdio 调用本机 Python。TikTok
                尚未注册统一账号入口，暂不开放提交。
              </p>
            </section>
          )}
          {output}
        </ToolDialog>
      )}
      {reportDialog}
      {resultDialog}
    </div>
  );
}
