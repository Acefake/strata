// Match the desktop updater: ignore build metadata and prefer stable over prerelease.
export function isUpgrade(previous: string, current: string): boolean {
  function parse(version: string) {
    const [core, pre] = version.trim().replace(/^v/i, "").split("+")[0].split("-", 2);
    return { parts: core.split(".").map(Number), pre: Boolean(pre) };
  }
  const from = parse(previous);
  const to = parse(current);
  for (let i = 0; i < Math.max(from.parts.length, to.parts.length); i++) {
    const delta = (to.parts[i] ?? 0) - (from.parts[i] ?? 0);
    if (delta) return delta > 0;
  }
  return from.pre && !to.pre;
}

// These panels are only rendered when active. Index their labels independently.
export function settingsKeywords(tab: string, t: (key: string) => string): string {
  switch (tab) {
    case "sync":
      return [t("局域网地址"), t("复制同步串"), t("扫码直接同步"), t("导出备份"), t("导入并解密备份"),
        t("保存自动同步设置"), "LAN WebDAV Cloudflare Nextcloud NAS maam"].join(" ");
    case "update":
      return [t("检查更新"), t("软件更新"), t("发现新版本时尝试自动下载更新"),
        t("更新版本后的首次启动时显示更新日志"), t("构建信息"), t("许可协议"), t("问题反馈"),
        "Apache-2.0 ldjx7 Acefake"].join(" ");
    case "pools":
      return [t("全局前置代理"), t("订阅节点"), t("手动节点"), "TUN IPv6"].join(" ");
    default:
      return "";
  }
}
