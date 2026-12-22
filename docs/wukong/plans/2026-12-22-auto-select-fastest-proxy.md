# 自动选择最快代理功能实现计划

> 关联规格：[2026-12-22-auto-select-fastest-proxy-design.md](../specs/2026-12-22-auto-select-fastest-proxy-design.md)
> 正在使用 `write-plan`。

## 任务清单

### 任务 1：后端原子批量应用最快节点 (`accounts_proxy.rs`, `lib.rs`)

**涉及文件**：
- `src-tauri/src/session_manager/accounts_proxy.rs`
- `src-tauri/src/lib.rs`

**步骤**：
1. 在 `accounts_proxy.rs` 新增 `pub struct FastestProxyAssignment { pub provider_id: String, pub uuid: String, pub node_id: String }`（`#[serde(rename_all = "camelCase")]`）。
2. 在 `SessionManager` 新增 `pub async fn apply_fastest_proxy_nodes(&self, app: &AppHandle, pool_id: &str, assignments: Vec<FastestProxyAssignment>) -> Result<ManagerSnapshot, String>`：
   - 校验 `pool_id` 存在于 `store.proxy_pools`，收集该池合法 `node_id` 集合（已启用 `subscription_nodes` 的 `id` + `manual:{proxy}`）。
   - 单次加锁遍历 `assignments`，解析 `ProviderId` 并定位账号，更新 `proxy_pool_id = Some(pool_id)` 和 `proxy_pool_node_id = Some(node_id)`，同时记录变更前后的代理 URL 与受影响 `AccountKey`。
   - 持久化 `locked.persist_metadata()?`，`mark_store_dirty()`，驱逐旧代理 HTTP 客户端并清理桌面端 `prewarm_failed` 缓存，设置 notice，发射并返回最新 `ManagerSnapshot`。
3. 在 `src-tauri/src/lib.rs` 注册 `#[tauri::command] async fn apply_fastest_proxy_nodes(...)` 并加入 `generate_handler!`。

---

### 任务 2：前端排序与错开分配纯函数 (`src/modules/proxy/fastestProxy.ts`, `fastestProxy.test.ts`)

**涉及文件**：
- `src/modules/proxy/fastestProxy.ts`（新建）
- `src/modules/proxy/fastestProxy.test.ts`（新建）

**步骤**：
1. 实现 `rankReachableProxyNodes`、`pickFastestProxyNode`、`assignFastestNodesToAccounts`。
2. 编写 Vitest 单元测试覆盖：过滤不可用/非法延迟、按延迟升序、订阅+手动节点归一化、同 `nodeId` 去重取最小延迟、单账号选最快、多账号错开分配及节点不足轮询复用、全不可用返回空。

**验证命令**：
- `npm test`

---

### 任务 3：前端双入口交互 (`src/main.ts`)

**涉及文件**：
- `src/main.ts`

**步骤**：
1. 扩展 `modal` 的 `add` / `rename` 分支增加 `proxyPickingFastest?: boolean`，扩展 `proxy-pool` 分支增加 `assigningFastest?: boolean` 与 `fastestNotice?: string | null`。
2. **账号创建/编辑弹窗**：选定代理池时在 `.proxy-input-row` 内新增 `#proxy-pick-fastest-btn`（「选最快」），点击后调用 `test_proxy_pool` 并发测速当前池的全部手动节点与已启用订阅节点，调用 `pickFastestProxyNode` 写入 `proxyPoolNodeIdDraft` 并在 `proxyTestResult` 显示结果。
3. **代理池管理弹窗**：在右侧「绑定账号」快捷操作区新增 `#pool-assign-fastest-btn`（「选最快分配」），点击后先调用 `test_proxy_pool` 获取最新延迟（同步刷新节点延迟显示），调用 `assignFastestNodesToAccounts` 计算错开分配表，再调用 `invoke("apply_fastest_proxy_nodes", ...)` 原子生效并更新快照与提示。

**验证命令**：
- `npm test`
- `npm run build`
- `cargo check --manifest-path src-tauri/Cargo.toml --lib --tests`
