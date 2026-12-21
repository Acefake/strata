#!/usr/bin/env python3
"""
统一短视频解析工具（抖音 + 微信视频号）
功能：
1. 自动识别分享链接或分享文案中的抖音 / 微信视频号链接
2. 下载无水印 MP4 视频 + 提取标题/元数据 (meta.json)
3. 自动调用本机 AudioSmith (127.0.0.1:3901) 提取口播文案 (transcript.txt & transcript.srt)
"""

import argparse
from file_lock import exclusive
from contextlib import ExitStack
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
DOUYIN_CDP_SCRIPT = BASE_DIR / "douyin_cdp.mjs"
SPH_BIN = BASE_DIR / "sph.py"
DEFAULT_OUT = Path.home() / "Downloads/video-parser"
AUDIOSMITH_BASE = "http://127.0.0.1:3901"
_DIRECT_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))

STEM_FILENAMES = {
    "clean": "vocals_clean.wav",
    "vocals": "vocals.wav",
    "background": "background.wav",
}


def _audiosmith_request(
    method: str,
    path: str,
    payload: dict | None = None,
    timeout: float = 30.0,
) -> tuple[int, dict]:
    """直连本机 AudioSmith REST API（绕过系统代理）"""
    url = f"{AUDIOSMITH_BASE}{path}"
    headers = {"Accept": "application/json"}
    body = None
    if method.upper() != "GET":
        headers["X-AudioSmith-Request"] = "1"
    if payload is not None:
        headers["Content-Type"] = "application/json"
        body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=body, headers=headers, method=method.upper())
    try:
        with _DIRECT_OPENER.open(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="ignore")
            return resp.status, (json.loads(raw) if raw else {})
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", errors="ignore")
        try:
            err_data = json.loads(raw) if raw else {}
        except Exception:
            err_data = {"raw": raw}
        return e.code, err_data


def _extract_audiosmith_error(status: int, data: dict) -> str:
    err = data.get("error") if isinstance(data, dict) else None
    code = ""
    msg = ""
    if isinstance(err, dict):
        code = err.get("code") or ""
        msg = err.get("message") or ""
    elif isinstance(err, str):
        msg = err
    if not msg and isinstance(data, dict):
        msg = data.get("message") or data.get("raw") or ""
    if code == "model_not_downloaded":
        return f"AudioSmith 尚未下载人声分离所需模型（{msg or 'htdemucs / deepfilternet-v3'}）。"
    if code == "licence_required":
        return f"请在 AudioSmith「设置 → 模型」中先同意模型许可（{msg}）。"
    if code in ("engine_unavailable", "busy"):
        return f"AudioSmith 引擎暂时不可用或正忙（{msg or code}），请稍后重试。"
    return f"AudioSmith 接口错误 (HTTP {status}{f'/{code}' if code else ''}): {msg or '未知错误'}"


def detect_platform(text: str) -> tuple[str, str]:
    """返回 (platform, raw_input_or_url)"""
    t = text.strip()
    if re.search(r"(weixin\.qq\.com/sph/|channels\.weixin\.qq\.com/finder-preview)", t):
        return "shipinhao", t
    if re.search(r"(v\.douyin\.com|douyin\.com|iesdouyin\.com)", t):
        return "douyin", t
    raise ValueError("未能识别链接平台，目前支持抖音 (douyin.com / v.douyin.com) 和微信视频号 (weixin.qq.com/sph/...)。")


def check_audiosmith() -> bool:
    try:
        status, data = _audiosmith_request("GET", "/health", timeout=2.0)
        return status == 200 and data.get("status") == "ok"
    except Exception:
        return False


