# Muse MCP 默认启用实施计划

1. 在 src-tauri/src/session_manager/muse_mcp.rs 测试首次初始化、已有配置保留、关闭和失败场景，复用现有目录校验和随机密钥生成。
2. 在 mcp_bridge.rs 管理独立开关与监听状态，通过现有 manager 命令暴露设置，保持任务缓存和桌面权限隔离。
3. 更新 src/main.ts、类型和状态栏，给 scripts/muse-mcp-stdio.mjs 增加 macOS 路径支持并同步文档。
4. 运行 Rust 测试、npm test、npm run build、stdio 模拟连接和独立评审。不得调用生成工具。
