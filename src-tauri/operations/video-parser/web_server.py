"""Studio parsing tasks. Only the stdio worker and local analysis adapter call this module."""
import contextlib
import re
import author_analyzer as authors
import json
import os
import subprocess
import sys
import threading
import time
import uuid
from pathlib import Path

from prompt_extractor import (
    extract_video_prompt,
)
from video_parse import (
    STEM_FILENAMES,
    _audiosmith_request,
    extract_full_audio,
    separate_audio_stems,
)

BASE_DIR = Path(__file__).resolve().parent
PARSE_SCRIPT = BASE_DIR / "video_parse.py"
OUT_ROOT = Path.home() / "Downloads/video-parser"
DOUYIN_PROFILE_DIR = Path.home() / ".config/video-parser/douyin-chrome-profile"
TASKS: dict[str, dict] = {}
TASKS_LOCK = threading.Lock()
DOUYIN_CDP_LOCK = threading.Lock()


def check_audiosmith() -> dict:
    try:
        status, data = _audiosmith_request("GET", "/health", timeout=1.5)
        if status == 200 and data.get("status") == "ok":
            separate_ready = None
            try:
                m_status, m_data = _audiosmith_request("GET", "/api/models", timeout=1.5)
                if m_status == 200:
                    models = m_data if isinstance(m_data, list) else (m_data.get("models") or m_data.get("data") or [])
                    by_id = {m.get("id"): m for m in models if isinstance(m, dict)}
                    ht = by_id.get("htdemucs")
                    df = by_id.get("deepfilternet-v3")
                    if ht is not None:
                        separate_ready = bool(ht.get("downloaded")) and (df is None or bool(df.get("downloaded")))
            except Exception:
                pass
            return {
                "online": True,
                "version": data.get("version"),
                "separate_ready": separate_ready,
            }
    except Exception:
        pass
    return {"online": False, "version": None, "separate_ready": False}


def douyin_profile_configured() -> bool:
    profile = os.environ.get("DOUYIN_PROFILE_DIR", "").strip()
    return profile not in ("none", "0") and (Path(profile or DOUYIN_PROFILE_DIR) / "Default").is_dir()


def read_item_summary(item_dir: Path) -> dict | None:
    meta_file = item_dir / "meta.json"
    if not meta_file.exists():
        return None
    try:
        meta = json.loads(meta_file.read_text(encoding="utf-8", errors="ignore"))
    except Exception:
        meta = {}

    rel = item_dir.relative_to(OUT_ROOT).as_posix()
    video_file = item_dir / "video.mp4"
    cover_file = item_dir / "cover.jpg"
    txt_file = item_dir / "transcript.txt"
    srt_file = item_dir / "transcript.srt"

    platform = meta.get("platform")
    if not platform:
        platform = "shipinhao" if rel.startswith("shipinhao/") else "douyin"

    title = meta.get("title") or meta.get("description") or item_dir.name
    author = meta.get("author") or meta.get("nickname") or ""
    if isinstance(author, dict):
        author = author.get("nickname") or author.get("name") or ""

    transcript_txt = txt_file.read_text(encoding="utf-8", errors="ignore").strip() if txt_file.exists() else ""
    transcript_srt = srt_file.read_text(encoding="utf-8", errors="ignore").strip() if srt_file.exists() else ""
    prompt_file = item_dir / "video_prompt.md"
    video_prompt = prompt_file.read_text(encoding="utf-8", errors="ignore").strip() if prompt_file.exists() else ""
    reasoning_file = item_dir / "video_prompt_reasoning.txt"
    video_prompt_reasoning = reasoning_file.read_text(encoding="utf-8", errors="ignore").strip() if reasoning_file.exists() else ""
    kf_dir = item_dir / "keyframes"
    keyframes = (
        [f"/files/{rel}/keyframes/{p.name}" for p in sorted(kf_dir.glob("kf_*.jpg"))]
        if kf_dir.exists()
        else []
    )
    audio_file = item_dir / "audio.m4a"
    has_audio = audio_file.exists() and audio_file.stat().st_size > 256
    stems_info: dict[str, dict | None] = {}
    has_stems = False
    for key, fname in STEM_FILENAMES.items():
        p = item_dir / fname
        if p.exists() and p.stat().st_size > 256:
            stems_info[key] = {
                "url": f"/files/{rel}/{fname}",
                "filename": fname,
                "size": p.stat().st_size,
            }
            has_stems = True
        else:
            stems_info[key] = None

    return {
        "id": rel,
        "platform": platform,
        "title": title,
        "author": author,
        "dir": str(item_dir),
        "mtime": item_dir.stat().st_mtime,
        "has_video": video_file.exists(),
        "video_url": f"/files/{rel}/video.mp4" if video_file.exists() else None,
        "cover_url": f"/files/{rel}/cover.jpg" if cover_file.exists() else None,
        "has_audio": has_audio,
        "audio_url": f"/files/{rel}/audio.m4a" if has_audio else None,
        "audio_size": audio_file.stat().st_size if has_audio else 0,
        "has_stems": has_stems,
        "stems": stems_info,
        "has_transcript": bool(transcript_txt),
        "transcript_txt": transcript_txt,
        "transcript_srt": transcript_srt,
        "transcript_txt_url": f"/files/{rel}/transcript.txt" if txt_file.exists() else None,
        "transcript_srt_url": f"/files/{rel}/transcript.srt" if srt_file.exists() else None,
        "has_prompt": bool(video_prompt),
        "video_prompt": video_prompt,
        "video_prompt_reasoning": video_prompt_reasoning,
        "video_prompt_url": f"/files/{rel}/video_prompt.md" if prompt_file.exists() else None,
        "keyframes": keyframes,
        "meta": meta,
    }


