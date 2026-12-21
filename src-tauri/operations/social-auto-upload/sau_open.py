"""
免扫码直达各平台创作者后台（复用 social-auto-upload 已保存的 Cookie 会话）。
关闭浏览器窗口时仅在校验当前页面仍处于已登录状态后，才安全回写最新登录态以延长会话有效期。

用法示例:
  sau-open tencent                    # 打开视频号助手首页（默认 account=main）
  sau-open tencent --drafts           # 直接进入视频号草稿箱
  sau-open douyin --account main      # 打开抖音创作者中心
  sau-open xiaohongshu --account main # 打开小红书创作者中心
"""
from __future__ import annotations
from conf import CHANNEL, LOCAL_CHROME_PATH

import argparse
import asyncio
import os
import sys
from pathlib import Path
from urllib.parse import urlparse

from playwright.async_api import async_playwright

from conf import BASE_DIR

from sau_console.locks import AccountLockBusy, account_file_lock

PLATFORM_URLS = {
    "tencent": "https://channels.weixin.qq.com/platform",
    "douyin": "https://creator.douyin.com/creator-micro/content/manage",
    "xiaohongshu": "https://creator.xiaohongshu.com/",
    "kuaishou": "https://cp.kuaishou.com/",
    "bilibili": "https://member.bilibili.com/",
    "wechat": "https://mp.weixin.qq.com/",
    "zhihu": "https://www.zhihu.com/creator",
    "weibo": "https://weibo.com/",
    "youtube": "https://studio.youtube.com/",
}

PLATFORM_EXPECTED_HOSTS = {
    "tencent": ("channels.weixin.qq.com",),
    "douyin": ("creator.douyin.com",),
    "xiaohongshu": ("creator.xiaohongshu.com",),
    "kuaishou": ("cp.kuaishou.com",),
    "bilibili": ("member.bilibili.com",),
    "wechat": ("mp.weixin.qq.com",),
    "zhihu": ("www.zhihu.com", "zhihu.com"),
    "weibo": ("weibo.com",),
    "youtube": ("studio.youtube.com",),
}

LOGIN_URL_MARKERS = (
    "/login",
    "login.html",
    "login-for-iframe",
    "passport.",
    "open.weixin.qq.com/connect/qrconnect",
    "sso.douyin.com",
    "accounts.google.com",
)


def is_login_url(url: str) -> bool:
    low = (url or "").strip().lower()
    if not low or low.startswith("about:") or low.startswith("chrome:"):
        return True
    parsed = urlparse(low)
    if parsed.scheme not in ("http", "https"):
        return True
    if any(marker in low for marker in LOGIN_URL_MARKERS):
        return True
    # Query-string redirect to login, e.g. ?redirect=... or path segment ending in login
    path_parts = [seg for seg in parsed.path.split("/") if seg]
    if any(seg in ("login", "signin", "sign-in", "qrlogin") for seg in path_parts):
        return True
    return False


async def is_page_authenticated(page, platform: str) -> tuple[bool, str]:
    """Check that a Playwright page is still logged in and not on a login/QR gate."""
    try:
        if hasattr(page, "is_closed") and page.is_closed():
            return False, "page_closed"
        url = (page.url or "").strip()
    except Exception:
        return False, "page_unreadable"

    if is_login_url(url):
        return False, "redirected_to_login"

    # Check all frames for WeChat qrconnect / login iframe
    try:
        frames = list(getattr(page, "frames", []) or [])
    except Exception:
        frames = []

    for frame in frames:
        f_url = (getattr(frame, "url", "") or "").lower()
        if "open.weixin.qq.com/connect/qrconnect" in f_url:
            return False, "qrconnect_iframe_present"
        if "login-for-iframe" in f_url:
            return False, "login_iframe_present"

    host = (urlparse(url).hostname or "").lower()
    expected_hosts = PLATFORM_EXPECTED_HOSTS.get(platform)
    if expected_hosts and host not in expected_hosts:
        return False, f"unexpected_host:{host}"

    if platform == "tencent":
        # Must stay under /platform (not bare root login page or login.html)
        path = urlparse(url).path or ""
        if not path.startswith("/platform"):
            return False, f"outside_platform:{path}"
        # Guard against inline QR login overlays
        for selector in (
            "div.login-qrcode-wrap",
            "div.qrcode-wrap img.qrcode",
            'span:has-text("微信扫码登录")',
        ):
            try:
                loc = page.locator(selector).first
                if await loc.count() and await loc.is_visible():
                    return False, "login_qrcode_visible"
            except Exception:
                continue

    return True, "authenticated"


