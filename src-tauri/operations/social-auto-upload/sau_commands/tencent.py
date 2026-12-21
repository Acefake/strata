"""tencent 的命令参数与执行逻辑。"""
from __future__ import annotations
import argparse
import json
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from uploader.tencent_uploader.inspirations import fetch_tencent_inspirations
from uploader.tencent_uploader.main import (
    TENCENT_PUBLISH_STRATEGY_IMMEDIATE,
    TENCENT_PUBLISH_STRATEGY_SCHEDULED,
    TencentVideo,
    cookie_auth as tencent_cookie_auth,
    tencent_setup,
)
from sau_commands.arguments import (
    SCHEDULE_FORMAT,
    add_runtime_flags,
    existing_file_path,
    parse_tags,
    resolve_account_file,
    schedule_value,
)


def _positive_int(value: str) -> int:
    try:
        parsed = int(value)
    except ValueError as exc:
        raise argparse.ArgumentTypeError(f"Expected positive integer, got: {value}") from exc
    if parsed <= 0:
        raise argparse.ArgumentTypeError(f"Expected positive integer, got: {value}")
    return parsed


def _format_tencent_inspirations_text(result: dict) -> str:
    items = result.get("items") or []
    lines: list[str] = []
    if result.get("platform_note"):
        lines.append(f"说明：{result['platform_note']}")
    if not items:
        kw = result.get("keyword") or ""
        lines.append(f"未找到匹配的微信视频号活动/灵感{f'（关键词：{kw}）' if kw else ''}。")
        return "\n".join(lines)
    lines.append(
        f"微信视频号活动/灵感列表（共 {len(items)} 条"
        f"{'，关键词：' + result['keyword'] if result.get('keyword') else ''}）："
    )
    for idx, item in enumerate(items, 1):
        parts = [f"{idx}. [{item.get('source_label') or item.get('source')}] {item.get('match_key') or item.get('title', '')}"]
        if item.get("activity_id"):
            parts.append(f"ID:{item['activity_id']}")
        lines.append(" | ".join(parts))
        if item.get("entry_url"):
            lines.append(f"   入口URL: {item['entry_url']}")
    return "\n".join(lines)


