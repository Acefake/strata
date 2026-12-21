#!/usr/bin/env node
/**
 * 基于本机 Chrome Headless CDP 的抖音无水印解析器（零 Cookie / 无需登录）
 * 输入：分享文案、短链 (v.douyin.com) 或完整链接 (douyin.com/video/<id>)
 * 输出：JSON { video_id, title, author, stats, cover_url, download_url, download_urls }
 */

import { spawn } from 'child_process';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';

const CHROME_CANDIDATES = [
  ...(process.platform === 'win32'
    ? [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]
        .filter(Boolean).flatMap(root => ['Google/Chrome', 'Microsoft/Edge', 'Chromium']
          .map(app => path.join(root, app, 'Application', app === 'Microsoft/Edge' ? 'msedge.exe' : 'chrome.exe')))
    : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge']),
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
];

function findChrome() {
  for (const p of CHROME_CANDIDATES) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('未在本机找到 Chrome、Edge 或 Chromium');
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function resolveVideoId(input) {
  const urlMatch = input.match(/https?:\/\/[^\s"'<>]+/);
  if (!urlMatch) {
    const idOnly = input.trim().match(/^(\d{15,25})$/);
    if (idOnly) return idOnly[1];
    throw new Error('未在输入中找到有效的抖音链接');
  }
  const rawUrl = urlMatch[0];
  const direct = rawUrl.match(/\/(?:video|note|slides)\/(\d+)/);
  if (direct) return direct[1];

  const resp = await fetch(rawUrl, {
    redirect: 'follow',
    headers: {
      'User-Agent':
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    },
  });
  const m = resp.url.match(/\/(?:video|note|slides)\/(\d+)/) || resp.url.match(/modal_id=(\d+)/);
  if (!m) throw new Error(`无法从重定向链接提取视频 ID: ${resp.url}`);
  return m[1];
}

function authorUrl(input) {
  const match = input.match(/https?:\/\/(?:(?:www|v)\.)?douyin\.com\/(?:user\/)?[\w-]+\/?/);
  if (match) {
    const url = new URL(match[0]);
    if (url.hostname === 'v.douyin.com' || url.pathname.startsWith('/user/')) return url.href;
  }
  if (/^[\w-]{10,200}$/.test(input)) return 'https://www.douyin.com/user/' + input;
  throw new Error('请输入抖音作者主页链接或 sec_uid');
}

function resolvePersistentProfile() {
  const envDir = (process.env.DOUYIN_PROFILE_DIR || '').trim();
  if (envDir === 'none' || envDir === '0') return null;
  const candidate = envDir || path.join(os.homedir(), '.config/video-parser/douyin-chrome-profile');
  if (fs.existsSync(path.join(candidate, 'Default'))) return candidate;
  return null;
}

function loadDouyinCookies() {
  const cookiePath = process.env.DOUYIN_COOKIE_FILE || path.join(os.homedir(), '.config/video-parser/douyin.cookie');
  if (!fs.existsSync(cookiePath)) return [];
  let raw = '';
  try { raw = fs.readFileSync(cookiePath, 'utf8').trim(); } catch { return []; }
  if (raw.toLowerCase().startsWith('cookie:')) raw = raw.slice(7).trim();
  const cookies = [];
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!name) continue;
    cookies.push({ name, value, domain: '.douyin.com', path: '/', secure: true });
  }
  return cookies;
}

function documentRestriction(params, mainFrame) {
  const status = params.response?.status;
  if (!mainFrame || params.frameId !== mainFrame || params.type !== 'Document' ||
      ![403, 429].includes(status)) return null;
  const reason = status === 403 ? '拒绝访问' : '请求过于频繁';
  return Object.assign(new Error('抖音页面受限：' + reason + '（HTTP ' + status + '），已停止'), {blocked:true});
}

function collectUsers(obj, users, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 12) return;
  const uid = obj.sec_uid || obj.secUid;
  if (/^[\w-]{1,200}$/.test(uid || '') && obj.nickname) {
    const n = v => Math.max(0, Number(v) || 0);
    const candidate = {
      sec_uid:uid, author:obj.nickname, signature:obj.signature || '',
      follower_count:n(obj.follower_count ?? obj.followerCount),
      total_favorited:n(obj.total_favorited ?? obj.totalFavorited),
      aweme_count:n(obj.aweme_count ?? obj.awemeCount),
      profile_url:'https://www.douyin.com/user/' + uid,
      avatar_url:obj.avatar_thumb?.url_list?.[0] || obj.avatar_url || ''
    };
    if (!users.has(uid) || candidate.follower_count > users.get(uid).follower_count)
      users.set(uid, candidate);
    return;
  }
  for (const child of Object.values(obj)) collectUsers(child, users, depth + 1);
}

function renderedUsers() {
  const rows = [];
  for (const a of document.querySelectorAll('a[href*="/user/"]')) {
    const sec_uid = a.pathname.match(/^\/user\/([\w-]+)/)?.[1];
    const nickname = a.innerText.trim().split('\n')[0];
    if (!sec_uid || sec_uid === 'self' || sec_uid.length < 10 || !nickname) continue;
    let card = a;
    for (let i=0; i<4 && card.parentElement && !card.innerText.includes('粉丝'); i++) card = card.parentElement;
    const text = card.innerText;
    const count = label => {
      const compact = text.replace(/\s+/g, "");
      const m = compact.match(new RegExp(label + '[：: ]*([\\d.]+)([万亿]?)')) ||
                compact.match(new RegExp('([\\d.]+)([万亿]?) *' + label));
      return m ? Number(m[1]) * ({万:1e4, 亿:1e8}[m[2]] || 1) : 0;
    };
    rows.push({sec_uid, nickname, follower_count:count('粉丝'), total_favorited:count('获赞'),
      aweme_count:count('作品'), avatar_url:card.querySelector('img')?.src,
      signature:text.split('\n').find(line => !/粉丝|关注|获赞|作品|抖音号/.test(line) && line !== nickname) || ''});
  }
  return rows;
}

async function parseDouyin(input, limit = 0, search = false) {
  const videoId = limit ? null : await resolveVideoId(input);
  const homepage = search ? "https://www.douyin.com/search/" + encodeURIComponent(input.trim()) + "?type=user" : limit && authorUrl(input.trim());
  const chromePath = findChrome();
  const port = await getFreePort();
  const persistentDir = limit ? resolvePersistentProfile() : null;
  const persistent = !!persistentDir;
  const userDir = persistentDir || fs.mkdtempSync(path.join(os.tmpdir(), 'dy-cdp-'));

  const chrome = spawn(
    chromePath,
    [
      ...(persistent ? [] : ['--headless=new', '--disable-gpu']),
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${userDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-blink-features=AutomationControlled',
      '--mute-audio',
      '--window-size=1280,800',
      'about:blank',
    ],
    { stdio: 'ignore', detached: true }
  );

  let timer, ws;
  const started = new Promise((resolve, reject) => {
    chrome.once('spawn', resolve);
    chrome.on('error', err => reject(new Error('Chrome 启动失败：' + err.message)));
  });
  let rejectRestriction;
  const restricted = new Promise((_, reject) => { rejectRestriction = reject; });
  const collect = async () => {
    let target = null;
    for (let i = 0; i < 40; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json/list`);
        const list = await res.json();
        target = list.find((t) => t.type === 'page');
        if (target) break;
      } catch {}
      await sleep(150);
    }
    if (!target) {
      throw new Error(persistent
        ? '专用抖音浏览器窗口仍在打开中，请先关闭 Mac mini 上的抖音登录窗口后再试'
        : 'Chrome DevTools 启动超时');
    }

    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });

    let msgId = 1;
    const pending = new Map();
    const detailReqIds = [];
    const users = new Map();
    const videos = new Map();
    let mainFrame;
    let user = {}, blocked = false, finished = false, lastChange = 0;
    let resolvedAweme = null;

    const send = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = msgId++;
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      });

    ws.addEventListener('message', async (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const { resolve, reject } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
        return;
      }
      if (msg.method === 'Network.responseReceived') {
        const restriction = documentRestriction(msg.params, mainFrame);
        if (restriction) {
          rejectRestriction(restriction);
          return;
        }
        const u = msg.params.response?.url || '';
        if (limit) {
          if (search ? /\/aweme\/v1\/web\/(discover|general|user)\/search\//.test(u) : /\/aweme\/v1\/web\/(aweme\/post|user\/profile\/)/.test(u)) {
            if ([401,403,429].includes(msg.params.response.status)) blocked = true;
            detailReqIds.push(msg.params.requestId);
          }
          return;
        }
        if (u.includes('/aweme/v1/web/aweme/detail') && msg.params.response?.status === 200) {
          detailReqIds.push(msg.params.requestId);
        }
      }
      if (msg.method === 'Network.loadingFinished' && detailReqIds.includes(msg.params.requestId) && !resolvedAweme) {
        try {
          const bodyRes = await send('Network.getResponseBody', { requestId: msg.params.requestId });
          const text = bodyRes.base64Encoded
            ? Buffer.from(bodyRes.body, 'base64').toString('utf8')
            : bodyRes.body;
          const data = JSON.parse(text);
          if (limit) {
            if (data.verify_ticket || /验证|登录|滑块/.test(data.status_msg || '')) blocked = true;
            if (search) {
              const payload = data.user_list ?? data.data;
              if (!payload || typeof payload !== 'object' || data.status_code > 0) return;
              const before = users.size;
              collectUsers(payload, users);
              if (users.size > before) lastChange = Date.now();
              if (users.size >= 3 && data.has_more === 0) finished = true;
              return;
            }
            if (data.user) user = {...user, ...data.user};
            for (const work of data.aweme_list || []) {
              if (!work.aweme_id) continue;
              user = {...work.author, ...user};
              const id = work.aweme_id, stats = work.statistics || {};
              videos.set(id, {
                video_id:id, title:work.desc, create_time:work.create_time,
                share_url:'https://www.douyin.com/video/' + id,
                cover_url:work.video?.cover?.url_list?.[0],
                stats:{digg:stats.digg_count, comment:stats.comment_count,
                       collect:stats.collect_count, share:stats.share_count}
              });
            }
            if (data.aweme_list) {
              finished = !data.has_more;
              lastChange = Date.now();
            }
            return;
          }
          if (data && data.aweme_detail) {
            resolvedAweme = data.aweme_detail;
          }
        } catch {}
      }
    });

    await send('Network.enable');
    if (!persistent) {
      const cookies = loadDouyinCookies();
      if (cookies.length) await send('Network.setCookies', { cookies });
    }
    await send('Page.enable');
    mainFrame = (await send('Page.getFrameTree')).frameTree.frame.id;
    if (limit) {
      const nav = await send('Page.navigate', {url: homepage});
      if (nav.errorText) throw new Error('主页访问失败：' + nav.errorText);
      const deadline = Date.now() + 22000;
      while (Date.now() < deadline) {
        await sleep(500);
        const state = await send('Runtime.evaluate', {
          expression: `(() => {
            if (/验证码|安全验证/.test(document.title || '')) return true;
            const txt = document.body?.innerText || '';
            if (/验证码|安全验证|完成验证|请拖动|滑块|登录后(才|可|查看|搜索|继续|使用)|登录即可搜索|请先登录|扫码登录/.test(txt)) return true;
            for (const el of document.querySelectorAll('iframe[src*="captcha"],#captcha_container')) {
              const st = getComputedStyle(el);
              if (st.display !== 'none' && st.visibility !== 'hidden' && el.offsetWidth > 0 && el.offsetHeight > 0) return true;
            }
            return false;
          })()`
        });
        if (blocked || state.result?.value) throw Object.assign(new Error('主页要求登录或安全验证，已停止'), {blocked:true});
        if (search) {
          const rows = await send('Runtime.evaluate', {expression:'(' + renderedUsers.toString() + ')()', returnByValue:true});
          const before = users.size;
          collectUsers(rows.result?.value, users);
          if (users.size > before) lastChange = Date.now();
          if (lastChange && ((finished && users.size >= 2) || users.size >= limit || (users.size >= 3 && Date.now()-lastChange > 3000) || Date.now()-lastChange > 6500)) {
            return {blocked:false, authors:[...users.values()].sort((a,b) =>
              b.follower_count-a.follower_count || b.total_favorited-a.total_favorited).slice(0,limit)};
          }
        }
        if (user.nickname && lastChange && (finished || videos.size >= limit || Date.now()-lastChange > 3500)) {
          const location = await send('Runtime.evaluate', {expression:'window.location.href'});
          const uid = user.sec_uid || location.result?.value?.match(/douyin\.com\/user\/([\w-]+)/)?.[1];
          return {platform:'douyin', author:user.nickname, sec_uid:uid,
                  bio:user.signature, followers:user.follower_count, likes:user.total_favorited,
                  videos:[...videos.values()].sort((a,b)=>b.create_time-a.create_time).slice(0,limit)};
        }
        if (lastChange && !finished) await send('Runtime.evaluate', {expression:'window.scrollTo(0,document.body.scrollHeight)'});
      }
      throw new Error(search ? '搜索超时，网络异常或未识别到搜索数据' : '等待作者作品超时');
    }
    await send('Page.navigate' , { url: `https://www.douyin.com/video/${videoId}` });

    const deadline = Date.now() + 18000;
    while (!resolvedAweme && Date.now() < deadline) {
      await sleep(250);
    }

    ws.close();

    if (!resolvedAweme) {
      throw new Error('等待抖音详情接口响应超时（可能触发了风控或作品已删除/私密）');
    }

    const playList = resolvedAweme.video?.play_addr?.url_list || [];
    const bitRates = resolvedAweme.video?.bit_rate || [];
    let bestUrls = playList;
    if (bitRates.length) {
      const sorted = [...bitRates].sort((a, b) => (b.bit_rate || 0) - (a.bit_rate || 0));
      const topUrls = sorted[0]?.play_addr?.url_list || [];
      if (topUrls.length) bestUrls = topUrls;
    }
    const cleanUrls = bestUrls.map((u) => u.replace('playwm', 'play'));
    if (!cleanUrls.length) {
      throw new Error('该作品不包含可下载的视频流（可能是纯图文作品）');
    }

    const coverList =
      resolvedAweme.video?.origin_cover?.url_list ||
      resolvedAweme.video?.cover?.url_list ||
      [];

    return {
      platform: 'douyin',
      video_id: videoId,
      title: (resolvedAweme.desc || '').trim() || `douyin_${videoId}`,
      author: resolvedAweme.author?.nickname || '',
      sec_uid: resolvedAweme.author?.sec_uid || null,
      stats: {
        digg: resolvedAweme.statistics?.digg_count ?? null,
        comment: resolvedAweme.statistics?.comment_count ?? null,
        collect: resolvedAweme.statistics?.collect_count ?? null,
        share: resolvedAweme.statistics?.share_count ?? null,
      },
      cover_url: coverList[0] || null,
      download_url: cleanUrls[0],
      download_urls: cleanUrls,
    };
  };
  try {
    await started;
    if (!limit) return await Promise.race([collect(), restricted]);
    return await Promise.race([collect(), restricted, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('主页访问超时')), 35000);
    })]);
  } finally {
    clearTimeout(timer);
    try { ws?.close(); } catch {}
    const exitPromise =
      !chrome.pid || chrome.exitCode !== null || chrome.signalCode !== null
        ? Promise.resolve()
        : new Promise((resolve) => {
            chrome.once('exit', resolve);
            setTimeout(resolve, 1500);
          });
    try {
      if (process.platform === 'win32') chrome.kill();
      else if (chrome.pid) process.kill(-chrome.pid, 'SIGKILL');
    } catch {
      try {
        chrome.kill('SIGKILL');
      } catch {}
    }
    await exitPromise;
    if (!persistent) {
      try {
        fs.rmSync(userDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
      } catch {}
    }
  }
}

