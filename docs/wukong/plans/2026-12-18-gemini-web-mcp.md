# Gemini 网页 MCP 实施计划

依据 ../specs/2026-12-18-gemini-web-mcp-design.md。沿用 Rust/Tauri、TypeScript 和现有依赖。保留未提交改动，不提交，不发送真实生成请求。

1. 在 src-tauri/src/session_manager/muse_mcp.rs 复用 Job、Media、references、export，新增子模块 muse_mcp/gemini.rs。先写入参、轮换和默认关闭测试，用 cargo test --lib gemini 验证红绿。以 `enum Kind { Image, Video }` 区分网页模式，通过账号互斥锁、冷却和关闭通知控制派发。
2. 在 muse_mcp/gemini.rs 创建专用账号页面、校验配置绑定，使用 gemini.js 分步操作并分块读取文件。用 scripts/gemini-web.test.mjs 和 node --test scripts/gemini-web.test.mjs 验证旧图排除、附件、视频、超时和重复提交。无授权时仅用本地页面。
3. 在 src-tauri/src/mcp_bridge.rs、storage.rs、lib.rs 和 session_manager 现有设置入口接入 gemini_enabled 与独立密钥，使用 `gemini_generate({kind:"image",prompt:"海边"})` 的参数契约，测试不同令牌工具隔离。在 src/main.ts、types.ts、locales/en.ts 补齐开关和复制。
4. 更新 docs/project 下的操作说明。执行 npm test、npm run build、cargo test，核对 diff、调用方和权限边界，独立只读评审后修复问题。实机与模拟结果分别记录。
