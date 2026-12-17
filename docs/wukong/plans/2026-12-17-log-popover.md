# 实施步骤
依据[日志浮层设计](../specs/2026-12-17-log-popover-design.md)。
1. 在 src/ui/StatusBar.tsx 与 statusBar.css 复用原生 auto popover 和 MCP 外观。测试日志、MCP 互斥及筛选清空。
2. 在 src/main.ts 统一浮层检测，移除桌面菜单与弹窗过渡逻辑。src/workspace.css 限定桌面点击和悬停的装饰变形。
3. 运行 npm test、npm run build、本地回放和 Windows 发布版验证。自审改动与调用方，独立只读评审。
