# -*- coding: utf-8 -*-
"""微信视频号助手（channels.weixin.qq.com）活动/创作灵感只读查询与发表页活动挂载。

实测说明（2026-12）：
- 微信视频号助手 Web 端（channels.weixin.qq.com）左侧导航无独立的「创作灵感」页面
  （创作灵感榜单目前仅移动端视频号创作者中心提供）；「内容管理 → 活动」仅显示本账号
  自己发起的活动（event/event_list）。
- Web 端实际支持的全平台活动/灵感挂载入口位于发表视频页（/platform/post/create）的
  「活动」组件（.post-activity-wrap），通过 post/post_search_event 实时检索并绑定活动。
- 本模块遵守严格安全约束：只读查询绝不回写 Cookie、不上传文件、不触发提交；
  传 --inspiration / --entry-url 时，若未匹配、已失效或挂载校验不通过，
  在上传视频前直接报错中止，绝不静默降级为「不参与活动」。
"""
from __future__ import annotations
from conf import CHANNEL

import asyncio
import os
import time
import uuid
from dataclasses import asdict, dataclass
from typing import Any
from urllib.parse import parse_qsl, quote, urlencode, urlparse, urlunparse

from playwright.async_api import Page, async_playwright

from conf import LOCAL_CHROME_PATH
from utils.log import tencent_logger

TENCENT_HOST = "channels.weixin.qq.com"
TENCENT_HOME_URL = "https://channels.weixin.qq.com/platform"
TENCENT_CREATE_URL = "https://channels.weixin.qq.com/platform/post/create"
TENCENT_ACTIVITY_URL = "https://channels.weixin.qq.com/platform/activity/index"
TENCENT_DEFAULT_SEEDS = ("热门", "创作", "打卡")
TENCENT_ENTRY_QUERY_KEYS = (
    "eventtopicid",
    "eventid",
    "activityid",
    "eventname",
    "eventcreator",
    "topic",
    "activity",
)
_SENSITIVE_QUERY_KEYS = {
    "token",
    "cookie",
    "sessionid",
    "ticket",
    "pass_ticket",
    "sign",
    "encfilekey",
    "authkey",
}


class TencentInspirationError(RuntimeError):
    """微信视频号活动/灵感查询或挂载校验失败（用于阻止静默降级）。"""


@dataclass(slots=True)
class TencentInspirationItem:
    title: str
    creator: str = ""
    source: str = "post_search_event"
    source_label: str = "发表页活动挂载"
    activity_id: str = ""
    heat: str = ""
    incentive: str = ""
    topic: str = ""
    entry_url: str = ""
    match_key: str = ""
    query_seed: str = ""
    active: bool = True

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(slots=True)
class TencentBoundActivity:
    title: str
    creator: str
    activity_id: str
    display_text: str
    entry_url: str
    search_query: str
    landed_url: str

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def sanitize_tencent_url(url: str) -> str:
    if not url:
        return ""
    try:
        parsed = urlparse(url)
        clean_q = [
            (k, v)
            for k, v in parse_qsl(parsed.query, keep_blank_values=True)
            if k.lower() not in _SENSITIVE_QUERY_KEYS
        ]
        return urlunparse(
            (parsed.scheme, parsed.netloc, parsed.path, "", urlencode(clean_q, doseq=True), "")
        )
    except Exception:
        return url.split("?")[0]


def build_tencent_entry_url(
    *,
    event_topic_id: str,
    event_name: str,
    creator: str = "",
) -> str:
    params: list[tuple[str, str]] = []
    if event_topic_id:
        params.append(("eventTopicId", event_topic_id))
    if event_name:
        params.append(("eventName", event_name))
    if creator:
        params.append(("eventCreator", creator))
    if not params:
        return ""
    return f"{TENCENT_CREATE_URL}?{urlencode(params, quote_via=quote)}"


