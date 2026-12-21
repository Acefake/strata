#!/usr/bin/env python3
"""
AI 视频生成提示词反推模块
1. 使用 ffprobe + ffmpeg 从本地 video.mp4 均匀抽取关键帧
2. 调用用户配置的多模态大模型（支持 OpenAI 兼容接口 & Google Gemini 原生接口）
   结合关键帧画面 + 标题 + 口播文案，反推可直接用于可灵/即梦/Veo/Sora/Runway 的视频生成提示词
3. 结果保存为 <item_dir>/video_prompt.md
"""

import base64
import json
import os
import subprocess
import urllib.error
import urllib.request
from pathlib import Path

LLM_CONFIG_FILE = Path.home() / ".config/video-parser/llm.json"

STYLE_INSTRUCTIONS = {
    "general": "通用综合版（同时输出可直接用于可灵/即梦的中文 Prompt，以及可直接用于 Veo/Sora/Runway 的英文 Prompt，并附分镜表）。",
    "cn_kling_jimeng": "重点面向【可灵 Kling / 即梦 Seedance】优化：中文为主，强调主体动作、运镜（推/拉/摇/移/跟拍/环绕）、景别、光影氛围和画质关键词，避免抽象词。",
    "en_veo_sora": "重点面向【Google Veo / OpenAI Sora / Runway Gen】优化：以高质量电影级英文 Prompt 为主，精准描述主体、动作连续性、相机焦段与运动、布光、色彩分级与材质细节。",
}


def load_llm_config() -> dict:
    if not LLM_CONFIG_FILE.exists():
        return {}
    try:
        return json.loads(LLM_CONFIG_FILE.read_text(encoding="utf-8"))
    except Exception:
        return {}


def probe_video_info(video_path: Path) -> dict:
    cmd = [
        "ffprobe", "-v", "error",
        "-select_streams", "v:0",
        "-show_entries", "stream=width,height,r_frame_rate:format=duration",
        "-of", "json",
        str(video_path),
    ]
    p = subprocess.run(cmd, capture_output=True, text=True)
    if p.returncode != 0:
        return {"duration": 0.0, "width": 0, "height": 0}
    data = json.loads(p.stdout)
    fmt = data.get("format") or {}
    streams = data.get("streams") or [{}]
    st = streams[0] if streams else {}
    return {
        "duration": float(fmt.get("duration") or 0.0),
        "width": int(st.get("width") or 0),
        "height": int(st.get("height") or 0),
    }


def extract_keyframes(video_path: Path, out_dir: Path, num_frames: int = 6, on_frame=None) -> list[Path]:
    """按均匀时间点抽取关键帧 JPEG（缩放最长边 <= 1024 控制 token 成本）"""
    num_frames = max(3, min(10, int(num_frames)))
    kf_dir = out_dir / "keyframes"
    kf_dir.mkdir(parents=True, exist_ok=True)
    for old in kf_dir.glob("kf_*.jpg"):
        old.unlink(missing_ok=True)

    info = probe_video_info(video_path)
    duration = info["duration"]
    if duration <= 0.5:
        timestamps = [0.0]
    else:
        # 避开极开头/极结尾黑帧，取 5% ~ 95% 区间均匀点
        start = duration * 0.05
        end = duration * 0.95
        if num_frames == 1:
            timestamps = [duration * 0.5]
        else:
            step = (end - start) / (num_frames - 1)
            timestamps = [round(start + i * step, 2) for i in range(num_frames)]

    frames: list[Path] = []
    total = len(timestamps)
    for idx, ts in enumerate(timestamps, 1):
        out_jpg = kf_dir / f"kf_{idx:02d}_{ts:.1f}s.jpg"
        cmd = [
            "ffmpeg", "-y", "-ss", str(ts), "-i", str(video_path),
            "-frames:v", "1",
            "-vf", "scale='min(1024,iw)':'min(1024,ih)':force_original_aspect_ratio=decrease",
            "-q:v", "4",
            str(out_jpg),
        ]
        p = subprocess.run(cmd, capture_output=True, text=True)
        if p.returncode == 0 and out_jpg.exists() and out_jpg.stat().st_size > 0:
            frames.append(out_jpg)
            if on_frame:
                on_frame(idx, total, [f.name for f in frames])
    return frames


