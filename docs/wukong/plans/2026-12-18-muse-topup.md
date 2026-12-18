# Muse MCP 额外额度实现计划

1. 在 src-tauri/src/session_manager/muse_mcp.rs 添加订阅响应到派发策略的测试。运行 cargo test --manifest-path src-tauri/Cargo.toml --lib muse_topup，确认原策略拒绝有额外余额的账号。
2. 在 src-tauri/src/protocol_muse.rs 保留额外余额，在 muse_mcp.rs 更新账号列表、排序和派发复核，补充冷却和余额变化断言。
3. 更新 docs/wukong/muse-mcp.md。运行 cargo test --manifest-path src-tauri/Cargo.toml 和前端及同步服务测试，核对回归和独立评审结果。
