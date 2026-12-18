# Muse 与 Gemini MCP 生成幂等保护

目标是让重试复用同一任务，保留用户主动再生成的能力。沿用 Rust、Tokio、rusqlite 和 sha2，不新增依赖。只针对两个 MCP 生成入口，禁止用真实账号发起生成，保留工作区已有改动，不提交。

## 1. 离线回归
在 src-tauri/src/session_manager/muse_mcp.rs 的 tests 使用临时目录和占满 workers 的信号量，同时调用同一请求并断言 jobId 相等。在 src-tauri 运行 cargo test --offline identical_media_requests，预期旧代码返回不同编号。将原容量测试改为 32 个不同提示词，再验证满载命中不额外占位。

## 2. 共享登记和清理
在 src-tauri/src/session_manager/muse_mcp/idempotency.rs 实现 SHA-256 分段摘要与 SQLite 即时事务。主键包含平台和显式键或内容摘要，参数摘要包含类型、提示词与有序附件。事务先判断原任务与冲突，再尝试占位和插入。拒绝登记错误。接收时过期时间为当前时间加 5400 秒，结束后按 jobId 更新为结束加 3600 秒，确认未提交的失败删除记录。覆盖重启、过期、冲突和提交边界。

## 3. 对接工具
在 src-tauri/src/session_manager/muse_mcp.rs 和 src-tauri/src/session_manager/muse_mcp/gemini.rs 增加可选 idempotencyKey，共享 start 路径。用任务级原子标志记住协议发送边界。重复命中返回原状态，重启后明确标记结果不可用。检查两个 schema、隔离和并发行为。运行 cargo test --offline，期望全部通过。

## 4. 验收
更新 docs/project/gemini-web-mcp.md 描述两平台规则。运行 npm test、node --test scripts/gemini-protocol.test.mjs scripts/gemini-web.test.mjs、tsc --noEmit 和 cargo build --offline。自审共享入口、提交回调和清理逻辑，按 ask-review 独立只读评审。启动正常版，只调用 tools/list 验证两个服务的声明。
