# Gemini Agent 入口实施计划

1. 核对 src-tauri/src/session_manager/webview_lifecycle.rs 入口解析和已确认的 Gemini 历史路径。保留 pending_open_urls 与现有页面复用。
2. 在 src-tauri/src/providers.rs 将测试 gemini_builtin_needs_no_custom_site 的默认 URL 断言改为 https://gemini.google.com/agent，确认旧注册项不匹配，然后更新内置注册。保持 src-tauri/src/session_manager/muse_mcp/gemini.rs 的生成页面不变。
3. 在 src-tauri/src/session_manager/webview_scripts.rs 复用现有身份探测回调。以本地 Edge 页面验证实际脚本的登录、退出、误判、备注回退。更新 docs/project/gemini-web-mcp.md。
4. 在 src-tauri 执行 cargo test --offline --lib、cargo build --offline。检查差异与调用链，独立只读评审，实机确认打开 Agent、账号状态和自动备注。不得清除登录数据、发送任务或提交。