def register(platform_parsers):
    """声明本平台命令、参数及合法选项。"""
    schedule_help = SCHEDULE_FORMAT.replace("%", "%%")
    tencent_parser = platform_parsers.add_parser("tencent", help="Tencent/WeChat Channels operations")
    tencent_actions = tencent_parser.add_subparsers(dest="action", required=True)
    hide = tencent_actions.add_parser("hide", help="已发表作品设为仅自己可见，默认只读")
    hide.add_argument("--account", required=True)
    hide.add_argument("--nickname", required=True)
    hide.add_argument("--plan", type=Path, required=True, help="JSON 列表，每条提供 time、match")
    hide.add_argument("--detach",help="只移出指定合集，须另行授权，需 --apply")
    hide.add_argument("--collection-check",help="只读检查指定合集入口")
    mode = hide.add_mutually_exclusive_group()
    mode.add_argument("--inspect", action="store_true", help="只读检查已发表作品的可见性入口")
    mode.add_argument("--apply", metavar="HASH", help="按预检摘要逐条隐藏并验收")
    edit = tencent_actions.add_parser("edit-schedule", help="预检或逐条修改已有定时，不上传")
    edit.add_argument("--account", required=True)
    edit.add_argument("--nickname", required=True, help="后台实际号名")
    edit.add_argument("--plan", required=True, type=Path, help="JSON 清单，默认只读预检")
    edit.add_argument("--inspect", action="store_true", help="只读诊断当前账号定时入口，禁止提交")
    edit.add_argument("--apply", metavar="HASH", help="执行与预检摘要一致的清单")

    for action_name in ("login", "check"):
        action_parser = tencent_actions.add_parser(action_name, help=f"Tencent/WeChat Channels {action_name}")
        action_parser.add_argument("--account", required=True, help="Tencent user-defined account_name")
        if action_name == "login":
            add_runtime_flags(action_parser)

    inspirations_parser = tencent_actions.add_parser(
        "inspirations",
        help="Read-only query of WeChat Channels mountable activities/inspirations",
    )
    inspirations_parser.add_argument("--account", required=True, help="Tencent user-defined account_name")
    inspirations_parser.add_argument("--keyword", default="", help="Optional keyword filter for activity search")
    inspirations_parser.add_argument("--limit", type=_positive_int, default=20, help="Max number of items to return")
    inspirations_parser.add_argument("--json", dest="as_json", action="store_true", help="Output structured JSON")
    add_runtime_flags(inspirations_parser)

    tencent_upload_video_parser = tencent_actions.add_parser("upload-video", help="Upload one video to WeChat Channels")
    tencent_upload_video_parser.add_argument("--account", required=True, help="Tencent user-defined account_name")
    tencent_upload_video_parser.add_argument("--file", required=True, type=existing_file_path, help="Video file path")
    tencent_upload_video_parser.add_argument("--title", required=True, help="Video title")
    tencent_upload_video_parser.add_argument("--desc", default="", help="Optional video description")
    tencent_upload_video_parser.add_argument("--tags", default="", help="Comma-separated tags, such as tag1,tag2")
    tencent_upload_video_parser.add_argument("--schedule", type=schedule_value, help=f"Schedule time in {schedule_help}")
    tencent_upload_video_parser.add_argument("--thumbnail", type=existing_file_path, help="Optional 3:4 portrait thumbnail path")
    tencent_upload_video_parser.add_argument("--thumbnail-landscape", type=existing_file_path, help="Optional 4:3 landscape thumbnail path")
    tencent_upload_video_parser.add_argument("--thumbnail-portrait", type=existing_file_path, help="Optional 3:4 portrait thumbnail path")
    tencent_upload_video_parser.add_argument("--short-title", help="Optional WeChat Channels short title")
    tencent_upload_video_parser.add_argument("--original", action="store_true", help="Declare original content (勾选声明原创)")
    tencent_upload_video_parser.add_argument("--category", help="Optional original content category (implies --original)")
    tencent_upload_video_parser.add_argument(
        "--content-label",
        default=None,
        help="Optional video content label (e.g. '含AI生成内容', or 'none' to skip)",
    )
    tencent_upload_video_parser.add_argument("--draft", action="store_true", help="Save as draft instead of publishing")
    tencent_upload_video_parser.add_argument("--collection", default=None, help="Optional collection name to add the work into (must already exist)")
    tencent_upload_video_parser.add_argument(
        "--inspiration",
        default=None,
        help="Optional WeChat Channels activity/inspiration title or 'creator · title'; aborts before upload if not matched",
    )
    tencent_upload_video_parser.add_argument(
        "--entry-url",
        default=None,
        help="Optional WeChat Channels activity publish URL (must include eventTopicId/eventName/activity context)",
    )
    add_runtime_flags(tencent_upload_video_parser)


@dataclass(slots=True)
class TencentVideoUploadRequest:
    account_name: str
    video_file: Path
    title: str
    description: str
    tags: list[str]
    publish_date: datetime | int
    thumbnail_file: Path | None = None
    thumbnail_landscape_file: Path | None = None
    thumbnail_portrait_file: Path | None = None
    short_title: str | None = None
    category: str | None = None
    original: bool = False
    content_label: str | None = None
    is_draft: bool = False
    publish_strategy: str = TENCENT_PUBLISH_STRATEGY_IMMEDIATE
    debug: bool = True
    headless: bool = True
    collection_name: str | None = None
    inspiration: str | None = None
    entry_url: str | None = None


async def login_tencent_account(account_name: str, headless: bool = True) -> dict:
    account_file = resolve_account_file("tencent", account_name)
    return await tencent_setup(str(account_file), handle=True, return_detail=True, headless=headless)


async def check_tencent_account(account_name: str) -> bool:
    account_file = resolve_account_file("tencent", account_name)
    if not account_file.exists():
        return False
    return await tencent_cookie_auth(str(account_file))


