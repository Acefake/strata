from conf import CHANNEL
"""Existing scheduled posts only. No upload, deletion or immediate publishing path."""
import asyncio
from sau_console import filelock as fcntl
import hashlib
import json
import os
import re
import sys
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

TZ = ZoneInfo("Asia/Shanghai")
FMT = "%Y-%m-%d %H:%M"


class Stop(RuntimeError):
    pass


def require(ok, message):
    if not ok:
        raise Stop(message)


def parse_time(s):
    dt = datetime.strptime(s, FMT).replace(tzinfo=TZ)
    require(dt.strftime(FMT) == s, "时间格式必须为 YYYY-MM-DD HH:MM")
    return dt


def queue(data, account, nickname):
    require(data.get("auth_valid") and data.get("posts_available")
            and data.get("account") == account
            and data["profile"]["nickname"] == nickname, "登录、账号或作品列表异常")
    rows = data["scheduled"]
    require(len(rows) == data["counts"]["scheduled"] and len(rows) < 60, "定时列表可能不完整")
    result = {}
    for x in rows:
        key = x["id"]
        require(key and key not in result and x["kind"] == "scheduled", "作品标识异常")
        result[key] = (x["short_title"], datetime.fromtimestamp(x["effective_time"], TZ).strftime(FMT),
                       x["create_time"], x["duration_sec"], x["collection_name"], x["summary"])
    return result


def prepare(plan, posts, now):
    require(isinstance(plan, list) and plan, "需要非空清单")
    current = posts.copy()
    out, used = [], set()
    for row in plan:
        require(set(row) == {"title", "from", "to"}, "清单字段须为 title/from/to")
        title, old, new = row["title"], row["from"], row["to"]
        require(isinstance(title, str) and title.strip() and parse_time(old) > now, "标题为空或定时已过")
        ids = [k for k, v in posts.items() if v[:2] == (title, old)]
        require(len(ids) == 1 and ids[0] not in used, "旧时间或标题不唯一、已变化或重复")
        key = ids[0]
        used.add(key)
        if new is not None:
            require(parse_time(new) > now and new != old, "目标时间无效")
            require(all(v[1] != new for v in current.values()), "目标档位已占用，先处理原作品")
            current[key] = (title, new, *current[key][2:])
        else:
            del current[key]
        out.append((key, row, current.copy()))
    return out


def verified(data, account, nickname, key, row, after):
    if queue(data, account, nickname) != after:
        return False
    if row["to"] is not None:
        return True
    return any(x["id"] == key and x["short_title"] == row["title"] and x["kind"] == "draft"
               for x in data["drafts"])


async def single(loc, reason):
    require(await loc.count() == 1 and await loc.is_visible(), reason)
    return loc