(async () => {
  const search = process.argv[2] === '--search-authors';
  const author = search || process.argv[2] === '--author';
  const input = process.argv[author ? 3 : 2];
  if (!input && !search) {
    console.error(JSON.stringify({ error: '缺少抖音链接参数', ...(author ? {blocked:false} : {}) }));
    process.exit(1);
  }
  try {
    if (search && (!input?.trim() || input.length > 100 || ['.', '..'].includes(input.trim()))) throw new Error('请输入有效赛道关键词');
    if (search && process.argv.length !== 4 && !(process.argv.length === 6 && process.argv[4] === '--limit')) throw new Error('搜索参数错误');
    const limit = search ? Number(process.argv[5] ?? 15) : author ? Number(process.argv[4] === '--limit' ? process.argv[5] : 24) : 0;
    if (search && (!Number.isInteger(limit) || limit < 1 || limit > 30)) throw new Error("搜索数量须为 1 至 30");
    if (author && (!Number.isInteger(limit) || limit < 1 || limit > 100)) throw new Error('数量须为 1 至 100');
    const res = await parseDouyin(input, limit, search);
    console.log(JSON.stringify(res));
  } catch (err) {
    console.error(JSON.stringify(author ? {blocked:err.blocked === true,error:(err.message || '抓取失败') + (err.blocked ? '，请改用多链接批量解析' : '')} : { blocked:err.blocked === true, error: err.message || String(err) }));
    process.exit(1);
  }
})();
