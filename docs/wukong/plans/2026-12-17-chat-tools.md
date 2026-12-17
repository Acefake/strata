# 单聊和群聊工具操作记录实施

当前工作区执行，不覆盖原有改动，不提交。Rust Tokio、Serde 和 TypeScript 原生 DOM，沿用现有消息存储。

1. 在 src/modules/chat/toolActivity.test.ts 写空记录、展开、折叠、失败和转义用例。运行 npm test，确认缺少渲染器。实现 toolActivity.ts，接入 src/types.ts、src/main.ts 两类气泡和 src/styles.css。
2. 在 src-tauri/src/storage.rs 增加带 serde(default) 的 tool_activity，构造点赋空数组，历史解析恢复 toolActivity。在 session_manager/tool_activity.rs 用任务局部通道和消息定位处理开始、等待、失败、完成。direct_chat.rs、group_execution.rs 包裹回复和审批续写，重试清空。更新 mod.rs 模块声明。
3. group_transport.rs 在真实执行点上报，protocol_muse.rs、protocol_xiaodou.rs、protocol_hark.rs 从明确事件提取操作。只采集白名单摘要。用 cargo test --manifest-path src-tauri/Cargo.toml --locked 验证合并、并发和存储，Windows 测试宿主缺清单时用临时副本加载应用清单。
4. npm test、npm run build、Rust 全量和真实 DOM 交互验证。自审调用方及差异，派独立只读评审。
