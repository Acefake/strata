import type { PromptTemplate } from "../../types";

export type SkillFiles = Record<string, string>;
export interface Skill extends PromptTemplate {
  description: string;
  source: string;
  files: SkillFiles;
  server?: string;
  history?: { time: number; files: SkillFiles; server?: string }[];
}
export type Tools = { id: string; name: string; enabled: boolean }[];
export interface Library {
  custom: Skill[];
  disabled: string[];
  pins: string[];
  recent: string[];
}
const storageKey = "strata.skills.v1";
export const defaults: Library = {
  custom: [],
  disabled: [],
  pins: ["write", "video", "image", "music"],
  recent: [],
};
const builtins = [
  [
    "write",
    "帮我写作",
    "起草、改写和润色文章",
    "请根据以下主题和受众撰写一篇结构清晰、语言自然的文章：",
  ],
  [
    "video",
    "视频生成",
    "描述场景、运镜与节奏",
    "请生成一段视频，画面和镜头要求如下：",
  ],
  ["image", "图片生成", "从文字描述生成图片", "请生成一张图片，画面要求如下："],
  [
    "music",
    "音乐生成",
    "创作旋律、歌词与编曲",
    "请根据以下风格、情绪和主题创作音乐：",
  ],
  [
    "plan",
    "任务规划",
    "拆解目标并制定执行计划",
    "请把目标拆成可执行任务，列出优先级、依赖和验收标准：",
  ],
  [
    "meeting",
    "会议纪要",
    "整理决策、负责人和待办",
    "请将下面的会议记录整理为关键决策、分歧与待办清单，标出负责人和期限：",
  ],
  [
    "table",
    "表格分析",
    "分析数据、趋势与异常",
    "请分析以下数据，核对统计口径，用表格列出主要趋势和异常：",
  ],
  [
    "slides",
    "演示文稿",
    "按页设计标题、内容和讲稿",
    "请设计一份演示文稿，按页给出标题、核心内容、配图建议与讲稿：",
  ],
  [
    "research",
    "调研报告",
    "梳理背景、证据与结论",
    "请调研以下问题，区分已证实的事实和推断，列出可核验的来源：",
  ],
].map(([id, title, description, content]): Skill => ({
  id,
  title,
  description,
  shortcut: id,
  content,
  source: "内置",
  files: {},
}));

export function library(): Library {
  try {
    const data = JSON.parse(localStorage.getItem(storageKey) || "null");
    if (data && Object.keys(defaults).every((k) => Array.isArray(data[k])))
      return data;
  } catch {
    /* Storage unavailable. Keep built-ins accessible. */
  }
  return defaults;
}
export function persist(data: Library) {
  localStorage.setItem(storageKey, JSON.stringify(data));
}
export function catalog(
  templates: PromptTemplate[],
  data = library(),
): Skill[] {
  return [
    ...templates.map((t) => ({
      ...t,
      id: "tpl:" + t.id,
      source: "快捷模板",
      description: t.content,
      files: {},
    })),
    ...data.custom,
    ...builtins,
  ];
}
export function availableSkills(
  templates: PromptTemplate[],
  tools: Tools,
  data = library(),
) {
  return catalog(templates, data).filter(
    (s) =>
      !data.disabled.includes(s.id) &&
      (!s.server || tools.some((t) => t.enabled && s.server === t.id)),
  );
}
export function remember(id: string) {
  const data = library();
  try {
    persist({
      ...data,
      recent: [id, ...data.recent.filter((v) => v !== id)].slice(0, 50),
    });
  } catch {
    /* usage is optional */
  }
}
export function parseSkill(raw: string) {
  const text = raw.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const header = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text);
  const field = (name: string) => {
    const value =
      header?.[1]
        .split("\n")
        .find((l) => l.startsWith(name + ":"))
        ?.slice(name.length + 1)
        .trim() || "";
    if (value.startsWith('"')) {
      try {
        return String(JSON.parse(value));
      } catch {
        return value;
      }
    }
    return value.replace(/^'|'$/g, "");
  };
  return {
    shortcut: field("name"),
    description: field("description"),
    title: field("title") || field("name"),
    content: text.slice(header?.[0].length || 0).trim(),
  };
}
export function documentFor(s: PromptTemplate, description = "") {
  return [
    "---",
    "name: " + s.shortcut,
    "title: " + JSON.stringify(s.title),
    "description: " + JSON.stringify(description),
    "---",
    "",
    s.content,
  ].join("\n");
}
export function safeFile(path: string) {
  return (
    path.length <= 160 &&
    path
      .split("/")
      .every(
        (part) =>
          !!part &&
          ![".", "..", "__proto__", "prototype", "constructor"].includes(
            part,
          ) &&
          !/[\\:\x00-\x1f*?"<>|]/.test(part),
      )
  );
}
export function githubPath(raw: string) {
  const u = new URL(raw.trim());
  if (u.protocol !== "https:" || u.port || u.username || u.password)
    throw Error("请输入公开 GitHub 链接");
  const parts = decodeURIComponent(u.pathname).split("/").filter(Boolean);
  if (u.hostname === "github.com") {
    if (parts.length === 2) parts.push("main");
    else if (["blob", "tree"].includes(parts[2])) parts.splice(2, 1);
    else throw Error("请选择 GitHub 文件或目录链接");
  } else if (u.hostname !== "raw.githubusercontent.com")
    throw Error("仅支持 GitHub 公开仓库");
  if (parts.length < 3) throw Error("缺少仓库或分支");
  if (parts.at(-1) !== "SKILL.md") parts.push("SKILL.md");
  return parts.join("/");
}
export function instruction(skill: Skill, tools: Tools) {
  const server = tools.find((t) => t.id === skill.server && t.enabled);
  if (skill.server && !server) throw Error("请先在设置中启用关联的 MCP 服务");
  const refs = Object.entries(skill.files).filter(([key]) =>
    key.startsWith("references/"),
  );
  return [
    server
      ? "请使用已配置的 MCP 服务「" +
        server.name +
        "」完成任务。若当前模型无法调用该工具，请明确告知。"
      : "",
    skill.content,
    ...refs.map(([path, text]) => "参考资料（" + path + "）\n" + text),
  ]
    .filter(Boolean)
    .join("\n\n");
}
