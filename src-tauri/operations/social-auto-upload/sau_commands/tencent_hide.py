from conf import CHANNEL
"""Published Tencent videos only. No delete, upload, or scheduling actions."""
import asyncio
from sau_console import filelock as fcntl
import hashlib
import json
import os
import re
import sys
from datetime import datetime
from pathlib import Path

from .tencent_schedule import FMT, TZ, Stop, require, single, parse_time

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
from sau_console.tencent_queue import TencentQueueService


class Catalog(TencentQueueService):
    # Dashboard returns only 25 recent items. Collect all normalized pages.
    def _normalize_post_item(self, raw, *, kind, cookie_file):
        row = super()._normalize_post_item(raw, kind=kind, cookie_file=cookie_file)
        if kind == "published":
            self.collections[row["id"]] = row["collection_name"]
            self.rows.append((row, raw.get("visibleType")))
        return row

    def read(self, account, name):
        self.rows = []
        self.collections = {}
        data = self.fetch_queue(account=account, force_refresh=True)
        require(data.get("auth_valid") and data.get("posts_available")
                and data.get("account") == account and data["profile"]["nickname"] == name,
                "账号或作品列表未核实")
        ids = [x["id"] for x, _ in self.rows] + [x["id"] for x in data["scheduled"]]
        require(all(ids) and len(set(ids)) == len(ids) == data["counts"]["published_total_account"],
                "作品分页不完整或标识重复")
        result = {}
        for row, visibility in self.rows:
            ts = row["effective_time"] or row["create_time"]
            stamp = datetime.fromtimestamp(ts, TZ).strftime(FMT)
            result[row["id"]] = (stamp, row["title"], row["summary"], visibility)
        return result


def prepare(plan, posts):
    require(isinstance(plan, list) and plan, "清单为空")
    selected = {}
    for row in plan:
        require(isinstance(row, dict) and set(row) == {"time", "match"}
                and isinstance(row["match"], str) and len(row["match"].strip()) >= 2
                and parse_time(row["time"]) < datetime.now(TZ), "需要已过去的 time 和明确的 match")
        hits = [k for k, (t, title, desc, _) in posts.items()
                if t == row["time"] and (row["match"] in title or row["match"] in desc)]
        require(len(hits) == 1 and hits[0] not in selected, "目标缺失、重复或不唯一")
        selected[hits[0]] = posts[hits[0]]
    return selected


def digest(account, nickname, selected, detach=None):
    return hashlib.sha256(json.dumps([["detach",detach] if detach else "hide", account, nickname, selected],
                                     sort_keys=True).encode()).hexdigest()


def changed(before, after):
    return bool(after and after[:3] == before[:3] and type(before[3]) is int
                and type(after[3]) is int and after[3] != before[3])


async def run_hide(args):
    try:
        require(re.fullmatch(r"[\w-]+", args.account) and args.nickname.strip(), "账号无效")
        folder = Path.home()/".local/state/sau-schedule"
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
        with (folder/(args.account+".lock")).open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            plan = json.loads(args.plan.read_text(encoding="utf-8"))
            service = Catalog()
            async def fetch():
                return await asyncio.to_thread(service.read, args.account, args.nickname)
            posts = await fetch()
            selected = prepare(plan, posts)
            if args.collection_check:
                require(args.inspect and not args.apply,"需指定只读检查和匹配的合集")
            require(args.detach is None or args.detach.strip() and not args.collection_check, "合集参数冲突或为空")
            sig = digest(args.account, args.nickname, selected, args.detach or args.collection_check)
            for t, title, _, v in selected.values():
                print(t, title.splitlines()[0][:24], "可见性原值", v if type(v) is int else "未知")
            print("已匹配", len(selected), "摘要", sig)
            if args.apply is None and not args.inspect:
                return 0
            require(args.inspect and args.apply is None or not args.inspect and args.apply == sig,
                    "预检摘要不符")
            return await process(args, selected, fetch, folder, sig)
    except Stop as err:
        print("停止", err)
    except BlockingIOError:
        print("账号操作繁忙，未重复执行")
    except Exception as err:
        print("未完成，请核查清单、登录及网络", type(err).__name__)
    return 1


HIDE = "设为仅自己可见"
PUBLIC = {"设为公开", "设为公开可见", "设为所有人可见", "取消仅自己可见", "设为所有人可看"}


def clean(text):
    return re.sub(r"\s+", "", text)


def matches(row, stamp, desc):
    dt = parse_time(row[0])
    fmt = "%Y年%m月%d日 %H:%M"
    try:
        same = datetime.strptime(stamp.strip(), fmt).strftime(FMT) == dt.strftime(FMT)
    except ValueError:
        return False
    return same and len(clean(row[2])) >= 6 and clean(desc).startswith(clean(row[2])[:36])


async def locate(page, row):
    cards = page.locator(".post-feed-item:visible")
    labels = await cards.evaluate_all("""els=>els.map(e=>[
        e.querySelector('.time-label')?.innerText || '',
        e.querySelector('.desc')?.innerText || '',
        !!e.querySelector('.effective-time')])""")
    hits = [i for i,(stamp,desc,future) in enumerate(labels) if not future and matches(row, stamp, desc)]
    require(len(hits)<=1,"页面作品重复")
    return cards.nth(hits[0]) if hits else None


