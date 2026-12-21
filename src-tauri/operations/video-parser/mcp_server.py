"""视频工作台 MCP. HTTP passes its live web module to share locks and tasks."""
import contextlib
import hashlib
import json
import re
import sys
import threading
import time
import uuid
from pathlib import Path

import author_analyzer as authors

HEAVY = {"parse_video", "search_douyin_authors", "fetch_douyin_author"}
SLOTS = threading.BoundedSemaphore(3)
VERSIONS = ("2025-03-26", "2024-11-05")
STRING = dict(type="string", minLength=1, pattern=r"\S")
PLATFORM = dict(type="string", enum=["douyin", "shipinhao"])
KEY = dict(type="string", pattern="^[A-Za-z0-9_-]{1,128}$")
ITEM = dict(type="string", pattern="^(douyin_[A-Za-z0-9_-]+|shipinhao/[A-Za-z0-9_-]+)$")


def limit(default, maximum):
    return dict(type="integer", minimum=1, maximum=maximum, default=default)


def tool(name, description, required=(), **fields):
    return dict(name=name, description=description, inputSchema=dict(
        type="object", properties=fields, required=list(required), additionalProperties=False))


TOOLS = [
    tool("parse_video", "解析抖音或视频号分享文案，默认转写口播，可分离音轨或仅获取元数据。", ["url"],
         url=STRING, transcribe=dict(type="boolean", default=True),
         separate_audio=dict(type="boolean", default=False), meta_only=dict(type="boolean", default=False)),
    tool("list_parsed_videos", "按修改时间倒序列出本地视频摘要，可按作者和平台筛选。",
         author=STRING, platform=PLATFORM, limit=limit(20, 100)),
    tool("get_video_detail", "读取本地视频元数据、完整口播、字幕、分镜提示词及媒体路径。", ["item_id"], item_id=ITEM),
    tool("search_douyin_authors", "按关键词搜索抖音作者，遇登录或验证时返回 blocked。", ["keyword"],
         keyword=STRING, limit=limit(15, 30)),
    tool("fetch_douyin_author", "按抖音主页链接或 sec_uid 抓取近期作品，保存档案并按爆款分排序。", ["url"],
         url=STRING, limit=limit(24, 40)),
    tool("list_authors", "按平台和作者名查询本地作者、作品数、转写数、最高点赞与报告状态。",
         platform=PLATFORM, query=STRING),
    tool("get_author_detail", "读取作者资料、爆款排行、完整已转写口播及已有报告。", ["author_key"], author_key=KEY),
    tool("save_analysis_report", "将 Markdown 分析报告保存到工作台，会覆盖此作者原报告。",
         ["author_key", "report_md"], author_key=KEY, report_md=STRING,
         target_direction=dict(STRING, default="general"), custom_goal=dict(type="string", default="")),
]


def validate(name, args):
    schema = next((t["inputSchema"] for t in TOOLS if t["name"] == name), None)
    if not schema:
        raise ValueError("未知工具")
    fields = schema["properties"]
    if not isinstance(args, dict) or args.keys() - fields.keys():
        raise ValueError("参数必须是对象且不能包含未知字段")
    values = {}
    for key, spec in fields.items():
        if key not in args and "default" not in spec:
            if key in schema["required"]:
                raise ValueError(f"缺少参数 {key}")
            continue
        value = args.get(key, spec.get("default"))
        kind = spec["type"]
        if (type(value) is not {"string": str, "integer": int, "boolean": bool}[kind]
                or kind == "integer" and not 1 <= value <= spec["maximum"]
                or "enum" in spec and value not in spec["enum"]
                or "pattern" in spec and not re.search(spec["pattern"], value)
                or kind == "string" and "\x00" in value):
            raise ValueError(f"参数 {key} 无效，请检查类型、格式和范围")
        values[key] = value
    return values


def video(web, item):
    if not re.fullmatch(ITEM["pattern"], item):
        raise ValueError("非法视频标识")
    folder = web.OUT_ROOT / item
    if (folder.resolve() != web.OUT_ROOT.resolve() / item or not (folder/"meta.json").is_file()
            or any(p.is_symlink() for p in folder.iterdir())):
        raise ValueError("视频不存在或路径越界")
    row = web.read_item_summary(folder)
    if not row or not isinstance(row["meta"], dict) or not row["meta"]:
        raise ValueError("视频元数据无效")
    row.update(item_id=item, stats=authors.metrics(row["meta"]),
               video_path=str(folder/"video.mp4") if row["has_video"] else None,
               audio_paths=[str(folder/f) for f in ("audio.m4a", *web.STEM_FILENAMES.values())
                            if (folder/f).is_file()],
               keyframes=[str(p) for p in sorted((folder/"keyframes").glob("kf_*.jpg"))
                          if not p.is_symlink()])
    return row


