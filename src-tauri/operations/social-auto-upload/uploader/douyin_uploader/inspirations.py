# -*- coding: utf-8 -*-
"""抖音创作者中心「灵感中心 / 活动日历」只读查询与灵感入口发布路由。

安全约束：
1. 只读查询严格不回写 Cookie、不上传文件、不触发任何提交/发布操作。
2. 严禁在返回结构或日志中暴露 Cookie、msToken、verifyFp、a_bogus 等敏感凭据。
3. 严格防静默降级：指定 --inspiration 或 --entry-url 时，若未匹配、已过期、或落地页
   失去灵感/话题/活动上下文，必须在上传视频前直接抛错中止。
"""
from __future__ import annotations
from conf import CHANNEL

import asyncio
import os
import time
from dataclasses import asdict, dataclass, field
from datetime import datetime
from typing import Any
from urllib.parse import parse_qsl, quote, urlencode, urlparse, urlunparse

from playwright.async_api import Page, async_playwright

from utils.log import douyin_logger

DOUYIN_CREATOR_HOST = "creator.douyin.com"
DOUYIN_GUIDANCE_HOTSPOT_URL = "https://creator.douyin.com/creator-micro/creative-guidance?discover_menu=2"
DOUYIN_GUIDANCE_TOPIC_URL = "https://creator.douyin.com/creator-micro/creative-guidance?discover_menu=3"
DOUYIN_GUIDANCE_CALENDAR_URL = "https://creator.douyin.com/creator-micro/creative-guidance/calendar"
DOUYIN_UPLOAD_PATH = "/creator-micro/content/upload"
DOUYIN_PUBLISH_PATHS = (
    "/creator-micro/content/upload",
    "/creator-micro/content/publish",
    "/creator-micro/content/post/video",
)
DOUYIN_INSPIRATION_QUERY_KEYS = (
    "hotspot",
    "topic",
    "activity_id",
    "challenge_id",
    "task_id",
    "hot_sentence",
    "mission_id",
    "activity",
)
_SENSITIVE_QUERY_KEYS = {
    "mstoken",
    "verifyfp",
    "fp",
    "a_bogus",
    "x-bogus",
    "cookie",
    "token",
    "sessionid",
    "signature",
}


class DouyinInspirationError(RuntimeError):
    """抖音灵感查询或入口路由校验失败（用于阻止静默降级）。"""


@dataclass(slots=True)
class DouyinInspirationItem:
    title: str
    source: str  # "hotspot" | "topic" | "activity"
    source_label: str  # "创作热点" | "热门话题" | "活动日历"
    category: str = ""
    heat: str = ""
    incentive: str = ""
    topic: str = ""
    activity_id: str = ""
    entry_url: str = ""
    match_key: str = ""
    active: bool = True
    start_time: int = 0
    end_time: int = 0
    topics: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(slots=True)
class DouyinPublishEntryResult:
    landed_url: str
    entry_url: str
    source: str
    title: str = ""
    context_params: dict[str, str] = field(default_factory=dict)
    prefill_topics: list[str] = field(default_factory=list)
    hotspot: str = ""
    activity_id: str = ""

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def sanitize_douyin_url(url: str) -> str:
    """移除 URL 中可能含有的签名/会话查询参数，避免日志泄露。"""
    if not url:
        return ""
    try:
        parsed = urlparse(url)
        clean_query = [
            (k, v)
            for k, v in parse_qsl(parsed.query, keep_blank_values=True)
            if k.lower() not in _SENSITIVE_QUERY_KEYS
        ]
        return urlunparse(
            (parsed.scheme, parsed.netloc, parsed.path, "", urlencode(clean_query, doseq=True), "")
        )
    except Exception:
        return url.split("?")[0]


def format_heat_number(value: int | float | str | None) -> str:
    if value is None or value == "":
        return ""
    try:
        num = float(value)
    except (TypeError, ValueError):
        return str(value).strip()
    if num <= 0:
        return ""
    if num >= 1e8:
        return f"{num / 1e8:.1f}亿"
    if num >= 1e4:
        return f"{num / 1e4:.1f}万"
    return str(int(num))


