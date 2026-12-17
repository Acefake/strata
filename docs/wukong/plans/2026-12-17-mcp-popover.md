# 底栏 MCP 浮层实施

依据 [截图确认的设计](../specs/2026-12-17-mcp-popover-design.md)。
1. 用本地回放验证原居中弹窗未满足底栏定位。src/main.ts 的 workspaceBar 提取安全展示数据及 openBrainModal("mcp") 回调，经 src/ui/Workspace.tsx 传递。
2. 修改 src/ui/StatusBar.tsx、src/ui/statusBar.css 和 src/main.ts 的原生网页避让检查，采用 popover="auto"、主题变量、限制宽高、滚动列表及复制反馈。
3. npm test、npm run build 后用单聊、群聊回放检查定位、关闭、滚动、脱敏、日志保留。检查差异并独立只读评审，构建 Windows 版并实测。
