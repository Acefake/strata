"""
全平台自媒体登录态保活与巡检脚本。
扫描 cookies/*.json：
- 视频号 (tencent_*): 访问创作者后台首页校验登录态，有效时自动回写刷新 storage_state (0600) 延长会话有效期。
- 其他平台 (douyin_*, xiaohongshu_*, kuaishou_*, bilibili_* 等): 调用 `sau <platform> check --account <name>` 校验。

按账号维度加文件锁 避免与上传/扫码冲突。
每次巡检后将状态摘要写入 logs/keepalive_status.json（绝不记录任何 Cookie 内容）。

全部有效退出码 0；任一失效退出码 1。仅输出账号状态摘要，绝不输出 Cookie 内容。
"""
from __future__ import annotations
from conf import chromium_launch_kwargs

import argparse
import asyncio
import json
import os
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse

from playwright.async_api import async_playwright

from conf import BASE_DIR

from sau_console.locks import AccountLockBusy, account_file_lock

COOKIES_DIR = BASE_DIR / "cookies"
LOGS_DIR = BASE_DIR / "logs"
STATUS_FILE = LOGS_DIR / "keepalive_status.json"
SAU_BIN = Path(__file__).with_name("sau_cli.py")

SUPPORTED_PLATFORMS = (
    "facebook-page",
    "xiaohongshu",
    "baijiahao",
    "instagram",
    "bilibili",
    "kuaishou",
    "facebook",
    "tencent",
    "youtube",
    "douyin",
    "alipay",
    "wechat",
    "xueqiu",
    "weibo",
    "zhihu",
    "dayu",
    "hupu",
)


def now_iso() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def parse_cookie_filename(path: Path) -> tuple[str, str] | None:
    stem = path.stem
    if stem.startswith("."):
        return None
    for plat in SUPPORTED_PLATFORMS:
        prefix = f"{plat}_"
        if stem.startswith(prefix) and len(stem) > len(prefix):
            return plat, stem[len(prefix):]
    return None