async def list_tencent_inspirations(
    account_name: str,
    *,
    keyword: str = "",
    limit: int = 20,
    headless: bool = True,
) -> dict:
    account_file = resolve_account_file("tencent", account_name)
    if not account_file.exists():
        raise RuntimeError(
            f"Tencent/WeChat Channels cookie is missing: {account_file}. "
            f"Run `sau tencent login --account {account_name}` first."
        )
    return await fetch_tencent_inspirations(
        str(account_file),
        keyword=keyword,
        limit=limit,
        headless=headless,
    )


async def upload_tencent_video(request: TencentVideoUploadRequest) -> Path:
    account_file = resolve_account_file("tencent", request.account_name)
    is_ready = await tencent_setup(str(account_file), handle=False)
    if not is_ready:
        raise RuntimeError(
            f"Tencent/WeChat Channels cookie is missing or expired: {account_file}. "
            f"Run `sau tencent login --account {request.account_name}` first."
        )

    app = TencentVideo(
        title=request.title,
        file_path=str(request.video_file),
        tags=request.tags,
        publish_date=request.publish_date,
        account_file=str(account_file),
        category=request.category,
        is_draft=request.is_draft,
        desc=request.description,
        thumbnail_path=str(request.thumbnail_file) if request.thumbnail_file else None,
        thumbnail_landscape_path=(
            str(request.thumbnail_landscape_file) if request.thumbnail_landscape_file else None
        ),
        thumbnail_portrait_path=(
            str(request.thumbnail_portrait_file) if request.thumbnail_portrait_file else None
        ),
        short_title=request.short_title,
        original=request.original,
        content_label=request.content_label,
        publish_strategy=request.publish_strategy,
        debug=request.debug,
        headless=request.headless,
        collection_name=request.collection_name,
        inspiration=request.inspiration,
        entry_url=request.entry_url,
    )
    await app.tencent_upload_video()
    return account_file


async def run(args):
    """执行本平台命令；发布结果由平台实现核验。"""
    if args.action == "hide":
        from sau_commands.tencent_hide import run_hide
        return await run_hide(args)
    if args.action == "edit-schedule":
        from sau_commands.tencent_schedule import execute
        return await execute(args)
    if args.action == "login":
        result = await login_tencent_account(args.account, headless=args.headless)
        if not result["success"]:
            raise RuntimeError(result["message"])
        print(f"Tencent/WeChat Channels login flow completed: {result['account_file']}")
        return 0

    if args.action == "check":
        is_valid = await check_tencent_account(args.account)
        print("valid" if is_valid else "invalid")
        return 0 if is_valid else 1

    if args.action == "inspirations":
        result = await list_tencent_inspirations(
            args.account,
            keyword=args.keyword,
            limit=args.limit,
            headless=args.headless,
        )
        if args.as_json:
            print(json.dumps(result, ensure_ascii=False, indent=2))
        else:
            print(_format_tencent_inspirations_text(result))
        return 0

    publish_strategy = TENCENT_PUBLISH_STRATEGY_SCHEDULED if args.schedule else TENCENT_PUBLISH_STRATEGY_IMMEDIATE

    if args.action == "upload-video":
        if args.draft and args.schedule:
            raise RuntimeError("微信视频号不支持同时勾选定时发表（--schedule）和保存草稿（--draft），请二选一。")
        request = TencentVideoUploadRequest(
            account_name=args.account,
            video_file=args.file,
            title=args.title,
            description=args.desc,
            tags=parse_tags(args.tags),
            publish_date=args.schedule or 0,
            thumbnail_file=args.thumbnail,
            thumbnail_landscape_file=args.thumbnail_landscape,
            thumbnail_portrait_file=args.thumbnail_portrait,
            short_title=args.short_title,
            category=args.category,
            original=bool(getattr(args, "original", False) or args.category),
            content_label=getattr(args, "content_label", None),
            is_draft=args.draft,
            publish_strategy=publish_strategy,
            debug=args.debug,
            headless=args.headless,
            collection_name=args.collection,
            inspiration=getattr(args, "inspiration", None),
            entry_url=getattr(args, "entry_url", None),
        )
        await upload_tencent_video(request)
        print(f"Tencent/WeChat Channels video upload submitted: {request.video_file}")
        return 0

    raise RuntimeError(f"Unsupported Tencent/WeChat Channels action: {args.action}")
