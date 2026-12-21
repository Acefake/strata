import { useState } from "react";
import { request, type Catalog, type Run } from "./feed";
import { ListChecks, Users, Globe, Terminal } from "lucide-react";

export const defaults = {
  plan: false,
  browser: false,
  terminal: false,
  reviewers: [] as string[],
  remote: [] as string[],
};
type Options = typeof defaults;
type Props = {
  value: Options;
  onChange: (next: Options) => void;
  catalog: Catalog;
  agent: string;
  root: string;
  mcp: string;
  busy: boolean;
};
function toggle(values: string[], item: string) {
  return values.includes(item) ? values.filter((v) => v !== item) : [...values, item];
}
function Discovery({
  server,
  value,
  onChange,
}: {
  server: string;
  value: string[];
  onChange: (v: string[]) => void;
}) {
  const [tools, setTools] = useState<{ name: string; description: string }[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  return (
    <div className="aw-remote">
      <button
        disabled={loading}
        type="button"
        onClick={async () => {
          onChange([]);
          setTools([]);
          setLoading(true);
          setError("");
          try {
            const result = await request<typeof tools>("discover", { server });
            setTools(result);

            if (!result.length) setError("没有发现工具");
          } catch (e) {
            setError(String(e));
          } finally {
            setLoading(false);
          }
        }}
      >
        {loading ? "正在连接…" : tools.length ? "重新加载并清空选择" : "连接并加载工具"}
      </button>
      <small>连接会启动程序或访问外部服务。已选工具的描述会发送给主账号。调用需逐项审批，外部工具不受项目目录限制。</small>
      {error && <div role="alert">{error}</div>}
      {tools.map((t) => (
        <label key={t.name} title={t.description}>
          <input
            type="checkbox"
            disabled={value.length >= 32 && !value.includes(t.name)}
            checked={value.includes(t.name)}
            onChange={() => onChange(toggle(value, t.name))}
          />
          <span>
            {t.name}
            <small>{t.description.slice(0, 110)}</small>
          </span>
        </label>
      ))}
    </div>
  );
}
export function TaskOptions({ value, onChange, catalog, agent, root, mcp, busy }: Props) {
  const update = (delta: Partial<Options>) => onChange({ ...value, ...delta });
  const others = catalog.agents.filter((a) => a.id !== agent);
  return (
    <fieldset disabled={busy} className="aw-capabilities">
      <div className="aw-choice">
        <button
          type="button"
          title="额外请求一次主账号，先生成步骤再执行"
          aria-pressed={value.plan}
          onClick={() => update({ plan: !value.plan })}
        >
          <ListChecks size={14} />
          先做计划
        </button>
        <button type="button" aria-pressed={value.browser} onClick={() => update({ browser: !value.browser })}>
          <Globe size={14} />
          网页搜索与读取
        </button>
        <button
          type="button"
          disabled={!root}
          title={root ? "逐条审批命令" : "先选择项目目录"}
          aria-pressed={value.terminal}
          onClick={() => update({ terminal: !value.terminal })}
        >
          <Terminal size={14} />
          终端
        </button>
      </div>
      {value.terminal && <small>终端以当前用户权限运行，可修改项目外文件。命令需要逐条审批。</small>}
      <details>
        <summary>
          <Users size={14} /> 协作账号 · {value.reviewers.length}/3
        </summary>
        <small>
          按勾选顺序分配方案、风险和验收。每个账号会收到本次任务文字，意见交给主账号汇总。协作会产生额外请求。
        </small>
        {!others.length && <small>添加另一个执行账号即可协作。</small>}
        {others.map((a) => {
          const i = value.reviewers.indexOf(a.id);
          return (
            <label key={a.id}>
              <input
                type="checkbox"
                disabled={i < 0 && value.reviewers.length >= 3}
                checked={i >= 0}
                onChange={() => update({ reviewers: toggle(value.reviewers, a.id) })}
              />
              {a.name} · {a.model}
              {i >= 0 && <strong>{["方案", "风险", "验收"][i]}</strong>}
            </label>
          );
        })}
      </details>
      {mcp && (
        <details>
          <summary>
            MCP · {catalog.servers.find((s) => s.id === mcp)?.name ?? "不可用"} · 已选 {value.remote.length} 项
          </summary>
          <Discovery key={mcp} server={mcp} value={value.remote} onChange={(remote) => update({ remote })} />
        </details>
      )}
    </fieldset>
  );
}

export function RunNotes({ run }: { run: Run }) {
  return (
    <>
      {run.events
        .filter((e) => e.kind === "plan" || e.kind === "review")
        .map((e) => {
          const [title, ...rest] = e.body.split("\n");
          return e.kind === "plan" ? (
            <section className="aw-plan" key={e.sequence}>
              <strong>任务计划</strong>
              <p>{e.body}</p>
            </section>
          ) : (
            <details key={e.sequence} className="aw-review">
              <summary>{title}</summary>
              <p>{rest.join("\n")}</p>
            </details>
          );
        })}
    </>
  );
}