async def turn(page, n):
    nav = page.locator(".weui-desktop-pagination:visible")
    if not await nav.count() and n == 1:
        return
    active = nav.locator(".weui-desktop-pagination__num_current")
    if (await active.inner_text()).strip() == str(n):
        return
    first = page.locator(".post-feed-item:visible").first
    before = await first.inner_text()
    await (await single(nav.get_by_text(str(n),exact=True),"未找到目标页")).click()
    for _ in range(40):
        await asyncio.sleep(.2)
        if (await active.inner_text()).strip()==str(n) and await first.inner_text()!=before:
            return
    raise Stop("翻页未核实")


async def permission(page, card, nickname, row):
    require(await page.get_by_text(nickname,exact=True).count()==1, "页面号名不符")
    require(matches(row,await card.locator(".time-label").first.inner_text(),
                    await card.locator(".desc").first.inner_text())
            and not await card.locator(".effective-time").count(), "卡片变动")
    op = card.locator(".opr-item-wrap").filter(has=page.get_by_text("可见权限",exact=True))
    await (await single(op.locator(".opr-item"),"权限入口不唯一")).click()
    dialog = page.locator(".weui-desktop-dialog:visible")
    await dialog.first.wait_for(timeout=5000)
    await single(dialog,"弹窗不唯一")
    lines = [s.strip() for s in (await dialog.inner_text()).splitlines() if s.strip()]
    if lines == ["设为公开可见","完整视频也将设置为公开可见","取消","确定"]:
        lines.pop(1)
    require(len(lines)==3 and lines[1:]==["取消","确定"] and lines[0] in PUBLIC | {HIDE},
            "未知权限提示，停止")
    return dialog, lines[0]


async def cancel(dialog):
    await dialog.get_by_role("button",name="取消",exact=True).click()
    await dialog.wait_for(state="hidden")


async def process(args, selected, fetch, folder, sig):
    from sau_commands.arguments import resolve_account_file
    from uploader.tencent_uploader.main import TENCENT_MANAGE_URL, async_playwright
    pending = folder/(args.account+".hide.pending")
    require(args.inspect or not pending.exists(),"前次状态待核实，禁止重复提交")
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(headless=False, channel=CHANNEL)
        try:
            ctx = await browser.new_context(storage_state=str(resolve_account_file("tencent", args.account)),
                                            timezone_id="Asia/Shanghai")
            page = await ctx.new_page()
            page.set_default_timeout(9000)
            async def load():
                await page.goto(TENCENT_MANAGE_URL,wait_until="domcontentloaded",timeout=25000)
                await page.locator(".post-feed-item:visible").first.wait_for(timeout=18000)
                nick = page.get_by_text(args.nickname,exact=True)
                await nick.first.wait_for(state="attached")
                require(await nick.count()==1,"号名不唯一")
            await load()
            if args.collection_check or args.detach:
                from .tencent_collection_check import inspect_collection
                return await inspect_collection(page,selected,args.collection_check or args.detach,args.nickname,bool(args.detach and args.apply))
            count = await page.locator(".weui-desktop-pagination__num:visible").count() or 1
            pages = {}
            for n in range(1,count+1):
                await turn(page,n)
                for key,row in selected.items():
                    if await locate(page,row) is not None:
                        require(key not in pages,"跨页重复")
                        pages[key]=n
                print("已核对第",n,"页，累计匹配",len(pages),flush=True)
            require(len(pages)==len(selected),"未能匹配全部页面作品，未提交")
            snapshot = await fetch()
            for key,n in pages.items():
                row=selected[key]
                await turn(page,n)
                card=await locate(page,row)
                require(card is not None,"目标卡片不符")
                dialog, label = await permission(page,card,args.nickname,row)
                if args.inspect or label in PUBLIC:
                    await cancel(dialog)
                    print(row[0], "已隐藏" if label in PUBLIC else "可隐藏",flush=True)
                    continue
                require(row[3]==1 and snapshot.get(key)==row,"作品状态已变化")
                require(await page.get_by_text(args.nickname, exact=True).count()==1
                        and label==HIDE and clean(await dialog.inner_text())==HIDE+"取消确定",
                        "确认框已变化")
                button=await single(dialog.get_by_role("button",name="确定",exact=True),"确认按钮异常")
                with pending.open("x") as f:
                    json.dump([sig,key,row[0]],f)
                    f.flush()
                    os.fsync(f.fileno())
                try:
                    await button.click(timeout=5000)
                    await dialog.wait_for(state="hidden",timeout=5000)
                except Exception:
                    print("回执不明，正在只读核查")
                await asyncio.sleep(.8)
                notices = await page.locator("[class*=toast]:visible,[class*=toptip]:visible").all_inner_texts()
                if "加入合集的视频不可设为私密" in notices:
                    print("平台提示：需先移出合集")
                for delay in (0, 3, 6):
                    await asyncio.sleep(delay)
                    snapshot = await fetch()
                    current = snapshot.get(key)
                    if changed(row, current):
                        break
                require(changed(row, current) and current[3]==3, "状态待核实，停止且不重试")
                if "已设为仅自己可见" not in notices:
                    await load()
                    await turn(page,n)
                    card=await locate(page,row)
                    require(card is not None,"变更后未找到原作品")
                    dialog,label=await permission(page,card,args.nickname,row)
                    await cancel(dialog)
                    require(label in PUBLIC, "权限待核实")
                pending.rename(folder/(sig+"-"+hashlib.sha256(key.encode()).hexdigest()[:16]+".hide.ok"))
                print(row[0],"已隐藏并核实",flush=True)
        finally:
            if pending.exists() and not args.inspect:
                print("保留待核实记录，禁止再次提交")
            await browser.close()
    return 0
