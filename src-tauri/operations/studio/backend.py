"""Invoked by the main process using the installed SAU interpreter."""
import asyncio, json, os, re, sys, tempfile, hashlib, shutil
from pathlib import Path

def work_row(raw,item,kind):
    values = {k:raw[v] for k,v in zip(('阅读','点赞','评论','分享','收藏'),('readCount','likeCount','commentCount','forwardCount','favCount')) if type(raw.get(v)) is int}
    return dict(short=item['short_title'],stamp=item['effective_time'] or item['create_time'],work=str(raw.get('objectId') or ''),title=item['title'],date=item['create_time_str'],schedule=item['effective_time_str'] if kind=='scheduled' else '',state=item['status_label'],metrics=values)

def all_pages(fetch, size):
    """Keep server order. A repeated page must not turn into an endless sync."""
    seen = set()
    page = 1
    total = None
    while True:
        data = fetch(page, size)
        if data.get('totalCount') is not None:
            total = int(data['totalCount'])
        batch = data.get('list') or []
        previous = len(seen)
        for raw in batch:
            oid = str(raw.get('objectId') or '')
            if not oid:
                raise ValueError('Missing work ID')
            if oid not in seen:
                seen.add(oid)
                yield raw
        if total is not None and len(seen) >= total:
            break
        if len(seen) == previous:
            if batch or (total is not None and len(seen) < total):
                raise ValueError('Incomplete history')
            break
        if total is None and len(batch) < size:
            break
        page += 1


def thumbnail(job):
    from urllib.parse import urlsplit
    import cv2, numpy as np, requests
    row, url, folder, remote = job
    parts = urlsplit(url)
    if parts.hostname not in ('finder.video.qq.com', 'wx.qlogo.cn', 'mmbiz.qpic.cn', 'wxapp.tc.qq.com') or parts.scheme not in ('https','http'):
        return
    name = hashlib.sha256(json.dumps([remote, row['work'], parts.path]).encode()).hexdigest()
    target = folder / (name + '.jpg')
    if target.is_file() and target.stat().st_size:
        row['cover'] = name
        return
    for _ in range(2):
        try:
            with requests.get(parts._replace(scheme='https').geturl(),
                              headers={'Referer':'https://channels.weixin.qq.com/'},
                              allow_redirects=False, timeout=(5,10),stream=True) as resp:
                if resp.status_code != 200:
                    continue
                buf = bytearray()
                for chunk in resp.iter_content(65536):
                    buf.extend(chunk)
                    if len(buf) > 8*1024*1024:
                        return
            image = cv2.imdecode(np.frombuffer(buf,dtype=np.uint8),cv2.IMREAD_COLOR)
            if image is None:
                continue
            scale = min(1, 360/max(image.shape[:2]))
            if scale < 1:
                image = cv2.resize(image,None,fx=scale,fy=scale,interpolation=cv2.INTER_AREA)
            ok, encoded = cv2.imencode('.jpg',image,[cv2.IMWRITE_JPEG_QUALITY,86])
            if not ok:
                return
            with tempfile.NamedTemporaryFile(dir=folder,delete=False) as f:
                f.write(encoded.tobytes())
            os.replace(f.name,target)
            row['cover'] = name
            return
        except (requests.RequestException, OSError, cv2.error):
            continue


def official_daily(request, first, through):
    """Fetch inclusive calendar days in the timezone used by Channels."""
    from datetime import datetime, time, timedelta
    from zoneinfo import ZoneInfo
    tz = ZoneInfo('Asia/Shanghai')
    def ts(day):
        return str(int(datetime.combine(day, time.min, tz).timestamp()))
    base = 'https://channels.weixin.qq.com/cgi-bin/mmfinderassistant-bin/statistic/'
    reports = []
    while through >= first:
        start = max(first, through - timedelta(days=89))
        size = (through-start).days+1
        params = dict(startTs=ts(start),endTs=ts(through),interval=3)
        fans = request(base+'fans_trend', **params)['netAdd']
        views = request(base+'new_post_total_data', **params)['totalData']['browse']
        if len(fans)!=size or len(views)!=size:
            raise ValueError('Incomplete daily series')
        for i in range(size):
            if not all(re.fullmatch(r'-?\d+',str(v)) for v in (fans[i],views[i])):
                continue
            reports.append(dict(date=(start+timedelta(days=i)).isoformat(),
                                fans=int(fans[i]),views=int(views[i])))
        through = start-timedelta(days=1)
    return reports


