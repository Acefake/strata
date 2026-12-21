from conf import chromium_launch_kwargs
"""Read the works shown in Douyin Creator Center for one saved account."""
import re
from datetime import datetime

from playwright.sync_api import sync_playwright, TimeoutError as BrowserTimeout

from sau_console.config import COOKIES_DIR
from sau_console.security import is_safe_identifier

WORKS_URL = "https://creator.douyin.com/creator-micro/content/manage"


def fetch_works(account, *, first_page=False):
    if not is_safe_identifier(account):
        raise ValueError("非法账号别名")
    session = COOKIES_DIR / f"douyin_{account}.json"
    if not session.is_file():
        raise FileNotFoundError("请先绑定该抖音账号")
    try:
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(**chromium_launch_kwargs())
            page = browser.new_page(storage_state=str(session))
            page.goto(WORKS_URL, wait_until="commit", timeout=20000)
            page.wait_for_function(
                """() => /编辑作品|暂无作品|作品\\s*\\(0\\)/.test(document.body?.innerText || "")""",
                timeout=18000,
            )
            if page.url.split("?")[0].rstrip("/") != WORKS_URL:
                raise ValueError("抖音登录态失效，请重新扫码")
            cards = page.locator('article[class*="creator-work-card"]')
            total_text = page.locator("body").first.inner_text(timeout=5000)
            total = re.search(r"作品\s*\((\d+)\)", total_text)
            expected = int(total[1]) if total else None
            for _ in range(0 if first_page else 50):
                loaded = cards.count()
                if not loaded or (expected is not None and loaded >= expected):
                    break
                cards.last.scroll_into_view_if_needed(timeout=5000)
                page.mouse.wheel(0, 1800)
                try:
                    page.wait_for_function(
                        """count => document.querySelectorAll('article[class*="creator-work-card"]').length > count""",
                        arg=loaded,
                        timeout=6000,
                    )
                except BrowserTimeout:
                    break
            snapshot = page.evaluate(r"""() => {
                const text = document.body.innerText;
                const total = text.match(/作品\s*\((\d+)\)/)?.[1];
                const works = [];
                for (const row of document.querySelectorAll('article[class*="creator-work-card"]')) {
                    const content = row.innerText;
                    const title = (row.querySelector('button[class*="title"], [class*="creator-work-card__heading"]')?.innerText ?? content).split("\n编辑作品")[0].trim().replace(/^\d+:\d+\s*/, "");
                    const date = content.match(/\d{4}年\d{1,2}月\d{1,2}日\s*\d{1,2}:\d{2}/)?.[0] ?? "";
                    const lines = content.split("\n").map(line => line.trim());
                    const metricsStart = lines.lastIndexOf("播放");
                    const metricLines = metricsStart < 0 ? [] : lines.slice(metricsStart);
                    const metric = label => {
                        const index = metricLines.indexOf(label);
                        return index < 0 ? undefined : metricLines[index + 1];
                    };
                    const visibility = content.match(/^\s*(私密|公开|好友可见|仅自己可见)\s*$/m)?.[1];
                    const status = content.match(/^\s*(定时发布|审核中|发布失败|未通过审核)\s*$/m)?.[1];
                    works.push({
                        title, date, visibility, status, views: metric("播放"),
                        metrics: {
                            views: metric("播放"), likes: metric("点赞"), comments: metric("评论"),
                            shares: metric("分享"), saves: metric("收藏"), completion: metric("完播率"),
                            earlyExit: metric("2秒跳出率"), follows: metric("吸粉量"),
                        },
                    });
                }
                return {total, works};
            }""")
            return {**snapshot, "fetched_at": datetime.now().astimezone().isoformat(timespec="seconds")}
    except BrowserTimeout as exc:
        raise ValueError("抖音作品页加载超时，请检查登录态后重试") from exc