def parse_tencent_search_events(
    payload: dict[str, Any] | None,
    *,
    query_seed: str = "",
) -> list[TencentInspirationItem]:
    if not isinstance(payload, dict):
        return []
    data = payload.get("data") if isinstance(payload.get("data"), dict) else payload
    raw_list = data.get("eventList") or []
    results: list[TencentInspirationItem] = []
    for raw in raw_list:
        if not isinstance(raw, dict):
            continue
        name = str(raw.get("eventName") or "").strip()
        if not name:
            continue
        creator = str(raw.get("eventCreatorNickname") or "").strip()
        topic_id = str(raw.get("eventTopicId") or "").strip()
        match_key = f"{creator} · {name}" if creator else name
        results.append(
            TencentInspirationItem(
                title=name,
                creator=creator,
                source="post_search_event",
                source_label="发表页活动挂载",
                activity_id=topic_id,
                heat=f"发起方：{creator}" if creator else "",
                topic=name,
                entry_url=build_tencent_entry_url(
                    event_topic_id=topic_id,
                    event_name=name,
                    creator=creator,
                ),
                match_key=match_key,
                query_seed=query_seed,
                active=True,
            )
        )
    return results


def parse_tencent_own_events(payload: dict[str, Any] | None) -> list[TencentInspirationItem]:
    if not isinstance(payload, dict):
        return []
    data = payload.get("data") if isinstance(payload.get("data"), dict) else payload
    raw_list = (data.get("activeEvent") or []) + (data.get("eventList") or [])
    results: list[TencentInspirationItem] = []
    seen_ids: set[str] = set()
    for raw in raw_list:
        if not isinstance(raw, dict):
            continue
        name = str(raw.get("eventName") or raw.get("name") or "").strip()
        if not name:
            continue
        topic_id = str(raw.get("eventTopicId") or raw.get("id") or "").strip()
        if topic_id and topic_id in seen_ids:
            continue
        if topic_id:
            seen_ids.add(topic_id)
        creator = str(raw.get("eventCreatorNickname") or raw.get("creatorNickname") or "").strip()
        match_key = f"{creator} · {name}" if creator else name
        results.append(
            TencentInspirationItem(
                title=name,
                creator=creator,
                source="my_event",
                source_label="已发起活动",
                activity_id=topic_id,
                heat=f"发起方：{creator}" if creator else "账号自建活动",
                topic=name,
                entry_url=build_tencent_entry_url(
                    event_topic_id=topic_id,
                    event_name=name,
                    creator=creator,
                ),
                match_key=match_key,
                active=True,
            )
        )
    return results


def dedupe_and_limit_tencent_items(
    items: list[TencentInspirationItem],
    *,
    keyword: str = "",
    limit: int = 20,
) -> list[TencentInspirationItem]:
    kw = (keyword or "").strip().lower()
    out: list[TencentInspirationItem] = []
    seen: set[str] = set()
    for item in items:
        key = item.activity_id or f"{item.creator}|{item.title}"
        if key in seen:
            continue
        if kw:
            haystack = " ".join([item.title, item.creator, item.match_key, item.activity_id]).lower()
            if kw not in haystack:
                continue
        seen.add(key)
        out.append(item)
        if limit > 0 and len(out) >= limit:
            break
    return out


def validate_tencent_entry_url(entry_url: str) -> dict[str, Any]:
    """校验传入的视频号 --entry-url 必须包含明确的活动/灵感上下文，拒绝空白发表页。"""
    raw = (entry_url or "").strip()
    if not raw:
        raise TencentInspirationError("视频号 --entry-url 不能为空。")
    parsed = urlparse(raw)
    if parsed.scheme not in ("https", "http") or (parsed.hostname or "").lower() != TENCENT_HOST:
        raise TencentInspirationError(
            f"无效的视频号 --entry-url（域名必须为 {TENCENT_HOST}）：{sanitize_tencent_url(raw)}"
        )
    path = parsed.path.rstrip("/")
    if not path.startswith("/platform"):
        raise TencentInspirationError(
            f"视频号 --entry-url 路径无效（必须在 /platform 下）：{sanitize_tencent_url(raw)}"
        )

    params_ci: dict[str, str] = {}
    for k, v in parse_qsl(parsed.query, keep_blank_values=False):
        kl = k.strip().lower()
        val = v.strip()
        if kl in TENCENT_ENTRY_QUERY_KEYS and val:
            params_ci[kl] = val

    if not params_ci:
        raise TencentInspirationError(
            "视频号 --entry-url 缺少活动/灵感上下文参数（如 eventTopicId / eventName / activityId），"
            "拒绝退回普通空白发表页。"
        )

    return {
        "entry_url": sanitize_tencent_url(raw),
        "path": path,
        "event_topic_id": params_ci.get("eventtopicid") or params_ci.get("eventid") or params_ci.get("activityid", ""),
        "event_name": params_ci.get("eventname") or params_ci.get("topic") or params_ci.get("activity", ""),
        "event_creator": params_ci.get("eventcreator", ""),
        "context_params": params_ci,
    }