def extract_full_audio(video_path: Path, out_dir: Path, force: bool = False) -> dict:
    """用 ffmpeg 提取并保留原视频完整音轨（audio.m4a，优先无损直拷 AAC）"""
    video_path = Path(video_path)
    out_dir = Path(out_dir)
    if not video_path.exists():
        return {"status": "failed", "reason": f"未找到视频文件: {video_path}"}

    audio_file = out_dir / "audio.m4a"
    if not force and audio_file.exists() and audio_file.stat().st_size > 1024:
        return {
            "status": "ok",
            "file": str(audio_file),
            "size": audio_file.stat().st_size,
            "cached": True,
        }

    # 先检测是否包含音轨及编码格式
    try:
        probe = subprocess.run(
            [
                "ffprobe", "-v", "error",
                "-select_streams", "a:0",
                "-show_entries", "stream=codec_name",
                "-of", "csv=p=0",
                str(video_path),
            ],
            capture_output=True,
            text=True,
            timeout=30,
        )
    except subprocess.TimeoutExpired:
        return {"status": "failed", "reason": "ffprobe 检测音轨超时"}
    codec = (probe.stdout or "").strip().splitlines()
    audio_codec = codec[0].strip().lower() if codec else ""
    if probe.returncode == 0 and not audio_codec:
        return {"status": "no_audio", "reason": "原视频不包含音轨"}

    tmp_file = out_dir / ".audio.m4a.tmp"
    tmp_file.unlink(missing_ok=True)

    commands = []
    if audio_codec == "aac":
        commands.append([
            "ffmpeg", "-y", "-i", str(video_path),
            "-vn", "-c:a", "copy", "-movflags", "+faststart",
            "-f", "ipod", str(tmp_file),
        ])
    commands.append([
        "ffmpeg", "-y", "-i", str(video_path),
        "-vn", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart",
        "-f", "ipod", str(tmp_file),
    ])

    last_err = ""
    for cmd in commands:
        try:
            res = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
        except subprocess.TimeoutExpired:
            tmp_file.unlink(missing_ok=True)
            last_err = "ffmpeg 提取音轨超时"
            continue
        if res.returncode == 0 and tmp_file.exists() and tmp_file.stat().st_size > 256:
            tmp_file.replace(audio_file)
            return {
                "status": "ok",
                "file": str(audio_file),
                "size": audio_file.stat().st_size,
                "codec": "copy" if "-c:a" in cmd and "copy" in cmd else "aac_192k",
            }
        last_err = (res.stderr or "").strip()[-300:]
        tmp_file.unlink(missing_ok=True)

    if "does not contain any stream" in last_err or "Output file #0 does not contain" in last_err:
        return {"status": "no_audio", "reason": "原视频不包含音轨"}
    return {"status": "failed", "reason": f"ffmpeg 提取完整音轨失败: {last_err}"}


