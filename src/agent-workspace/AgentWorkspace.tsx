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

export const AgentWorkspace = memo(function AgentWorkspace() {
  const [catalog, setCatalog] = useState<Catalog>({
    sessions: [],
    agents: [],
    servers: [],
    legacyConversations: [],
  });
  const [id, select] = useState(selected);
  const [error, fail] = useState("");
  const [revision, refresh] = useState(0);
  const [catalogTick, refreshList] = useState(0);
  const [filter, setFilter] = useState("");
  const [ready, setReady] = useState(false);
  const [listError, setListError] = useState("");
  const session = catalog.sessions.find((s) => s.id === id);
  function choose(next: string) {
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
    return () => {
      closed = true;
      window.removeEventListener("focus", wake);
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
        if (!ready && !selected && data.sessions.length) choose(data.sessions[0].id);
        setReady(true);
      })
      .catch((e) => {
        if (!closed) setListError(String(e));
      });
    return () => {
      closed = true;
    };
  }, [revision, catalogTick]);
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
          <Plus size={16} /> 新建会话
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
              {root.split(/[\\/]/).pop() || root}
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
        {listError && <div role="alert">
          读取会话失败，{listError}
          <button onClick={() => {
            setListError("");
            refresh((n) => n + 1);
          }}>重试</button>
        </div>}
        {error && <div role="alert">{error}</div>}
        {session ? (
          <Conversation
            key={session.id}
            session={session}
            revision={revision}
            fail={fail}
            agent={catalog.agents.find((a) => a.id === session.agent)?.name ?? "账号不可用"}
            onSessionMetaChange={() => refresh((n) => n + 1)}
          />
        ) : ready && !id ? (
          <Create
            catalog={catalog}
            fail={fail}
            created={(next) => {
              choose(next);
              setFilter("");
              refresh((n) => n + 1);
            }}
          />
        ) : !listError && (
          <p>正在读取会话…</p>
        )}
      </div>
    </section>
  );
});

type Fail = (message: string) => void;
function Create({ catalog, created, fail }: { catalog: Catalog; created: (id: string) => void; fail: Fail }) {
  const [root, setRoot] = useState("");
  const [busy, setBusy] = useState(false);
  const [sourceConv, setSourceConv] = useState("");
  const legacyList = catalog.legacyConversations ?? [];
  return (
    <form
      className="aw-create"
      onSubmit={async (e) => {
        e.preventDefault();
        const values = Object.fromEntries(new FormData(e.currentTarget));
        setBusy(true);
        try {
          if (sourceConv) {
            created(
              await request<string>("import_legacy", {
                conversation_id: sourceConv,
                root,
                agent: values.agent,
                mcp: values.mcp ?? "",
              }),
            );
          } else {
            created(await request<string>("create", { ...values, root }));
          }
        } catch (err) {
          fail(String(err));
        } finally {
          setBusy(false);
        }
      }}
    >
      <FolderOpen size={32} />
      <h2>新建项目会话</h2>
      <p>选择工作目录，或从已有单聊/群聊无损迁移历史继续执行。每次读取文件前都可审批。</p>
      <label>
        项目目录
        <button
          type="button"
          onClick={async () => {
            try {
              const dir = await invoke<string | null>("pick_download_directory", {
                currentDirectory: root || null,
              });
              if (dir) setRoot(dir);
            } catch (e) {
              fail(String(e));
            }
          }}
        >
          {root || "选择文件夹…"}
        </button>
      </label>
      {legacyList.length > 0 && (
        <label>
          从旧对话迁移（可选）
          <select
            name="sourceConversation"
            value={sourceConv}
            onChange={(e) => setSourceConv(e.target.value)}
          >
            <option value="">空白新会话</option>
            {legacyList.map((c) => (
              <option key={c.conversationId} value={c.conversationId}>
                [{c.kind === "group" ? "群聊" : "单聊"}] {c.title} · {c.totalMessages} 条消息
              </option>
            ))}
          </select>
        </label>
      )}
      {!sourceConv && (
        <label>
          会话名称
          <input required maxLength={80} name="title" placeholder="例如，梳理启动流程" />
        </label>
      )}
      <label>
        OpenAI 兼容账号
        <select required name="agent">
          {catalog.agents.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} · {a.model}
            </option>
          ))}
        </select>
      </label>
      {!catalog.agents.length && <p>请先在左侧「内置大脑」添加 OpenAI 兼容 API 账号，再刷新工作台。</p>}
      <label>
        文本读取方式
        <select name="mcp">
          <option value="">本机只读 · UTF-8</option>
          {catalog.servers.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} · MCP read_text_file
            </option>
          ))}
        </select>
      </label>
      <small>仅选择可信且支持 read_text_file 的本机 MCP 服务。外部进程拥有自身的系统权限。</small>
      <button className="aw-primary" disabled={busy || !root || !catalog.agents.length}>
        {sourceConv ? "迁移并打开会话" : "创建会话"}
      </button>
    </form>
  );
}

