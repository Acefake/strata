import type { GroupChatMessage } from "../../types";

type ActivityMessage = Pick<GroupChatMessage, "toolActivity" | "status">;
const descriptions: [RegExp, string, string, string][] = [
  [/search|搜索|检索/i, "🔎", "正在搜索", "Searching"],
  [/fetch|browse|web|网页/i, "🌐", "正在读取网页", "Reading a web page"],
  [/image|draw|绘图|生图/i, "🎨", "正在处理图片", "Working on an image"],
  [/shell|terminal|exec|run_command|命令/i, "💻", "正在执行命令", "Running a command"],
  [/list_dir|list_files|目录/i, "📂", "正在浏览目录", "Browsing files"],
  [/write|edit|save|写入|保存/i, "✍️", "正在写入内容", "Writing content"],
  [/read|读取/i, "📖", "正在读取内容", "Reading content"],
  [/note|笔记/i, "📝", "正在处理笔记", "Working on notes"],
];

export function currentToolLabel(msg: ActivityMessage, english = false): string {
  const events = msg.toolActivity;
  if (!events?.length) return "";
  const run = events[events.length - 1].runId;
  const live = msg.status === "sending" || msg.status === "streaming";
  for (let i = events.length - 1; i >= 0; i--) {
    const row = events[i];
    if (row.runId !== run) continue;
    if (row.kind === "turn") break;
    if (row.kind || row.status !== "running") continue;
    if (!live && !(msg.status === "done" && row.executing)) continue;
    const name = row.name.trim();
    const match = descriptions.find(([pattern]) => pattern.test(name));
    if (match) return match[1] + " " + match[english ? 3 : 2];
    return "🛠️ " + (english ? "Running " : "正在使用 ") + (name || (english ? "a tool" : "工具"));
  }
  return "";
}
