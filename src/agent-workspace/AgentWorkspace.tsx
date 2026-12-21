import { takeChatDraft, type ChatDraft } from "./handoff";
import { TaskOptions, RunNotes, defaults } from "./TaskOptions";
import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  ArrowUp,
  Bookmark,
  FileCode2,
  FolderOpen,
  GitBranch,
  History,
  Layers,
  Plus,
  RefreshCw,
  Settings,
  ShieldAlert,
  Square,
} from "lucide-react";
import {
  active,
  labels,
  page,
  request,
  updateRun,
  type Artifact,
  type Branch,
  type Catalog,
  type Checkpoint,
  type LegacyEntry,
  type Run,
  type Session,
  type WorkspaceConfig,
} from "./feed";
import "./workspace.css";

const drafts = new Map<string, string>();
const expanded = new Set<string>();
const scroll = new Map<string, number>();
let selected = "";

type RightDrawerMode = "" | "tools" | "artifacts" | "checkpoints" | "policy";

export const AgentWorkspace = memo(function AgentWorkspace({ markdown, onSettings }: { onSettings?: () => void; markdown: (text: string) => string }) {
  const [catalog, setCatalog] = useState<Catalog>({
    sessions: [],
    agents: [],
    servers: [],
    legacyConversations: [],
  });
  const [draft, setDraft] = useState<ChatDraft>();
  const [id, select] = useState(selected);
  useLayoutEffect(() => {
    const incoming = takeChatDraft();
    if (incoming) {
      selected = "";
      select("");
      setDraft(incoming);
    }
  }, []);
  const [error, fail] = useState("");
  const [revision, refresh] = useState(0);
  const [catalogTick, refreshList] = useState(0);
  const [filter, setFilter] = useState("");
  const [ready, setReady] = useState(false);
  const [listError, setListError] = useState("");
  const session = catalog.sessions.find((s) => s.id === id);
  function choose(next: string) {
    setDraft(undefined);
    selected = next;
    select(next);
    fail("");
  }
  useEffect(() => {
    let closed = false;
    const wake = () => {
      if (!closed) refresh((n) => n + 1);
    };
    const unlisten = listen<string>("agent-run-changed", () => {
      if (!closed) refreshList((n) => n + 1);
    })
      .then((stop) => {
        wake();
        return stop;
      })
      .catch((e) => {
        fail(String(e));
        return undefined;
      });
    window.addEventListener("focus", wake);
    window.addEventListener("agent-settings-changed", wake);
    return () => {
      closed = true;
      window.removeEventListener("focus", wake);
      window.removeEventListener("agent-settings-changed", wake);
      void unlisten.then((stop) => stop?.());
    };
  }, []);
  useEffect(() => {
    let closed = false;
    request<Catalog>("list")
      .then((data) => {
        if (closed) return;
        setListError("");
        setCatalog(data);
        if (selected && !data.sessions.some((s) => s.id === selected)) choose("");
        if (!draft && !ready && !selected && data.sessions.length) choose(data.sessions[0].id);
        setReady(true);
      })
      .catch((e) => {
        if (!closed) setListError(String(e));
      });
    return () => {
      closed = true;
    };
  }, [revision, catalogTick, draft]);
  const groups = new Map<string, Session[]>();
  for (const s of catalog.sessions) {
    if (
      filter &&
      filter !== s.status &&
      !(filter === "running" && (s.status === "queued" || s.status === "dispatching"))
    )
      continue;
    if (!groups.has(s.root)) groups.set(s.root, []);
    groups.get(s.root)!.push(s);
  }
  return (
    <section className="aw">
      <aside className="aw-list">
        <header>
          <strong>Agent 工作台</strong>
          <button title="模型与调度" aria-label="模型与调度" onClick={onSettings}><Settings size={15} /></button>
          <button
            title="刷新"
            aria-label="刷新"
            onClick={() => {
              fail("");
              setListError("");
              refresh((n) => n + 1);
            }}
          >
            <RefreshCw size={15} />
          </button>
        </header>
        <button className="aw-new" disabled={!ready} onClick={() => choose("")}>
          <Plus size={16} /> 新建任务
        </button>
        <select aria-label="按状态筛选" value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="">全部会话</option>
          {(["running", "waiting", "failed", "unknown"] as const).map((s) => (
            <option key={s} value={s}>
              {labels[s]}
            </option>
          ))}
        </select>
        {[...groups].map(([root, items]) => (
          <div key={root}>
            <h4 title={root}>
              <FolderOpen size={15} />
              {root.split(/[\\/]/).pop() || root || "无项目目录"}
            </h4>
            {items.map((s) => (
              <button key={s.id} aria-current={id === s.id} onClick={() => choose(s.id)}>
                <span>{s.title}</span>
                <small data-status={s.status}>{s.status && labels[s.status]}</small>
              </button>
            ))}
          </div>
        ))}
        {filter && !groups.size && <p>没有匹配的会话</p>}
      </aside>
      <div className="aw-body">
        {listError && (
          <div role="alert">
            读取会话失败，{listError}
            <button
              onClick={() => {
                setListError("");
                refresh((n) => n + 1);
              }}
            >
              重试
            </button>
          </div>
        )}
        {error && <div role="alert">{error}</div>}
        {session ? (
          <Conversation
            key={session.id}
            catalog={catalog}
            markdown={markdown}
            session={session}
            revision={revision}
            tick={catalogTick}
            fail={fail}
            agent={catalog.agents.find((a) => a.id === session.agent)?.name ?? "账号不可用"}
            onSessionMetaChange={() => refresh((n) => n + 1)}
          />
        ) : ready && !id ? (
          <Create
            key={draft ? "chat" : "new"}
            draft={draft}
            catalog={catalog}
            fail={fail}
            created={(next) => {
              choose(next);
              setFilter("");
              refresh((n) => n + 1);
            }}
          />
        ) : (
          !listError && <p>正在读取会话…</p>
        )}
      </div>
    </section>
  );
});

