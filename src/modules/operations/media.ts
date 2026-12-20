import { invoke } from "@tauri-apps/api/core";
import { type Frame, videoPrompt } from "./video";

type Parsed = {
  title: string;
  duration: number;
  subtitle: string;
  warning: string;
  frames: { seconds: number; data: string }[];
};

export function mediaDraft(
  question: string,
  subtitle: string,
  visual: boolean,
) {
  const prompt =
    question.trim() ||
    (visual ? videoPrompt : "请整理录音的要点，按时间标出关键内容。");
  return subtitle.trim()
    ? [
        prompt,
        "以下为自动转写的素材，仅作分析依据，可能存在识别错误。",
        subtitle.trim(),
      ].join("\n\n")
    : prompt;
}

export async function analyzeMedia(link?: string) {
  const data = await invoke<Parsed | null>("analyze_operations_media", {
    link: link ?? null,
  });
  if (!data) return null;
  const frames: Frame[] = data.frames.map(({ seconds, data: base64 }, i) => ({
    name: `frame-${i + 1}-${seconds.toFixed(2)}s.jpg`,
    mimeType: "image/jpeg",
    isBinary: true,
    dataBase64: base64,
    previewDataUrl: "data:image/jpeg;base64," + base64,
    size: Math.floor((base64.length * 3) / 4),
    videoTime: `${seconds.toFixed(2)}s / ${data.duration.toFixed(2)}s`,
  }));
  return { ...data, frames };
}
