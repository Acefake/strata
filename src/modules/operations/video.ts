export const videoPrompt =
  "请按时间顺序分析视频的开场、构图、镜头变化和叙事节奏，并给出具体剪辑建议。";
export const isVideo = (name: string, type: string) =>
  type.startsWith("video/") || /\.(mp4|mov|webm|m4v|mkv|avi)$/i.test(name);

export function sampleTimes(duration: number, slots: number) {
  if (!Number.isFinite(duration) || duration <= 0)
    throw Error("无法读取视频时长");
  if (slots < 1) throw Error("请先移除部分附件，再添加视频");
  const count = Math.min(6, slots, Math.ceil(duration * 2));
  return Array.from(
    { length: count },
    (_, i) => (duration * (i + 0.5)) / count,
  );
}

function waitFor(video: HTMLVideoElement, event: string) {
  return new Promise<void>((resolve, reject) => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const done = (error?: string) => {
      clearTimeout(timer);
      controller.abort();
      if (error) reject(Error(error));
      else resolve();
    };
    const timer = setTimeout(
      () => done("读取视频超时，请尝试较短的片段"),
      20000,
    );
    video.addEventListener(event, () => done(), options);
    video.addEventListener(
      "error",
      () => done("无法解码视频，请尝试 H.264 MP4"),
      options,
    );
  });
}

export type Frame = {
  name: string;
  mimeType: string;
  size: number;
  isBinary: true;
  dataBase64: string;
  previewDataUrl: string;
  videoTime: string;
};

export async function sampleVideo(file: File, slots = 6) {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  const url = URL.createObjectURL(file);
  try {
    const ready = waitFor(video, "loadeddata");
    video.src = url;
    await ready;
    const times = sampleTimes(video.duration, slots);
    const longest = Math.max(video.videoWidth, video.videoHeight);
    if (!longest) throw Error("视频中没有可读画面");
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 960 / longest);
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error("无法创建视频预览");
    const frames: Frame[] = [];
    for (const time of times) {
      const seek = waitFor(video, "seeked");
      video.currentTime = time;
      await seek;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const previewDataUrl = canvas.toDataURL("image/jpeg", 0.84);
      const dataBase64 = previewDataUrl.split(",")[1];
      if (!dataBase64) throw Error("视频抽帧失败");
      frames.push({
        name: file.name + "-" + time.toFixed(2) + "s.jpg",
        videoTime:
          file.name +
          " " +
          time.toFixed(2) +
          "s / " +
          video.duration.toFixed(2) +
          "s",
        isBinary: true,
        mimeType: "image/jpeg",
        previewDataUrl,
        dataBase64,
        size: Math.floor((dataBase64.length * 3) / 4),
      });
    }
    return frames;
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

export function frameContext(files: { videoTime?: string }[]) {
  const times = files.flatMap((f, i) =>
    f.videoTime ? [`附件 ${i + 1} · ${f.videoTime}`] : [],
  );
  return times.length
    ? [
        "视频抽样画面。仅根据画面及已提供的转写内容分析，请区分观察与推测，不要编造台词。",
        ...times,
      ].join("\n")
    : "";
}