def dispatch(web, name, a):
    root = web.OUT_ROOT
    if name == "get_video_detail":
        return video(web, a["item_id"])
    if name == "list_parsed_videos":
        rows = []
        for pattern in ("douyin_*/meta.json", "shipinhao/*/meta.json"):
            for path in root.glob(pattern):
                try:
                    row = video(web, path.parent.relative_to(root).as_posix())
                except (ValueError, OSError):
                    continue
                if (a.get("platform", row["platform"]) == row["platform"]
                        and a.get("author", "").casefold() in row["author"].casefold()):
                    rows.append({k: row[k] for k in ("item_id", "platform", "author", "title",
                                                     "mtime", "stats", "has_transcript")})
        return dict(videos=sorted(rows, key=lambda r: -r["mtime"])[:a["limit"]])
    if name == "parse_video":
        match = re.search(r"https?://[^\s]+", a["url"])
        if not match or not re.match(r"https?://(?:[\w-]+\.)*(?:douyin\.com|iesdouyin\.com|weixin\.qq\.com)/", match[0]):
            raise ValueError("请输入抖音或视频号链接")
        tid = uuid.uuid4().hex
        task = {}
        with web.TASKS_LOCK:
            web.TASKS[tid] = task
        try:
            web.run_parse_task(tid, match[0], a["meta_only"], a["transcribe"], separate_audio=a["separate_audio"])
            if task.get("blocked"):
                return dict(error=task.get("error") or "解析受限", blocked=True)
            if task.get("error"):
                raise ValueError(task["error"])
            row = video(web, Path(task["result"]["dir"]).relative_to(root).as_posix())
            if "audio_warning" in task:
                row["audio_warning"] = task["audio_warning"]
            return row
        finally:
            with web.TASKS_LOCK:
                web.TASKS.pop(tid, None)
    if name == "search_douyin_authors":
        task = {}
        try:
            web.search_niche(task, a["keyword"], a["limit"])
        except ValueError as exc:
            if not task.get("blocked"):
                raise
            task["error"] = str(exc)
        return task
    if name == "fetch_douyin_author":
        if not re.fullmatch(r"(?:[\w-]{10,200}|https?://(?:(?:www\.)?douyin\.com/user/|v\.douyin\.com/)[\w-]+/?(?:[?#]\S*)?)", a["url"], re.ASCII):
            raise ValueError("请输入抖音作者主页链接或 sec_uid")
        task = {}
        web.insight_job(task, "/api/author/fetch", (a["url"], a["limit"]))
        if task.get("status") == "error":
            return dict(error=task["error"], blocked=task.get("blocked", False))
        return authors.aggregate(root, task["author_key"])
    if name == "list_authors":
        return dict(authors=[r for r in authors.aggregate(root)
                             if a.get("platform", r["platform"]) == r["platform"]
                             and a.get("query", "").casefold() in r["author"].casefold()])
    key = a["author_key"]
    folder = authors.directory(root, key)
    detail = authors.aggregate(root, key)
    if name == "get_author_detail":
        return detail
    md = a["report_md"].strip()
    meta = dict(target_direction=a["target_direction"], custom_goal=a["custom_goal"],
                model="MCP", updated_at=time.time(), sha256=hashlib.sha256(md.encode()).hexdigest())
    authors.save_report(folder, md, meta)
    return dict(author_key=key, saved=True, analysis_meta=meta)


def error(code, message, ident=None):
    return dict(jsonrpc="2.0", id=ident, error=dict(code=code, message=message))


def handle_jsonrpc(message, web=None):
    if isinstance(message, (str, bytes)):
        try:
            message = json.loads(message)
        except (ValueError, RecursionError):
            return error(-32700, "解析 JSON 失败")
    if (not isinstance(message, dict) or message.get("jsonrpc") != "2.0"
            or not isinstance(message.get("method"), str)
            or "id" in message and type(message["id"]) not in (str, int)):
        return error(-32600, "无效请求")
    if "id" not in message:
        return None
    ident, method, params = message["id"], message["method"], message.get("params", {})
    if not isinstance(params, dict):
        return error(-32602, "参数必须是对象", ident)
    if method == "initialize":
        version = params.get("protocolVersion")
        result = dict(protocolVersion=version if version in VERSIONS else VERSIONS[0],
                      capabilities=dict(tools=dict(listChanged=False)),
                      serverInfo=dict(name="video-parser-mcp", version="1.0.0"))
    elif method == "ping":
        result = {}
    elif method == "tools/list":
        result = dict(tools=TOOLS)
    elif method == "tools/call":
        name = params.get("name")
        args = params.get("arguments", {})
        if (not isinstance(name, str) or not any(t["name"] == name for t in TOOLS)
                or not isinstance(args, dict)):
            return error(-32602, "请提供已知工具名和对象类型的 arguments", ident)
        if web is None:
            import web_server as web
        try:
            values = validate(name, args)
        except ValueError as exc:
            return error(-32602, f"参数无效：{exc}", ident)
        try:
            if name in HEAVY and not SLOTS.acquire(blocking=False):
                raise RuntimeError("工作台繁忙，请稍后重试")
            try:
                data = dispatch(web, name, values)
            finally:
                if name in HEAVY:
                    SLOTS.release()
        except Exception as exc:
            data = dict(error=f"调用失败：{exc}")
        result = dict(content=[dict(type="text", text=json.dumps(data, ensure_ascii=False))],
                      structuredContent=data, isError="error" in data)
    else:
        return error(-32601, "未知方法", ident)
    return dict(jsonrpc="2.0", id=ident, result=result)


if __name__ == "__main__":
    for line in sys.stdin.buffer:
        with contextlib.redirect_stdout(sys.stderr):
            reply = handle_jsonrpc(line)
        if reply is not None:
            print(json.dumps(reply), flush=True)