def run_extract_prompt_task(task_id: str, item_dir: Path, target_style: str, num_frames: int):
    started_at = time.time()
    rel = item_dir.relative_to(OUT_ROOT).as_posix()
    with TASKS_LOCK:
        TASKS[task_id]["status"] = "running"
        TASKS[task_id]["started_at"] = started_at
        TASKS[task_id]["stage"] = f"准备抽取 {num_frames} 张关键帧…"

    def on_progress(info: dict):
        with TASKS_LOCK:
            t = TASKS[task_id]
            t["elapsed"] = round(time.time() - started_at, 1)
            if "stage" in info:
                t["stage"] = info["stage"]
            if "partial_md" in info:
                t["partial_md"] = info["partial_md"]
            if "partial_reasoning" in info:
                t["partial_reasoning"] = info["partial_reasoning"]
            if "keyframe_names" in info:
                t["keyframes"] = [f"/files/{rel}/keyframes/{n}" for n in info["keyframe_names"]]

    try:
        extract_video_prompt(item_dir, target_style=target_style, num_frames=num_frames, on_progress=on_progress)
        summary = read_item_summary(item_dir)
        with TASKS_LOCK:
            TASKS[task_id]["status"] = "done"
            TASKS[task_id]["elapsed"] = round(time.time() - started_at, 1)
            TASKS[task_id]["item"] = summary
            TASKS[task_id]["finished_at"] = time.time()
    except Exception as e:
        with TASKS_LOCK:
            TASKS[task_id]["status"] = "error"
            TASKS[task_id]["elapsed"] = round(time.time() - started_at, 1)
            TASKS[task_id]["error"] = str(e)
            TASKS[task_id]["finished_at"] = time.time()