def probe_audio_info(video_path: Path, srt_text: str = "", transcript: str = "") -> dict:
    """用 ffprobe + ffmpeg 提取音频基础参数与语速节奏，供配音/BGM 分析参考"""
    out = {"has_audio": False, "mean_volume": None, "max_volume": None, "chars_per_sec": None}
    cmd = [
        "ffprobe", "-v", "error",
        "-select_streams", "a:0",
        "-show_entries", "stream=codec_name,sample_rate,channels:format=duration",
        "-of", "json",
        str(video_path),
    ]
    p = subprocess.run(cmd, capture_output=True, text=True)
    if p.returncode == 0:
        data = json.loads(p.stdout)
        streams = data.get("streams") or []
        if streams:
            st = streams[0]
            out["has_audio"] = True
            out["codec"] = st.get("codec_name")
            out["sample_rate"] = st.get("sample_rate")
            out["channels"] = st.get("channels")
            dur = float((data.get("format") or {}).get("duration") or 0.0)
            if dur > 0 and transcript:
                clean_len = len("".join(ch for ch in transcript if not ch.isspace()))
                out["chars_per_sec"] = round(clean_len / dur, 2)

    if out["has_audio"]:
        vol = subprocess.run(
            ["ffmpeg", "-i", str(video_path), "-af", "volumedetect", "-f", "null", "-"],
            capture_output=True,
            text=True,
        )
        for line in vol.stderr.splitlines():
            if "mean_volume:" in line:
                out["mean_volume"] = line.split("mean_volume:", 1)[1].strip()
            elif "max_volume:" in line:
                out["max_volume"] = line.split("max_volume:", 1)[1].strip()
    return out


def build_prompt_instruction(title: str, transcript: str, srt_text: str, info: dict, audio_info: dict, target_style: str) -> str:
    aspect = "未知"
    if info.get("width") and info.get("height"):
        w, h = info["width"], info["height"]
        aspect = f"{w}x{h} ({'竖屏 9:16' if h > w else '横屏 16:9' if w > h else '方形 1:1'})"
    dur = f"{info.get('duration', 0):.1f} 秒"
    style_desc = STYLE_INSTRUCTIONS.get(target_style, STYLE_INSTRUCTIONS["general"])

    audio_desc = "无音轨"
    if audio_info.get("has_audio"):
        parts = [f"声道={audio_info.get('channels')}", f"采样率={audio_info.get('sample_rate')}Hz"]
        if audio_info.get("mean_volume"):
            parts.append(f"平均响度={audio_info['mean_volume']}")
        if audio_info.get("max_volume"):
            parts.append(f"峰值响度={audio_info['max_volume']}")
        if audio_info.get("chars_per_sec") is not None:
            parts.append(f"平均语速≈{audio_info['chars_per_sec']} 字/秒")
        audio_desc = "，".join(parts)

    return f"""你是一位资深的短视频爆款导演、视听剪辑师与 AI 视频提示词工程师（精通可灵 Kling、即梦 Seedance、Veo、Sora、Runway，以及 AI 配音与 Suno/Udio 音乐生成）。
请仔细观察按时间顺序提供的这组视频关键帧截图，结合以下视频元信息、口播文案、时间轴字幕与音频特征，输出一套**可直接复刻的 AI 视频提示词 + 配音/BGM 方案 + 爆款吸引点深度拉片分析**。

【视频基础信息】
- 时长：{dur}
- 画幅分辨率：{aspect}
- 音频特征：{audio_desc}
- 原始标题/简介：{title or '（无）'}
- 口播文案全文：{(transcript or '（无）')[:1200]}
- SRT 字幕时间轴参考（用于判断语速停顿与镜头切换节奏）：
{(srt_text or '（无）')[:1200]}

【目标优化方向】
{style_desc}

请严格按以下 Markdown 结构输出（直接给干货，避免空洞套话）：

## 1. 视觉风格与镜头语言拆解
- **画面风格与质感**：（如写实电影感、国风工笔、胶片颗粒、3D 渲染等）
- **色彩与光影**：（主色调、布光方式、色温对比）
- **主体与场景设定**：（人物/物体外观、服装道具、核心环境）
- **镜头与剪辑节奏**：（景别变化、运镜方式、与口播/音乐的卡点节奏）

## 2. 一键复用主提示词（中文 · 适用可灵 / 即梦）
（输出一段完整连贯、画面感极强的中文视频生成提示词，可直接粘贴生成）

## 3. 一键复用主提示词（English · 适用 Veo / Sora / Runway）
（输出一段电影级英文视频生成提示词，包含 subject, action, camera movement, lighting, color grading, quality tags）

## 4. 分镜级提示词拆解（Shot-by-Shot）
按时间顺序拆解为 3~6 个核心镜头，每个镜头给出：
- **镜头名称与大致时段**
- **景别 & 运镜**
- **中文 Prompt**
- **English Prompt**

## 5. 配音（人声）与背景音乐（BGM）拆解
- **配音音色与演绎分析**：判断最契合本片的配音人设（性别、年龄感、音色质感如温润/磁性/清亮/沉稳）、情绪起伏、语速与留白停顿节奏，并给出一段可直接用于 **AudioSmith / TTS 音色设计** 的中文音色与演绎描述词。
- **背景音乐（BGM）与环境音效（SFX）**：分析应搭配的曲风、主奏乐器（如古筝/箫/钢琴/弦乐/氛围合成器等）、情绪曲线（开头铺垫 → 中段递进 → 结尾余韵）、人声与 BGM 的混音响度建议，以及点睛的环境音效（风声/水声/翻书声等）。
- **AI 音乐生成提示词（适用 Suno / Udio）**：给出 1 段可直接复制的英文 Music Prompt（含 genre, instruments, mood, tempo/BPM, production tags）。

## 6. 爆款吸引点与深度拉片复盘（为什么好看 & 怎么借鉴）
- **前 3 秒黄金钩子（Hook）**：分析封面/首帧视觉冲击、标题悬念与开头第一句文案是如何瞬间抓住注意力的。
- **核心亮点与做得好的地方**：拆解本视频最出彩的 3~5 个点（如视听反差、意境营造、文案金句、节奏留白、情绪价值、信息密度等）。
- **可复用的爆款公式与优化建议**：总结这套内容模型如何迁移到其他选题，以及如果自己重拍/用 AI 重制，哪 1~2 个细节可以做得更惊艳。
"""