def parse_tencent_inspiration_query(
    *,
    inspiration: str | None = None,
    entry_url: str | None = None,
) -> dict[str, str]:
    """解析 --inspiration 与 --entry-url，抽出检索词、期望活动名、发起方与活动 ID。"""
    insp = (inspiration or "").strip()
    url_raw = (entry_url or "").strip()
    expected_id = ""
    expected_name = ""
    expected_creator = ""

    if url_raw:
        parsed = validate_tencent_entry_url(url_raw)
        expected_id = parsed["event_topic_id"]
        expected_name = parsed["event_name"]
        expected_creator = parsed["event_creator"]

    if insp:
        if insp.startswith("event/"):
            expected_id = expected_id or insp
        elif "·" in insp:
            parts = [p.strip() for p in insp.split("·", 1)]
            if len(parts) == 2 and parts[0] and parts[1]:
                expected_creator = expected_creator or parts[0]
                expected_name = expected_name or parts[1]
            else:
                expected_name = expected_name or insp
        else:
            expected_name = expected_name or insp

    search_query = expected_name or insp
    if not search_query and not expected_id:
        raise TencentInspirationError("未提供有效的视频号 --inspiration 或 --entry-url 活动标识。")
    return {
        "search_query": search_query,
        "expected_id": expected_id,
        "expected_name": expected_name,
        "expected_creator": expected_creator,
        "raw_inspiration": insp,
        "raw_entry_url": sanitize_tencent_url(url_raw) if url_raw else "",
    }


def select_tencent_activity(
    items: list[TencentInspirationItem],
    *,
    expected_id: str = "",
    expected_name: str = "",
    expected_creator: str = "",
    raw_query: str = "",
) -> TencentInspirationItem:
    """从视频号活动候选列表中严格匹配目标活动，未匹配或多义未决时抛错防降级。"""
    if not items:
        target_label = raw_query or expected_name or expected_id
        raise TencentInspirationError(
            f"未在微信视频号找到匹配「{target_label}」的活动，已中止上传（拒绝退回「不参与活动」）。"
        )

    if expected_id:
        id_hits = [it for it in items if it.activity_id == expected_id]
        if id_hits:
            return id_hits[0]
        raise TencentInspirationError(
            f"指定的视频号活动 ID（{expected_id[:28]}...）未在平台搜索结果中命中，可能已过期或下线，已中止上传。"
        )

    name_norm = (expected_name or raw_query or "").strip().lower()
    creator_norm = (expected_creator or "").strip().lower()

    # 1. 发起方 + 活动名精确匹配
    if creator_norm and name_norm:
        both_exact = [
            it
            for it in items
            if it.title.strip().lower() == name_norm and it.creator.strip().lower() == creator_norm
        ]
        if both_exact:
            return both_exact[0]

    # 2. 活动名精确匹配
    exact_name = [it for it in items if it.title.strip().lower() == name_norm]
    if len(exact_name) == 1:
        return exact_name[0]
    if len(exact_name) > 1:
        if creator_norm:
            filtered = [it for it in exact_name if creator_norm in it.creator.strip().lower()]
            if len(filtered) == 1:
                return filtered[0]
        choices = "、".join(it.match_key for it in exact_name[:5])
        raise TencentInspirationError(
            f"活动名「{expected_name or raw_query}」存在多个同名活动（{choices}），"
            "请用「发起方 · 活动名」格式指定 --inspiration 或直接传 --entry-url。"
        )

    # 3. 完整 match_key 精确匹配
    exact_key = [it for it in items if it.match_key.strip().lower() == name_norm]
    if len(exact_key) == 1:
        return exact_key[0]

    # 4. 唯一子串匹配
    partial = [
        it
        for it in items
        if name_norm in it.title.strip().lower() or name_norm in it.match_key.strip().lower()
    ]
    if len(partial) == 1:
        return partial[0]
    if len(partial) > 1:
        choices = "、".join(it.match_key for it in partial[:5])
        raise TencentInspirationError(
            f"关键词「{expected_name or raw_query}」命中多个视频号活动（{choices}），"
            "请指定更精确的活动名或直接传 --entry-url。"
        )

    raise TencentInspirationError(
        f"未在微信视频号找到匹配「{raw_query or expected_name}」的活动，已中止上传（拒绝退回「不参与活动」）。"
    )