def run_extract_audio_task(task_id: str, item_dir: Path, separate: bool):
    started_at = time.time()
    video_file = item_dir / "video.mp4"
    with TASKS_LOCK:
        TASKS[task_id]["status"] = "running"
        TASKS[task_id]["started_at"] = started_at
        TASKS[task_id]["stage"] = "正在提取原视频完整音轨…"

    def on_progress(info: dict):
        with TASKS_LOCK:
            t = TASKS[task_id]
            t["elapsed"] = round(time.time() - started_at, 1)
            if "stage" in info:
                t["stage"] = info["stage"]
            if "progress" in info:
                t["progress"] = info["progress"]

    try:
        if not video_file.exists():
            raise RuntimeError("当前记录没有本地 video.mp4 文件，无法提取音轨。")

        audio_res = extract_full_audio(video_file, item_dir)
        if audio_res.get("status") == "no_audio":
            raise RuntimeError(audio_res.get("reason") or "原视频不包含音轨。")
        if audio_res.get("status") != "ok":
            raise RuntimeError(audio_res.get("reason") or "完整音轨提取失败。")

        stems_res = None
        if separate:
            stems_res = separate_audio_stems(video_file, item_dir, on_progress=on_progress)
            if stems_res.get("status") != "ok":
                raise RuntimeError(stems_res.get("reason") or "AudioSmith 人声分离失败。")

        summary = read_item_summary(item_dir)
        with TASKS_LOCK:
            TASKS[task_id]["status"] = "done"
            TASKS[task_id]["elapsed"] = round(time.time() - started_at, 1)
            TASKS[task_id]["audio"] = audio_res
            TASKS[task_id]["stems"] = stems_res
            TASKS[task_id]["item"] = summary
            TASKS[task_id]["finished_at"] = time.time()
    except Exception as e:
        with TASKS_LOCK:
            TASKS[task_id]["status"] = "error"
            TASKS[task_id]["elapsed"] = round(time.time() - started_at, 1)
            TASKS[task_id]["error"] = str(e)
            TASKS[task_id]["finished_at"] = time.time()


INSIGHT_SLOTS = threading.BoundedSemaphore(3)
_VIDEO_LOCKS = [threading.Lock() for _ in range(64)]


def run_parse_task(task_id, share_text, *args, **kwargs):
    # Video Channels uses the newest directory as its result, so serialize that
    # downloader. Douyin also locks the resolved ID inside the CLI for short URLs.
    url = re.search(r"https?://[^\s]+", share_text)
    resource = url.group().split("?")[0].rstrip("/") if url else share_text
    video_id = re.search(r"/(?:video|note|slides)/(\d+)", resource)
    if "weixin.qq.com/" in resource:
        resource = "shipinhao"
    elif video_id:
        resource = video_id.group(1)
    with _VIDEO_LOCKS[hash(resource) % len(_VIDEO_LOCKS)]:
        return _run_parse_task(task_id, share_text, *args, **kwargs)


def _run_parse_task(
    task_id: str,
    share_text: str,
    meta_only: bool,
    transcribe: bool,
    extract_prompt: bool = False,
    prompt_style: str = "general",
    separate_audio: bool = False,
):
    cmd = [sys.executable, "-B", "-X", "utf8", str(PARSE_SCRIPT), share_text, "--out", str(OUT_ROOT)]
    if meta_only:
        cmd.append("--meta-only")
    if not transcribe:
        cmd.append("--no-transcribe")

    with TASKS_LOCK:
        TASKS[task_id]["status"] = "running"
        TASKS[task_id]["stage"] = "正在解析链接、提取完整音轨（若开启转写将自动调用 AudioSmith）…"

    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=300)
    except subprocess.TimeoutExpired:
        with TASKS_LOCK:
            TASKS[task_id].update(status="error", error="视频解析超时（300 秒）", finished_at=time.time())
        return

    with TASKS_LOCK:
        if p.returncode != 0:
            err = p.stderr.strip() or p.stdout.strip() or f"进程退出码 {p.returncode}"
            try:
                err_obj = json.loads(err.splitlines()[-1])
                TASKS[task_id]["blocked"] = bool(err_obj.get("blocked"))
                err = err_obj.get("error", err)
            except Exception:
                pass
            TASKS[task_id]["status"] = "error"
            TASKS[task_id]["error"] = err
            TASKS[task_id]["finished_at"] = time.time()
            return

        try:
            res = json.loads(p.stdout.strip())
            if res.get("blocked"):
                TASKS[task_id].update(status="error", blocked=True, error=res.get("error") or "解析受限",
                                      finished_at=time.time())
                return
            item_dir = Path(res["dir"])
        except Exception as e:
            TASKS[task_id]["status"] = "error"
            TASKS[task_id]["error"] = f"解析输出失败: {e}\n原始输出: {p.stdout[:300]}"
            TASKS[task_id]["finished_at"] = time.time()
            return

    if separate_audio and not meta_only and (item_dir / "video.mp4").exists():
        def on_sep_progress(info: dict):
            with TASKS_LOCK:
                stage = info.get("stage") or "正在分离人声与背景音…"
                prog = info.get("progress")
                TASKS[task_id]["stage"] = f"{stage}（{prog}%）" if isinstance(prog, (int, float)) else stage

        with TASKS_LOCK:
            TASKS[task_id]["stage"] = "视频已下载，正在调用 AudioSmith 拆分人声与背景三轨…"
        try:
            stems_res = separate_audio_stems(item_dir / "video.mp4", item_dir, on_progress=on_sep_progress)
            res["stems"] = stems_res
            if stems_res.get("status") != "ok":
                with TASKS_LOCK:
                    TASKS[task_id]["audio_warning"] = stems_res.get("reason") or "人声分离未完成"
        except Exception as e:
            with TASKS_LOCK:
                TASKS[task_id]["audio_warning"] = str(e)

    if extract_prompt and not meta_only and (item_dir / "video.mp4").exists():
        with TASKS_LOCK:
            TASKS[task_id]["stage"] = "视频已下载，正在抽帧并调用视觉大模型反推提示词…"
        try:
            extract_video_prompt(item_dir, target_style=prompt_style, num_frames=6)
        except Exception as e:
            with TASKS_LOCK:
                TASKS[task_id]["prompt_warning"] = str(e)

    summary = read_item_summary(item_dir)
    with TASKS_LOCK:
        TASKS[task_id]["status"] = "done"
        TASKS[task_id]["result"] = res
        TASKS[task_id]["item"] = summary
        TASKS[task_id]["finished_at"] = time.time()


