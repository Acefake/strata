"""Read-only Tencent Channels (微信视频号) creator queue, drafts, and collections client."""
from __future__ import annotations

import hashlib
import json
import threading
import time
from collections import OrderedDict
from datetime import datetime
from pathlib import Path
from typing import Any

import requests

from sau_console.config import COOKIES_DIR, DEFAULT_TENCENT_COLLECTIONS
from sau_console.security import is_safe_identifier

CACHE_TTL_SECONDS = 300  # 5 minutes
_MAX_COVER_CACHE = 240

_BASE_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Origin": "https://channels.weixin.qq.com",
    "Referer": "https://channels.weixin.qq.com/platform/post/list",
    "Content-Type": "application/json",
}

_API_AUTH_DATA = "https://channels.weixin.qq.com/cgi-bin/mmfinderassistant-bin/auth/auth_data"
_API_POST_LIST = "https://channels.weixin.qq.com/micro/content/cgi-bin/mmfinderassistant-bin/post/post_list"
_API_DRAFT_LIST = "https://channels.weixin.qq.com/micro/content/cgi-bin/mmfinderassistant-bin/post/get_draft_list"
_API_COLLECTION_LIST = "https://channels.weixin.qq.com/micro/content/cgi-bin/mmfinderassistant-bin/collection/get_collection_list"


def _fmt_ts(ts: int | float | None) -> str:
    if not ts or int(ts) <= 0:
        return ""
    return datetime.fromtimestamp(int(ts)).astimezone().strftime("%Y-%m-%d %H:%M")


def _extract_title_summary(desc_obj: dict) -> tuple[str, str, str]:
    raw_desc = str(desc_obj.get("description") or "").strip()
    lines = [ln.strip() for ln in raw_desc.splitlines() if ln.strip()]
    first_line = lines[0] if lines else ""
    short_title_arr = desc_obj.get("shortTitle") or []
    short_title = ""
    if isinstance(short_title_arr, list) and short_title_arr:
        first_st = short_title_arr[0]
        if isinstance(first_st, dict):
            short_title = str(first_st.get("shortTitle") or "").strip()
        elif isinstance(first_st, str):
            short_title = first_st.strip()
    title = short_title or first_line[:60] or "（无标题）"
    summary = raw_desc[:180]
    return title, short_title, summary


def parse_original_info(raw: dict[str, Any], *, kind: str) -> dict[str, Any]:
    """Parse real WeChat Channels original declaration & audit fields safely.

    Observed fields from `post_list` and `get_draft_list`:
    - `originalInfo`: `{"isDeclared": 0|1, "auditOriginalFlag": 0|1|2|5, "isOriginalUpgrad": 0|1}`
    - `showOriginal`: bool (True only after published & approved; always False while scheduled)
    """
    orig_info = raw.get("originalInfo")
    has_orig_dict = isinstance(orig_info, dict)
    show_original_raw = raw.get("showOriginal")
    show_original = show_original_raw is True

    audit_flag: int | None = None
    if has_orig_dict and orig_info.get("auditOriginalFlag") is not None:
        try:
            audit_flag = int(orig_info.get("auditOriginalFlag"))
        except (TypeError, ValueError):
            audit_flag = None

    is_upgraded = False
    if has_orig_dict and orig_info.get("isOriginalUpgrad") is not None:
        try:
            is_upgraded = bool(int(orig_info.get("isOriginalUpgrad")))
        except (TypeError, ValueError):
            is_upgraded = False

    original_declared: bool | None = None
    if has_orig_dict and orig_info.get("isDeclared") is not None:
        try:
            original_declared = bool(int(orig_info.get("isDeclared"))) or show_original
        except (TypeError, ValueError):
            original_declared = True if show_original else None
    elif show_original:
        original_declared = True
    else:
        original_declared = None

    if original_declared is None:
        return {
            "original_declared": None,
            "original_effective": None,
            "original_status": "unknown",
            "original_label": "原创状态未知",
            "original_type": None,
            "original_detail": "接口未返回原创声明字段，无法判定原创状态",
            "original_audit_flag": audit_flag,
        }

    if original_declared is False:
        return {
            "original_declared": False,
            "original_effective": False,
            "original_status": "not_declared",
            "original_label": "未声明原创",
            "original_type": None,
            "original_detail": "未勾选声明原创，可能影响原创保护与创作者分成收益",
            "original_audit_flag": audit_flag,
        }

    # original_declared is True
    if show_original:
        orig_type = "原创保护升级" if is_upgraded else "已生效"
        detail = "已声明原创 · 平台审核通过并已展示原创标" + ("（原创保护升级）" if is_upgraded else "")
        return {
            "original_declared": True,
            "original_effective": True,
            "original_status": "verified",
            "original_label": "原创",
            "original_type": orig_type,
            "original_detail": detail,
            "original_audit_flag": audit_flag,
        }

    if kind == "scheduled":
        return {
            "original_declared": True,
            "original_effective": None,
            "original_status": "declared_pending",
            "original_label": "原创",
            "original_type": "待发表生效",
            "original_detail": "已声明原创 · 定时发表后由平台审核生效",
            "original_audit_flag": audit_flag,
        }

    if kind == "draft":
        return {
            "original_declared": True,
            "original_effective": None,
            "original_status": "declared_draft",
            "original_label": "原创",
            "original_type": "草稿已勾选",
            "original_detail": "草稿已勾选声明原创",
            "original_audit_flag": audit_flag,
        }

    # Published with isDeclared=1 but showOriginal=False
    if audit_flag in (None, 0):
        return {
            "original_declared": True,
            "original_effective": False,
            "original_status": "auditing",
            "original_label": "原创审核中",
            "original_type": "审核中",
            "original_detail": "已声明原创 · 平台原创审核中",
            "original_audit_flag": audit_flag,
        }

    return {
        "original_declared": True,
        "original_effective": False,
        "original_status": "rejected",
        "original_label": "原创未通过",
        "original_type": f"审核未通过({audit_flag})",
        "original_detail": f"已勾选声明原创，但平台未展示原创标（auditOriginalFlag={audit_flag}），请核查原创权益",
        "original_audit_flag": audit_flag,
    }


