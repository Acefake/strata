# 本地 CLI 常驻协议与模型选择设计（参考 T3 Code）

| 章节 | 下游消费方 | 用途 |
| --- | --- | --- |
| 1. 目标与范围 | `write-plan`, `ask-review` | 明确提速目标、支持范围与非目标 |
| 2. 核心类型与协议架构 | `write-plan`, `run-plan` | 定义 `CliModelInfo`、`CodexAppServerPool` 与路由规则 |
| 3. Tauri 命令与前端交互 | `write-plan`, `run-plan` | 定义新增命令、弹窗配置与单聊内嵌模型切换器 |
| 4. 异常处理与验证方案 | `run-plan`, `ask-review` | 进程崩溃重建、超时与单元/实机验证 |

## 1. 目标与范围

### 实测根因
本机实测 `codex exec` 单轮耗时 `20.6s ~ 25.2s`：
- `0 ~ 2.4s`：每轮冷启动加载 `~/.codex/config.toml` 插件与 MCP；
- `2.4s ~ 6.8s`：模型推理并完成（`turn.completed`）；
- `6.8s ~ 20.6s+`：进程退出清理子进程，挂起 `10~14s` 后才关闭 stdout，叠境 `execute_local_cli_turn` 死等进程退出导致整轮极慢且无流式输出。

实测常驻 `codex app-server --stdio`：
- 首次 `initialize` `186ms`，`model/list` 返回账号实时可用模型及推理档位；
- 第二轮暖会话 `turn/start` → `turn/completed` 总耗时 **`4.0s`**（提速 **5~6 倍**），并实时推送 `item/agentMessage/delta` 流式增量。

### 范围
- **Codex CLI**：接入常驻 `codex app-server --stdio` JSON-RPC 长连接池，支持真流式输出、同话题复用 `threadId`、实时拉取 `model/list`、每轮动态切换 `model` 与 `effort`。
- **Claude / 其他本地 CLI**：保留 `execute_local_cli_turn`，在配置了 `model` 时自动透传 `--model <model>`（Claude）或支持参数中的 `{model}` 占位符，并提供 Claude 常用模型预设列表。
- **UI 选模型**：在「外部 API / 本地 CLI 成员」弹窗和 CLI 单聊顶部均支持切换模型与推理档位。

## 2. 核心类型与协议架构

### 2.1 数据结构
- `src-tauri/src/storage.rs`（`ExternalAgentRecord`）：
  - 复用已有字段 `pub model: String`（此前仅 `OpenaiApi` 使用，现 `LocalCli` 一并使用）；
  - 新增 `#[serde(default)] pub reasoning_effort: Option<String>`（如 `"low" | "medium" | "high" | "xhigh"`）。
- `src-tauri/src/cli_runtime.rs`（新建模块）：
  ```rust
  #[derive(Debug, Clone, Serialize, Deserialize)]
  #[serde(rename_all = "camelCase")]
  pub struct CliModelInfo {
    pub id: String,
    pub display_name: String,
    pub is_default: bool,
    pub supported_efforts: Vec<String>,
  }
  ```

### 2.2 Codex 常驻连接池（`CodexAppServerPool`）
- **进程复用**：按 `(command, workdir)` 维护常驻 `codex app-server --stdio` 子进程（带 `CREATE_NO_WINDOW`），首次调用执行 `initialize` 握手后保持存活，避免每轮冷启动与 10~14s 退出阻塞。
- **并发与串行**：每个常驻连接内用异步锁串行化 JSON-RPC 请求/轮次，避免不同对话交错；不同 `workdir` 各自独立连接。
- **会话复用**：按 `(agent_id, workdir, model_key)` 缓存 `threadId`；首次调用 `thread/start`（`approvalPolicy: "never"`），后续轮次直接 `turn/start`（传入 `threadId`、`input: [{ type: "text", text }]`、可选 `model` 与 `effort`）。新话题或切换工作目录时开启新 `threadId`。
- **流式推送与立即完成**：
  - 监听 `item/agentMessage/delta` 通知，累积文本并节流回调 `on_progress`；
  - 监听 `item/completed`（`item.type == "agentMessage"`）作为兜底正文；
  - 收到 `turn/completed`（匹配当前 `turnId`）**立即返回**，不等进程退出；
  - 收到 `error` / `turn/failed` 或进程异常退出时清理该连接与缓存 `threadId`，下次调用自动拉起新连接。