def separate_audio_stems(
    video_path: Path,
    out_dir: Path,
    on_progress=None,
    timeout_sec: int = 600,
) -> dict:
    """调用本机 AudioSmith 分离人声/降噪人声/背景音三轨（HTDemucs + DeepFilterNet 3）"""
    video_path = Path(video_path).resolve()
    out_dir = Path(out_dir)
    if not video_path.exists():
        return {"status": "failed", "reason": f"未找到视频文件: {video_path}"}

    if not check_audiosmith():
        return {
            "status": "skipped",
            "reason": "AudioSmith 本地 API (127.0.0.1:3901) 未就绪，请打开 AudioSmith 并开启「设置 → 集成 → 运行本地 API」后重试。",
        }

    def emit(stage: str, progress: float | None = None):
        if on_progress:
            info = {"stage": stage}
            if progress is not None:
                info["progress"] = round(max(0.0, min(1.0, float(progress))) * 100)
            on_progress(info)

    # 优先用完整音轨并暂存至 /tmp，避免 macOS TCC 阻止 AudioSmith 读取 ~/Downloads 目录
    source_media = out_dir / "audio.m4a"
    if not (source_media.exists() and source_media.stat().st_size > 256):
        audio_res = extract_full_audio(video_path, out_dir)
        if audio_res.get("status") == "no_audio":
            return {"status": "failed", "reason": audio_res.get("reason") or "原视频不包含音轨"}
        if audio_res.get("status") == "ok":
            source_media = Path(audio_res["file"])
        else:
            source_media = video_path

    tmp_dir = Path(tempfile.mkdtemp(prefix="video_parser_iso_"))
    safe_stem = re.sub(r"[^A-Za-z0-9._-]+", "_", out_dir.name).strip("_") or "audio"
    staged_input = tmp_dir / f"{safe_stem}{source_media.suffix or '.m4a'}"

    try:
        shutil.copy2(source_media, staged_input)
        emit("正在提交 AudioSmith 人声分离任务…", 0.02)
        try:
            status, iso = _audiosmith_request(
                "POST",
                "/api/isolations",
                {"path": str(staged_input)},
                timeout=30.0,
            )
        except Exception as e:
            return {"status": "failed", "reason": f"连接 AudioSmith 失败: {e}"}

        if status not in (200, 201, 202):
            return {"status": "failed", "reason": _extract_audiosmith_error(status, iso)}

        isolation_id = iso.get("isolation_id")
        job_id = iso.get("job_id")
        if not isolation_id or not job_id:
            return {"status": "failed", "reason": f"AudioSmith 返回缺少 isolation_id/job_id: {iso}"}

        deadline = time.time() + timeout_sec
        stage_labels = {
            "queued": "已在 AudioSmith 队列等待…",
            "loading": "正在加载人声分离模型…",
            "separating": "正在分离人声与背景音（HTDemucs）…",
            "denoising": "正在对人声进行降噪处理（DeepFilterNet 3）…",
            "enhancing": "正在对人声进行降噪处理（DeepFilterNet 3）…",
            "saving": "正在导出分轨音频…",
        }

        while True:
            remaining = deadline - time.time()
            if remaining <= 0:
                return {"status": "failed", "reason": "人声分离超时（超过 10 分钟），请在 AudioSmith 任务列表查看状态。"}
            wait_s = min(10, max(1, int(remaining)))
            try:
                j_status, job = _audiosmith_request("GET", f"/api/jobs/{job_id}?wait={wait_s}", timeout=wait_s + 10.0)
            except Exception as e:
                return {"status": "failed", "reason": f"查询分离任务进度失败: {e}"}

            if j_status != 200:
                return {"status": "failed", "reason": _extract_audiosmith_error(j_status, job)}

            state = (job.get("state") or "").lower()
            raw_stage = (job.get("stage") or state or "").lower()
            prog = job.get("progress")
            label = stage_labels.get(raw_stage) or (
                f"正在分离人声与背景音（{job.get('stage') or state}）…"
            )
            if state in ("queued", "running", "pending"):
                emit(label, prog if isinstance(prog, (int, float)) else None)
                continue

            if job.get("done") or state in ("succeeded", "done", "completed", "failed", "cancelled", "canceled"):
                if state in ("failed", "cancelled", "canceled"):
                    err_msg = job.get("error") or job.get("error_code") or f"任务状态为 {state}"
                    return {"status": "failed", "reason": f"AudioSmith 人声分离失败: {err_msg}"}
                break

        emit("正在保存三轨音频到本地目录…", 0.96)
        try:
            r_status, iso_done = _audiosmith_request("GET", f"/api/isolations/{isolation_id}", timeout=15.0)
        except Exception as e:
            return {"status": "failed", "reason": f"读取分离结果失败: {e}"}

        if r_status != 200:
            return {"status": "failed", "reason": _extract_audiosmith_error(r_status, iso_done)}

        if (iso_done.get("state") or "").lower() == "failed":
            return {
                "status": "failed",
                "reason": f"AudioSmith 人声分离失败: {iso_done.get('error') or iso_done.get('error_code') or '未知错误'}",
            }

        saved: dict[str, dict] = {}
        for stem in iso_done.get("stems") or []:
            name = stem.get("name")
            src_str = stem.get("file")
            dest_name = STEM_FILENAMES.get(name)
            if not dest_name or not src_str:
                continue
            src = Path(src_str)
            if not src.exists():
                continue
            dest = out_dir / dest_name
            tmp_dest = out_dir / f".{dest_name}.tmp"
            shutil.copy2(src, tmp_dest)
            tmp_dest.replace(dest)
            saved[name] = {
                "file": str(dest),
                "filename": dest_name,
                "size": dest.stat().st_size,
                "about": stem.get("about") or "",
            }

        if not saved:
            return {"status": "failed", "reason": "AudioSmith 已完成但未返回可用的分轨 WAV 文件。"}

        emit("人声与背景三轨分离完成", 1.0)
        return {
            "status": "ok",
            "engine": "audiosmith",
            "isolation_id": isolation_id,
            "duration": iso_done.get("duration"),
            "warnings": iso_done.get("warnings") or [],
            "stems": saved,
        }
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