def call_openai_compat(cfg: dict, instruction: str, frames: list[Path], on_stream=None) -> tuple[str, str]:
    base_url = (cfg.get("base_url") or "https://api.openai.com/v1").rstrip("/")
    api_key = cfg["api_key"].strip()
    model = cfg["model"].strip()

    content = [{"type": "text", "text": instruction}]
    for f in frames:
        b64 = base64.b64encode(f.read_bytes()).decode("ascii")
        content.append({
            "type": "image_url",
            "image_url": {"url": f"data:image/jpeg;base64,{b64}"},
        })

    payload = {
        "model": model,
        "messages": [{"role": "user", "content": content}],
        "temperature": 0.4,
        "stream": True,
    }
    req = urllib.request.Request(
        f"{base_url}/chat/completions",
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
            "Accept": "text/event-stream",
        },
        method="POST",
    )
    full_content = []
    full_reasoning = []
    try:
        with urllib.request.urlopen(req, timeout=180) as resp:
            ctype = resp.headers.get("Content-Type", "")
            if "text/event-stream" not in ctype and "application/json" in ctype:
                data = json.loads(resp.read().decode("utf-8"))
                msg = data["choices"][0]["message"]
                return (msg.get("content") or "").strip(), (msg.get("reasoning_content") or "").strip()

            for raw_line in resp:
                line = raw_line.decode("utf-8", errors="ignore").strip()
                if not line or not line.startswith("data:"):
                    continue
                data_str = line[5:].strip()
                if data_str == "[DONE]":
                    break
                try:
                    chunk = json.loads(data_str)
                except Exception:
                    continue
                choices = chunk.get("choices") or []
                if not choices:
                    continue
                delta = choices[0].get("delta") or {}
                r_tok = delta.get("reasoning_content") or ""
                c_tok = delta.get("content") or ""
                if r_tok:
                    full_reasoning.append(r_tok)
                if c_tok:
                    full_content.append(c_tok)
                if on_stream and (r_tok or c_tok):
                    on_stream("".join(full_content), "".join(full_reasoning))
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", errors="ignore")[:500]
        raise RuntimeError(f"模型接口返回 HTTP {e.code}: {detail}")

    return "".join(full_content).strip(), "".join(full_reasoning).strip()


