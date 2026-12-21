"""Short waits for YYBox QR sessions, retaining normal CLI timings."""
import asyncio
import os
import time


def enabled():
    return os.getenv("YYBOX_FAST_LOGIN") == "1"


def checks(count, interval):
    if not enabled():
        yield from range(count)
        return
    deadline = time.monotonic() + count * interval
    i = 0
    while time.monotonic() < deadline:
        yield i
        i += 1


def delay(interval):
    return min(interval, 0.15) if enabled() else interval


KEYS = {
    "douyin": {"sessionid"}, "weibo": {"SUB"},
    "baijiahao": {"BDUSS", "STOKEN"}, "hupu": {"u"},
}


async def has_key(context, platform):
    if not enabled():
        return True
    return any(c["name"] in KEYS[platform] and c["value"] for c in await context.cookies())


async def ready(context, platform):
    if not enabled():
        await asyncio.sleep(2)
        return
    if platform in KEYS:
        if not await has_key(context, platform):
            raise ValueError("登录凭据尚未就绪")
        return
    previous = None
    deadline = time.monotonic() + 2
    while time.monotonic() < deadline:
        cookies = await context.cookies()
        if cookies and cookies == previous:
            return
        previous = cookies
        await asyncio.sleep(0.15)
    if not previous:
        raise ValueError("未获得登录凭据")


async def verify(browser, path, url, selector, fallback):
    # Check the saved state in a clean context without another browser launch.
    if enabled():
        probe = None
        try:
            from utils.base_social_media import set_init_script
            probe = await browser.new_context(storage_state=str(path))
            await set_init_script(probe)
            page = await probe.new_page()
            await page.goto(url, wait_until="domcontentloaded", timeout=5000)
            await page.locator(selector).first.wait_for(state="visible", timeout=2000)
            if (page.url.startswith(url.split("?")[0]) and "login" not in page.url
                    and not any("open.weixin.qq.com/connect/qrconnect" in f.url for f in page.frames)):
                return True
        except Exception:
            pass
        finally:
            if probe is not None:
                await probe.close()
    return await fallback(str(path))
