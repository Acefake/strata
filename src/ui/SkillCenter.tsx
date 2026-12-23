import { useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  Search,
  Plus,
  X,
  Pin,
  FileText,
  FolderOpen,
  Code2,
  Eye,
  Trash2,
  Download,
  GitFork,
  Upload,
  Layers,
  Power,
  Pencil,
  History,
  ChevronDown,
  Save,
} from "lucide-react";
import {
  catalog,
  documentFor,
  githubPath,
  library,
  parseSkill,
  persist,
  safeFile,
  type Skill,
  type SkillFiles,
  type Library,
  type Tools,
} from "../modules/chat/skills";
import type { PromptTemplate } from "../types";
import "./skills.css";

export type SkillsProps = {
  templates: PromptTemplate[];
  tools: Tools;
  back: () => void;
  updateTemplate: (id: string, value?: PromptTemplate) => Promise<void>;
  markdown: (s: string) => string;
};
const root = "SKILL.md";
const initial = () =>
  ({
    id: crypto.randomUUID() as string,
    shortcut: "",
    title: "",
    description: "",
    content: "",
    files: { [root]: "---\nname: \ndescription: \n---\n\n# " },
    source: "自定义",
  }) as Skill;
const toggle = (list: string[], id: string) =>
  list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
function checkFiles(files: SkillFiles) {
  if (!Object.hasOwn(files, root)) throw Error("目录下需要有 SKILL.md");
  if (
    Object.keys(files).length > 60 ||
    new Blob([JSON.stringify(files)]).size > 512 * 1024
  )
    throw Error("每个技能最多 60 个文件、512 KB");
  for (const [name, body] of Object.entries(files)) {
    if (!safeFile(name) || typeof body !== "string" || body.includes("\0"))
      throw Error("仅支持安全的相对路径和文本文件");
  }
}
function download(s: Skill) {
  const multi = Object.keys(s.files).length > 1;
  const text = multi
    ? JSON.stringify({ files: s.files }, null, 2)
    : s.files[root] || documentFor(s, s.description);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([text], { type: multi ? "application/json" : "text/markdown" }),
  );
  a.download = multi ? s.shortcut + ".skill.json" : "SKILL.md";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