def _format_ts_range(start_ts: int, end_ts: int) -> str:
    parts: list[str] = []
    for ts in (start_ts, end_ts):
        if ts and ts > 0:
            try:
                parts.append(datetime.fromtimestamp(ts).strftime("%m-%d"))
            except Exception:
                pass
    return "~".join(parts) if len(parts) == 2 else (parts[0] if parts else "")


def build_douyin_entry_url(
    source: str,
    *,
    title: str = "",
    topics: list[str] | None = None,
    post_url: str = "",
) -> str:
    """按实测抖音创作者中心真实跳转格式构造发布页入口 URL。"""
    cleaned_post = (post_url or "").strip()
    if cleaned_post.startswith("https://creator.douyin.com/creator-micro/content/"):
        return sanitize_douyin_url(cleaned_post)

    if source == "hotspot" and title.strip():
        return (
            "https://creator.douyin.com/creator-micro/content/publish"
            f"?type=new&hotspot={quote(title.strip())}"
        )
    if source == "topic":
        topic_name = (topics[0] if topics else title).strip().lstrip("#")
        if topic_name:
            return (
                "https://creator.douyin.com/creator-micro/content/publish"
                f"?type=new&topic={quote(topic_name)}"
            )
    if source == "activity":
        clean_topics = [t.strip().lstrip("#") for t in (topics or []) if t and t.strip()]
        if clean_topics:
            return (
                "https://creator.douyin.com/creator-micro/content/upload"
                f"?topic={quote(','.join(clean_topics))}"
            )
    return ""


def parse_douyin_hotspot_api(payload: dict[str, Any] | None) -> list[DouyinInspirationItem]:
    if not isinstance(payload, dict):
        return []
    raw_items = payload.get("item_list") or []
    results: list[DouyinInspirationItem] = []
    for raw in raw_items:
        if not isinstance(raw, dict):
            continue
        title = str(raw.get("title") or "").strip()
        if not title:
            continue
        heat_str = format_heat_number(raw.get("hot_score"))
        category = str(raw.get("category") or "").strip()
        query_id = str(raw.get("query_id") or "").strip()
        results.append(
            DouyinInspirationItem(
                title=title,
                source="hotspot",
                source_label="创作热点",
                category=category,
                heat=f"热度 {heat_str}" if heat_str else "",
                topic=title,
                activity_id=query_id,
                entry_url=build_douyin_entry_url("hotspot", title=title),
                match_key=title,
                active=True,
            )
        )
    return results


def parse_douyin_topic_api(payload: dict[str, Any] | None) -> list[DouyinInspirationItem]:
    if not isinstance(payload, dict):
        return []
    raw_items = payload.get("item_list") or []
    results: list[DouyinInspirationItem] = []
    for raw in raw_items:
        if not isinstance(raw, dict):
            continue
        title = str(raw.get("title") or raw.get("name") or "").strip().lstrip("#")
        if not title:
            continue
        play_str = format_heat_number(raw.get("play_count"))
        uv = raw.get("publish_uv")
        heat_parts = []
        if play_str:
            heat_parts.append(f"播放 {play_str}")
        if uv:
            heat_parts.append(f"投稿人数 {uv}人")
        item_id = str(raw.get("item_id") or raw.get("query_id") or "").strip()
        results.append(
            DouyinInspirationItem(
                title=title,
                source="topic",
                source_label="热门话题",
                heat=" · ".join(heat_parts),
                topic=f"#{title}",
                activity_id=item_id,
                entry_url=build_douyin_entry_url("topic", title=title),
                match_key=title,
                active=True,
                topics=[title],
            )
        )
    return results