def transcribe_with_audiosmith(video_path: Path, out_dir: Path) -> dict:
    """用 ffmpeg 提取临时低码率音轨并调用本机 AudioSmith 转写为 txt 和 srt"""
    if not check_audiosmith():
        return {
            "status": "skipped",
            "reason": "AudioSmith 本地 API (127.0.0.1:3901) 未就绪，请打开 AudioSmith 并开启「设置 → 集成 → 运行本地 API」后重试。",
        }

    audio_path = out_dir / ".asr_tmp.mp3"
    cmd_ff = [
        "ffmpeg", "-y", "-i", str(video_path),
        "-vn", "-ac", "1", "-ar", "16000", "-b:a", "64k",
        str(audio_path),
    ]
    try:
        res = subprocess.run(cmd_ff, capture_output=True, text=True, timeout=120)
    except subprocess.TimeoutExpired:
        audio_path.unlink(missing_ok=True)
        return {"status": "failed", "reason": "ffmpeg 提取转写音轨超时"}
    if res.returncode != 0:
        return {"status": "failed", "reason": f"ffmpeg 提取音轨失败: {res.stderr[-300:]}"}

    txt_path = out_dir / "transcript.txt"
    srt_path = out_dir / "transcript.srt"

    def call_asr(fmt: str, dest: Path) -> tuple[bool, str]:
        try:
            p = subprocess.run(
                [
                    "curl", "--noproxy", "*", "-sS", "-f",
                    f"{AUDIOSMITH_BASE}/v1/audio/transcriptions",
                    "-F", f"file=@{audio_path}",
                    "-F", f"response_format={fmt}",
                    "-o", str(dest),
                ],
                capture_output=True,
                text=True,
                timeout=240,
            )
        except subprocess.TimeoutExpired:
            return False, "AudioSmith 转写超时"
        return p.returncode == 0, p.stderr.strip()

    ok_txt, err_txt = call_asr("text", txt_path)
    ok_srt, err_srt = call_asr("srt", srt_path)

    # 清理临时转写音轨
    audio_path.unlink(missing_ok=True)

    if ok_txt:
        text_content = txt_path.read_text(encoding="utf-8", errors="ignore").strip()
        return {
            "status": "ok",
            "engine": "audiosmith",
            "transcript_txt": str(txt_path),
            "transcript_srt": str(srt_path) if ok_srt else None,
            "text_preview": text_content[:300],
        }
    return {
        "status": "failed",
        "reason": f"AudioSmith 转写失败: {err_txt or err_srt}",
    }


def find_node() -> str:
    found = os.getenv("STRATA_NODE") or shutil.which("node")
    if found:
        return found
    for cand in ("/opt/homebrew/opt/node@24/bin/node", "/opt/homebrew/bin/node", "/usr/local/bin/node"):
        if Path(cand).exists():
            return cand
    raise RuntimeError("未找到 node 可执行文件，无法运行抖音 CDP 解析器")


def download_file_with_fallback(urls: list[str], dest: Path, referer: str = "https://www.douyin.com/") -> bool:
    headers = {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        "Referer": referer,
    }
    last_err = None
    for u in urls:
        if not u:
            continue
        try:
            req = urllib.request.Request(u, headers=headers)
            with urllib.request.urlopen(req, timeout=60) as resp:
                if resp.status in (200, 206):
                    with dest.open("wb") as f:
                        while True:
                            chunk = resp.read(65536)
                            if not chunk:
                                break
                            f.write(chunk)
                    if dest.stat().st_size > 1024:
                        return True
        except Exception as e:
            last_err = e
    if last_err:
        raise RuntimeError(f"下载失败: {last_err}")
    return False


