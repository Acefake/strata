// Public profiles use an ephemeral session with no workspace preload or account cookies.
const sites = {
  douyin: ["douyin.com", /\/video\//],
  kuaishou: ["kuaishou.com", /\/short-video\//],
  xiaohongshu: [
    "xiaohongshu.com xhslink.com",
    /\/(explore|discovery\/item)\/|\/user\/profile\/[^/]+\/[^/]+/,
  ],
  bilibili: ["bilibili.com b23.tv", /\/video\//],
  tencent: [
    "channels.weixin.qq.com weixin.qq.com",
    /\/(sph|feed|platform\/post)\//,
  ],
  alipay: ["alipay.com", /\/(article|video|detail)\b/],
  weibo: ["weibo.com weibo.cn", /\/(detail|status|\d{5,})\/\w+/],
  hupu: ["hupu.com", /\/\d+\.html/],
  facebook: ["facebook.com", /\/(posts|reel|videos)\//],
  "facebook-page": ["facebook.com", /\/(posts|reel|videos)\//],
  instagram: ["instagram.com", /\/(p|reel|tv)\//],
  youtube: ["youtube.com", /\/watch\?v=|\/shorts\//],
  baijiahao: ["baidu.com", /\/s\?id=|\/video\//],
  dayu: ["uc.cn", /\/(article|video|detail)\b/],
  xueqiu: ["xueqiu.com", /\/\d+\/\d+/],
  zhihu: ["zhihu.com", /\/(answer|p|zvideo)\//],
  wechat: ["mp.weixin.qq.com", /\/s[/?]/],
  tiktok: ["tiktok.com", /\/video\//],
};
function allowed(platform, address) {
  try {
    const url = new URL(address);
    return (
      Object.hasOwn(sites, platform) &&
      url.protocol === "https:" &&
      !url.port &&
      !url.username &&
      !url.password &&
      sites[platform][0]
        .split(" ")
        .some(
          (host) => url.hostname === host || url.hostname.endsWith("." + host),
        )
    );
  } catch {
    return false;
  }
}
function readPage() {
  const meta = (key) =>
    document
      .querySelector('meta[property="og:' + key + '"],meta[name="' + key + '"]')
      ?.content?.trim();
  const title = (
    document.querySelector("main h1,h1")?.innerText ||
    meta("title") ||
    document.title ||
    ""
  )
    .trim()
    .slice(0, 150);
  const description = (meta("description") || "").slice(0, 600);
  const links = Array.from(
    document.querySelectorAll("main a[href],article a[href],body a[href]"),
  )
    .slice(0, 800)
    .map((a) => [
      a.href.slice(0, 2048),
      (
        a.title ||
        a.getAttribute("aria-label") ||
        a.textContent?.trim() ||
        a.querySelector("img")?.alt ||
        ""
      )
        .trim()
        .replace(/\s+/g, " ")
        .slice(0, 150),
    ]);
  return { title, description, links };
}
function summarize(platform, { title, description, links }) {
  if (
    !title ||
    /验证码|登录|安全验证|验证中心|访问受限|sign in|log in|captcha|access denied|not found|出错|404/i.test(
      title,
    )
  )
    return null;
  const works = new Map();
  for (const [url, name] of links) {
    if (!name || !allowed(platform, url)) continue;
    const u = new URL(url);
    if (!sites[platform][1].test(u.pathname + u.search)) continue;
    const id =
      u.pathname +
      (u.searchParams.get("v") ||
        u.searchParams.get("id") ||
        (u.searchParams.get("__biz") && u.searchParams.get("mid")) ||
        "");
    if (!works.has(id)) works.set(id, name);
  }
  if (!works.size) {
    if (
      !description ||
      !/(个人空间|个人主页|粉丝|followers|subscribers|订阅者|关注者|個人檔案|プロフィール)/i.test(
        title + " " + description,
      )
    )
      return null;
    return {
      title,
      来源: "公开主页 · 仅资料",
      简介: description,
      说明: "页面未公开可识别的作品链接，暂时无法计算作品表现。可导入授权样本。",
    };
  }
  const titles = [...works.values()];
  return {
    title,
    来源: "公开网页 · 当前页面可见链接，可能包含推荐内容",
    简介: description || undefined,
    页面作品链接数: titles.length,
    标题平均字数: Math.round(
      titles.reduce((sum, x) => sum + [...x].length, 0) / titles.length,
    ),
    常见话题: [
      ...new Set(titles.flatMap((t) => t.match(/#[\p{L}\p{N}_]+/gu) || [])),
    ].slice(0, 10),
    页面标题样本: titles.slice(0, 30),
  };
}
async function fetchProfile({ platform, url }) {
  if (!allowed(platform, url)) throw Error("请检查平台和 HTTPS 作者主页地址");
  const { chromium } = require("playwright-core");
  const browser = await chromium.launch({
    executablePath: require("./browser.cjs").browserPath(),
    headless: true,
    timeout: 16000,
    chromiumSandbox: true,
  });
  try {
    const context = await browser.newContext({
      acceptDownloads: false,
      serviceWorkers: "block",
      permissions: [],
    });
    const page = await context.newPage();
    context.on("page", (p) => {
      if (p !== page) void p.close();
    });
    await context.route("**/*", (route) => {
      const r = route.request();
      const ok = r.isNavigationRequest()
        ? !r.frame().parentFrame() && allowed(platform, r.url())
        : r.url().startsWith("https:") &&
          !["media", "websocket"].includes(r.resourceType());
      return ok ? route.continue() : route.abort();
    });
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 16000 });
    for (let i = 0; i < 9; i++) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      if (!allowed(platform, page.url())) break;
      const result = summarize(platform, await page.evaluate(readPage));
      if (result && (result.页面作品链接数 >= 5 || i === 8)) return result;
    }
  } catch {
    throw Error("无法加载公开主页，请检查网络及地址或导入授权样本");
  } finally {
    await browser.close();
  }
  throw Error("未读到公开作品，请核对主页地址或导入授权样本");
}
module.exports = { fetchProfile, allowed, summarize, sites };
