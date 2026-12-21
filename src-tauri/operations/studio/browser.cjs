const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

function browserPath() {
  const names = process.platform === "win32"
    ? [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA]
        .filter(Boolean).flatMap(base => ["Google/Chrome/Application/chrome.exe", "Microsoft/Edge/Application/msedge.exe"].map(file => path.join(base, file)))
    : process.platform === "darwin"
      ? ["Google Chrome", "Microsoft Edge", "Chromium"].map(name => "/Applications/" + name + ".app/Contents/MacOS/" + name)
      : ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/microsoft-edge", "/snap/bin/chromium"];
  return names.find(file => fs.statSync(file, { throwIfNoEntry: false })?.isFile());
}

function sessionPath() {
  return path.join(process.env.SPH_STATE_DIR || path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "sph-download"), "yuanbao.cookie");
}

// Only the dedicated login window participates. Never use an existing profile.
async function login(launch, target = sessionPath()) {
  const site = "https://yuanbao.tencent.com";
  const browser = await launch();
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await page.goto(site, { waitUntil: "domcontentloaded" });
      const deadline = Date.now() + 300000;
      while (Date.now() < deadline && !page.isClosed()) {
        const session = await context.cookies(site);
        if (["hy_user", "hy_token"].every(key => session.some(c => c.name === key && c.value))) {
          const dir = path.dirname(target);
          fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
          const tmp = fs.mkdtempSync(path.join(dir, ".login-"));
          try {
            const file = path.join(tmp, "session");
            fs.writeFileSync(file, session.map(c => c.name + "=" + c.value).join("; "), { mode: 0o600, flag: "wx" });
            fs.renameSync(file, target);
          } finally {
            fs.rmSync(tmp, { recursive: true, force: true });
          }
          return "元宝登录成功，可以解析视频号链接。";
        }
        await new Promise(resolve => setTimeout(resolve, 750));
      }
    } catch (err) {
      if (!page.isClosed() && browser.isConnected?.() !== false) throw err;
    }
    return "登录已取消或超时，原登录状态未更改。";
  } finally {
    await browser.close().catch(() => {});
  }
}

async function authorize(confirm) {
  if (process.env.SPH_YUANBAO_COOKIE?.trim() || process.env.SPH_COOKIE_FILE?.trim())
    throw Error("当前使用外部元宝登录配置，请先移除 SPH_YUANBAO_COOKIE 或 SPH_COOKIE_FILE 并重启。");
  const executablePath = browserPath();
  if (!executablePath) throw Error("请安装 Chrome 或 Edge 后重试");
  if (!await confirm("打开元宝官网登录？", "请在浏览器中完成验证。成功后会替换本机视频号解析所用的元宝会话。关闭窗口可取消。")) return;
  try {
    return await login(() => require("playwright-core").chromium.launch({ executablePath, headless: false, chromiumSandbox: true }));
  } catch {
    throw Error("元宝登录未完成，请检查浏览器、网络和本机目录权限。");
  }
}

module.exports = { browserPath, authorize, login };