def parse_douyin_activities_api(
    activities_payload: dict[str, Any] | None,
    pc_list_payload: dict[str, Any] | None = None,
    *,
    now_ts: int | None = None,
) -> list[DouyinInspirationItem]:
    now = int(now_ts if now_ts is not None else time.time())
    merged: dict[str, dict[str, Any]] = {}

    if isinstance(activities_payload, dict):
        for raw in activities_payload.get("activities") or []:
            if not isinstance(raw, dict):
                continue
            aid = str(raw.get("activity_id") or raw.get("id") or "").strip()
            name = str(raw.get("show_name") or "").strip()
            if not name:
                continue
            key = aid or name
            merged[key] = {
                "activity_id": aid,
                "title": name,
                "category": str(raw.get("query_tag_name") or "").strip(),
                "incentive": str(raw.get("activity_incentive_name") or "").strip(),
                "recommendation": str(raw.get("recommendation") or "").strip(),
                "status": raw.get("activity_status"),
                "start_time": int(raw.get("start_time") or 0),
                "end_time": int(raw.get("end_time") or 0),
                "hot_score": raw.get("hot_score"),
            }

    if isinstance(pc_list_payload, dict):
        for raw in pc_list_payload.get("list") or []:
            if not isinstance(raw, dict):
                continue
            aid = str(raw.get("activity_id") or "").strip()
            name = str(raw.get("show_name") or "").strip()
            if not name:
                continue
            key = aid or name
            existing = merged.get(key, {})
            existing.setdefault("activity_id", aid)
            existing.setdefault("title", name)
            existing["start_time"] = existing.get("start_time") or int(raw.get("show_start_time") or 0)
            existing["end_time"] = existing.get("end_time") or int(raw.get("show_end_time") or 0)
            if raw.get("hot_score") and not existing.get("hot_score"):
                existing["hot_score"] = raw.get("hot_score")
            merged[key] = existing

    results: list[DouyinInspirationItem] = []
    for row in merged.values():
        start_ts = int(row.get("start_time") or 0)
        end_ts = int(row.get("end_time") or 0)
        status = row.get("status")
        is_active = True
        if status is not None and str(status) not in ("1", "True", "true"):
            is_active = False
        if end_ts > 0 and now > end_ts:
            is_active = False

        time_range = _format_ts_range(start_ts, end_ts)
        incentive_parts = [p for p in (row.get("incentive"), row.get("recommendation")) if p]
        heat_parts = []
        if row.get("incentive"):
            heat_parts.append(str(row["incentive"]))
        if time_range:
            heat_parts.append(f"活动期 {time_range}")
        elif row.get("hot_score"):
            heat_parts.append(f"热度 {row['hot_score']}")

        results.append(
            DouyinInspirationItem(
                title=row["title"],
                source="activity",
                source_label="活动日历",
                category=str(row.get("category") or ""),
                heat=" | ".join(heat_parts),
                incentive="；".join(incentive_parts),
                activity_id=str(row.get("activity_id") or ""),
                entry_url="",
                match_key=row["title"],
                active=is_active,
                start_time=start_ts,
                end_time=end_ts,
            )
        )
    return results


def enrich_activity_from_detail(item: DouyinInspirationItem, detail: dict[str, Any] | None) -> DouyinInspirationItem:
    if not isinstance(detail, dict):
        return item
    raw_topics = detail.get("topics") or []
    topics: list[str] = []
    for t in raw_topics:
        if isinstance(t, dict):
            val = str(t.get("name") or t.get("title") or t.get("topic_name") or "").strip().lstrip("#")
        else:
            val = str(t or "").strip().lstrip("#")
        if val and val not in topics:
            topics.append(val)

    info = detail.get("activity_info") or {}
    if isinstance(info, dict):
        status = info.get("activity_status")
        if status is not None and str(status) not in ("1", "True", "true"):
            item.active = False
        post_url = str(info.get("post_url") or "").strip()
    else:
        post_url = ""

    desc = str(detail.get("activity_description") or "").strip()
    if desc and not item.incentive:
        item.incentive = desc[:120]
    if topics:
        item.topics = topics
        item.topic = " ".join(f"#{t}" for t in topics)
    entry_url = build_douyin_entry_url("activity", title=item.title, topics=topics, post_url=post_url)
    if entry_url:
        item.entry_url = entry_url
    return item