type Fail = (message: string) => void;
function Create({ draft, catalog, created, fail }: { draft?: ChatDraft; catalog: Catalog; created: (id: string) => void; fail: Fail }) {
  const [root, setRoot] = useState("");
  const [input, setInput] = useState(draft?.input ?? "");
  const [projectPrompt, setProjectPrompt] = useState("");
  const [choices, setChoices] = useState(defaults);
  const [edit, setEdit] = useState(false);
  const [mcp, setMcp] = useState("");
  const [agent, setAgent] = useState(
    () => draft?.agent ?? catalog.agents.find((a) => a.id === localStorage.getItem("aw.agent"))?.id
      ?? catalog.agents.find((a) => a.id === "brain")?.id ?? catalog.agents[0]?.id ?? "",
  );
  const [busy, setBusy] = useState(false);
  const [sourceConv, setSourceConv] = useState("");
  const selectedSource = catalog.agents.find((a) => a.id === agent);
  const legacyList = catalog.legacyConversations ?? [];

  return (
    <form
      className="aw-create"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy || !selectedSource || (sourceConv ? !root : !input.trim())) return;
        if (!root && projectPrompt && input === projectPrompt) {
          fail("请先选择要分析的项目目录。");
          return;
        }
        fail("");
        setBusy(true);
        try {
          const options = { root, agent, mcp };
          const task = input.trim();
          localStorage.setItem("aw.agent", agent);
          const next = sourceConv
            ? await request<string>("import_legacy", { ...options, conversation_id: sourceConv })
            : await request<string>("create", {
                ...options,
                title: Array.from(task.replace(/\s+/g, " ")).slice(0, 42).join(""),
              });
          if (task) {
            try {
              await request("send", {
                session: next,
                input: task,
                options: choices,
                edit: Boolean(root && !mcp && edit),
              });
            } catch (error) {
              drafts.set(next, input);
              created(next);
              fail(String(error));
              return;
            }
          }
          created(next);
        } catch (err) {
          fail(String(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>今天想完成什么？</h2>
      {draft && <p>仅带入单聊文字草稿，未包含附件和聊天记录。{!selectedSource && "原账号不可用，请选择执行账号。"}</p>}
      <textarea
        className="aw-task"
        aria-label="任务描述"
        autoFocus
        rows={4}
        placeholder="描述任务，或选择项目目录来分析代码和文档…"
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }
        }}
      />
      <div className="aw-examples">
        {Object.entries({
          分析项目: "浏览项目目录，阅读关键文件，梳理模块职责与启动流程，附文件路径。",
          审查代码: "搜索项目中的潜在问题，按优先级列出证据、影响和修复建议。",
          生成报告: "分析项目结构和关键代码，生成一份带文件引用的 Markdown 优化报告。",
        }).map(([label, prompt]) => (
          <button
            key={label}
            type="button"
            disabled={busy}
            onClick={() => {
              setInput(prompt);
              setProjectPrompt(prompt);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <label>
        执行账号
        <select
          required
          name="agent"
          value={selectedSource?.id ?? ""}
          onChange={(e) => {
            setAgent(e.target.value);
            setChoices({ ...choices, reviewers: [] });
          }}
        >
          {!selectedSource && (
            <option value="" disabled>
              请选择可用账号
            </option>
          )}
          {catalog.agents.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} · {a.model}
            </option>
          ))}
        </select>
      </label>
      {!catalog.agents.length ? (
        <p>请先登录 Muse、Hark、Cue、小豆、Dot 或 Gemini，再刷新工作台。也可以点击左上方齿轮配置 API。</p>
      ) : (
        selectedSource && (
          <small>
            {agent === "brain"
              ? "按「模型与调度」中的策略选择账号。首轮失败时可能将会话内容交给备用账号。"
              : agent.startsWith("cli:")
                ? "本地 CLI 使用自身的系统权限，请仅选择可信命令。"
                : agent.includes(":")
                  ? "使用此账号的登录状态，无需 API Key。"
                  : "使用此 API 账号的现有配置。"}
          </small>
        )
      )}
      <label>
        项目目录（可选）
        <button
          type="button"
          onClick={async () => {
            try {
              const dir = await invoke<string | null>("pick_download_directory", {
                currentDirectory: root || null,
              });
              if (dir) {
                setRoot(dir);
                fail("");
              }
            } catch (e) {
              fail(String(e));
            }
          }}
        >
          <FolderOpen size={15} />
          {root || "选择文件夹…"}
        </button>
      </label>
      {root ? (
        <div className="aw-examples">
          <button
            type="button"
            onClick={() => {
              setRoot("");
              setEdit(false);
              setChoices({ ...choices, terminal: false });
            }}
          >
            移除目录
          </button>
          {!mcp && (
            <label>
              <input type="checkbox" checked={edit} onChange={(e) => setEdit(e.target.checked)} />
              本次允许提议修改 · 逐项审批
            </label>
          )}
        </div>
      ) : (
        <small>未选择目录时，工作台不提供本机文件工具和终端。</small>
      )}
      <details className="aw-options">
        <summary>
          历史迁移与 MCP 设置{sourceConv ? " · 已选旧对话" : ""}
          {mcp ? " · MCP" : ""}
        </summary>
        {legacyList.length > 0 && (
          <label>
            从旧对话迁移（可选）
            <select name="sourceConversation" value={sourceConv} onChange={(e) => setSourceConv(e.target.value)}>
              <option value="">空白新会话</option>
              {legacyList.map((c) => (
                <option key={c.conversationId} value={c.conversationId}>
                  [{c.kind === "group" ? "群聊" : "单聊"}] {c.title} · {c.totalMessages} 条消息
                </option>
              ))}
            </select>
          </label>
        )}
        {sourceConv && <small>迁移需选择目录。初始上下文包含最近 8 条旧消息。</small>}
        <label>
          项目工具来源
          <select
            value={mcp}
            onChange={(e) => {
              setMcp(e.target.value);
              setChoices({ ...choices, remote: [] });
              setEdit(false);
            }}
          >
            <option value="">本机 · 浏览、搜索与读取</option>
            {catalog.servers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} · MCP
              </option>
            ))}
          </select>
        </label>
        <small>在下方勾选本次允许的 MCP 工具。未勾选且已选目录时，沿用该服务的 read_text_file。</small>
      </details>
      <TaskOptions
        busy={busy}
        root={root}
        catalog={catalog}
        mcp={mcp}
        agent={agent}
        value={choices}
        onChange={setChoices}
      />
      <button className="aw-primary" disabled={busy || !selectedSource || (sourceConv ? !root : !input.trim())}>
        {busy ? "正在启动…" : sourceConv && !input.trim() ? "迁移并打开会话" : "开始任务"} <ArrowUp size={16} />
      </button>
    </form>
  );
}