function Conversation({
  session,
  agent,
  revision,
  fail,
  onSessionMetaChange,
}: {
  session: Session;
  agent: string;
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
  const forcePage = useRef(false);
  const mounted = useRef(false);
  const follow = useRef(true);
  const latest = runs.at(-1);
  const live = latest && active(latest.status);
  const detail = latest?.status === "waiting" ? latest : runs.find((r) => r.id === inspect);

  useEffect(() => {
    let closed = false;
    const last = cache.current.at(-1);
    const read =
      last && last.id === session.latest && !forcePage.current
        ? updateRun(last, last.events).then((row) => [row])
        : page(id, cache.current);
    read
      .then((rows) => {
        if (closed) return;
        forcePage.current = false;
        const first = rows[0]?.cursor ?? 0;
        const older = cache.current.filter((r) => r.cursor < first);
        if (!older.length && rows.length !== 1) setMore(rows.length === 12);
        setRuns((cache.current = [...older, ...rows]));
      })
      .catch((e) => {
        if (!closed) fail(String(e));
      });
    return () => {
      closed = true;
    };
  }, [id, session.latest, session.status, session.sequence, session.activeBranch, revision, refresh, fail]);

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
  }, [runs, id]);

  async function act(op: string, args: object) {
    setBusy(true);
    fail("");
    try {
      await request(op, args);
      if (op === "send") {
        if (!("retry" in args)) {
          drafts.delete(id);
          setText("");
        }
        forcePage.current = true;
        follow.current = true;
        show("");
      }
      if (op === "create_branch" || op === "switch_branch") {
        cache.current = [];
        forcePage.current = true;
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
    const name = window.prompt("新建分支名称（从当前已提交步骤分叉，不继承待审批与文件撤销）", `branch-${branches.length + 1}`);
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
              {agent} · {session.root}
            </small>
          </div>
          <div className="aw-toolbar">
            {branches.length > 0 && (
              <label className="aw-branch-select" title="当前分支">
                <GitBranch size={13} />
                <select
                  aria-label="切换分支"
                  value={session.activeBranch ?? branches.find((b) => b.active)?.id ?? ""}
                  disabled={busy}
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
              <button disabled={busy} onClick={() => act("cancel", { id: latest.id })}>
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
                <History size={13} /> 已迁移原对话历史 · {legacyHistory.length} 条（保留原身份与时间，无虚构执行记录）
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
              <details
                open={expanded.has(run.id)}
                onToggle={(e) => {
                  if (e.currentTarget.open) expanded.add(run.id);
                  else expanded.delete(run.id);
                }}
              >
                <summary>执行记录 · {run.events.length}</summary>
                {run.events
                  .filter((e) => e.kind !== "answer")
                  .map((e) => (
                    <div key={e.sequence}>
                      {e.sequence} · {e.kind === "tool" ? "已读取文本" : e.body}
                    </div>
                  ))}
              </details>
              {run.events
                .filter((e) => e.kind === "answer" || e.kind === "error")
                .map((e) => (
                  <p key={e.sequence}>{e.body}</p>
                ))}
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
              {!run.parentRunId && (
                <button disabled={busy} onClick={() => void spawnSubagent(run)}>
                  <Layers size={12} /> 派发子 Agent
                </button>
              )}
              {!live && !active(run.status) && run.status !== "unknown" && (
                <button
                  disabled={busy}
                  onClick={() => act("send", { session: id, input: "", retry: run.id })}
                >
                  重试
                </button>
              )}
            </article>
          ))}
        </div>
        <form
          className="aw-compose"
          onSubmit={(e) => {
            e.preventDefault();
            if (!live && !busy && text.trim()) void act("send", { session: id, input: text });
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
          <button className="aw-primary" disabled={busy || live || !text.trim()} aria-label="发送">
            <ArrowUp size={18} />
          </button>
        </form>
      </div>
      {showRightPanel && (
        <aside className="aw-tools">
          {detail && (detail.status === "waiting" || drawer === "tools" || !drawer) ? (
            <>
              <header>
                <strong>{detail.status === "waiting" ? "等待读取审批" : "工具记录"}</strong>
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
              {detail.events
                .filter((e) => e.kind === "approval" || e.kind === "tool")
                .map((e) => (
                  <div key={e.sequence}>
                    <h4>{e.kind === "tool" ? "读取结果" : "读取请求"}</h4>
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
                        allowed_tools: ["read_text_file"],
                        max_tool_calls: 4,
                      })
                    }
                  >
                    恢复只读权限
                  </button>
                ) : (
                  <button
                    disabled={busy}
                    onClick={() =>
                      void act("revoke_workspace_permissions", { session: id, server_id: null })
                    }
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