def filter_douyin_inspirations(
    items: list[DouyinInspirationItem],
    keyword: str = "",
    limit: int = 20,
    include_inactive: bool = False,
) -> list[DouyinInspirationItem]:
    kw = (keyword or "").strip().lower()
    out: list[DouyinInspirationItem] = []
    seen: set[tuple[str, str]] = set()
    for item in items:
        if not include_inactive and not item.active:
            continue
        dedupe_key = (item.source, item.title)
        if dedupe_key in seen:
            continue
        if kw:
            haystack = " ".join(
                [item.title, item.category, item.topic, item.incentive, item.source_label, item.activity_id]
            ).lower()
            if kw not in haystack:
                continue
        seen.add(dedupe_key)
        out.append(item)
        if limit > 0 and len(out) >= limit:
            break
    return out


def select_douyin_inspiration(
    items: list[DouyinInspirationItem],
    query: str,
    *,
    now_ts: int | None = None,
) -> DouyinInspirationItem:
    """按精确优先、子串其次定位唯一灵感；未匹配或已过期直接抛错防降级。"""
    needle = (query or "").strip()
    if not needle:
        raise DouyinInspirationError("未提供有效的抖音 --inspiration 灵感标题或关键词")

    needle_norm = needle.lstrip("#").lower()
    now = int(now_ts if now_ts is not None else time.time())

    def _is_expired(it: DouyinInspirationItem) -> bool:
        if not it.active:
            return True
        if it.end_time and it.end_time > 0 and now > it.end_time:
            return True
        return False

    exact_matches: list[DouyinInspirationItem] = []
    partial_matches: list[DouyinInspirationItem] = []
    for item in items:
        candidates = {
            item.title.strip().lstrip("#").lower(),
            item.match_key.strip().lstrip("#").lower(),
            item.topic.strip().lstrip("#").lower(),
            item.activity_id.strip().lower(),
        }
        candidates.discard("")
        if needle_norm in candidates:
            exact_matches.append(item)
            continue
        haystack = " ".join([item.title, item.topic, item.match_key, item.activity_id]).lower()
        if needle_norm in haystack:
            partial_matches.append(item)

    matched = exact_matches or partial_matches
    if not matched:
        raise DouyinInspirationError(
            f"未在抖音创作者中心「灵感中心 / 活动日历」找到匹配「{needle}」的灵感或活动，已中止上传（拒绝退回普通空白发布页）。"
        )

    active_matched = [m for m in matched if not _is_expired(m)]
    if not active_matched:
        raise DouyinInspirationError(
            f"抖音灵感/活动「{matched[0].title}」已过期或已下线，已中止上传（拒绝退回普通空白发布页）。"
        )

    if len(active_matched) > 1 and not exact_matches:
        names = "、".join(m.title for m in active_matched[:5])
        raise DouyinInspirationError(
            f"关键词「{needle}」命中多条抖音灵感/活动（{names}），请使用更精确的标题或直接传 --entry-url。"
        )
    return active_matched[0]


def extract_douyin_context_params(url: str) -> dict[str, str]:
    parsed = urlparse((url or "").strip())
    params: dict[str, str] = {}
    for k, v in parse_qsl(parsed.query, keep_blank_values=False):
        key_low = k.strip().lower()
        val = v.strip()
        if key_low in DOUYIN_INSPIRATION_QUERY_KEYS and val:
            params[key_low] = val
    return params


def extract_prefill_topics_from_params(context_params: dict[str, str]) -> list[str]:
    raw_topic = context_params.get("topic", "")
    topics: list[str] = []
    for part in raw_topic.split(","):
        cleaned = part.strip().lstrip("#")
        if cleaned and cleaned not in topics:
            topics.append(cleaned)
    return topics


def validate_douyin_entry_url(entry_url: str) -> dict[str, Any]:
    """校验传入的抖音 --entry-url 必须为携带灵感/话题/活动上下文的真实发布入口。"""
    raw = (entry_url or "").strip()
    if not raw:
        raise DouyinInspirationError("抖音 --entry-url 不能为空。")
    parsed = urlparse(raw)
    if parsed.scheme not in ("https", "http") or (parsed.hostname or "").lower() != DOUYIN_CREATOR_HOST:
        raise DouyinInspirationError(
            f"无效的抖音 --entry-url（域名必须为 {DOUYIN_CREATOR_HOST}）：{sanitize_douyin_url(raw)}"
        )
    path = parsed.path.rstrip("/")
    if path not in DOUYIN_PUBLISH_PATHS:
        raise DouyinInspirationError(
            f"抖音 --entry-url 路径不是有效视频发布入口（{path}），拒绝继续上传。"
        )
    context_params = extract_douyin_context_params(raw)
    if not context_params:
        raise DouyinInspirationError(
            "抖音 --entry-url 缺少灵感/话题/活动上下文参数（如 hotspot / topic / activity_id），"
            "拒绝退回普通空白发布页。"
        )
    return {
        "entry_url": sanitize_douyin_url(raw),
        "path": path,
        "context_params": context_params,
        "prefill_topics": extract_prefill_topics_from_params(context_params),
        "hotspot": context_params.get("hotspot", ""),
        "activity_id": context_params.get("activity_id", ""),
    }