def verify_tencent_activity_display(display_text: str, expected_title: str) -> str:
    """校验发表页 .post-activity-wrap .activity-display 确实已回显所选活动。"""
    cleaned = " ".join((display_text or "").split()).strip()
    if not cleaned or cleaned == "不参与活动":
        raise TencentInspirationError(
            f"微信视频号发表页活动控件仍为「{cleaned or '空'}」，未成功挂载活动「{expected_title}」，已中止上传。"
        )
    if expected_title and expected_title.strip().lower() not in cleaned.lower():
        raise TencentInspirationError(
            f"微信视频号发表页活动回显不匹配：期望包含「{expected_title}」，实际显示「{cleaned}」，已中止上传。"
        )
    return cleaned


def _build_launch_kwargs(headless: bool) -> dict[str, Any]:
    launch_kwargs: dict[str, Any] = {"headless": headless}
    if LOCAL_CHROME_PATH:
        launch_kwargs["executable_path"] = LOCAL_CHROME_PATH
    else:
        launch_kwargs["channel"] = CHANNEL
    return launch_kwargs


async def _ensure_tencent_logged_in(page: Page) -> None:
    if "/login" in (page.url or "").lower():
        raise TencentInspirationError(
            "微信视频号 Cookie 已失效（已跳转登录页），请先重新扫码登录，本命令不自动弹窗。"
        )
    for fr in page.frames:
        if "open.weixin.qq.com/connect/qrconnect" in (fr.url or ""):
            raise TencentInspirationError(
                "微信视频号 Cookie 已失效（页面出现扫码登录框），请先重新扫码登录，本命令不自动弹窗。"
            )


async def _open_tencent_create_spa_readonly(page: Page) -> None:
    """从 /platform 首页点击「发表视频」安全进入已挂载微应用的发表页（不上传任何文件）。"""
    await page.goto(TENCENT_HOME_URL, timeout=90000, wait_until="domcontentloaded")
    try:
        await page.wait_for_url("**/login.html**", timeout=5000)
        raise TencentInspirationError(
            "微信视频号 Cookie 已失效（已跳转登录页），请先重新扫码登录，本命令不自动弹窗。"
        )
    except TencentInspirationError:
        raise
    except Exception:
        pass
    await _ensure_tencent_logged_in(page)

    publish_entry = page.locator("button.weui-desktop-btn", has_text="发表视频").first
    await publish_entry.wait_for(state="visible", timeout=25000)
    await publish_entry.click()
    try:
        await page.wait_for_url("**/platform/post/create**", timeout=30000)
    except Exception:
        pass
    await page.wait_for_timeout(3000)
    await _ensure_tencent_logged_in(page)

    # 等待发表页的 .post-activity-wrap 渲染就绪
    act_wrap = page.locator(".post-activity-wrap .activity-display").first
    await act_wrap.wait_for(state="visible", timeout=25000)