class DouyinBlocked(RuntimeError):
    pass


def handle_douyin(share_text: str, out_root: Path, meta_only: bool, locks=None) -> dict:
    """使用本机 Chrome Headless CDP 解析并下载抖音无水印视频（无需 Cookie）"""
    if not DOUYIN_CDP_SCRIPT.exists():
        raise RuntimeError(f"未找到抖音 CDP 解析脚本: {DOUYIN_CDP_SCRIPT}")

    node_bin = find_node()
    p = subprocess.run(
        [node_bin, str(DOUYIN_CDP_SCRIPT), share_text],
        capture_output=True,
        text=True,
        timeout=45,
    )
    if p.returncode != 0:
        err_raw = p.stderr.strip() or p.stdout.strip()
        try:
            failure = json.loads(err_raw.splitlines()[-1])
            err_msg = failure.get("error", err_raw)
            if failure.get("blocked"):
                raise DouyinBlocked(f"抖音解析受限: {err_msg}")
        except DouyinBlocked:
            raise
        except Exception:
            err_msg = err_raw
        raise RuntimeError(f"抖音解析失败: {err_msg}")

    info = json.loads(p.stdout.strip().splitlines()[-1])
    vid = info["video_id"]
    target_dir = out_root / f"douyin_{vid}"
    if not re.fullmatch(r"[0-9]{1,32}", str(vid)) or target_dir.resolve() != target_dir:
        raise ValueError("无效的视频目录")
    target_dir.mkdir(parents=True, exist_ok=True)

    if any(entry.is_symlink() for entry in target_dir.iterdir()):
        raise ValueError("视频目录不能包含符号链接")

    # Keep the resolved video locked through audio extraction and transcription.
    if locks is not None:
        lock = locks.enter_context((target_dir / ".parse.lock").open("a+b"))
        exclusive(lock.fileno())

    meta = {
        "platform": "douyin",
        "video_id": vid,
        "title": info["title"],
        "author": info.get("author", ""),
        "sec_uid": info.get("sec_uid"),
        "stats": info.get("stats", {}),
        "cover_url": info.get("cover_url"),
        "download_url": info["download_url"],
        "source_input": share_text,
    }

    cover_path = target_dir / "cover.jpg"
    if info.get("cover_url"):
        try:
            download_file_with_fallback([info["cover_url"]], cover_path)
        except Exception:
            cover_path.unlink(missing_ok=True)

    video_path = None
    if not meta_only:
        final_video = target_dir / "video.mp4"
        urls = info.get("download_urls") or [info["download_url"]]
        with tempfile.TemporaryDirectory(dir=target_dir) as staging:
            pending = Path(staging) / "video.mp4"
            if not download_file_with_fallback(urls, pending):
                raise RuntimeError("未下载到有效视频")
            pending.replace(final_video)
        video_path = str(final_video)

    meta_file = target_dir / "meta.json"
    meta_file.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")

    return {
        "platform": "douyin",
        "dir": str(target_dir),
        "video": video_path,
        "meta": str(meta_file),
        "cover": str(cover_path) if cover_path.exists() else None,
        "title": info["title"],
        "author": info.get("author", ""),
        "sec_uid": info.get("sec_uid"),
        "video_id": vid,
    }