def verify_douyin_landed_publish_url(
    landed_url: str,
    *,
    expected_params: dict[str, str] | None = None,
) -> dict[str, Any]:
    """校验实际跳转落地页仍保持在抖音发布页且携带有效灵感/话题/活动上下文。"""
    raw = (landed_url or "").strip()
    parsed = urlparse(raw)
    if (parsed.hostname or "").lower() != DOUYIN_CREATOR_HOST:
        raise DouyinInspirationError(
            f"抖音灵感入口跳转异常，当前页面不在创作者中心：{sanitize_douyin_url(raw)}"
        )
    path = parsed.path.rstrip("/")
    if path not in DOUYIN_PUBLISH_PATHS:
        raise DouyinInspirationError(
            f"抖音灵感入口未进入发布页（当前路径 {path}），已中止上传（拒绝退回普通空白发布页）。"
        )
    context_params = extract_douyin_context_params(raw)
    if not context_params:
        raise DouyinInspirationError(
            f"抖音发布页落地 URL 已丢失灵感/话题/活动上下文（{sanitize_douyin_url(raw)}），"
            "疑似已过期或被平台重置为普通空白发布页，已中止上传。"
        )
    if expected_params:
        for key, exp_val in expected_params.items():
            if not exp_val:
                continue
            actual = context_params.get(key, "")
            if not actual:
                raise DouyinInspirationError(
                    f"抖音发布页落地 URL 缺少预期的 {key} 上下文参数，已中止上传。"
                )
    return {
        "landed_url": sanitize_douyin_url(raw),
        "context_params": context_params,
        "prefill_topics": extract_prefill_topics_from_params(context_params),
        "hotspot": context_params.get("hotspot", ""),
        "activity_id": context_params.get("activity_id", ""),
    }


async def _ensure_douyin_logged_in(page: Page) -> None:
    if "creator.douyin.com/creator-micro" not in (page.url or ""):
        raise DouyinInspirationError(
            "抖音账号 Cookie 已失效（已跳转离开创作者中心），请先重新登录，本命令不自动弹出扫码窗。"
        )
    for marker in ("扫码登录", "手机号登录"):
        try:
            loc = page.get_by_text(marker, exact=True).first
            if await loc.count() and await loc.is_visible():
                raise DouyinInspirationError(
                    "抖音账号 Cookie 已失效（页面出现登录提示），请先重新登录，本命令不自动弹出扫码窗。"
                )
        except DouyinInspirationError:
            raise
        except Exception:
            continue


