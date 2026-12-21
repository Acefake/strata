# 实现计划：本地 CLI 常驻协议、模型选择与弹窗/输入框 UI 重构

依据规格：[2026-12-21-local-cli-runtime-design.md](../specs/2026-12-21-local-cli-runtime-design.md)

## 任务拆解

1. **数据结构与存储扩展**
   - `src-tauri/src/storage.rs`：`ExternalAgentRecord` 新增 `#[serde(default)] pub reasoning_effort: Option<String>`。
   - `src/types.ts`：`ExternalAgentRecord` 新增 `reasoningEffort?: string | null`，新增 `CliModelInfo`。
2. **新建 `src-tauri/src/cli_runtime.rs`**
   - 实现 `CliModelInfo`、`is_codex_cli_command`、`is_claude_cli_command`、`CodexAppServerPool`（常驻 `codex app-server --stdio` JSON-RPC 进程池、`initialize`、`model/list` 5 分钟缓存、`thread/start` 复用、`turn/start` 透传 `model` + `effort`、`item/agentMessage/delta` 流式回调、`turn/completed` 立即返回、`Drop` 清理子进程）。
   - 为 `cli_runtime.rs` 编写单元测试（命令识别、事件解析、delta 拼接、错误恢复）。
3. **接入传输层与 Tauri 命令**
   - `src-tauri/src/group_transport.rs`：`execute_local_cli_turn` 对 Codex CLI 路由到 `CodexAppServerPool`，对 Claude/其他 CLI 注入 `--model <model>` / `{model}`。
   - `src-tauri/src/session_manager/mod.rs` + `src-tauri/src/lib.rs`：注册 `list_local_cli_models`、`update_external_agent_model`，扩展 `upsert_external_agent` 持久化 `LocalCli` 的 `model` 和 `reasoning_effort`。
4. **前端本地 CLI 模型与推理档位选择**
   - `src/main.ts`：外部 API / 本地 CLI 弹窗支持加载和选择 `model` 与 `reasoningEffort`；单聊输入框底栏内嵌紧凑的模型与推理档位切换器（参考 Antigravity 输入框）。
5. **UI 重构：「模型与调度」弹窗与对话输入框**
   - `src/styles.css` / `src/ui/chat.css` / `src/workspace.css`：重构 `.brain-modal-card`（「模型与调度」弹窗的标签栏、参与调度账号网格、自定义 API 表单区与底栏）与 `.group-input-row`（圆角卡片、柔和阴影、清晰焦点态、精简底栏与内嵌模型选择器）。
6. **验证与自审**
   - 运行 `cargo test --manifest-path src-tauri/Cargo.toml cli_runtime`、`cargo check`、`tsc --noEmit`。