function Conversation({
  catalog,
  tick,
  markdown,
  session,
  agent,
  revision,
  fail,
  onSessionMetaChange,
}: {
  markdown: (text: string) => string;
  catalog: Catalog;
  session: Session;
  agent: string;
  tick: number;
  revision: number;
  fail: Fail;
  onSessionMetaChange: () => void;
}) {
  const { id } = session;
  const [text, setText] = useState(drafts.get(id) ?? "");
  const [runs, setRuns] = useState<Run[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [artifacts, setArtifacts] = useState<Artifact[]>([]);
  const [checkpoints, setCheckpoints] = useState<Checkpoint[]>([]);
  const [legacyHistory, setLegacyHistory] = useState<LegacyEntry[]>([]);
  const [policyConfig, setPolicyConfig] = useState<WorkspaceConfig | null>(null);
  const [drawer, setDrawer] = useState<RightDrawerMode>("");
  const [checkpointDraft, setCheckpointDraft] = useState("");
  const [skillIdDraft, setSkillIdDraft] = useState("");
  const [skillVersionDraft, setSkillVersionDraft] = useState("1.0.0");
  const [skillBodyDraft, setSkillBodyDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(false);
  const [refresh, reload] = useState(0);
  const [inspect, show] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const cache = useRef<Run[]>([]);

  const mounted = useRef(false);
  const follow = useRef(true);
  const latest = runs.at(-1);
  const live = runs.find((r) => !r.parentRunId && active(r.status));
  const waiting = runs.filter((r) => r.status === "waiting");
  const detail = waiting[0] ?? runs.find((r) => r.id === inspect);
  const [choices, setChoices] = useState(defaults);
  const [edit, setEdit] = useState(false);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  useEffect(() => {
    const stop = listen<{ id: string; text: string }>("agent-preview", ({ payload }) => {
      if (cache.current.some((r) => r.id === payload.id && active(r.status)))
        setPreviews((prev) => ({ ...prev, [payload.id]: payload.text }));
    });
    return () => {
      void stop.then((fn) => fn());
    };
  }, [id]);
  useEffect(() => {
    let closed = false;
    const read = page(id, cache.current);
    read
      .then(async (rows) => {
        if (closed) return;
        const first = rows[0]?.cursor ?? 0;
        const older = await Promise.all(
          cache.current
            .filter((r) => r.cursor < first)
            .map((r) => (active(r.status) ? updateRun(r, r.events) : r)),
        );
        if (closed) return;
        if (!older.length) setMore(rows.length >= 12);
        setRuns((cache.current = [...older, ...rows]));
      })
      .catch((e) => {
        if (!closed) fail(String(e));
      });
    return () => {
      closed = true;
    };
  }, [tick, id, session.latest, session.status, session.sequence, session.activeBranch, revision, refresh, fail]);

  useEffect(() => {
    let closed = false;
    void request<Branch[]>("branches", { session: id })
      .then((rows) => {
        if (!closed && Array.isArray(rows)) setBranches(rows);
      })
      .catch(() => {});
    if (session.legacyCount) {
      void request<LegacyEntry[]>("legacy_history", { session: id, limit: 200 })
        .then((rows) => {
          if (!closed && Array.isArray(rows)) setLegacyHistory(rows);
        })
        .catch(() => {});
    } else {
      setLegacyHistory([]);
    }
    return () => {
      closed = true;
    };
  }, [id, session.activeBranch, session.branchCount, session.legacyCount, revision, refresh]);

  useEffect(() => {
    let closed = false;
    if (drawer === "artifacts") {
      void request<Artifact[]>("artifacts", { session: id })
        .then((rows) => {
          if (!closed && Array.isArray(rows)) setArtifacts(rows);
        })
        .catch((e) => {
          if (!closed) fail(String(e));
        });
    } else if (drawer === "checkpoints") {
      void request<Checkpoint[]>("checkpoints", { session: id })
        .then((rows) => {
          if (!closed && Array.isArray(rows)) setCheckpoints(rows);
        })
        .catch((e) => {
          if (!closed) fail(String(e));
        });
    } else if (drawer === "policy") {
      void request<WorkspaceConfig>("workspace_config", { session: id })
        .then((cfg) => {
          if (!closed && cfg) setPolicyConfig(cfg);
        })
        .catch((e) => {
          if (!closed) fail(String(e));
        });
    }
    return () => {
      closed = true;
    };
  }, [drawer, id, session.activeBranch, revision, refresh, fail]);

  useLayoutEffect(() => {
    const el = list.current;
    if (!el || !runs.length) return;
    if (!mounted.current) {
      el.scrollTop = scroll.get(id) ?? el.scrollHeight;
      mounted.current = true;
    } else if (follow.current) el.scrollTop = el.scrollHeight;
  }, [runs, id, previews]);

  async function act(op: string, args: object) {
    setBusy(true);
    fail("");
    try {
      await request(op, args);
      if (op === "send") {
        if (!("retry" in args)) setChoices(defaults);
        setEdit(false);
        if (!("retry" in args)) {
          drafts.delete(id);
          setText("");
        }

        follow.current = true;
        show("");
      }
      if (op === "create_branch" || op === "switch_branch") {
        cache.current = [];

        show("");
        onSessionMetaChange();
      }
    } catch (e) {
      fail(String(e));
    } finally {
      setBusy(false);
      reload((n) => n + 1);
    }
  }

  async function earlier() {
    setBusy(true);
    try {
      const rows = await page(id, [], runs[0].cursor);
      const el = list.current;
      if (!el) return;
      const height = el.scrollHeight;
      follow.current = false;
      setMore(rows.length === 12);
      setRuns((cache.current = [...rows, ...cache.current]));
      requestAnimationFrame(() => {
        el.scrollTop += el.scrollHeight - height;
      });
    } catch (e) {
      fail(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function forkFrom(runId: string) {
    const name = window.prompt(
      "新建分支名称（从当前已提交步骤分叉，不继承待审批与文件撤销）",
      `branch-${branches.length + 1}`,
    );
    if (!name || !name.trim()) return;
    await act("create_branch", { session: id, from_run: runId, name: name.trim() });
  }

  async function saveRunArtifact(run: Run) {
    const answer = run.events.find((e) => e.kind === "answer")?.body ?? "";
    if (!answer) return;
    await act("save_artifact", {
      session: id,
      run_id: run.id,
      kind: "markdown",
      name: `${session.title}-${run.id.slice(0, 6)}.md`,
      mime: "text/markdown",
      body: answer,
    });
    setDrawer("artifacts");
  }

  async function spawnSubagent(parentRun: Run) {
    const prompt = window.prompt("子 Agent 任务（自动受限于父任务权限与工具预算）");
    if (!prompt || !prompt.trim()) return;
    await act("spawn_subagent", {
      session: id,
      parent_run_id: parentRun.id,
      input: prompt.trim(),
      allowed_tools: parentRun.allowedTools ?? ["read_text_file"],
      max_tool_calls: Math.min(2, parentRun.maxToolCalls ?? 2),
    });
  }

  const showRightPanel = Boolean(
    detail || drawer === "artifacts" || drawer === "checkpoints" || drawer === "policy",
  );

  return (
    <div className="aw-layout">
      <div className="aw-main">
        <header>
          <div>
            <strong>{session.title}</strong>
            <small>
              {agent} · {session.root || "无项目目录"}
            </small>
          </div>
          <div className="aw-toolbar">
            {branches.length > 0 && (
              <label className="aw-branch-select" title="当前分支">
                <GitBranch size={13} />
                <select
                  aria-label="切换分支"
                  value={session.activeBranch ?? branches.find((b) => b.active)?.id ?? ""}
                  disabled={busy || runs.some((r) => active(r.status))}
                  onChange={(e) => void act("switch_branch", { session: id, branch_id: e.target.value })}
                >
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button
              type="button"
              aria-pressed={drawer === "artifacts"}
              onClick={() => setDrawer((d) => (d === "artifacts" ? "" : "artifacts"))}
            >
              <FileCode2 size={13} /> 产物
            </button>
            <button
              type="button"
              aria-pressed={drawer === "checkpoints"}
              onClick={() => setDrawer((d) => (d === "checkpoints" ? "" : "checkpoints"))}
            >
              <Bookmark size={13} /> 检查点
            </button>
            <button
              type="button"
              aria-pressed={drawer === "policy"}
              onClick={() => setDrawer((d) => (d === "policy" ? "" : "policy"))}
            >
              <ShieldAlert size={13} /> 扩展与权限
            </button>
            {live && (
              <button disabled={busy} onClick={() => act("cancel", { id: live.id })}>
                <Square size={12} /> 停止本次执行
              </button>
            )}
          </div>
        </header>
        <div
          ref={list}
          className="aw-log"
          onScroll={(e) => {
            const el = e.currentTarget;
            follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 40;
            scroll.set(id, el.scrollTop);
          }}
        >
          {legacyHistory.length > 0 && (
            <details className="aw-legacy">
              <summary>
                <History size={13} /> 已迁移原对话历史 · {legacyHistory.length}{" "}
                条（保留原身份与时间，无虚构执行记录）
              </summary>
              {legacyHistory.map((item) => (
                <div key={item.position} className="aw-legacy-row">
                  <strong>{item.sender}</strong>
                  <small>{item.createdAtMs ? new Date(item.createdAtMs).toLocaleString() : ""}</small>
                  <p>{item.content}</p>
                </div>
              ))}
            </details>
          )}
          {more && (
            <button disabled={busy} onClick={earlier}>
              加载更早记录
            </button>
          )}
          {!latest && !legacyHistory.length && (
            <p>输入第一项任务，或指定项目中的文本文件，例如「概括 README.md」。</p>
          )}
          {runs.map((run) => (
            <article key={run.id}>
              <div className="aw-input">{run.input}</div>
              <header>
                <strong>
                  {run.model}
                  {run.parentRunId ? " · 子任务" : ""}
                </strong>
                <small data-status={run.status}>
                  {labels[run.status]}
                  {run.skillVersions ? ` · ${run.skillVersions}` : ""}
                </small>
              </header>
              <RunNotes run={run} />
              {active(run.status) && (
                <div className="aw-progress" role="status">
                  {run.status === "waiting"
                    ? "请确认工具请求"
                    : run.status === "dispatching"
                      ? "正在执行已批准的操作"
                      : run.status === "queued"
                        ? "等待执行"
                        : run.events.at(-1)?.kind === "stage"
                          ? run.events.at(-1)?.body
                          : "正在生成回复"}
                  {run.events.some((e) => e.kind === "tool") &&
                    " · 已完成 " + run.events.filter((e) => e.kind === "tool").length + " 次操作"}
                  {run.parentRunId && (
                    <button disabled={busy} onClick={() => act("cancel", { id: run.id })}>
                      停止子任务
                    </button>
                  )}
                </div>
              )}
              {run.status === "dispatching" && previews[run.id] && (
                <pre className="aw-terminal">{previews[run.id]}</pre>
              )}
              {run.status === "running" && previews[run.id] && <p>{previews[run.id]}</p>}
              <details
                open={expanded.has(run.id)}
                onToggle={(e) => {
                  if (e.currentTarget.open) expanded.add(run.id);
                  else expanded.delete(run.id);
                }}
              >
                <summary>执行记录 · {run.events.length}</summary>
                {run.events
                  .filter((e) => !["answer", "review", "plan"].includes(e.kind))
                  .map((e) => (
                    <div key={e.sequence}>
                      {e.sequence} · {e.kind === "tool" ? "工具执行完成" : e.body}
                    </div>
                  ))}
              </details>
              {run.events
                .filter((e) => e.kind === "answer" || e.kind === "error")
                .map((e) =>
                  e.kind === "answer" ? (
                    <div
                      key={e.sequence}
                      className="aw-result"
                      dangerouslySetInnerHTML={{ __html: markdown(e.body) }}
                    />
                  ) : (
                    <p role="alert" key={e.sequence}>
                      {e.body}
                    </p>
                  ),
                )}
              {run.events.some((e) => e.kind === "tool" || e.kind === "approval") && (
                <button
                  onClick={() => {
                    show(run.id);
                    setDrawer("tools");
                  }}
                >
                  查看工具记录
                </button>
              )}
              {!active(run.status) && (
                <button disabled={busy} onClick={() => void forkFrom(run.id)}>
                  <GitBranch size={12} /> 从此处分支
                </button>
              )}
              {run.events.some((e) => e.kind === "answer") && (
                <button disabled={busy} onClick={() => void saveRunArtifact(run)}>
                  <FileCode2 size={12} /> 存为产物
                </button>
              )}
              {run.events
                .filter((e) => e.kind === "answer")
                .map((e) => (
                  <button key={e.sequence} disabled={busy} onClick={() => act("export", { body: e.body })}>
                    导出 Markdown
                  </button>
                ))}
              {!run.parentRunId && (
                <button disabled={busy} onClick={() => void spawnSubagent(run)}>
                  <Layers size={12} /> 派发子 Agent
                </button>
              )}
              {!run.parentRunId && !live && !active(run.status) && run.status !== "unknown" && (
                <button disabled={busy} onClick={() => act("send", { session: id, input: "", retry: run.id })}>
                  基础模式重试
                </button>
              )}
            </article>
          ))}
        </div>
        <details className="aw-next-options">
          <summary>
            本次工具与协作{choices.plan ? " · 计划" : ""}
            {choices.browser ? " · 网页" : ""}
            {choices.terminal ? " · 终端" : ""}
            {choices.reviewers.length ? " · " + choices.reviewers.length + " 个协作账号" : ""}
            {choices.remote.length ? " · " + choices.remote.length + " 个 MCP 工具" : ""}
          </summary>
          <TaskOptions
            busy={busy}
            catalog={catalog}
            root={session.root}
            mcp={session.mcp}
            agent={session.agent}
            value={choices}
            onChange={setChoices}
          />
        </details>
        <form
          className="aw-compose"
          onSubmit={(e) => {
            e.preventDefault();
            if (!live && !busy && text.trim())
              void act("send", { session: id, input: text, options: choices, edit });
          }}
        >
          <textarea
            value={text}
            disabled={busy}
            placeholder="输入任务，⌘ / Ctrl + Enter 发送"
            aria-label="任务内容"
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
            onChange={(e) => {
              setText(e.target.value);
              drafts.set(id, e.target.value);
            }}
          />
          {session.root && !session.mcp && (
            <button
              type="button"
              aria-pressed={edit}
              title="仅本次任务可提议修改，每项修改需单独审批"
              onClick={() => setEdit(!edit)}
            >
              {edit ? "逐项审批修改" : "文件只读"}
            </button>
          )}
          <button className="aw-primary" disabled={busy || !!live || !text.trim()} aria-label="发送">
            <ArrowUp size={18} />
          </button>
        </form>
      </div>
      {showRightPanel && (
        <aside className="aw-tools">
          {detail && (detail.status === "waiting" || drawer === "tools" || !drawer) ? (
            <>
              <header>
                <strong>{detail.status === "waiting" ? "待审批 · " + waiting.length + " 项" : "工具记录"}</strong>
                {detail.status !== "waiting" && (
                  <button
                    onClick={() => {
                      show("");
                      setDrawer("");
                    }}
                  >
                    关闭
                  </button>
                )}
              </header>
              {detail.status === "waiting" && (
                <p>
                  {detail.parentRunId ? "子任务" : "任务"} · {detail.input.slice(0, 100)}
                </p>
              )}
              {[...detail.events]
                .reverse()
                .filter((e) => e.kind === "approval" || e.kind === "tool")
                .map((e) => (
                  <div key={e.sequence}>
                    <h4>{e.kind === "tool" ? "执行结果" : "操作请求"}</h4>
                    <pre>{e.body || "（空文件）"}</pre>
                    {detail.status === "waiting" &&
                      e === detail.events.at(-1) &&
                      [true, false].map((allow) => (
                        <button
                          key={String(allow)}
                          className={allow ? "aw-primary" : ""}
                          disabled={busy}
                          onClick={() => act("decide", { id: detail.id, call: e.call, allow })}
                        >
                          {allow ? "允许一次" : "拒绝"}
                        </button>
                      ))}
                  </div>
                ))}
            </>
          ) : drawer === "artifacts" ? (
            <>
              <header>
                <strong>产物预览 ({artifacts.length})</strong>
                <button onClick={() => setDrawer("")}>关闭</button>
              </header>
              {!artifacts.length && <p>当前分支暂无产物，可在回复下方点击「存为产物」。</p>}
              {artifacts.map((item) => (
                <div key={item.id} className="aw-card">
                  <h4>
                    {item.name} · {item.sizeBytes} B
                  </h4>
                  <pre>{item.body}</pre>
                  <button onClick={() => act("export", { body: item.body })}>导出 Markdown</button>
                </div>
              ))}
            </>
          ) : drawer === "checkpoints" ? (
            <>
              <header>
                <strong>上下文检查点 ({checkpoints.length})</strong>
                <button onClick={() => setDrawer("")}>关闭</button>
              </header>
              <form
                className="aw-checkpoint-form"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!checkpointDraft.trim()) return;
                  await act("create_checkpoint", { session: id, summary: checkpointDraft.trim() });
                  setCheckpointDraft("");
                }}
              >
                <textarea
                  value={checkpointDraft}
                  onChange={(e) => setCheckpointDraft(e.target.value)}
                  placeholder="记录当前阶段结论，后续追问将以此检查点作为上下文起点…"
                  rows={3}
                />
                <button className="aw-primary" disabled={busy || !checkpointDraft.trim()}>
                  保存检查点
                </button>
              </form>
              {checkpoints.map((cp) => (
                <div key={cp.id} className="aw-card">
                  <h4>已覆盖 {cp.turnCount} 轮</h4>
                  <pre>{cp.summary}</pre>
                </div>
              ))}
            </>
          ) : drawer === "policy" ? (
            <>
              <header>
                <strong>工作区扩展与权限</strong>
                <button onClick={() => setDrawer("")}>关闭</button>
              </header>
              {policyConfig?.conflicts?.map((c) => (
                <div key={`${c.kind}:${c.target}`} role="alert">
                  {c.message}
                </div>
              ))}
              <div className="aw-card">
                <h4>权限控制（撤销立即中止本工作区活跃任务）</h4>
                {policyConfig?.revoked ? (
                  <button
                    className="aw-primary"
                    disabled={busy}
                    onClick={() =>
                      void act("restore_workspace_policy", {
                        session: id,
                        allowed_tools: ["read_text_file", "list_directory", "search_files"],
                        max_tool_calls: 12,
                      })
                    }
                  >
                    恢复只读权限
                  </button>
                ) : (
                  <button
                    disabled={busy}
                    onClick={() => void act("revoke_workspace_permissions", { session: id, server_id: null })}
                  >
                    撤销本工作区权限
                  </button>
                )}
              </div>
              <div className="aw-card">
                <h4>工作区 Skill 版本锁定 ({policyConfig?.skills.length ?? 0})</h4>
                <form
                  className="aw-checkpoint-form"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!skillIdDraft.trim() || !skillVersionDraft.trim()) return;
                    await act("upsert_workspace_skill", {
                      session: id,
                      skill_id: skillIdDraft.trim(),
                      version: skillVersionDraft.trim(),
                      title: skillIdDraft.trim(),
                      instructions: skillBodyDraft.trim() || "只读工作区规范",
                      enabled: true,
                    });
                    setSkillIdDraft("");
                    setSkillBodyDraft("");
                  }}
                >
                  <input
                    value={skillIdDraft}
                    onChange={(e) => setSkillIdDraft(e.target.value)}
                    placeholder="Skill ID（如 lint）"
                  />
                  <input
                    value={skillVersionDraft}
                    onChange={(e) => setSkillVersionDraft(e.target.value)}
                    placeholder="版本号（如 1.0.0）"
                  />
                  <textarea
                    value={skillBodyDraft}
                    onChange={(e) => setSkillBodyDraft(e.target.value)}
                    placeholder="指令内容（只读指导，不能授予权限）"
                    rows={2}
                  />
                  <button className="aw-primary" disabled={busy || !skillIdDraft.trim()}>
                    锁定并启用 Skill
                  </button>
                </form>
                {policyConfig?.skills.map((sk) => (
                  <div key={`${sk.skillId}@${sk.version}`} className="aw-card">
                    <h4>
                      {sk.skillId}@{sk.version} · {sk.enabled ? "已启用" : "已停用"}
                    </h4>
                    <button
                      disabled={busy}
                      onClick={() =>
                        void act("upsert_workspace_skill", {
                          session: id,
                          skill_id: sk.skillId,
                          version: sk.version,
                          title: sk.title,
                          instructions: sk.instructions,
                          enabled: !sk.enabled,
                        })
                      }
                    >
                      {sk.enabled ? "停用" : "启用"}
                    </button>
                  </div>
                ))}
              </div>
              <div className="aw-card">
                <h4>声明式插件 ({policyConfig?.plugins.length ?? 0})</h4>
                {!policyConfig?.plugins.length && <p>暂未安装插件（卸载插件后历史仍可用内置视图读取）。</p>}
                {policyConfig?.plugins.map((pl) => (
                  <div key={pl.id} className="aw-card">
                    <h4>
                      {pl.name} · {pl.id}@{pl.version}
                    </h4>
                    <button
                      disabled={busy}
                      onClick={() => void act("uninstall_plugin", { session: id, plugin_id: pl.id })}
                    >
                      卸载
                    </button>
                  </div>
                ))}
              </div>
            </>
          ) : null}
        </aside>
      )}
    </div>
  );
}