def handle_shipinhao(share_text: str, out_root: Path, meta_only: bool) -> dict:
    """调用 sph-download 解析并下载微信视频号"""
    if not SPH_BIN.exists():
        raise RuntimeError(f"未找到 sph-download: {SPH_BIN}")

    sph_out = out_root / "shipinhao"
    sph_out.mkdir(parents=True, exist_ok=True)

    cmd = [sys.executable, "-B", "-X", "utf8", str(SPH_BIN), share_text, "--out", str(sph_out)]
    if meta_only:
        cmd.append("--meta-only")
    else:
        cmd.append("--save-frames")

    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
    except subprocess.TimeoutExpired:
        raise RuntimeError("视频号下载超时")
    # 退出码含义：0成功, 2无登录态(已存元数据), 3登录态失效, 4无视频(纯图文/已删)
    if p.returncode not in (0,):
        code_hints = {
            2: "尚未配置元宝登录态（已保存公开文案与封面）。请按说明将元宝 Cookie 保存至 ~/.config/sph-download/yuanbao.cookie。",
            3: "元宝登录态已失效，请重新更新 ~/.config/sph-download/yuanbao.cookie。",
            4: "该链接拿不到视频（可能是纯图文动态或已删除）。",
        }
        hint = code_hints.get(p.returncode, p.stderr.strip() or p.stdout.strip())
        raise RuntimeError(f"视频号下载未完成 (exit={p.returncode}): {hint}")

    from sphlib.resolve import parse_share_id
    latest_dir = sph_out / parse_share_id(share_text)
    if latest_dir.resolve() != latest_dir or not latest_dir.is_dir():
        raise RuntimeError("未找到本次视频号输出目录")

    meta_file = latest_dir / "meta.json"
    title = ""
    if meta_file.exists():
        meta_data = json.loads(meta_file.read_text(encoding="utf-8", errors="ignore"))
        title = meta_data.get("description") or meta_data.get("title") or ""

    video_file = latest_dir / "video.mp4"
    return {
        "platform": "shipinhao",
        "dir": str(latest_dir),
        "video": str(video_file) if video_file.exists() else None,
        "meta": str(meta_file) if meta_file.exists() else None,
        "cover": str(latest_dir / "cover.jpg") if (latest_dir / "cover.jpg").exists() else None,
        "title": title,
    }


def main():
    parser = argparse.ArgumentParser(description="解析抖音/微信视频号链接，下载无水印视频并提取文案与音轨")
    parser.add_argument("input", help="分享链接或包含链接的完整分享文案")
    parser.add_argument("--out", default=str(DEFAULT_OUT), help=f"输出根目录（默认: {DEFAULT_OUT}）")
    parser.add_argument("--meta-only", action="store_true", help="仅获取标题/元数据（不下载视频）")
    parser.add_argument("--no-transcribe", action="store_true", help="跳过语音转口播文案")
    parser.add_argument("--no-audio", action="store_true", help="跳过提取完整原声音轨")
    parser.add_argument("--separate-audio", action="store_true", help="调用本机 AudioSmith 拆分人声/降噪人声/背景音三轨")
    args = parser.parse_args()

    out_root = Path(args.out).expanduser().resolve()
    out_root.mkdir(parents=True, exist_ok=True)

    with ExitStack() as locks:
        parse_and_transcribe(args, out_root, locks)


def parse_and_transcribe(args, out_root, locks):
    platform, text = detect_platform(args.input)
    if platform == "douyin":
        result = handle_douyin(text, out_root, args.meta_only, locks)
    else:
        result = handle_shipinhao(text, out_root, args.meta_only)

    if not args.meta_only and result.get("video"):
        video_p = Path(result["video"])
        dir_p = Path(result["dir"])
        if not args.no_audio:
            result["audio"] = extract_full_audio(video_p, dir_p)
        else:
            result["audio"] = {"status": "skipped", "reason": "--no-audio"}

        if not args.no_transcribe:
            result["transcribe"] = transcribe_with_audiosmith(video_p, dir_p)
        else:
            result["transcribe"] = {"status": "skipped", "reason": "--no-transcribe"}

        if args.separate_audio:
            result["stems"] = separate_audio_stems(video_p, dir_p)
    else:
        result["audio"] = {"status": "skipped", "reason": "meta-only"}
        result["transcribe"] = {"status": "skipped", "reason": "meta-only 或 --no-transcribe"}

    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        failure = {"error": str(e)}
        if isinstance(e, DouyinBlocked):
            failure["blocked"] = True
        print(json.dumps(failure, ensure_ascii=False), file=sys.stderr)
        sys.exit(1)