async def _collect_douyin_inspirations_on_page(
    page: Page,
    *,
    fetch_details_for_limit: int = 8,
) -> list[DouyinInspirationItem]:
    """在已登录的抖音浏览器页上只读抓取：创作热点 + 热门话题 + 活动日历。"""
    hotspot_payload: dict[str, Any] | None = None
    topic_payload: dict[str, Any] | None = None
    activities_payload: dict[str, Any] | None = None
    pc_list_payload: dict[str, Any] | None = None

    async def _on_resp(resp):
        nonlocal hotspot_payload, topic_payload, activities_payload, pc_list_payload
        if resp.request.resource_type not in ("xhr", "fetch"):
            return
        url = resp.url
        try:
            if "/web/api/creator/material/center/billboard" in url:
                data = await resp.json()
                if "billboard_type=2" in url and hotspot_payload is None:
                    hotspot_payload = data
                elif "billboard_type=3" in url and topic_payload is None:
                    topic_payload = data
            elif "/web/api/creator/inspiration/activities" in url and activities_payload is None:
                activities_payload = await resp.json()
            elif "/web/api/v2/creator/activity/pc/list" in url and pc_list_payload is None:
                pc_list_payload = await resp.json()
        except Exception:
            pass

    def _listener(resp):
        asyncio.create_task(_on_resp(resp))

    page.on("response", _listener)
    try:
        # 1. 创作热点
        await page.goto(DOUYIN_GUIDANCE_HOTSPOT_URL, wait_until="domcontentloaded", timeout=60000)
        await page.wait_for_timeout(3500)
        await _ensure_douyin_logged_in(page)

        # 2. 热门话题
        await page.goto(DOUYIN_GUIDANCE_TOPIC_URL, wait_until="domcontentloaded", timeout=60000)
        await page.wait_for_timeout(3500)

        # 3. 活动日历
        await page.goto(DOUYIN_GUIDANCE_CALENDAR_URL, wait_until="domcontentloaded", timeout=60000)
        await page.wait_for_timeout(3500)
    finally:
        try:
            page.remove_listener("response", _listener)
        except Exception:
            pass

    hotspots = parse_douyin_hotspot_api(hotspot_payload)
    topics = parse_douyin_topic_api(topic_payload)
    activities = parse_douyin_activities_api(activities_payload, pc_list_payload)

    # 补充活动详情（仅针对有效活动的前若干条，获取真实关联话题与发布入口 URL）
    active_activities = [a for a in activities if a.active and a.activity_id]
    for act in active_activities[: max(0, fetch_details_for_limit)]:
        try:
            detail = await page.evaluate(
                """async (aid) => {
                    const r = await fetch(`/web/api/v2/creator/activity/detail/?activity_id=${encodeURIComponent(aid)}&is_pc=true`, {credentials: 'include'});
                    if (!r.ok) return null;
                    return await r.json();
                }""",
                act.activity_id,
            )
            enrich_activity_from_detail(act, detail)
        except Exception:
            continue

    # 活动日历在前或热点/话题交错：保留创作热点、热门话题、活动日历三类
    return hotspots + topics + activities


async def fetch_douyin_inspirations(
    account_file: str,
    *,
    keyword: str = "",
    limit: int = 20,
    headless: bool = True,
) -> dict[str, Any]:
    """只读查询抖音创作者中心「灵感中心 / 活动日历」条目（不回写 Cookie）。"""
    if not os.path.exists(account_file):
        raise DouyinInspirationError(f"抖音 Cookie 文件不存在，请先完成登录: {account_file}")

    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(
            headless=headless,
            channel=CHANNEL,
            args=["--no-proxy-server"],
        )
        context = await browser.new_context(
            storage_state=account_file,
            viewport={"width": 1440, "height": 900},
        )
        try:
            page = await context.new_page()
            all_items = await _collect_douyin_inspirations_on_page(
                page,
                fetch_details_for_limit=max(8, min(limit, 15)),
            )
            filtered = filter_douyin_inspirations(all_items, keyword=keyword, limit=limit)
            # 若关键词命中了尚未补充详情的活动，单独补查其详情以拿到精确入口 URL
            for item in filtered:
                if item.source == "activity" and item.activity_id and not item.entry_url:
                    try:
                        detail = await page.evaluate(
                            """async (aid) => {
                                const r = await fetch(`/web/api/v2/creator/activity/detail/?activity_id=${encodeURIComponent(aid)}&is_pc=true`, {credentials: 'include'});
                                if (!r.ok) return null;
                                return await r.json();
                            }""",
                            item.activity_id,
                        )
                        enrich_activity_from_detail(item, detail)
                    except Exception:
                        pass
            return {
                "platform": "douyin",
                "keyword": keyword or "",
                "total_fetched": len(all_items),
                "count": len(filtered),
                "items": [it.to_dict() for it in filtered],
            }
        finally:
            await context.close()
            await browser.close()