async def edit(page, row, nickname, before_commit, card=None):
    """Only submit through an unambiguous, scoped scheduling dialog."""
    await single(page.get_by_text(nickname, exact=True), "页面号名不唯一")
    if card is None:
        cards = page.locator('tr:visible,[role="row"]:visible,.post-item:visible,.video-item:visible,.finder-post-item:visible')
        cards = cards.filter(has=page.get_by_text(row["title"], exact=True)).filter(has_text=row["from"])
        card = await single(cards, "未唯一匹配可见作品及原时间")
        require("定时" in await card.inner_text(), "页面未确认定时状态")
    change = re.compile(r"^(修改定时|更改定时|修改发表时间|修改定时时间|调整定时|修改定时发表时间)$")
    cancel = re.compile(r"^(取消定时|取消定时发表|撤销定时|取消定时并转为草稿)$")
    action = change if row["to"] else cancel
    control = card.get_by_text(action)
    if await control.count() == 0:
        await (await single(card.get_by_text("更多", exact=True), "未找到定时管理入口")).click()
        menu = await single(page.locator('[role=menu]:visible,.weui-desktop-dropdown__list:visible'),
                            "更多菜单不唯一")
        control = menu.get_by_text(action)
    control = await single(control, "未找到明确的定时操作")
    if not row["to"]:
        require("转为草稿" in await control.inner_text() or await control.get_attribute("aria-haspopup") == "dialog",
                "未确认按钮会打开对话框或保留草稿")
    await control.click()
    dialogs = page.locator('[role=dialog]:visible,.weui-desktop-dialog:visible')
    await dialogs.first.wait_for(state="visible", timeout=4000)
    dialog = await single(dialogs, "非唯一确认框，停止")
    message = await dialog.inner_text()
    require(not re.search("删除|立即发|直接发|重新上传|不可恢复|重新发布", message), "存在删除或发布风险")
    if row["to"]:
        require(re.search("修改|更改|调整", message) and re.search("定时|发表时间", message), "非改期窗口")
        dt = await single(dialog.locator('input[placeholder="请选择发表时间"],input[type=datetime-local]'),
                          "未找到唯一的时间输入框")
        native = await dt.get_attribute("type") == "datetime-local"
        target = row["to"].replace(" ", "T") if native else row["to"]
        require((await dt.input_value()).replace("T", " ") == row["from"], "弹窗原时间不符")
        if await dt.is_editable():
            await dt.fill(target)
            await dt.press("Tab")
        else:
            await pick_date(page, dt, parse_time(row["to"]))
        require(await dt.input_value() == target, "时间回读不符")
        label = re.compile(r"^(确定|确认修改|保存修改|确认更改|保存)$")
    else:
        require(re.search("取消定时|撤销定时", message)
                and re.search(r"(转为|退回|存入|保存至|放入|移至|保留在|保存到|回到|存为)(作品)?草稿", message)
                and not re.search(r"不[会能可]?|无法|失败|丢失", message), "未明确保留为草稿，停止")
        label = re.compile(r"^(确认取消定时|确认撤销定时|确定|取消定时并转为草稿)$")
    button = await single(dialog.get_by_role("button", name=label), "缺少明确确认按钮")
    await before_commit()
    if row["to"]:
        require(await dt.input_value() == target, "提交前时间变化")
    await button.click(timeout=3000)


async def pick_date(page, field, target):
    await field.click()
    labels = page.locator("span.weui-desktop-picker__panel__label:visible")
    await labels.first.wait_for(timeout=2500)
    parts = [v.strip() for v in await labels.all_inner_texts()]
    require(f"{target.year}年" in parts and f"{target.month}月" in [v.lstrip("0") for v in parts],
            "月份不一致，停止")
    days = page.locator("table.weui-desktop-picker__table a:visible:not(.weui-desktop-picker__disabled):not(.weui-desktop-picker__faded)")
    day = days.filter(has_text=re.compile(rf"^\s*0?{target.day}\s*$"))
    await (await single(day, "目标日不可选")).click()
    clock = await single(page.locator('input[placeholder="请选择时间"]:visible,input[placeholder="选择时间"]:visible,input[type=time]:visible'), "时间控件不可用")
    await clock.fill(target.strftime("%H:%M"))
    await clock.press("Tab")