async def _query_post_search_event(page: Page, query: str) -> dict[str, Any]:
    return await page.evaluate(
        """async ({q, reqId, ts}) => {
            const resp = await fetch("/micro/content/cgi-bin/mmfinderassistant-bin/post/post_search_event", {
                method: "POST",
                credentials: "include",
                headers: {"Content-Type": "application/json"},
                body: JSON.stringify({
                    query: q,
                    lastBuff: "",
                    requestId: reqId,
                    timestamp: ts
                })
            });
            return await resp.json();
        }""",
        {"q": query, "reqId": str(uuid.uuid4()), "ts": str(int(time.time() * 1000))},
    )


async def _query_own_event_list(page: Page) -> dict[str, Any]:
    return await page.evaluate(
        """async ({ts}) => {
            const resp = await fetch("/micro/content/cgi-bin/mmfinderassistant-bin/event/event_list", {
                method: "POST",
                credentials: "include",
                headers: {"Content-Type": "application/json"},
                body: JSON.stringify({timestamp: ts})
            });
            return await resp.json();
        }""",
        {"ts": str(int(time.time() * 1000))},
    )


async def fetch_tencent_inspirations(
    account_file: str,
    *,
    keyword: str = "",
    limit: int = 20,
    headless: bool = True,
) -> dict[str, Any]:
    """只读查询微信视频号可挂载活动/灵感列表（不回写 Cookie、不上传文件）。"""
    if not os.path.exists(account_file):
        raise TencentInspirationError(f"微信视频号 Cookie 文件不存在，请先完成登录: {account_file}")

    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(**_build_launch_kwargs(headless=headless))
        context = await browser.new_context(
            storage_state=account_file,
            viewport={"width": 1600, "height": 1200},
        )
        try:
            page = await context.new_page()
            await _open_tencent_create_spa_readonly(page)

            collected: list[TencentInspirationItem] = []
            try:
                own_payload = await _query_own_event_list(page)
                collected.extend(parse_tencent_own_events(own_payload))
            except Exception:
                pass

            kw = (keyword or "").strip()
            seeds = (kw,) if kw else TENCENT_DEFAULT_SEEDS
            for seed in seeds:
                payload = await _query_post_search_event(page, seed)
                if isinstance(payload, dict) and payload.get("errCode") not in (0, None):
                    raise TencentInspirationError(
                        f"视频号活动检索接口返回异常 errCode={payload.get('errCode')}: {payload.get('errMsg', '')}"
                    )
                collected.extend(parse_tencent_search_events(payload, query_seed=seed))
                if not kw and len(dedupe_and_limit_tencent_items(collected, limit=0)) >= limit * 2:
                    break

            final_items = dedupe_and_limit_tencent_items(collected, keyword=kw, limit=limit)
            return {
                "platform": "tencent",
                "keyword": kw,
                "query_seeds": list(seeds),
                "platform_note": (
                    "微信视频号助手 Web 端无独立「创作灵感」侧边栏页面；"
                    "当前列表来自发表页活动检索接口（post_search_event）与已发起活动列表（event_list）。"
                ),
                "count": len(final_items),
                "items": [it.to_dict() for it in final_items],
            }
        finally:
            await context.close()
            await browser.close()


