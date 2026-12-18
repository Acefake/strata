# 内置 Gemini 实施计划

按同日 gemini-builtin-design 执行，沿用 Tauri、TypeScript 与现有账号隔离机制，不增加依赖。

1. 在 src-tauri/src/providers.rs 测试 ProviderId::parse("gemini")、内置标志、Google 登录边界及唯一性。先运行 cargo test --offline --lib gemini_builtin 验证缺失，再注册 builtin_web_provider("gemini","Gemini","https://gemini.google.com/app",&["gemini.google.com","accounts.google.com"])。
2. 在 src-tauri/src/session_manager/muse_mcp/gemini.rs 增加内置 ID 分支，测试空配置、无关站点及历史匹配。更新 docs/project/gemini-web-mcp.md，保留旧数据。
3. 在 public/logos/gemini.svg 保存 Google Gemini 网页图标，src/main.ts 配置 gemini: { src: "/logos/gemini.svg", fullBleed: false }，移除重复站点预设，检查菜单、侧栏、头像和新增弹窗。
4. 用当前桌面站点管理移除确认无账号的本次临时站点。npm test、npm run build、cargo test --offline 通过后启动当前编译产物，操作快捷菜单并检查 Logo、账号弹窗及自定义列表。自审并派只读复查，不提交。
