# Bot 模式第一期设计规格

## 下游消费索引

| 章节 | 消费者 | 用途 |
| --- | --- | --- |
| 目标与边界 | `ask-review` | 核对一期范围（不改数据库 schema、不破坏手机端与云同步） |
| 核心数据结构 | `write-plan` / `run-plan` | `GroupWorkflowMode::Auto`、`DEFAULT_BOT_GROUP_ID` 与默认 Bot 结构 |
| 自动调度与故障转移 | `run-plan` / `ask-review` | `resolve_group_dispatch_targets_locked` 与 `run_group_member_turn_with_failover` 行为 |
| 默认 Bot 生命周期与前端合一 | `write-plan` / `run-plan` | 启动初始化、配置同步、防删保护、隐藏桌面虚拟「自动调度」行、文案统一为 Bot |
| 验收与测试 | `ask-review` | Rust 单元测试与人工核验清单 |

## 目标与边界

将桌面端割裂的「自动调度（虚拟本机大脑）」与「群聊」合二为一，收拢为 **Bot（多号工作体）+ 账号（底层资源池与单号直聊）** 两层模型。

- **本期包含**：新增 `GroupWorkflowMode::Auto`、启动时自动创建并置顶「默认 Bot」、运营中心草稿投递至默认 Bot、隐藏桌面端重复的「自动调度」虚拟账号行、统一前端「群聊」文案为「Bot」。
- **本期不做**：不修改 SQLite 表结构与云同步协议；不删除 `BUILTIN_BRAIN_AGENT_ID` / `MOBILE_BRAIN_AGENT_ID` 兼容逻辑；不实现 Bot 级多历史话题切换（留作二期）。

## 核心数据结构

- `src-tauri/src/storage.rs`：
  - 新增常量 `DEFAULT_BOT_GROUP_ID = "00000000-0000-4000-8000-000000000b10"` 及 `is_default_bot_group_id(&str) -> bool`。
  - `GroupWorkflowMode` 新增 `Auto` 变体（序列化为 `"auto"`），保留 `#[default] Parallel` 以兼容旧记录反序列化。
- `src-tauri/src/session_manager/mod.rs`：
  - `InnerState` 新增 `pub(super) bot_auto_cursor: AtomicU64`，用于 `Auto` 模式的轮询游标。
- `src/types.ts`：
  - `GroupWorkflowMode` 扩展为 `"auto" | "parallel" | "review" | "a2a_relay" | "commander"`。

## 自动调度与故障转移

- **选人策略**（`resolve_group_dispatch_targets_locked`）：
  - 在未显式 `@` 成员或指定自动渠道时，若 `workflow_mode == GroupWorkflowMode::Auto`：
    - 优先筛选未处于冷却期（`account_cooldown_until_ms`）的可用成员；全部冷却时回退全部可用成员。
    - 若 `settings.computer_use.local_brain_strategy == Some(BrainStrategy::RoundRobin)` 且候选人数 > 1，按 `bot_auto_cursor` 轮询取模；否则按优先顺序取第 1 个。
    - 记录 `account_last_assigned_ms`，仅返回 1 个目标。
  - 若用户在 Bot 对话中显式 `@` 成员，仍按被 `@` 目标执行。
- **失败切换**（`run_group_member_turn_with_failover`）：
  - `auto_channel.is_some()` 时保持既有同渠道故障转移逻辑。
  - 否则在 `hop_depth == 0`、`workflow_mode == GroupWorkflowMode::Auto`、根用户消息未指定多目标（`targets.len() == 1`）、且当前回复满足可切换条件（状态 `Error | NeedsAuth`、正文为空、非手动停止接力、非 `submission_unconfirmed`）时，在其余可用成员中最多自动重试 **2 次**（优先未冷却成员）。

## 默认 Bot 生命周期与前端合一

- **启动初始化**（仅桌面端 `#[cfg(desktop)]`）：`SessionManager::new` 调用 `ensure_default_bot_in_store`，若不存在 `DEFAULT_BOT_GROUP_ID`，则在列表首位插入「默认 Bot」（`workflow_mode = Auto`）。成员优先取 `resolve_local_brain_targets`（排除虚拟大脑 ID），为空时回退已登录可用账号及本地外部 Agent（去重、上限 30）。
- **配置联动**：`update_computer_use_settings` 保存时调用 `sync_default_bot_members_from_brain_settings`（解析结果非空时同步更新默认 Bot 成员顺序），并在 `reset` 时重置 `bot_auto_cursor`。写盘失败时完整回滚。
- **新建与防删**：`create_group_chat` 新建 Bot 默认 `workflow_mode = Auto`；`delete_group_chat` 阻止删除 `DEFAULT_BOT_GROUP_ID`。
- **桌面前端合一**：
  - 桌面端 `buildVirtualLocalBrainAgent` 返回 `null`，`getDirectListExternalAgents` 过滤本地 `BUILTIN_BRAIN_AGENT_ID`，避免与默认 Bot 重复；手机端保留 `MOBILE_BRAIN_AGENT_ID`。
  - 默认 Bot 在会话列表中固定置顶首位（`orderRank = -1`），使用 `/logos/brain.svg` 图标与 `Bot` 标签，右键菜单与详情抽屉隐藏删除与取消置顶按钮。
  - 运营中心 `operations.draft` 改为投递至默认 Bot（`select_group_chat` + `groupDrafts` / `groupAttachedFiles`）。
  - 模式分段控件首位新增 `自动`；「群聊」相关可见文案统一为「Bot」。

## 验收与测试

- `GroupWorkflowMode::Auto` JSON 序列化/反序列化往返 `"auto"`。
- `resolve_group_dispatch_targets_locked` 在 `Auto` 模式下验证优先级、冷却跳过、轮询及显式 `@` 覆盖。
- `ensure_default_bot_in_store` 验证首次创建在首位且幂等。
- 桌面端无重复「自动调度」行，默认 Bot 置顶不可删，文案统一为 Bot，英文词表无重复键。