async def _click_douyin_billboard_publish(
    page: Page,
    *,
    source: str,
    title: str,
) -> str:
    """在抖音灵感中心（创作热点 / 热门话题）找到对应条目并走真实点击「发布视频 → 确定」进入发布页。"""
    target_page_url = DOUYIN_GUIDANCE_HOTSPOT_URL if source == "hotspot" else DOUYIN_GUIDANCE_TOPIC_URL
    await page.goto(target_page_url, wait_until="domcontentloaded", timeout=60000)
    await page.wait_for_timeout(3500)
    await _ensure_douyin_logged_in(page)

    # 找到包含该标题的行并点击对应的发布视频按钮（div[class*="video-create-"]）
    row = page.locator('[class*="video-info-"]').filter(has_text=title).first
    if not await row.count():
        # 兜底：通过文本节点向上定位
        row = page.get_by_text(title, exact=True).first.locator("xpath=ancestor::*[.//div[contains(@class,'video-create-')]][1]")
    if not await row.count():
        raise DouyinInspirationError(
            f"在抖音灵感中心页面未能定位到「{title}」对应的发布入口按钮，已中止上传（拒绝退回普通空白发布页）。"
        )

    create_btn = row.locator('div[class*="video-create-"]').first
    if not await create_btn.count():
        create_btn = row.get_by_text("发布视频", exact=True).first
    if not await create_btn.count():
        raise DouyinInspirationError(
            f"抖音灵感「{title}」当前未提供「发布视频」入口，已中止上传。"
        )

    await create_btn.scroll_into_view_if_needed()
    await create_btn.click(force=True)
    await page.wait_for_timeout(1200)

    confirm_btn = page.locator('button.douyin-creator-common-button-primary:has-text("确定")').first
    if not await confirm_btn.count():
        confirm_btn = page.locator('.semi-modal-content button:has-text("确定"), [role="dialog"] button:has-text("确定")').first
    if await confirm_btn.count() and await confirm_btn.is_visible():
        await confirm_btn.click(force=True)

    # 等待跳转到带 hotspot/topic 上下文的发布页
    for _ in range(30):
        await page.wait_for_timeout(500)
        cur = page.url or ""
        if "/creator-micro/content/" in cur and extract_douyin_context_params(cur):
            return cur
    return page.url or ""


async def _enter_douyin_activity_publish(
    page: Page,
    item: DouyinInspirationItem,
) -> str:
    """进入抖音活动日历匹配活动，点击「去参与」或使用经详情校验的活动发布入口。"""
    if item.activity_id and not item.entry_url:
        try:
            detail = await page.evaluate(
                """async (aid) => {
                    const r = await fetch(`/web/api/v2/creator/activity/detail/?activity_id=${encodeURIComponent(aid)}&is_pc=true`, {credentials: 'include'});
                    if (!r.ok) return null;
                    return await r.json();
                }""",
                item.activity_id,
            )
            enrich_activity_from_detail(item, detail)
        except Exception:
            pass

    if not item.active:
        raise DouyinInspirationError(f"抖音活动「{item.title}」已过期或已关闭，已中止上传。")

    # 优先走活动日历界面真实点击「去参与」
    await page.goto(DOUYIN_GUIDANCE_CALENDAR_URL, wait_until="domcontentloaded", timeout=60000)
    await page.wait_for_timeout(3500)
    await _ensure_douyin_logged_in(page)

    act_el = page.get_by_text(item.title, exact=True).first
    if await act_el.count() and await act_el.is_visible():
        await act_el.click(force=True)
        await page.wait_for_timeout(1500)
        join_btn = page.get_by_text("去参与", exact=True).first
        if await join_btn.count() and await join_btn.is_visible():
            await join_btn.click(force=True)
            for _ in range(25):
                await page.wait_for_timeout(500)
                cur = page.url or ""
                if "/creator-micro/content/" in cur and extract_douyin_context_params(cur):
                    return cur

    # 若活动被折叠在日历「还有N项」中，且详情接口已证实其 PC 投稿话题入口，直接经该入口进入并严格校验
    if item.entry_url:
        validate_douyin_entry_url(item.entry_url)
        await page.goto(item.entry_url, wait_until="domcontentloaded", timeout=90000)
        await page.wait_for_timeout(2500)
        return page.url or ""

    raise DouyinInspirationError(
        f"抖音活动「{item.title}」未提供可用的 PC 端投稿发布入口（可能仅支持 App 端参与），已中止上传。"
    )


