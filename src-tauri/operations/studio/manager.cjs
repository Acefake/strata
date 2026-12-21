// One ephemeral loopback origin per window. The browser attaches the secret
// only to this origin, never to query strings, the DOM, or account pages.
const http = require("node:http");
const { randomBytes } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

async function serve(call) {
  const auth = "Bearer " + randomBytes(32).toString("hex");
  let origin, busy = false;
  const server = http.createServer(async (req, res) => {
    const end = (code, body = "") => {
      res.writeHead(code, {
        "Content-Type": req.url === "/" ? "text/html; charset=utf-8" : "application/json",
        "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
      });
      res.end(body);
    };
    if ("http://" + req.headers.host !== origin || req.headers.authorization !== auth) return end(403);
    if (req.method === "GET" && req.url === "/") return end(200, readFileSync(join(__dirname, "manager.html")));
    if (req.method !== "POST" || req.headers.origin !== origin ||
        req.headers["content-type"] !== "application/json") return end(403);
    if (busy) return end(409);
    busy = true;
    try {
      const chunks = [];
      let count = 0;
      for await (const part of req) {
        if ((count += part.length) > 16384) return end(413);
        chunks.push(part);
      }
      const body = JSON.parse(Buffer.concat(chunks).toString());
      const actions = {
        "/history": () => call("rpc", ["parser", "list_parsed_videos", { limit: 100 }]),
        "/authors": () => call("rpc", ["parser", "list_authors", {}]),
        "/accounts": () => call("rpc", ["sau", "list_accounts"]),
        "/niches": () => call("api", ["niches", {}]),
        "/status": () => call("api", ["status", {}]),
        "/detail": () => call("rpc", ["parser", "get_video_detail", { item_id: body.id }]),
        "/parse": () => call("rpc", ["parser", "parse_video", {
          url: body.url, transcribe: body.transcribe === true, meta_only: body.metaOnly === true,
          separate_audio: body.separate === true,
        }]),
      };
      if (!Object.hasOwn(actions, req.url)) return end(404);
      end(200, JSON.stringify(await actions[req.url]()));
    } catch {
      end(400, JSON.stringify({ error: "请求未完成，请在运营中心检查链接和服务状态。" }));
    } finally {
      busy = false;
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  origin = "http://127.0.0.1:" + server.address().port;
  return { origin, auth, close() { server.close(); server.closeAllConnections(); } };
}

async function open(call) {
  const executablePath = require("./browser.cjs").browserPath();
  if (!executablePath) throw Error("请安装 Chrome 或 Edge");
  const app = await serve(call);
  let browser;
  const close = () => {
    app.close();
    browser?.close().catch(() => {});
  };
  try {
    browser = await require("playwright-core").chromium.launch({ executablePath, headless: false, chromiumSandbox: true });
    browser.once("disconnected", app.close);
    const page = await browser.newPage({ serviceWorkers: "block" });
    page.once("close", close);
    await page.route("**/*", route => {
      const req = route.request();
      if (new URL(req.url()).origin !== app.origin) return route.abort();
      return route.continue({ headers: { ...req.headers(), authorization: app.auth } });
    });
    await page.goto(app.origin);
    return { close, active: () => browser.isConnected() && !page.isClosed() };
  } catch {
    close();
    throw Error("无法打开本机管理页，请检查浏览器。");
  }
}
module.exports = { serve, open };