NICHE_READ_SLOTS = threading.Semaphore(6)


def niche_args(path, body):
    keyword = body.get("keyword")
    if not isinstance(keyword, str) or not 1 <= len(keyword.strip()) <= 100 or keyword.strip() in (".", "..") or "\0" in keyword:
        raise ValueError("请输入 1 至 100 字赛道关键词")
    if path.endswith("search"):
        limit = body.get("limit", 15)
        if type(limit) != int or not 1 <= limit <= 30:
            raise ValueError("搜索数量须为 1 至 30")
        return keyword.strip(), limit
    rows = body.get("authors")
    if not isinstance(rows, list) or not 1 <= len(rows) <= 8:
        raise ValueError("请选择 1 至 8 位作者")
    selected = {}
    for row in rows:
        if not isinstance(row, dict) or not isinstance(row.get("author", ""), str):
            raise ValueError("作者格式错误")
        url = row.get("profile_url", row.get("sec_uid"))
        match = isinstance(url, str) and re.fullmatch(
            r"(?:https?://(?:www\.)?douyin\.com/user/)?([A-Za-z0-9_-]{1,200})/?", url)
        if not match or row.get("sec_uid", match[1]) != match[1] or match[1] in selected:
            raise ValueError("作者主页或标识无效、重复或不一致")
        selected[match[1]] = row.get("author") or match[1]
    direction, goal = body.get("target_direction", "general"), body.get("custom_goal", "")
    limit, compare = body.get("fetch_limit", 24), body.get("include_compare", True)
    if (not isinstance(direction, str) or direction not in authors.DIRECTIONS or
            not isinstance(goal, str) or len(goal) > 4000 or type(compare) != bool or
            type(limit) != int or not 1 <= limit <= 100):
        raise ValueError("参考方向、目标、对比选项或抓取数量无效")
    return keyword.strip(), selected, direction, goal, limit, compare


def run_cdp(mode, value, limit):
    with contextlib.ExitStack() as stack:
        if douyin_profile_configured():
            stack.enter_context(DOUYIN_CDP_LOCK)
            stack.enter_context(authors.file_lock(OUT_ROOT, "douyin_cdp.lock"))
        try:
            return subprocess.run([os.getenv("STRATA_NODE", "node"), str(BASE_DIR/"douyin_cdp.mjs"), mode, value,
                                   "--limit", str(limit)], capture_output=True, text=True, timeout=60)
        except subprocess.TimeoutExpired as exc:
            raise RuntimeError("抖音抓取超时（60 秒）") from exc