async def _wait_for_douyin_file_input(page: Page, timeout_ms: int = 15000) -> bool:
    """等待抖音发布/上传微应用挂载完成并出现文件上传 input。"""
    loc = page.locator('input[type="file"], input.upload-btn-input').first
    try:
        await loc.wait_for(state="attached", timeout=timeout_ms)
        return True
    except Exception:
        return (await page.locator('input[type="file"], input.upload-btn-input').count()) > 0


async def enter_douyin_inspiration_publish_page(
    page: Page,
    *,
    inspiration: str | None = None,
    entry_url: str | None = None,
) -> DouyinPublishEntryResult:
    """在抖音上传前通过 --entry-url 或 --inspiration 进入并严格校验带上下文的发布页。"""
    insp = (inspiration or "").strip()
    url_arg = (entry_url or "").strip()
    if not insp and not url_arg:
        raise DouyinInspirationError("未指定 inspiration 或 entry_url")

    # 1. 显式传入 --entry-url：先静态校验，再跳转并核验落地页保留上下文
    if url_arg:
        parsed_info = validate_douyin_entry_url(url_arg)
        douyin_logger.info(f"🧭 正在经由指定灵感/活动入口进入抖音发布页: {parsed_info['entry_url']}")
        await page.goto(parsed_info["entry_url"], wait_until="domcontentloaded", timeout=90000)
        await page.wait_for_timeout(2000)
        await _ensure_douyin_logged_in(page)
        verified = verify_douyin_landed_publish_url(
            page.url,
            expected_params=parsed_info["context_params"],
        )
        if not await _wait_for_douyin_file_input(page, timeout_ms=15000):
            raise DouyinInspirationError(
                f"抖音入口页未渲染视频上传控件（{verified['landed_url']}），已中止上传。"
            )
        verified = verify_douyin_landed_publish_url(
            page.url,
            expected_params=parsed_info["context_params"],
        )
        return DouyinPublishEntryResult(
            landed_url=verified["landed_url"],
            entry_url=parsed_info["entry_url"],
            source="entry_url",
            title=insp or verified["hotspot"] or ",".join(verified["prefill_topics"]),
            context_params=verified["context_params"],
            prefill_topics=verified["prefill_topics"],
            hotspot=verified["hotspot"],
            activity_id=verified["activity_id"],
        )

    # 2. 仅传 --inspiration：从灵感中心实时匹配 → 真实点击进入 → 校验落地页
    douyin_logger.info(f"🧭 正在抖音「灵感中心 / 活动日历」检索并进入灵感入口: {insp}")
    all_items = await _collect_douyin_inspirations_on_page(page, fetch_details_for_limit=6)
    matched = select_douyin_inspiration(all_items, insp)

    if matched.source in ("hotspot", "topic"):
        landed = await _click_douyin_billboard_publish(page, source=matched.source, title=matched.title)
        expected_key = "hotspot" if matched.source == "hotspot" else "topic"
        expected_params: dict[str, str] | None = {expected_key: matched.title}
        verified = verify_douyin_landed_publish_url(landed, expected_params=expected_params)
    else:
        landed = await _enter_douyin_activity_publish(page, matched)
        expected_params = None
        verified = verify_douyin_landed_publish_url(landed)

    await _ensure_douyin_logged_in(page)
    if not await _wait_for_douyin_file_input(page, timeout_ms=15000):
        raise DouyinInspirationError(
            f"经抖音灵感入口「{matched.title}」进入发布页后未发现上传控件，已中止上传。"
        )
    verified = verify_douyin_landed_publish_url(page.url, expected_params=expected_params)
    return DouyinPublishEntryResult(
        landed_url=verified["landed_url"],
        entry_url=matched.entry_url or verified["landed_url"],
        source=matched.source,
        title=matched.title,
        context_params=verified["context_params"],
        prefill_topics=verified["prefill_topics"] or list(matched.topics),
        hotspot=verified["hotspot"],
        activity_id=matched.activity_id or verified["activity_id"],
    )
