# Gemini 协议实施计划

1. 对照 Muse 的 direct_chat、账号开关与 gemini.rs 任务状态，核对可用的 Gemini 网页请求格式。用脱敏样本在 scripts 下运行 node --test，先验证协议缺失时用例失败。
2. 在专用 Gemini WebView 内实现同源请求、会话上下文、附件、媒体归属与错误处理。让 gemini.rs 保留账号调度和受限导出，提交后不重试。验证普通文字和媒体解析。
3. 在 main.ts、会话管理及账号设置中接通协议切换和普通对话，保留 Agent 入口。做前端检查、Rust 全量测试与回归。
4. 启动调试版，通过本机 MCP 用当前账号提交图片和视频，核验返回路径、媒体解码和重复查询。按实际结果更新 docs/project/gemini-web-mcp.md。自审调用方并安排独立只读评审。