def search_niche(task, keyword, limit):
    task["blocked"] = False
    proc = run_cdp("--search-authors", keyword, limit)
    result = json.loads(proc.stderr.strip().splitlines()[-1] if proc.returncode else proc.stdout)
    task["blocked"] = bool(result.get("blocked"))
    if proc.returncode or task["blocked"] or result.get("error"):
        raise ValueError(result.get("error") or "搜索失败")
    ranked = sorted(result["authors"], key=lambda row: (row.get("follower_count", 0),
                    row.get("total_favorited", 0)), reverse=True)
    unique = {}
    for row in ranked:
        unique.setdefault(row["sec_uid"], row)
    task["authors"] = list(unique.values())[:limit]


def batch_niche(task, keyword, selected, direction, goal, limit, compare):
    results, snapshots = [], {}
    task.update(done=0, total=len(selected), results=[], niche_key=None)
    for uid, name in selected.items():
        task["current"] = name
        row = dict(sec_uid=uid, author=name, status="error", blocked=False, error="", author_key=None)
        try:
            child = {}
            insight_job(child, "/api/author/fetch", ("https://www.douyin.com/user/" + uid, limit, uid))
            if child["status"] == "error":
                row["blocked"] = child.get("blocked", False)
                raise ValueError(child["error"])
            key = row["author_key"] = child["author_key"]
            with authors.author_lock(key):
                authors.save(authors.directory(OUT_ROOT, key)/"profile.json", child["profile"])
                snapshots[key] = authors.analyze(OUT_ROOT, key, direction, goal, snapshot=True)
            row["status"] = "done"
        except Exception as exc:
            row["error"] = str(exc)
        results.append(row)
        task.update(done=len(results), results=results.copy())
    task["current"] = ""
    if compare and len(snapshots) >= 2:
        task["niche_key"] = authors.analyze_niche(OUT_ROOT, keyword, list(snapshots), direction, goal,
                                                   snapshots=snapshots)


def limited_job(task, path, data):
    try:
        insight_job(task, path, data)
    finally:
        INSIGHT_SLOTS.release()


def insight_job(task, path, data):
    task["status"] = "running"
    try:
        if path == "/api/parse/batch":
            results = []
            task.update(done=0, total=len(data), results=[])
            for url in data:
                child = uuid.uuid4().hex
                with TASKS_LOCK:
                    TASKS[child] = {}
                try:
                    run_parse_task(child, url, False, True)
                except Exception as exc:
                    TASKS[child].update(status="error", error=str(exc))
                finally:
                    with TASKS_LOCK:
                        result = TASKS.pop(child)
                results.append(dict(url=url, status=result["status"], error=result.get("error"),
                                    item_id=(result.get("item") or {}).get("id")))
                task.update(done=len(results), results=results.copy())
        elif path == "/api/niche/search":
            search_niche(task, *data)
        elif path == "/api/niche/batch-analyze":
            batch_niche(task, *data)
        elif path == "/api/author/fetch":
            proc = run_cdp("--author", data[0], data[1])
            profile = json.loads(proc.stderr.strip().splitlines()[-1] if proc.returncode else proc.stdout)
            if proc.returncode or profile.get("blocked"):
                task["blocked"] = bool(profile.get("blocked"))
                raise ValueError(profile.get("error", "主页抓取失败"))
            if len(data) == 3:
                if profile.get("sec_uid") and profile["sec_uid"] != data[2]:
                    raise ValueError("返回的主页与所选作者不一致")
                profile["sec_uid"] = data[2]
            name, key = authors.identity(profile, "douyin")
            if not name:
                raise ValueError("无法识别作者")
            if len(data) == 3:
                task["profile"] = profile
            else:
                authors.save(authors.directory(OUT_ROOT, key)/"profile.json", profile)
            task["author_key"] = key
        else:
            task["author_key"] = authors.analyze(OUT_ROOT, *data)
        task["status"] = "done"
    except Exception as exc:
        task.update(status="error", error=str(exc))
