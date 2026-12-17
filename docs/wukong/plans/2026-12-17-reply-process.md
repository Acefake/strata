# 单聊群聊回复过程修复

依据[设计](../specs/2026-12-17-reply-process-design.md)。
1. src/modules/chat/toolActivity.test.ts 复现无工具时没有入口。覆盖旧记录、阶段、工具名、摘要转义及失败。
2. 在 src-tauri/src/storage.rs、session_manager/tool_activity.rs、protocol_muse.rs 中区分新事件和工具，复用已有消息持久化。以合成事件验证小豆、Muse，确认旧记录和私有字段安全。
3. src/types.ts、src/modules/chat/toolActivity.ts、src/styles.css 完成展示。运行 npm test、npm run build、cargo test，回放单聊群聊、检查本地历史，独立复核后构建桌面版。
