# 自动选择最快代理功能设计规格

## 下游消费索引

| 章节 | 消费方 | 用途 |
| --- | --- | --- |
| 1. 背景与目标 | `write-plan` / `ask-review` | 核对双入口范围与避重策略 |
| 2. 核心数据结构与算法 | `write-plan` / `run-plan` | 节点归一化、排序与错开分配规则 |
| 3. 后端接口设计 | `write-plan` / `run-plan` | `apply_fastest_proxy_nodes` 原子更新接口 |
| 4. 前端双入口交互 | `write-plan` / `run-plan` | 账号弹窗「选最快」与代理池管理「测速并选最快」 |
| 5. 错误处理与压力自检 | `run-plan` / `ask-review` | 全节点不可用、并发点击与热切清理 |
| 6. 验证策略 | `write-plan` / `ask-review` | 前端单测、构建与 Rust 检查 |

---

## 1. 背景与目标

- **目标**：在现有代理池测速体系（`test_proxy_pool`）之上，新增「自动选择最快代理」双入口能力：
  1. **账号创建/编辑弹窗**：当账号绑定了代理池时，提供「选最快」按钮，一键测速该代理池内所有可用节点（订阅节点 + 手动代理），并自动选中延迟最低的可用节点。
  2. **代理池管理弹窗**：提供「测速并选最快」批量分配按钮，为已绑定当前代理池的账号按延迟从低到高**错开分配不同节点**（防止多账号同 IP 触发风控；可用节点数少于账号数时按最快顺序轮询复用）。
- **非目标**：
  - 不开启无人值守的后台定时自动换 IP（避免对风控敏感平台造成意外掉线）。
  - 不改变独立代理（未绑定代理池）的现有输入与测速流程。

---

## 2. 核心数据结构与算法 (`src/modules/proxy/fastestProxy.ts`)

### 2.1 节点候选归一化

`test_proxy_pool` 返回 `ProxyPoolNodeTestResult[]`：
- 订阅节点：`nodeId` 非空，标识即 `r.nodeId`，展示名为 `r.proxy`。
- 手动节点：`nodeId` 为空，标识按现有账号绑定约定归一化为 `manual:${r.proxy}`，展示名为 `r.proxy`。

```ts
export interface RankedProxyNode {
  nodeId: string;
  label: string;
  latencyMs: number;
}

export interface AccountFastestAssignment {
  providerId: ProviderId;
  uuid: string;
  nodeId: string;
  label: string;
  latencyMs: number;
}
```

### 2.2 排序与分配规则

1. `rankReachableProxyNodes(results)`:
   - 仅保留 `r.ok === true` 且 `Number.isFinite(r.latencyMs) && r.latencyMs >= 0` 的节点；
   - 按 `nodeId` 去重（保留延迟更低者）；
   - 按 `latencyMs` 升序排列（相同延迟保持原始顺序）。
2. `pickFastestProxyNode(results)`:
   - 返回 `rankReachableProxyNodes(results)[0] ?? null`（单账号直接选最快）。
3. `assignFastestNodesToAccounts(accounts, results)`:
   - `ranked = rankReachableProxyNodes(results)`；若为空返回 `[]`；
   - 对每个账号 `accounts[i]` 分配 `ranked[i % ranked.length]`，保证账号数 ≤ 可用节点数时完全不撞 IP，超出时从最快节点起循环复用。

---

## 3. 后端接口设计 (`src-tauri/src/session_manager/accounts_proxy.rs`, `src-tauri/src/lib.rs`)

新增 Tauri 命令 `apply_fastest_proxy_nodes`：

```rust
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FastestProxyAssignment {
  pub provider_id: String,
  pub uuid: String,
  pub node_id: String,
}
```

- 签名：`apply_fastest_proxy_nodes(pool_id: String, assignments: Vec<FastestProxyAssignment>) -> Result<ManagerSnapshot, String>`
- 逻辑：
  1. 校验 `pool_id` 存在；构建该池合法 `node_id` 集合（已启用的订阅节点 `id` + `manual:{proxy}`）。
  2. 在单次锁与单次 `persist_metadata()` 中，遍历 `assignments`：
     - 找到对应账号，且确保其绑定到 `pool_id`（`acc.proxy_pool_id = Some(pool_id)`）并写入 `acc.proxy_pool_node_id = Some(node_id)`；
     - 收集变更前后受影响的旧代理 URL，调用 `evict_protocol_http_client`；
     - 桌面端同步清理 `prewarm_failed` 缓存。
  3. 调用 `mark_store_dirty()`，发射并返回最新 `ManagerSnapshot`。

---

## 4. 前端双入口交互 (`src/main.ts`)

### 4.1 账号弹窗（「选最快」）
- 位置：账号创建/编辑弹窗选择代理池后的 `.proxy-input-row` 内，位于节点下拉框与「测速查IP」之间。
- 状态：复用/扩展 `proxyPickingFastest` 防重入状态，按钮文案「选最快」/「选最快中...」。
- 行为：
  1. 读取当前 `selectedPool` 的 `proxies` 与 `subscriptionNodes`；
  2. 调用 `invoke("test_proxy_pool", ...)` 并发测速；
  3. 用 `pickFastestProxyNode(res)` 得到最快可用节点，写入 `accountModal.proxyPoolNodeIdDraft`；
  4. 在结果提示框展示「已选中最快节点：{label}（{latencyMs}ms）」（若无可用节点则提示「未测出可用节点，请检查代理池配置」且不改动原选中项）。

### 4.2 代理池管理弹窗（「测速并选最快」）
- 位置：右侧「绑定账号」顶部快捷操作栏新增 `#pool-assign-fastest-btn`（「选最快分配」），仅当已保存代理池（`ppModal.poolId` 非空）且有勾选绑定账号时可用。
- 行为：
  1. 始终基于当前表单内的手动节点与已启用订阅节点，调用 `test_proxy_pool` 获取最新实时延迟（并同步刷新界面上的节点延迟标签）；
  2. 用 `assignFastestNodesToAccounts(selectedAccounts, res)` 计算错开分配表；
  3. 若当前代理池有未保存节点变更，提示用户先保存代理池再应用，或直接对已保存代理池调用 `apply_fastest_proxy_nodes` 原子更新；
  4. 更新 `snapshot` 并展示成功摘要（如「已为 3 个账号错开分配最快节点（最低 78ms）」）。

---

## 5. 错误处理与压力自检

- **所有节点不可用**：不修改任何账号的现有 `proxyPoolNodeId`，明确展示失败提示。
- **弹窗中途关闭或切换**：异步 `invoke` 返回前校验 `modal === currentModal`，防止写入已关闭弹窗状态。
- **节点很多（如 50+ 订阅节点）**：后端 `test_proxy_pool` 已有并发信号量（12）与超时保护；前端按钮在测速期间 `disabled` 防重复触发。
- **未保存的新建代理池**：代理池管理页点击「选最快分配」时若 `poolId` 为空（尚未保存），按钮禁用并提示「保存代理池后即可一键分配」。

---

## 6. 验证策略

1. **前端单元测试** (`npm test`):
   - `src/modules/proxy/fastestProxy.test.ts` 覆盖：排序、过滤失败节点、订阅+手动节点混合归一化、单账号选最快、多账号错开分配与节点不足轮询复用、全失败返回空。
2. **前端类型检查与构建** (`npm run build`).
3. **Rust 编译与类型校验** (`cargo check --manifest-path src-tauri/Cargo.toml --lib --tests`).
