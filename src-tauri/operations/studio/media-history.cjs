const fs = require("node:fs/promises"),
  path = require("node:path");
const { execFile } = require("node:child_process");
const names = {
  video: "video.mp4",
  audio: "audio.m4a",
  subtitle: "transcript.srt",
  text: "transcript.txt",
  prompt: "video_prompt.md",
  clean: "vocals_clean.wav",
  vocals: "vocals.wav",
  background: "background.wav",
};
function createHistory(root) {
  const cache = new Map(),
    pending = new Map(),
    queue = [];
  let active = 0;
  async function directory(id) {
    if (
      typeof id !== "string" ||
      !/^(?:douyin_|shipinhao\/)[a-z0-9_-]{1,180}$/i.test(id)
    )
      throw Error("无效记录");
    const folder = path.join(root, id);
    if ((await fs.realpath(folder)) !== folder) throw Error("无效目录");
    return folder;
  }
  async function file(id, kind) {
    if (!Object.hasOwn(names, kind)) throw Error("无效类型");
    const target = path.join(await directory(id), names[kind]);
    const stat = await fs.lstat(target);
    if (!stat.isFile() || !stat.size) throw Error("文件不可用");
    return target;
  }
  async function summary(id, full = false) {
    const folder = await directory(id);
    const meta = path.join(folder, "meta.json");
    const stat = await fs.lstat(meta);
    if (!stat.isFile() || stat.size > 8000000) return;
    const data = JSON.parse(await fs.readFile(meta, "utf8"));
    if (full) {
      const read = async (kind) => {
        try {
          const target = await file(id, kind);
          if ((await fs.stat(target)).size > 8000000)
            throw Error("文本文件过大");
          return await fs.readFile(target, "utf8");
        } catch (e) {
          if (e.code === "ENOENT" || e.message === "文件不可用") return "";
          throw e;
        }
      };
      const [text, subtitle, prompt] = await Promise.all(
        ["text", "subtitle", "prompt"].map(read),
      );
      const share = String(data.share_url || data.source_input || "").match(
        /https?:\/\/[^\s，。！？；、<>「」【】]+/i,
      )?.[0];
      return {
        title: String(data.title || data.description || ""),
        description: data.description !== data.title ? data.description : "",
        share,
        videoId: String(data.video_id || data.id || id),
        text,
        subtitle,
        prompt,
      };
    }
    const files = {};
    const entries = await fs.readdir(folder, { withFileTypes: true });
    await Promise.all(
      Object.entries(names).map(async ([kind, name]) => {
        if (entries.some((e) => e.name === name && e.isFile()))
          files[kind] = (await fs.stat(path.join(folder, name))).size > 0;
      }),
    );
    return {
      id,
      platform: id.startsWith("shipinhao/") ? "tencent" : "douyin",
      title: String(data.title || data.description || id).slice(0, 500),
      author: String(
        data.author?.nickname ||
          data.author?.name ||
          data.nickname ||
          (typeof data.author === "string" ? data.author : "") ||
          "",
      ),
      time: stat.mtimeMs,
      files,
    };
  }
  async function list() {
    const read = async (prefix) => {
      const dir = path.join(root, prefix);
      try {
        if ((await fs.realpath(dir)) !== dir) return [];
        return (await fs.readdir(dir, { withFileTypes: true }))
          .filter(
            (e) => e.isDirectory() && (prefix || e.name.startsWith("douyin_")),
          )
          .map((e) => (prefix ? prefix + "/" + e.name : e.name));
      } catch (e) {
        if (e.code === "ENOENT") return [];
        throw e;
      }
    };
    const ids = [...(await read("")), ...(await read("shipinhao"))];
    const result = [];
    for (let i = 0; i < ids.length; i += 12)
      result.push(
        ...(await Promise.all(
          ids.slice(i, i + 12).map((id) => summary(id).catch(() => null)),
        )),
      );
    return result.filter(Boolean).sort((a, b) => b.time - a.time);
  }
  function pump() {
    if (active >= 2 || !queue.length) return;
    const { video, key, done } = queue.shift();
    active++;
    const finish = (buf) => {
      if (buf) {
        if (cache.size >= 100) cache.delete(cache.keys().next().value);
        cache.set(key, buf);
      }
      pending.delete(key);
      done(buf);
      active--;
      pump();
    };
    const cmd =
      ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"].find((x) =>
        require("fs").existsSync(x),
      ) || "ffmpeg";
    execFile(
      cmd,
      [
        "-nostdin",
        "-loglevel",
        "error",
        "-threads",
        "1",
        "-protocol_whitelist",
        "file",
        "-f",
        "mov",
        "-i",
        video,
        "-frames:v",
        "1",
        "-vf",
        "scale=160:120:force_original_aspect_ratio=decrease",
        "-f",
        "image2pipe",
        "-vcodec",
        "mjpeg",
        "-",
      ],
      { encoding: "buffer", timeout: 8000, maxBuffer: 512000 },
      (err, out) => finish(err || !out.length ? null : out),
    );
  }
  async function frame(id) {
    const video = await file(id, "video");
    const key = id + ":" + (await fs.stat(video)).mtimeMs;
    if (cache.has(key)) return cache.get(key);
    if (!pending.has(key))
      pending.set(
        key,
        new Promise((done) => {
          queue.push({ video, key, done });
          pump();
        }),
      );
    return pending.get(key);
  }
  return { list, file, frame, content: (id) => summary(id, true) };
}
module.exports = { createHistory, names };