def history(session_file, expected, folder, last_report=''):
    import time
    from concurrent.futures import ThreadPoolExecutor
    from sau_console.tencent_queue import (TencentQueueService, _API_AUTH_DATA,
        _API_POST_LIST, _API_DRAFT_LIST, _BASE_HEADERS)
    reader = TencentQueueService()
    records, jobs = [], []
    with reader._build_session(session_file) as client:
        def request(endpoint, **params):
            body = dict(timestamp=int(time.time()*1000), scene=7, reqScene=7, **params)
            response = client.post(endpoint,json=body,headers=_BASE_HEADERS,timeout=20)
            response.raise_for_status()
            result = response.json()
            if result.get('errCode') != 0 or not isinstance(result.get('data'),dict):
                raise PermissionError('History unavailable')
            return result['data']
        user = request(_API_AUTH_DATA).get('finderUser') or {}
        remote = str(user.get('uniqId') or '')
        if not remote or (expected and remote != expected):
            raise ValueError('Identity mismatch')
        now = time.time()
        for draft in (False, True):
            def fetch(page,size):
                if draft:
                    return request(_API_DRAFT_LIST,currentPage=page,pageSize=size)
                return request(_API_POST_LIST,currentPage=page,pageSize=size,userpageType=11,stickyOrder=True)
            for raw in all_pages(fetch,20 if draft else 30):
                kind = 'draft' if draft else ('scheduled' if int(raw.get('effectiveTime') or 0)>now else 'published')
                item = reader._normalize_post_item(raw,kind=kind,cookie_file=session_file)
                row = work_row(raw,item,kind)
                records.append(row)
                media = (raw.get('desc') or {}).get('media') or []
                first = media[0] if media else {}
                url = first.get('coverUrl') or first.get('thumbUrl') or first.get('fullThumbUrl')
                if url:
                    jobs.append((row,url,folder,remote))
        from datetime import date, datetime, timedelta
        from zoneinfo import ZoneInfo
        through = datetime.now(ZoneInfo("Asia/Shanghai")).date()-timedelta(days=1)
        first = min([date.fromisoformat(row['date'][:10]) for row in records
                     if row['state']=='已发表' and re.match(r'^\d{4}-\d{2}-\d{2}',row['date'])] + [through-timedelta(days=89)])
        if last_report:
            first = max(first,date.fromisoformat(last_report)-timedelta(days=6))
        try:
            reports = official_daily(request, first, through)
        except Exception:
            # Keep the works available if a report is delayed or unavailable.
            reports = None
    folder.mkdir(mode=0o700,parents=True,exist_ok=True)
    if folder.is_symlink():
        raise ValueError()
    with ThreadPoolExecutor(max_workers=6) as pool:
        list(pool.map(thumbnail,jobs))
    fans = user.get('fansCount')
    return dict(nickname=user.get('nickname'),remote=remote,items=records,reports=reports,
                total=len(records),fans=fans if type(fans) is int else None)


def tencent(alias,identity_only=False):
    from sau_console.tencent_queue import TencentQueueService
    rows = []
    auth = {}
    class Reader(TencentQueueService):
        @staticmethod
        def _build_session(cookie_file):
            from sau_console.tencent_queue import _API_AUTH_DATA
            session=TencentQueueService._build_session(cookie_file)
            post=session.post
            def capture(url,*args,**kwargs):
                response=post(url,*args,**kwargs)
                if url==_API_AUTH_DATA:
                    finder=(response.json().get("data") or {}).get("finderUser") or {}
                    auth["fans_count"]=finder.get("fansCount")
                return response
            session.post=capture
            return session
        def _normalize_post_item(self, raw, *, kind, cookie_file):
            item = super()._normalize_post_item(raw,kind=kind,cookie_file=cookie_file)
            rows.append(work_row(raw,item,kind))
            return item
    q = Reader().fetch_queue(alias,force_refresh=True)
    if not q.get('auth_valid') or (not identity_only and not q.get('posts_available')) or q.get('account')!=alias:
        raise ValueError()
    profile={**q['profile'],**auth}
    return dict(nickname=profile['nickname'],remote=profile['uniq_id'],items=rows,total=q['counts']['published_total_account'],fans=profile.get('fans_count') if type(profile.get('fans_count')) is int else None)

async def tik(alias,op,expected):
    from uploader.tk_uploader import main as tk
    from playwright.async_api import async_playwright
    file=Path(os.environ.get('STRATA_SAU_DATA', Path.cwd()))/'cookies'/('tiktok_'+alias+'.json')
    if file.resolve()!=file: raise ValueError()
    if op=='login':
        if file.exists(): raise ValueError()
        tk.LOCAL_CHROME_HEADLESS=False
        await tk.get_tiktok_cookie(str(file))
    if not file.exists(): raise ValueError()
    async with async_playwright() as pw:
        if os.environ.get('STRATA_SAU_DATA'):
            from conf import chromium_launch_kwargs
            browser=await pw.chromium.launch(**chromium_launch_kwargs(headless=True))
        else:
            browser=await pw.firefox.launch(headless=True)
        page=await browser.new_page(storage_state=str(file))
        await page.goto('https://www.tiktok.com/tiktokstudio/upload?lang=en')
        await page.locator('input[type=file]').first.wait_for(state='attached',timeout=20000)
        links=await page.locator('header a[href*="/@"]').evaluate_all('(nodes)=>nodes.map(n=>n.href)')
        names={m[1] for url in links if (m:=re.fullmatch(r'https://www\.tiktok\.com/@([\w.]+)',url))}
        if not page.url.startswith('https://www.tiktok.com/tiktokstudio/') or names!={expected}: raise ValueError()
        return dict(remote=expected)