def load_keepalive_status() -> dict:
    if not STATUS_FILE.exists():
        return {"updated_at": None, "source": None, "accounts": {}}
    try:
        data = json.loads(STATUS_FILE.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            data.setdefault("accounts", {})
            return data
    except Exception:
        pass
    return {"updated_at": None, "source": None, "accounts": {}}


def save_keepalive_status(entries: list[dict], *, source: str = "cli", merge_existing: bool = True) -> dict:
    """Atomically write keepalive summary JSON (status metadata ONLY, zero credentials)."""
    with account_file_lock("studio", "keepalive-summary", timeout=5):
        return _write_status(entries, source, merge_existing)


def _write_status(entries, source, merge_existing):
    LOGS_DIR.mkdir(parents=True, exist_ok=True)
    existing = load_keepalive_status() if merge_existing else {"accounts": {}}
    accounts_map: dict[str, dict] = dict(existing.get("accounts") or {})

    checked_ts = now_iso()
    for entry in entries:
        key = f"{entry['platform']}_{entry['account']}"
        # Explicitly whitelist safe summary keys only
        accounts_map[key] = {
            "platform": str(entry["platform"]),
            "account": str(entry["account"]),
            "valid": entry.get("valid"),
            "status": str(entry.get("status", "unknown")),
            "checked_at": str(entry.get("checked_at") or checked_ts),
        }

    # Prune accounts whose cookie file no longer exists
    if COOKIES_DIR.exists():
        existing_keys = set()
        for cf in COOKIES_DIR.glob("*.json"):
            parsed = parse_cookie_filename(cf)
            if parsed:
                existing_keys.add(f"{parsed[0]}_{parsed[1]}")
        accounts_map = {k: v for k, v in accounts_map.items() if k in existing_keys}

    valid_count = sum(1 for v in accounts_map.values() if v.get("valid") is True)
    expired_count = sum(1 for v in accounts_map.values() if v.get("valid") is False)
    unknown_count = len(accounts_map) - valid_count - expired_count

    payload = {
        "updated_at": checked_ts,
        "source": source,
        "total": len(accounts_map),
        "valid_count": valid_count,
        "expired_count": expired_count,
        "unknown_count": unknown_count,
        "accounts": accounts_map,
    }

    tmp_file = STATUS_FILE.with_name(f".{STATUS_FILE.name}.tmp.{os.getpid()}")
    tmp_file.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    os.chmod(tmp_file, 0o600)
    os.replace(tmp_file, STATUS_FILE)
    return payload


async def keepalive_tencent(cookie_file: Path) -> tuple[bool, str]:
    async with async_playwright() as p:
        browser = await p.chromium.launch(**chromium_launch_kwargs(headless=True))
        try:
            ctx = await browser.new_context(storage_state=str(cookie_file))
            page = await ctx.new_page()
            await page.goto(
                "https://channels.weixin.qq.com/platform",
                timeout=60000,
                wait_until="domcontentloaded",
            )
            await page.wait_for_timeout(4500)

            url = page.url or ""
            parsed = urlparse(url)
            if "login" in url.lower() or parsed.hostname != "channels.weixin.qq.com" or not parsed.path.startswith("/platform"):
                return False, "redirected_to_login"
            if any("open.weixin.qq.com/connect/qrconnect" in (fr.url or "") for fr in page.frames):
                return False, "qrconnect_login_frame_present"

            # Atomic write with 0600 permissions
            tmp_file = cookie_file.with_name(f".{cookie_file.name}.tmp.{os.getpid()}")
            try:
                await ctx.storage_state(path=str(tmp_file))
                os.chmod(tmp_file, 0o600)
                os.replace(tmp_file, cookie_file)
                os.chmod(cookie_file, 0o600)
            finally:
                if tmp_file.exists():
                    try:
                        tmp_file.unlink()
                    except OSError:
                        pass
            return True, "refreshed"
        except Exception as exc:
            return False, f"error:{type(exc).__name__}"
        finally:
            await browser.close()


def check_via_sau(platform: str, account: str) -> tuple[bool, str]:
    proc = subprocess.run(
        [sys.executable, "-B", "-X", "utf8", str(SAU_BIN), platform, "check", "--account", account],
        capture_output=True,
        text=True,
        timeout=90,
    )
    if proc.returncode == 0:
        return True, "valid"
    return False, "expired_or_invalid"


async def keepalive_single_account(platform: str, account: str, cookie_file: Path, *, lock_timeout: float = 8.0) -> dict:
    checked_at = now_iso()
    try:
        with account_file_lock(platform, account, timeout=lock_timeout, owner="keepalive"):
            if platform == "tencent":
                ok, detail = await keepalive_tencent(cookie_file)
            else:
                ok, detail = await asyncio.to_thread(check_via_sau, platform, account)
            return {
                "platform": platform,
                "account": account,
                "valid": ok,
                "status": detail,
                "checked_at": checked_at,
            }
    except AccountLockBusy:
        return {
            "platform": platform,
            "account": account,
            "valid": None,
            "status": "busy_skipped",
            "checked_at": checked_at,
        }


async def run_keepalive(
    *,
    platform_filter: str | None = None,
    account_filter: str | None = None,
    source: str = "cli",
    lock_timeout: float = 8.0,
) -> dict:
    if not COOKIES_DIR.exists():
        result = {"checked_at": now_iso(), "source": source, "total": 0, "valid": [], "expired": [], "skipped": []}
        save_keepalive_status([], source=source, merge_existing=False)
        return result

    cookie_files = sorted(COOKIES_DIR.glob("*.json"))
    valid: list[dict] = []
    expired: list[dict] = []
    skipped: list[dict] = []
    all_entries: list[dict] = []

    for cf in cookie_files:
        parsed = parse_cookie_filename(cf)
        if not parsed:
            continue
        platform, account = parsed
        if platform_filter and platform != platform_filter:
            continue
        if account_filter and account != account_filter:
            continue

        entry = await keepalive_single_account(platform, account, cf, lock_timeout=lock_timeout)
        all_entries.append(entry)
        if entry["valid"] is True:
            valid.append(entry)
        elif entry["valid"] is False:
            expired.append(entry)
        else:
            skipped.append(entry)

    save_keepalive_status(all_entries, source=source, merge_existing=bool(platform_filter or account_filter))

    return {
        "checked_at": now_iso(),
        "source": source,
        "total": len(all_entries),
        "valid": valid,
        "expired": expired,
        "skipped": skipped,
    }


async def main() -> int:
    parser = argparse.ArgumentParser(description="SAU 全平台登录态保活与巡检")
    parser.add_argument("--platform", default=None, help="仅检测指定平台")
    parser.add_argument("--account", default=None, help="仅检测指定账号别名")
    parser.add_argument("--source", default="cli", help="调用来源标记（cli / launchd / console）")
    args = parser.parse_args()

    result = await run_keepalive(
        platform_filter=args.platform,
        account_filter=args.account,
        source=args.source,
    )
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if not result["expired"] else 1


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