async def execute(args):
    # Older editable installs did not register the local console package.
    root = Path(__file__).resolve().parents[1]
    if (root/"sau_console/tencent_queue.py").is_file():
        sys.path.insert(0, str(root))
    from sau_console.tencent_queue import TencentQueueService
    from sau_commands.arguments import resolve_account_file
    from uploader.tencent_uploader.main import TENCENT_MANAGE_URL, async_playwright
    require(re.fullmatch(r"[\w-]+", args.account) and args.nickname.strip(), "账号无效")
    service = TencentQueueService()

    async def fetch():
        return await asyncio.to_thread(service.fetch_queue, account=args.account, force_refresh=True)

    folder = Path.home()/".local/state/sau-schedule"
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (folder/(args.account+".lock")).open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        data = await fetch()
        posts = queue(data, args.account, args.nickname)
        actions = prepare(json.loads(args.plan.read_text()), posts, datetime.now(TZ))
        signature = hashlib.sha256(json.dumps([args.account, args.nickname, posts, actions],
                                              sort_keys=True).encode()).hexdigest()
        for _, row, _ in actions:
            print(row["title"], row["from"], "→", row["to"] or "撤定时并保留草稿")
        print("只读预检通过，清单摘要", signature)
        if args.apply is None and not args.inspect:
            return 0
        require(args.apply == signature if not args.inspect else not args.apply, "快照或确认摘要不匹配，未提交")
        journal = folder/(args.account+".pending")
        require(not journal.exists(), "上次操作状态待核实，请先人工核对回执")
        async with async_playwright() as pw:
            browser = await pw.chromium.launch(headless=False, channel=CHANNEL)
            try:
                ctx = await browser.new_context(storage_state=str(resolve_account_file("tencent", args.account)),
                                                timezone_id="Asia/Shanghai")
                page = await ctx.new_page()
                page.set_default_timeout(7500)
                for index, (key, row, after) in enumerate(actions):
                    async def guard():
                        require(queue(await fetch(), args.account, args.nickname) == posts, "定时队列有变动")
                        prepare([row], posts, datetime.now(TZ))
                    try:
                        await guard()
                        await page.goto(TENCENT_MANAGE_URL, wait_until="domcontentloaded", timeout=20000)
                        def stamp(value):
                            dt = parse_time(value)
                            return f"将于{dt.year}年{dt.month}月{dt.day}日 {dt:%H:%M}发表"
                        await page.locator(".post-feed-item .effective-time").first.wait_for(timeout=18000)
                        require(await page.get_by_text(args.nickname, exact=True).count() == 1, "账号未匹配")
                        async def locate(k, r):
                            cards = page.locator(".post-feed-item:visible").filter(
                                has=page.get_by_text(stamp(r["from"]), exact=True))
                            card = await single(cards, "原时间不唯一")
                            visible = await card.locator(".desc").inner_text()
                            clean = lambda t: re.sub(r"\s+", "", t)
                            summary = clean(posts[k][-1])
                            require(len(summary) >= 10 and summary[:30] in clean(visible), "作品正文不匹配")
                            return card
                        if args.inspect:
                            for k, r, _ in actions:
                                try:
                                    card = await locate(k,r)
                                    labels = (await card.inner_text()).split(stamp(r["from"]))[-1].splitlines()
                                    print("可见入口", r["title"], [v.strip() for v in labels if v.strip() and len(v)<16])
                                except Stop as reason:
                                    print("诊断",r["title"],reason)
                            return 0
                        card = await locate(key,row)
                        require(re.search(r"(?m)^(修改定时|更改定时|修改发表时间|修改定时时间|调整定时|修改定时发表时间|取消定时|取消定时发表|撤销定时|取消定时并转为草稿|更多)$",await card.inner_text()),
                                "缺少原地定时操作，已阻止删除或重新发表")
                        with journal.open("x") as f:
                            f.write(json.dumps([signature, row], ensure_ascii=False))
                            f.flush()
                            os.fsync(f.fileno())
                        await edit(page, row, args.nickname, guard, card)
                    except Exception as exc:
                        if args.inspect:
                            print("诊断",str(exc).split(":")[0][:48], re.findall(r"net::ERR_[A-Z_]+|interrupted by another navigation|Target closed|Frame was detached|Timeout [0-9]+ms",str(exc))[:2])
                            return 1
                        if not journal.exists():
                            raise Stop("未能进入指定作品，请核查登录、页面和排期 " + (str(exc) if isinstance(exc,Stop) else type(exc).__name__)) from None
                        print("操作未明确完成，正在只读复核")
                    for delay in (1, 3, 6):
                        await asyncio.sleep(delay)
                        if verified(await fetch(), args.account, args.nickname, key, row, after):
                            break
                    else:
                        raise Stop("状态待核实，保留 pending，停止且不重试")
                    journal.rename(folder/(signature+"-"+str(index)+".ok"))
                    print("后台已核实", row["title"], row["to"] or "已保留草稿")
                    posts = after
            finally:
                await browser.close()
    return 0