def manage(alias,before,action,work,target,signature):
    from sau_commands.tencent_schedule import FMT,TZ
    from datetime import datetime
    from sau_cli import main as cli
    import contextlib,io
    if action not in ('hide','edit-schedule'): raise ValueError()
    items=[r for r in before['items'] if r['work']==work and work]
    if len(items)!=1: raise ValueError()
    row=items[0]
    stamp=datetime.fromtimestamp(row['stamp'],TZ).strftime(FMT)
    if action=='hide':
        if row['state']!='已发表' or target: raise ValueError()
        plan={'match':row['title'],'time':stamp}
    else:
        if row['state']!='已定时': raise ValueError()
        plan={'title':row['short'],'from':stamp,'to':target or None}
    with tempfile.TemporaryDirectory(prefix='yybox-inspect-') as temp:
        filename=Path(temp)/'plan.json'
        filename.write_text(json.dumps([plan]))
        cmd=['tencent',action,'--account',alias,'--nickname',before['nickname'],'--plan',str(filename)]
        output=io.StringIO()
        with contextlib.redirect_stdout(output):
            code=cli(cmd+(['--apply',signature] if signature else ['--inspect']))
        if code: raise ValueError()
        found=re.search(r'摘要\s+([a-f0-9]{64})',output.getvalue())
        if not found: raise ValueError()
        if signature:
            after=tencent(alias)
            if after['remote']!=before['remote']: raise ValueError()
            return dict(state='后台执行及核验完成',items=[r for r in after['items'] if r['work']==work])
        return dict(plan=plan,work=work,signature=found[1])

def main():
    p,alias,op,expected,*argv=sys.argv[1:]
    from sau_console.locks import account_file_lock
    from conf import BASE_DIR
    from sau_console.config import COOKIES_DIR
    if Path(BASE_DIR).resolve()!=Path(os.environ.get('STRATA_SAU_DATA', Path.cwd())) or COOKIES_DIR!=Path(os.environ.get('STRATA_SAU_DATA', Path.cwd()))/'cookies': raise ValueError()
    session=COOKIES_DIR/f'{p}_{alias}.json'
    if session.resolve()!=session: raise ValueError()
    if op=='open':
        from sau_open import open_studio
        if asyncio.run(open_studio(p,alias)): raise ValueError()
        return dict(opened=True)
    with account_file_lock(p,alias,timeout=5,owner='yybox'):
        if p=='tiktok': return asyncio.run(tik(alias,op,expected))
        if op=='login':
            from sau_cli import main as cli
            if cli([p,'login','--account',alias,*argv]): raise ValueError()
            return dict(completed=True)
        if p=='douyin' and op=='sync':
            from sau_console.douyin_works import fetch_works
            result=fetch_works(alias)
            return dict(items=result['works'],total=result.get('total'),unverified=True)
        if p=='tencent':
            if (op=='connect' and not expected) or (op=='sync' and expected):
                return history(session,expected,Path(argv[0]),argv[1] if len(argv)>1 else '')
            if op=='bind':
                before=tencent(alias,True)
                return dict(remote=before['remote'],nickname=before['nickname'])
            before=tencent(alias)
            if not expected or before['remote']!=expected: raise ValueError()
            if op=='sync': return before
            if op=='manage': return manage(alias,before,*argv)
        files=json.loads(argv.pop(0))
        if op!='publish' or argv[0]!=p or argv[1] not in ('upload-video','upload-note','upload-article') or argv[2:4]!=['--account',alias]: raise ValueError()
        from sau_cli import main as cli
        if p!='tencent' and cli([p,'check','--account',alias]): raise PermissionError()
        with tempfile.TemporaryDirectory(prefix='yybox-media-') as temp:
            counts={}
            for name,digest in files:
                index=argv.index('--'+name)+1+counts.get(name,0)
                src=Path(argv[index])
                dest=Path(temp)/(name+str(index)+src.suffix)
                counts[name]=counts.get(name,0)+1
                shutil.copyfile(src,dest)
                with dest.open('rb') as f:
                    if hashlib.file_digest(f,'sha256').hexdigest()!=digest: raise ValueError()
                argv[index]=str(dest)
            if cli(argv): raise ValueError()
        if p!='tencent': return dict(receipt=None,manual=True)
        after=tencent(alias)
        if after['remote']!=expected: raise ValueError()
        ids={r['work'] for r in before['items']}
        matches=[r for r in after['items'] if r['work'] and r['work'] not in ids and r['title']==argv[argv.index('--title')+1]]
        return dict(receipt=matches[0] if len(matches)==1 else None)

if __name__=='__main__':
    out=os.dup(1)
    os.dup2(2,1)
    os.umask(0o077)
    try:
        data=main()
        os.write(out,json.dumps(data).encode())
    except Exception as exc:
        print(type(exc).__name__,file=sys.stderr)
        sys.exit(1)