- **路由判断**：`is_codex_cli_command(&agent.command)` 为真且用户未配置与 `app-server` 冲突的自定义子命令（如 `args` 为空或以 `exec` 开头）时自动走常驻 `CodexAppServerPool`；否则回退 `execute_local_cli_turn`。

### 2.3 模型列表发现
- **Codex**：复用 `CodexAppServerPool` 发送 `model/list`，解析 `result.data` 中的 `id`、`displayName`、`isDefault`、`supportedReasoningEfforts`，进程内缓存 5 分钟（支持手动刷新）。
- **Claude**：返回内置预设列表（`claude-sonnet-4-6`、`claude-opus-4-6`、`claude-haiku-4-5`），允许用户自由输入任意模型名。
- **其他 CLI**：返回空列表，保留手动输入框。

## 3. Tauri 命令与前端交互

### 3.1 新增/更新 Tauri 命令（`src-tauri/src/lib.rs`）
1. `list_local_cli_models(command: String, workdir: Option<String>, refresh: Option<bool>) -> Result<Vec<CliModelInfo>, String>`
2. `upsert_external_agent`：扩展接收可选 `reasoning_effort: Option<String>`，同时对 `LocalCli` 保留并持久化 `model` 与 `reasoning_effort`。
3. `update_external_agent_model(id: String, model: String, reasoning_effort: Option<String>) -> Result<ManagerSnapshot, String>`：供单聊页一键切换模型/推理档位，无需打开管理弹窗。

### 3.2 前端界面
1. **外部 API / 本地 CLI 成员弹窗**（`src/main.ts`）：
   - 切到「本地 CLI」标签或编辑 Codex/Claude 成员时，显示「模型（可选，留空用默认）」下拉/输入组合框（自动异步加载 `list_local_cli_models`，带刷新按钮）和「推理档位」下拉（当所选模型返回 `supportedEfforts` 时显示）。
2. **本地 CLI 单聊顶栏**（`src/main.ts`）：
   - 对 `LocalCli` 单聊显示紧凑的模型切换下拉（以及 Codex 推理档位切换），切换后立即调用 `update_external_agent_model` 持久化并在下一条消息生效。

## 4. 异常处理与验证方案

### 边界与容错
- 常驻子进程被外部杀死或管道断开：单轮返回明确错误并自动移除坏连接，下一次发送自动重建进程。
- 应用退出时：在 `Drop` 中向常驻子进程发送 `kill()`，不留孤儿进程。
- 120 秒单轮超时：超时后向当前 `turn` 尝试取消或重置连接，不永久占锁。
- 反向压力检查：若用户同时在群聊和单聊调用同一个 Codex 成员，连接级 `tokio::sync::Mutex` 保证消息帧不串行错乱；若用户在单聊中途切换 `model` 或 `reasoning_effort`，直接通过 `turn/start` 参数生效，不丢上下文。

### 验证
1. **Rust 单元测试**：覆盖 `model/list` 解析、`item/agentMessage/delta` 流式拼接、`item/completed` 兜底、`turn/completed` 立即返回、`is_codex_cli_command` 路由判定、Claude `--model` 注入。
2. **编译与类型检查**：`cargo test --manifest-path src-tauri/Cargo.toml cli_runtime`、`cargo check`、`tsc --noEmit`。
3. **实机验证**：在叠境中打开 `Codex-CLI` 单聊，验证模型下拉列表加载、切换模型/档位、连续两轮发送延迟与流式输出。