def summarize_original_items(items: list[dict[str, Any]]) -> dict[str, int]:
    """Count original declaration states for a list of normalized items."""
    return {
        "total": len(items),
        "declared": sum(1 for it in items if it.get("original_declared") is True),
        "non_declared": sum(1 for it in items if it.get("original_declared") is False),
        "unknown": sum(1 for it in items if it.get("original_declared") is None),
        "effective": sum(1 for it in items if it.get("original_effective") is True),
        "rejected": sum(1 for it in items if it.get("original_status") == "rejected"),
    }


def _empty_summary() -> dict[str, int]:
    return {
        "scheduled_total": 0,
        "scheduled_original_count": 0,
        "scheduled_non_original_count": 0,
        "scheduled_unknown_original_count": 0,
        "published_total": 0,
        "published_original_count": 0,
        "published_effective_original_count": 0,
        "published_rejected_original_count": 0,
        "published_non_original_count": 0,
        "published_unknown_original_count": 0,
        "drafts_total": 0,
        "drafts_original_count": 0,
        "drafts_non_original_count": 0,
        "drafts_unknown_original_count": 0,
    }


class TencentQueueService:
    """In-memory cached read-only fetcher + opaque cover image proxy."""

    def __init__(self, ttl_seconds: int = CACHE_TTL_SECONDS) -> None:
        self.ttl_seconds = ttl_seconds
        self._lock = threading.Lock()
        self._cache: dict[str, tuple[float, dict[str, Any]]] = {}
        self._profile_cache: dict[str, dict[str, Any]] = {}
        # Maps opaque 16-char hash -> (remote_url, cookie_file_str)
        self._cover_registry: OrderedDict[str, tuple[str, str]] = OrderedDict()
        # Cached image bytes: key -> (expires_at, content_type, data_bytes)
        self._cover_bytes: OrderedDict[str, tuple[float, str, bytes]] = OrderedDict()

    def _register_cover(self, remote_url: str | None, cookie_file: Path) -> str | None:
        url = (remote_url or "").strip()
        if not url or not url.startswith(("http://", "https://")):
            return None
        key = hashlib.sha256(url.encode("utf-8")).hexdigest()[:16]
        with self._lock:
            self._cover_registry[key] = (url, str(cookie_file))
            self._cover_registry.move_to_end(key)
            while len(self._cover_registry) > _MAX_COVER_CACHE:
                self._cover_registry.popitem(last=False)
        return f"/api/media/cover/{key}"

    def fetch_cover_image(self, key: str) -> tuple[bytes, str] | None:
        if not key or len(key) > 32 or not key.isalnum():
            return None
        now = time.monotonic()
        with self._lock:
            cached = self._cover_bytes.get(key)
            if cached and cached[0] > now:
                return cached[2], cached[1]
            entry = self._cover_registry.get(key)
        if not entry:
            return None
        remote_url, cookie_file_str = entry
        try:
            sess = self._build_session(Path(cookie_file_str)) if Path(cookie_file_str).exists() else requests.Session()
            resp = sess.get(
                remote_url,
                headers={"User-Agent": _BASE_HEADERS["User-Agent"], "Referer": "https://channels.weixin.qq.com/"},
                timeout=10,
            )
            if resp.status_code != 200 or not resp.content:
                return None
            ctype = resp.headers.get("Content-Type", "image/jpeg").split(";")[0].strip()
            if not ctype.startswith("image/"):
                ctype = "image/jpeg"
            with self._lock:
                self._cover_bytes[key] = (now + 300, ctype, resp.content)
                self._cover_bytes.move_to_end(key)
                while len(self._cover_bytes) > 80:
                    self._cover_bytes.popitem(last=False)
            return resp.content, ctype
        except Exception:
            return None

    def invalidate(self, account: str | None = None) -> None:
        with self._lock:
            if account:
                self._cache.pop(account, None)
            else:
                self._cache.clear()

    def get_cached_profile(self, account: str) -> dict[str, Any] | None:
        with self._lock:
            prof = self._profile_cache.get(account)
            return dict(prof) if prof else None

    @staticmethod
    def _build_session(cookie_file: Path) -> requests.Session:
        state = json.loads(cookie_file.read_text(encoding="utf-8"))
        sess = requests.Session()
        for c in state.get("cookies", []) or []:
            name = c.get("name")
            value = c.get("value")
            if name and value is not None:
                sess.cookies.set(
                    name,
                    value,
                    domain=c.get("domain", ""),
                    path=c.get("path", "/"),
                )
        return sess

    def _normalize_post_item(
        self,
        raw: dict[str, Any],
        *,
        kind: str,
        cookie_file: Path,
    ) -> dict[str, Any]:
        desc_obj = raw.get("desc") or {}
        title, short_title, summary = _extract_title_summary(desc_obj)
        media_list = desc_obj.get("media") or []
        first_media = media_list[0] if isinstance(media_list, list) and media_list else {}
        cover_raw = (
            first_media.get("coverUrl")
            or first_media.get("thumbUrl")
            or first_media.get("fullThumbUrl")
            or ""
        )
        cover_proxy_url = self._register_cover(cover_raw, cookie_file)

        topic_obj = desc_obj.get("topic") or {}
        collection_name = str(topic_obj.get("collectionName") or "").strip()

        create_time = int(raw.get("createTime") or 0)
        effective_time = int(raw.get("effectiveTime") or 0)

        status_map = {
            "scheduled": "已定时",
            "published": "已发表",
            "draft": "草稿",
        }
        raw_id = str(raw.get("objectId") or "")
        safe_id = raw_id.split("/")[-1][:24] if raw_id else ""
        orig_fields = parse_original_info(raw, kind=kind)

        return {
            "id": safe_id,
            "kind": kind,
            "status_label": status_map.get(kind, kind),
            "title": title,
            "short_title": short_title,
            "summary": summary,
            "collection_name": collection_name,
            "create_time": create_time,
            "create_time_str": _fmt_ts(create_time),
            "effective_time": effective_time,
            "effective_time_str": _fmt_ts(effective_time),
            "duration_sec": int(first_media.get("videoPlayLen") or 0),
            "read_count": int(raw.get("readCount") or 0),
            "like_count": int(raw.get("likeCount") or 0),
            "comment_count": int(raw.get("commentCount") or 0),
            "forward_count": int(raw.get("forwardCount") or 0),
            "fav_count": int(raw.get("favCount") or 0),
            "cover_url": cover_proxy_url,
            "analytics_metrics": {
                "views": raw.get("readCount"),
                "likes": raw.get("likeCount"),
                "comments": raw.get("commentCount"),
                "shares": raw.get("forwardCount"),
                "saves": raw.get("favCount"),
            } if kind == "published" else {},
            **orig_fields,
        }

    def fetch_queue(self, account: str = "main", *, force_refresh: bool = False) -> dict[str, Any]:
        if not is_safe_identifier(account):
            raise ValueError("非法账号名称")

        now_mono = time.monotonic()
        if not force_refresh:
            with self._lock:
                entry = self._cache.get(account)
                if entry and (now_mono - entry[0]) < self.ttl_seconds:
                    data = dict(entry[1])
                    data["cached"] = True
                    data["cache_age_seconds"] = int(now_mono - entry[0])
                    return data

        cookie_file = COOKIES_DIR / f"tencent_{account}.json"
        fetched_at = datetime.now().astimezone().isoformat(timespec="seconds")

        if not cookie_file.exists():
            return {
                "account": account,
                "auth_valid": False,
                "error": f"未找到账号 tencent/{account} 的登录态文件，请先扫码登录。",
                "fetched_at": fetched_at,
                "cached": False,
                "cache_ttl_seconds": self.ttl_seconds,
                "profile": None,
                "counts": {"scheduled": 0, "published": 0, "drafts": 0, "collections": 0},
                "summary": _empty_summary(),
                "scheduled": [],
                "published": [],
                "drafts": [],
                "collections": [{"name": n, "feed_count": 0, "total_read_count": 0} for n in DEFAULT_TENCENT_COLLECTIONS],
            }

        try:
            sess = self._build_session(cookie_file)
            ts_ms = str(int(time.time() * 1000))
            base_body = {"timestamp": ts_ms, "scene": 7, "reqScene": 7}

            # 1. Auth & account profile
            auth_resp = sess.post(_API_AUTH_DATA, json=base_body, headers=_BASE_HEADERS, timeout=15).json()
            if auth_resp.get("errCode") != 0:
                return {
                    "account": account,
                    "auth_valid": False,
                    "error": f"视频号登录态已失效（errCode={auth_resp.get('errCode')}），请重新扫码登录。",
                    "fetched_at": fetched_at,
                    "cached": False,
                    "cache_ttl_seconds": self.ttl_seconds,
                    "profile": None,
                    "counts": {"scheduled": 0, "published": 0, "drafts": 0, "collections": 0},
                    "scheduled": [],
                    "published": [],
                    "drafts": [],
                    "collections": [{"name": n, "feed_count": 0, "total_read_count": 0} for n in DEFAULT_TENCENT_COLLECTIONS],
                }

            finder = (auth_resp.get("data") or {}).get("finderUser") or {}
            avatar_proxy = self._register_cover(finder.get("headImgUrl"), cookie_file)
            profile = {
                "nickname": str(finder.get("nickname") or account),
                "feeds_count": int(finder.get("feedsCount") or 0),
                "fans_count": int(finder.get("fansCount") or 0),
                "uniq_id": str(finder.get("uniqId") or ""),
                "avatar_url": avatar_proxy,
            }

            # 2. Post list (page 1, plus page 2 if total > 30 so recent published aren't hidden by many scheduled items)
            raw_posts: list[dict] = []
            post_total = 0
            posts_available = False
            for page_idx in (1, 2):
                p_resp = sess.post(
                    _API_POST_LIST,
                    json={
                        **base_body,
                        "pageSize": 30,
                        "currentPage": page_idx,
                        "userpageType": 11,
                        "stickyOrder": True,
                    },
                    headers=_BASE_HEADERS,
                    timeout=15,
                ).json()
                if p_resp.get("errCode") != 0:
                    break
                posts_available = True
                p_data = p_resp.get("data") or {}
                post_total = int(p_data.get("totalCount") or post_total)
                items = p_data.get("list") or []
                raw_posts.extend(items)
                if len(items) < 30 or len(raw_posts) >= 45:
                    break

            now_epoch = int(time.time())
            scheduled: list[dict] = []
            published: list[dict] = []
            seen_ids: set[str] = set()
            for item in raw_posts:
                oid = str(item.get("objectId") or "")
                if oid and oid in seen_ids:
                    continue
                if oid:
                    seen_ids.add(oid)
                eff = int(item.get("effectiveTime") or 0)
                if eff > now_epoch:
                    scheduled.append(self._normalize_post_item(item, kind="scheduled", cookie_file=cookie_file))
                else:
                    published.append(self._normalize_post_item(item, kind="published", cookie_file=cookie_file))

            # Scheduled: soonest upcoming first; Published: most recent first
            scheduled.sort(key=lambda x: x["effective_time"] or 0)
            published.sort(key=lambda x: x["create_time"] or 0, reverse=True)

            # 3. Drafts
            drafts: list[dict] = []
            draft_total = 0
            d_resp = sess.post(
                _API_DRAFT_LIST,
                json={**base_body, "pageSize": 20, "currentPage": 1},
                headers=_BASE_HEADERS,
                timeout=15,
            ).json()
            if d_resp.get("errCode") == 0:
                d_data = d_resp.get("data") or {}
                draft_total = int(d_data.get("totalCount") or 0)
                for d_item in d_data.get("list") or []:
                    drafts.append(self._normalize_post_item(d_item, kind="draft", cookie_file=cookie_file))
            drafts.sort(key=lambda x: x["create_time"] or 0, reverse=True)

            # 4. Collections
            collections: list[dict] = []
            c_resp = sess.post(
                _API_COLLECTION_LIST,
                json={
                    **base_body,
                    "pageNum": 1,
                    "pageSize": 50,
                    "collectionScene": 0,
                    "collectionBusinessType": 0,
                },
                headers=_BASE_HEADERS,
                timeout=15,
            ).json()
            if c_resp.get("errCode") == 0:
                for col in (c_resp.get("data") or {}).get("collectionList") or []:
                    name = str(col.get("name") or "").strip()
                    if not name:
                        continue
                    collections.append(
                        {
                            "name": name,
                            "desc": str(col.get("desc") or "").strip(),
                            "feed_count": int(col.get("feedCount") or 0),
                            "total_read_count": int(col.get("totalReadCount") or 0),
                            "last_update_str": _fmt_ts(col.get("lastUpdateTime")),
                        }
                    )
            if not collections:
                collections = [
                    {"name": n, "desc": "", "feed_count": 0, "total_read_count": 0, "last_update_str": ""}
                    for n in DEFAULT_TENCENT_COLLECTIONS
                ]

            published_slice = published[:25]
            sched_orig = summarize_original_items(scheduled)
            pub_orig = summarize_original_items(published_slice)
            draft_orig = summarize_original_items(drafts)

            result = {
                "account": account,
                "auth_valid": True,
                "error": None,
                "fetched_at": fetched_at,
                "cached": False,
                "cache_age_seconds": 0,
                "cache_ttl_seconds": self.ttl_seconds,
                "profile": profile,
                "counts": {
                    "scheduled": len(scheduled),
                    "published": len(published_slice),
                    "published_total_account": post_total,
                    "drafts": max(len(drafts), draft_total),
                    "collections": len(collections),
                },
                "summary": {
                    "scheduled_total": sched_orig["total"],
                    "scheduled_original_count": sched_orig["declared"],
                    "scheduled_non_original_count": sched_orig["non_declared"],
                    "scheduled_unknown_original_count": sched_orig["unknown"],
                    "published_total": pub_orig["total"],
                    "published_original_count": pub_orig["declared"],
                    "published_effective_original_count": pub_orig["effective"],
                    "published_rejected_original_count": pub_orig["rejected"],
                    "published_non_original_count": pub_orig["non_declared"],
                    "published_unknown_original_count": pub_orig["unknown"],
                    "drafts_total": draft_orig["total"],
                    "drafts_original_count": draft_orig["declared"],
                    "drafts_non_original_count": draft_orig["non_declared"],
                    "drafts_unknown_original_count": draft_orig["unknown"],
                },
                "scheduled": scheduled,
                "published": published_slice,
                "posts_available": posts_available,
                "drafts": drafts,
                "collections": collections,
            }

            with self._lock:
                self._cache[account] = (time.monotonic(), result)
                self._profile_cache[account] = profile

            return result
        except Exception as exc:
            return {
                "account": account,
                "auth_valid": False,
                "error": f"拉取视频号后台数据失败: {type(exc).__name__}",
                "fetched_at": fetched_at,
                "cached": False,
                "cache_ttl_seconds": self.ttl_seconds,
                "profile": self.get_cached_profile(account),
                "counts": {"scheduled": 0, "published": 0, "drafts": 0, "collections": 0},
                "summary": _empty_summary(),
                "scheduled": [],
                "published": [],
                "drafts": [],
                "collections": [{"name": n, "feed_count": 0, "total_read_count": 0} for n in DEFAULT_TENCENT_COLLECTIONS],
            }