def call_gemini_native(cfg: dict, instruction: str, frames: list[Path]) -> str:
    base_url = (cfg.get("base_url") or "https://generativelanguage.googleapis.com").rstrip("/")
    api_key = cfg["api_key"].strip()
    model = cfg["model"].strip()

    parts = [{"text": instruction}]
    for f in frames:
        b64 = base64.b64encode(f.read_bytes()).decode("ascii")
        parts.append({
            "inline_data": {"mime_type": "image/jpeg", "data": b64},
        })

    payload = {
        "contents": [{"role": "user", "parts": parts}],
        "generationConfig": {"temperature": 0.4},
    }
    url = f"{base_url}/v1beta/models/{model}:generateContent?key={api_key}"
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            data = json.loads(resp.read().decode("utf-8"))
            return data["candidates"][0]["content"]["parts"][0]["text"].strip()
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", errors="ignore")[:500]
        raise RuntimeError(f"Gemini 接口返回 HTTP {e.code}: {detail}")


def extract_video_prompt(item_dir: Path, target_style: str = "general", num_frames: int = 6, on_progress=None) -> dict:
    def emit(**kwargs):
        if on_progress:
            on_progress(kwargs)

    video_path = item_dir / "video.mp4"
    if not video_path.exists():
        raise RuntimeError("该条记录没有本地 video.mp4 文件，无法抽帧反推提示词。")

    emit(stage="1/3 正在读取视频元信息与口播文案…")
    meta_file = item_dir / "meta.json"
    title = ""
    if meta_file.exists():
        meta = json.loads(meta_file.read_text(encoding="utf-8", errors="ignore"))
        title = meta.get("title") or meta.get("description") or ""

    txt_file = item_dir / "transcript.txt"
    transcript = txt_file.read_text(encoding="utf-8", errors="ignore").strip() if txt_file.exists() else ""
    srt_file = item_dir / "transcript.srt"
    srt_text = srt_file.read_text(encoding="utf-8", errors="ignore").strip() if srt_file.exists() else ""

    info = probe_video_info(video_path)
    audio_info = probe_audio_info(video_path, srt_text=srt_text, transcript=transcript)
    emit(stage=f"2/3 正在抽取关键帧 (0/{num_frames})…")

    def on_frame(idx, total, names):
        emit(stage=f"2/3 正在抽取关键帧 ({idx}/{total})…", keyframe_names=names)

    frames = extract_keyframes(video_path, item_dir, num_frames=num_frames, on_frame=on_frame)
    if not frames:
        raise RuntimeError("ffmpeg 抽帧失败，请检查视频文件是否完整。")

    cfg = load_llm_config()
    if not cfg.get("api_key") or not cfg.get("model"):
        raise RuntimeError("尚未配置多模态 AI 模型 API Key。请点击右上角「AI 模型配置」填入任意视觉大模型接口（如 Gemini / 硅基流动 Qwen3-VL / 百炼 / OpenAI）。")

    model_name = cfg["model"]
    emit(stage=f"3/3 已发送 {len(frames)} 张关键帧给 {model_name}，等待模型首字响应…", keyframe_names=[f.name for f in frames])

    instruction = build_prompt_instruction(title, transcript, srt_text, info, audio_info, target_style)
    provider = cfg.get("provider", "openai_compat")
    reasoning_md = ""
    if provider == "gemini":
        result_md = call_gemini_native(cfg, instruction, frames)
    else:
        def on_stream(partial_c, partial_r):
            if partial_c:
                stage_txt = f"3/3 {model_name} 正在流式生成提示词（已输出 {len(partial_c)} 字）…"
            else:
                stage_txt = f"3/3 {model_name} 正在深度推理画面细节（已思考 {len(partial_r)} 字）…"
            emit(stage=stage_txt, partial_md=partial_c, partial_reasoning=partial_r)

        result_md, reasoning_md = call_openai_compat(cfg, instruction, frames, on_stream=on_stream)

    out_md = item_dir / "video_prompt.md"
    out_md.write_text(result_md, encoding="utf-8")
    if reasoning_md:
        (item_dir / "video_prompt_reasoning.txt").write_text(reasoning_md, encoding="utf-8")

    return {
        "prompt_md": result_md,
        "reasoning": reasoning_md,
        "prompt_file": str(out_md),
        "keyframes": [f.name for f in frames],
    }