async def bind_tencent_activity_on_create_page(
    page: Page,
    *,
    inspiration: str | None = None,
    entry_url: str | None = None,
) -> TencentBoundActivity:
    """在微信视频号发表页（/platform/post/create）上检索、点击绑定并核验目标活动。

    必须在上传视频文件前执行一次；若找不到、已失效或绑定后回显仍为「不参与活动」，
    立即抛 TencentInspirationError 中止流程。
    """
    spec = parse_tencent_inspiration_query(inspiration=inspiration, entry_url=entry_url)
    search_query = spec["search_query"]
    if not search_query:
        raise TencentInspirationError(
            "视频号按活动挂载需要明确的活动名称或关键词（无法仅凭裸 ID 在搜索框检索），"
            "请配合传 --inspiration '<活动名称>' 或使用 `sau tencent inspirations` 输出的完整 --entry-url。"
        )

    await _ensure_tencent_logged_in(page)
    act_display = page.locator(".post-activity-wrap .activity-display").first
    try:
        await act_display.wait_for(state="visible", timeout=20000)
    except Exception as exc:
        raise TencentInspirationError(
            "微信视频号发表页未出现「活动」挂载组件（.post-activity-wrap），无法绑定活动，已中止上传。"
        ) from exc

    # 先通过页面同源 API 精确核验目标活动确实存在且唯一可判定
    api_payload = await _query_post_search_event(page, search_query)
    if isinstance(api_payload, dict) and api_payload.get("errCode") not in (0, None):
        raise TencentInspirationError(
            f"视频号活动检索失败（errCode={api_payload.get('errCode')}），已中止上传。"
        )
    candidates = parse_tencent_search_events(api_payload, query_seed=search_query)
    matched = select_tencent_activity(
        candidates,
        expected_id=spec["expected_id"],
        expected_name=spec["expected_name"],
        expected_creator=spec["expected_creator"],
        raw_query=spec["raw_inspiration"] or search_query,
    )

    # 通过真实发表页 UI 控件展开下拉、搜索并点击绑定该活动
    await act_display.scroll_into_view_if_needed()
    await act_display.click(timeout=6000)
    await page.wait_for_timeout(500)

    search_input = page.locator('.post-activity-wrap input[placeholder="搜索活动"], input[placeholder="搜索活动"]').first
    await search_input.wait_for(state="visible", timeout=8000)
    await search_input.fill("")
    await search_input.fill(matched.title)
    await page.wait_for_timeout(2000)

    # 在 .activity-item 中精确定位目标项（跳过第一项「不参与活动」）
    items_loc = page.locator(".post-activity-wrap .activity-item")
    total_dom = await items_loc.count()
    target_idx = -1
    for idx in range(total_dom):
        try:
            txt = " ".join((await items_loc.nth(idx).inner_text()).split()).strip()
        except Exception:
            continue
        if not txt or txt == "不参与活动":
            continue
        if matched.creator and matched.creator in txt and matched.title in txt:
            target_idx = idx
            break
        if txt == matched.title or txt.endswith(f"· {matched.title}"):
            target_idx = idx
            break
    if target_idx < 0:
        for idx in range(total_dom):
            try:
                txt = " ".join((await items_loc.nth(idx).inner_text()).split()).strip()
            except Exception:
                continue
            if txt and txt != "不参与活动" and matched.title in txt:
                target_idx = idx
                break

    if target_idx < 0:
        raise TencentInspirationError(
            f"在视频号发表页活动下拉列表中未能定位到「{matched.match_key}」，已中止上传（拒绝退回「不参与活动」）。"
        )

    target_item = items_loc.nth(target_idx)
    try:
        await target_item.scroll_into_view_if_needed(timeout=3000)
    except Exception:
        pass
    await target_item.click(timeout=6000)
    await page.wait_for_timeout(800)

    actual_display = await act_display.inner_text()
    verified_display = verify_tencent_activity_display(actual_display, matched.title)
    tencent_logger.success(f"🏷️ 已绑定并核验视频号活动：{verified_display}")

    return TencentBoundActivity(
        title=matched.title,
        creator=matched.creator,
        activity_id=matched.activity_id,
        display_text=verified_display,
        entry_url=matched.entry_url,
        search_query=search_query,
        landed_url=sanitize_tencent_url(page.url),
    )


async def ensure_tencent_activity_still_bound(
    page: Page,
    bound: TencentBoundActivity,
) -> TencentBoundActivity:
    """视频上传完毕后复核活动挂载是否被表单刷新重置；若重置则自动重绑并复验。"""
    act_display = page.locator(".post-activity-wrap .activity-display").first
    try:
        current = await act_display.inner_text()
        verify_tencent_activity_display(current, bound.title)
        return bound
    except Exception:
        tencent_logger.warning(f"🔄 检测到视频上传后活动挂载被重置，正在重新绑定「{bound.display_text}」...")
        return await bind_tencent_activity_on_create_page(
            page,
            inspiration=bound.display_text,
            entry_url=bound.entry_url or None,
        )