export function SkillCenter(props: SkillsProps) {
  const [data, setData] = useState(library);
  const [query, search] = useState("");
  const [filter, setFilter] = useState("全部");
  const [editor, edit] = useState<Skill | null>(null);
  const [menu, showMenu] = useState(false);
  const [github, setGithub] = useState<string | null>(null);
  const [error, notice] = useState("");
  const [busy, wait] = useState(false);
  const [remove, askRemove] = useState<Skill | null>(null);
  const file = useRef<HTMLInputElement>(null),
    folder = useRef<HTMLInputElement>(null);
  const items = catalog(props.templates, data);
  const rank = (id: string) =>
    data.recent.includes(id) ? data.recent.indexOf(id) : 100;
  const visible = items
    .filter(
      (s) =>
        (filter === "全部" ||
          (filter === "已启用" && !data.disabled.includes(s.id)) ||
          (filter === "已固定" && data.pins.includes(s.id)) ||
          (filter === "我的技能" && s.source !== "内置") ||
          filter === s.source) &&
        [s.title, s.description, s.shortcut]
          .join(" ")
          .toLowerCase()
          .includes(query.toLowerCase()),
    )
    .sort((a, b) => rank(a.id) - rank(b.id));
  function store(patch: Partial<Library>) {
    const next = { ...data, ...patch };
    persist(next);
    setData(next);
  }
  async function run(fn: () => void | Promise<void>) {
    notice("");
    wait(true);
    try {
      await fn();
    } catch (e) {
      notice(e instanceof Error ? e.message : String(e));
    } finally {
      wait(false);
    }
  }
  function importFiles(files: SkillFiles, source: string) {
    checkFiles(files);
    files[root] = files[root].replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
    edit({ ...initial(), ...parseSkill(files[root]), source, files });
    setGithub(null);
  }
  async function local(input: HTMLInputElement) {
    const list = Array.from(input.files || []);
    input.value = "";
    if (!list.length) return;
    if (list.length > 60 || list.reduce((n, f) => n + f.size, 0) > 524288)
      throw Error("请选择不超过 512 KB 的技能目录");
    if (list.length === 1 && list[0].name.endsWith(".json"))
      return importFiles(JSON.parse(await list[0].text()).files, "本地");
    const files: SkillFiles = Object.create(null);
    for (const f of list) {
      const path = f.webkitRelativePath
        ? f.webkitRelativePath.split("/").slice(1).join("/")
        : root;
      files[path] = new TextDecoder("utf-8", { fatal: true }).decode(
        await f.arrayBuffer(),
      );
    }
    importFiles(files, "本地");
  }
  async function save(s: Skill) {
    if (
      !/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(s.shortcut) ||
      !s.title.trim() ||
      !s.content.trim()
    )
      throw Error("请输入名称、正文和有效指令（英文、数字、短横线或下划线）");
    if (
      items.some(
        (i) =>
          i.id !== s.id &&
          i.shortcut.toLowerCase() === s.shortcut.toLowerCase(),
      )
    )
      throw Error("该指令已存在，请换一个缩写");
    if (s.id.startsWith("tpl:")) await props.updateTemplate(s.id.slice(4), s);
    else {
      checkFiles(s.files);
      const old = data.custom.find((i) => i.id === s.id);
      const history = old
        ? [
            { time: Date.now(), files: old.files, server: old.server },
            ...(old.history || []),
          ].slice(0, 5)
        : [];
      store({
        custom: [
          { ...s, history },
          ...data.custom.filter((i) => i.id !== s.id),
        ],
      });
    }
    edit(null);
    setFilter("全部");
    search("");
  }
  return (
    <main className="skill-center">
      <div className="sk-page">
        <div className="sk-head">
          <div className="sk-heading">
            <h1>技能中心</h1>
            <span className="sk-count">{visible.length} 个技能</span>
          </div>
          <div className="sk-add">
            <button className="sk-primary" onClick={() => showMenu(!menu)}>
              <Plus />
              添加
              <ChevronDown />
            </button>
            {menu && (
              <div
                className="sk-dropdown"
                onClick={() => {
                  showMenu(false);
                  notice("");
                }}
              >
                <button onClick={() => edit(initial())}>
                  <Plus />
                  创建技能
                </button>
                <button
                  onClick={() => edit({ ...initial(), id: "tpl:", files: {} })}
                >
                  <FileText />
                  新建快捷模板
                </button>
                <button onClick={() => file.current?.click()}>
                  <Upload />
                  导入文件
                </button>
                <button onClick={() => folder.current?.click()}>
                  <FolderOpen />
                  导入技能目录
                </button>
                <button onClick={() => setGithub("")}>
                  <GitFork />从 GitHub 导入
                </button>
              </div>
            )}
          </div>
        </div>
        <div className="sk-tools">
          <label className="sk-search">
            <Search />
            <input
              type="search"
              className="sk-search-input"
              placeholder="搜索名称、指令或描述"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          <div className="sk-tabs">
            {["全部", "内置", "我的技能", "已固定"].map((f) => (
              <button
                key={f}
                aria-pressed={filter === f}
                onClick={() => setFilter(f)}
              >
                {f}
              </button>
            ))}
          </div>
          <input
            type="file"
            hidden
            accept=".md,.json"
            ref={file}
            onChange={(e) => void run(() => local(e.target))}
          />
          <input
            type="file"
            hidden
            ref={(el) => {
              folder.current = el;
              el?.setAttribute("webkitdirectory", "");
            }}
            onChange={(e) => void run(() => local(e.target))}
          />
        </div>
        {github !== null && (
          <form
            className="sk-tools sk-git"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                const path = githubPath(github);
                importFiles(
                  {
                    [root]: await invoke<string>("read_github_skill", { path }),
                  },
                  "GitHub · " + path.split("/").slice(0, 2).join("/"),
                );
              });
            }}
          >
            <input
              autoFocus
              placeholder="公开 GitHub 目录或 SKILL.md 链接（仅读取主文件）"
              value={github}
              onChange={(e) => setGithub(e.target.value)}
            />
            <button disabled={busy} className="sk-primary">
              <Eye />
              {busy ? "正在读取" : "预览导入"}
            </button>
            <button type="button" onClick={() => setGithub(null)}>
              <X />
              取消
            </button>
          </form>
        )}
        {error && !editor && <p role="alert">{error}</p>}
        <div className="sk-grid">
          {visible.map((s) => {
            const off = data.disabled.includes(s.id),
              pinned = data.pins.includes(s.id);
            const open = () => {
              notice("");
              edit(
                s.source === "内置"
                  ? {
                      ...s,
                      id: crypto.randomUUID(),
                      source: "自定义",
                      shortcut: s.shortcut + "-copy",
                      files: {},
                    }
                  : s,
              );
            };
            return (
              <article key={s.id} className={off ? "sk-muted" : ""}>
                <button className="sk-item" onClick={open}>
                  <Layers />
                  <span>
                    <strong>{s.title}</strong>
                    <small>{s.description || s.content}</small>
                    <small>
                      {s.source} · /{s.shortcut}
                      {off ? " · 已停用" : ""}
                      {s.server ? " · MCP" : ""}
                    </small>
                  </span>
                </button>
                <div className="sk-ops">
                  <button
                    title={pinned ? "取消固定" : "固定到输入框"}
                    aria-pressed={pinned}
                    onClick={() =>
                      void run(() => store({ pins: toggle(data.pins, s.id) }))
                    }
                  >
                    <Pin />
                  </button>
                  <button
                    title={off ? "启用" : "停用"}
                    aria-pressed={!off}
                    onClick={() =>
                      void run(() =>
                        store({ disabled: toggle(data.disabled, s.id) }),
                      )
                    }
                  >
                    <Power />
                  </button>
                  <button
                    title={s.source === "内置" ? "复制并编辑" : "编辑"}
                    onClick={open}
                  >
                    <Pencil />
                  </button>
                  <button title="导出" onClick={() => download(s)}>
                    <Download />
                  </button>
                  {s.source !== "内置" && (
                    <button title="删除" onClick={() => askRemove(s)}>
                      <Trash2 />
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
        {!visible.length && (
          <div className="sk-empty">
            <Layers />
            <p>{query ? "没有匹配的技能" : "当前分类下还没有技能"}</p>
            {query ? (
              <button onClick={() => search("")}>
                <X />
                清除搜索
              </button>
            ) : (
              <button className="sk-primary" onClick={() => edit(initial())}>
                <Plus />
                创建技能
              </button>
            )}
          </div>
        )}
      </div>
      {remove && (
        <div className="sk-mask">
          <div className="sk-confirm">
            <h3>删除「{remove.title}」？</h3>
            <p>该技能及其版本将从技能中心移除。</p>
            <footer>
              <button onClick={() => askRemove(null)}>
                <X />
                取消
              </button>
              <button
                disabled={busy}
                className="sk-primary"
                onClick={() =>
                  void run(async () => {
                    const id = remove.id;
                    if (id.startsWith("tpl:"))
                      await props.updateTemplate(id.slice(4));
                    store({
                      custom: data.custom.filter((s) => s.id !== id),
                      pins: data.pins.filter((v) => v !== id),
                      disabled: data.disabled.filter((v) => v !== id),
                      recent: data.recent.filter((v) => v !== id),
                    });
                    askRemove(null);
                  })
                }
              >
                <Trash2 />
                删除
              </button>
            </footer>
          </div>
        </div>
      )}
      {editor && (
        <SkillEditor
          {...props}
          item={editor}
          error={error}
          busy={busy}
          close={() => {
            edit(null);
            notice("");
          }}
          save={(s) => void run(() => save(s))}
        />
      )}
    </main>
  );
}

function SkillEditor({
  item,
  tools,
  close,
  save,
  markdown,
  error,
  busy,
}: SkillsProps & {
  item: Skill;
  close: () => void;
  save: (s: Skill) => void;
  error: string;
  busy: boolean;
}) {
  const template = item.id.startsWith("tpl:");
  const [files, update] = useState<SkillFiles>(() =>
    item.files[root] !== undefined
      ? item.files
      : { [root]: documentFor(item, item.description) },
  );
  const [active, select] = useState(root);
  const [server, connect] = useState(item.server || "");
  const [preview, view] = useState(false);
  const [path, add] = useState<string | null>(null);
  const [issue, report] = useState("");
  const meta = parseSkill(files[root]);
  const lines = useRef<HTMLPreElement>(null);
  function change(key: string, value: string) {
    const source = files[root];
    const header = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(source);
    const rows = header ? header[1].split("\n") : [];
    const at = rows.findIndex((line) => line.startsWith(key + ":"));
    rows[at < 0 ? rows.length : at] = key + ": " + JSON.stringify(value);
    update({
      ...files,
      [root]:
        "---\n" +
        rows.join("\n") +
        "\n---\n" +
        source.slice(header?.[0].length || 0),
    });
  }
  return (
    <div className="sk-mask">
      <section className="sk-editor" role="dialog" aria-label="技能编辑器">
        <header>
          <strong>
            {template ? "编辑快捷模板" : item.title ? "编辑技能" : "创建技能"}
          </strong>
          <button title="关闭" onClick={close}>
            <X />
          </button>
        </header>
        <div className="sk-fields">
          <label>
            技能名称
            <input
              placeholder="例如：会议纪要"
              value={meta.title}
              onChange={(e) => change("title", e.target.value)}
            />
          </label>
          <label>
            指令缩写
            <input
              placeholder="meeting-notes"
              value={meta.shortcut}
              onChange={(e) => change("name", e.target.value)}
            />
          </label>
          {!template && (
            <label>
              描述
              <input
                placeholder="说明技能用途"
                value={meta.description}
                onChange={(e) => change("description", e.target.value)}
              />
            </label>
          )}
        </div>
        <div className="sk-workbench">
          <aside>
            <div>
              <FolderOpen />
              skills
            </div>
            <div>
              <FolderOpen />
              {meta.shortcut || "skill"}
            </div>
            {Object.keys(files).map((f) => (
              <button
                key={f}
                title={f}
                aria-pressed={active === f}
                onClick={() => select(f)}
              >
                <FileText />
                {f}
              </button>
            ))}
            {!template && (
              <button className="sk-file" onClick={() => add("")}>
                <Plus />
                添加文件
              </button>
            )}
          </aside>
          <div className="sk-code">
            <header>
              <small>
                /skills/{meta.shortcut || "skill"}/{active}
              </small>
              <button
                aria-pressed={preview}
                title="预览"
                onClick={() => view(true)}
              >
                <Eye />
              </button>
              <button
                aria-pressed={!preview}
                title="编辑源码"
                onClick={() => view(false)}
              >
                <Code2 />
              </button>
              {active !== root && (
                <button
                  title="移除文件"
                  onClick={() => {
                    const next = { ...files };
                    delete next[active];
                    update(next);
                    select(root);
                  }}
                >
                  <Trash2 />
                </button>
              )}
            </header>
            {path !== null && (
              <form
                className="sk-tools"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!safeFile(path) || Object.hasOwn(files, path)) {
                    report("请输入未占用的相对路径");
                    return;
                  }
                  update({ ...files, [path]: "" });
                  select(path);
                  view(false);
                  add(null);
                  report("");
                }}
              >
                <input
                  autoFocus
                  placeholder="references/example.md"
                  value={path}
                  onChange={(e) => add(e.target.value)}
                />
                <button>
                  <Plus />
                  添加
                </button>
                <button type="button" onClick={() => add(null)}>
                  <X />
                  取消
                </button>
              </form>
            )}
            {preview ? (
              <div
                className="sk-preview md-rendered"
                dangerouslySetInnerHTML={{
                  __html: markdown(
                    active === root ? meta.content : files[active],
                  ),
                }}
              />
            ) : (
              <div className="sk-source">
                <pre ref={lines}>
                  {files[active]
                    .split("\n")
                    .map((_, i) => i + 1)
                    .join("\n")}
                </pre>
                <textarea
                  key={active}
                  className="sk-source-input"
                  wrap="off"
                  spellCheck={false}
                  aria-label="文件内容"
                  value={files[active]}
                  onScroll={(e) => {
                    if (lines.current)
                      lines.current.scrollTop = e.currentTarget.scrollTop;
                  }}
                  onChange={(e) =>
                    update({ ...files, [active]: e.target.value })
                  }
                />
              </div>
            )}
          </div>
        </div>
        {!template && (
          <small>
            使用时插入正文及 references/
            文本。脚本和资源仅随包保存，导入前请检查内容。
          </small>
        )}
        {(error || issue) && <span role="alert">{issue || error}</span>}
        <footer>
          {!template && (
            <select
              aria-label="关联 MCP 服务"
              value={server}
              onChange={(e) => connect(e.target.value)}
            >
              <option value="">不关联 MCP</option>
              {tools.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                  {t.enabled ? "" : "（未启用）"}
                </option>
              ))}
            </select>
          )}
          {!!item.history?.length && (
            <label>
              <History />
              <select
                aria-label="恢复历史版本"
                value=""
                onChange={(e) => {
                  const version = item.history?.[Number(e.target.value)];
                  if (version) {
                    update(version.files);
                    connect(version.server || "");
                    select(root);
                  }
                }}
              >
                <option value="" disabled>
                  历史版本
                </option>
                {item.history.map((v, i) => (
                  <option key={i} value={i}>
                    {new Date(v.time).toLocaleString()}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button onClick={close}>
            <X />
            取消
          </button>
          <button
            disabled={busy}
            className="sk-primary"
            onClick={() =>
              save({ ...item, ...meta, files, server: server || undefined })
            }
          >
            <Save />
            {template ? "保存" : "保存版本"}
          </button>
        </footer>
      </section>
    </div>
  );
}