async def is_context_authenticated(context, platform: str) -> tuple[bool, str]:
    """Validate that the browser context holds a live authenticated platform session.

    Refuses to save if:
    - no pages are open
    - any open page has been redirected to login or displays a qrconnect iframe
    - no open page is currently authenticated on the target platform
    """
    try:
        pages = [pg for pg in (context.pages or []) if not (hasattr(pg, "is_closed") and pg.is_closed())]
    except Exception:
        return False, "context_unreadable"

    if not pages:
        return False, "no_open_pages"

    has_valid_platform_page = False
    last_reason = "no_authenticated_platform_page"

    for pg in pages:
        ok, reason = await is_page_authenticated(pg, platform)
        if ok:
            has_valid_platform_page = True
        else:
            # If any page is explicitly showing login / qrconnect, abort immediately
            if reason in (
                "redirected_to_login",
                "qrconnect_iframe_present",
                "login_iframe_present",
                "login_qrcode_visible",
                "outside_platform:",
            ) or reason.startswith("outside_platform:"):
                return False, reason
            last_reason = reason

    if not has_valid_platform_page:
        return False, last_reason
    return True, "authenticated"


async def save_storage_state_safely(
    context,
    cookie_file: Path,
    platform: str,
    account: str,
) -> tuple[bool, str]:
    """Persist storage_state atomically (0600) ONLY if the session is verified authenticated."""
    ok, reason = await is_context_authenticated(context, platform)
    if not ok:
        return False, f"skip_dirty_write:{reason}"

    tmp_file = cookie_file.with_name(f".{cookie_file.name}.tmp.{os.getpid()}")
    try:
        with account_file_lock(platform, account, timeout=0.0, owner="sau_open"):
            cookie_file.parent.mkdir(parents=True, exist_ok=True)
            await context.storage_state(path=str(tmp_file))
            os.chmod(tmp_file, 0o600)
            os.replace(tmp_file, cookie_file)
            os.chmod(cookie_file, 0o600)
            return True, "saved"
    except AccountLockBusy:
        return False, "lock_busy_skipped"
    except Exception as exc:
        return False, f"save_error:{type(exc).__name__}"
    finally:
        if tmp_file.exists():
            try:
                tmp_file.unlink()
            except OSError:
                pass


async def open_studio(platform: str, account: str, drafts: bool = False) -> int:
    cookie_file = BASE_DIR / "cookies" / f"{platform}_{account}.json"
    if not cookie_file.exists():
        print(
            f"未找到登录态文件: {cookie_file}\n"
            f"请先运行: sau {platform} login --account {account} --headed",
            file=sys.stderr,
        )
        return 1

    url = PLATFORM_URLS[platform]
    launch_kwargs: dict = {"headless": False}
    if LOCAL_CHROME_PATH:
        launch_kwargs["executable_path"] = LOCAL_CHROME_PATH
    else:
        launch_kwargs["channel"] = CHANNEL

    async with async_playwright() as p:
        browser = await p.chromium.launch(**launch_kwargs)
        context = await browser.new_context(
            storage_state=str(cookie_file),
            no_viewport=True,
        )
        page = await context.new_page()
        await page.goto(url, wait_until="domcontentloaded")

        if platform == "tencent" and drafts:
            try:
                await page.wait_for_timeout(2500)
                draft_entry = page.locator("text=草稿箱").first
                if await draft_entry.count():
                    await draft_entry.evaluate("el => el.click()")
            except Exception:
                pass

        print(f"已免扫码打开 {platform}（账号: {account}）：{url}")
        print("关闭浏览器窗口后仅在登录态有效时安全回写刷新本地登录态（已启用防脏写保护）。")

        close_event = asyncio.Event()
        browser.on("disconnected", lambda: close_event.set())
        context.on("close", lambda: close_event.set())

        async def _watch_pages():
            ticks = 0
            while not close_event.is_set():
                if not context.pages:
                    close_event.set()
                    break
                ticks += 1
                if ticks in (12, 60) or (ticks > 60 and ticks % 60 == 0):
                    saved, reason = await save_storage_state_safely(context, cookie_file, platform, account)
                    if not saved and reason.startswith("skip_dirty_write:"):
                        print(f"[防脏写保护] 检测到页面未处于已登录状态 ({reason})，跳过回写。")
                await asyncio.sleep(0.5)

        watcher = asyncio.create_task(_watch_pages())
        try:
            await close_event.wait()
        except KeyboardInterrupt:
            pass
        finally:
            watcher.cancel()
            try:
                if context.pages:
                    saved, reason = await save_storage_state_safely(context, cookie_file, platform, account)
                    if saved:
                        print(f"已安全回写刷新登录态: {cookie_file}")
                    else:
                        print(f"[防脏写保护] 关闭前未回写登录态 ({reason})")
            except Exception:
                pass
            try:
                await browser.close()
            except Exception:
                pass
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="复用本地 SAU 登录态免扫码打开平台创作者后台")
    parser.add_argument(
        "platform",
        nargs="?",
        default="tencent",
        choices=sorted(PLATFORM_URLS.keys()),
        help="平台名称（默认: tencent）",
    )
    parser.add_argument("--account", default="main", help="账号别名（默认: main）")
    parser.add_argument("--drafts", action="store_true", help="视频号自动切到草稿箱")
    args = parser.parse_args()
    return asyncio.run(open_studio(args.platform, args.account, drafts=args.drafts))


if __name__ == "__main__":
    raise SystemExit(main())
