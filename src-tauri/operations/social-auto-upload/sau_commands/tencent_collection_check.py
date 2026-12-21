from .tencent_schedule import single,require
import asyncio,re
async def inspect_collection(page,selected,name,nickname,apply):
    await asyncio.sleep(2)
    tab=page.locator(".weui-desktop-tab__nav").filter(has_text="合集")
    await (await single(tab,"合集入口不唯一")).click()
    await asyncio.sleep(1.6)
    row=await single(page.locator("tr:visible").filter(has=page.get_by_text(name,exact=True)),"合集不唯一")
    await (await single(row.get_by_text("编辑",exact=True),"编辑入口异常")).click()
    await asyncio.sleep(2)
    from .tencent_hide import matches
    cards=page.locator(".collection-item-wrap .feed-info:visible")
    async def members():
        require(await page.get_by_text(name,exact=True).count()==1,"合集名不符")
        hits={}
        for i, (title,text) in enumerate(await cards.evaluate_all("els=>els.map(e=>[e.querySelector('.post-title').innerText,e.innerText])")):
            stamp=next(s for s in text.splitlines() if re.fullmatch(r"\d+年\d+月\d+日 \d+:\d+",s))
            hit=[k for k,v in selected.items() if matches(v,stamp,title)]
            require(len(hit)==1 and hit[0] not in hits,"合集含未匹配内容")
            hits[hit[0]]=i
        return hits
    found=await members()
    print("精确匹配",[selected[k][0] for k in found])
    if not apply:
        return 0
    for key in list(found):
        now=await members()
        require(set(now)==set(found),"合集变动")
        card=cards.nth(now[key])
        op=card.locator(".opr-item-wrap").filter(has=page.get_by_text("移除",exact=True))
        await (await single(op.locator(".opr-item"),"移除入口异常")).click()
        dialog=page.locator(".weui-desktop-dialog:visible")
        await dialog.first.wait_for(timeout=4500)
        await single(dialog,"弹窗不唯一")
        lines=[s.strip() for s in (await dialog.inner_text()).splitlines() if s.strip()]
        require(lines==["移除视频","此视频将从合集中移除，视频不会被删除","取消","确定"],"并非单个视频移出合集，停止")
        await (await single(dialog.get_by_role("button",name="确定",exact=True),"确认异常")).click()
        await dialog.wait_for(state="hidden")
        del found[key]
        for _ in range(25):
            await asyncio.sleep(.35)
            if await cards.count()==len(found):
                break
        require(set(await members())==set(found),"变动待核实")
        print(name,selected[key][0],"已移出，剩余",len(found),flush=True)
    return 0
