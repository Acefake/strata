# 叠号性能优先重构实施计划

> **执行方式**　仅交付计划。确认设计并授权实施后用 run-plan 分批执行，每个阶段独立验收。未授权提交、发布或修改真实账号。

**目标**　在四路回复和长历史下保持输入流畅、切换准确、内存可控，分步落地 T3 Code 风格的工作台。

**架构**　先在现有实现上建立测量和业务边界。Vue 试点通过后迁移视图，性能不足则保留原生模块。Rust 与界面分开变更。

**技术栈**　Node.js 22+、Rust 1.85+、Tauri 2、Vite 6、严格 TypeScript、SQLite。拟引入 Vitest，试点时引入 Vue 3、Pinia、Vue Test Utils 和 vue-tsc。

**验证与授权**　本文档为第 0 档。后续迁移按第 3 档。业务逻辑先写失败测试，测量工具用已知输入校准，视觉与原生窗口用真实客户端验收。下列新增路径、命令和示例属于计划，当前仓库未安装这些新依赖。

## 全局约束

- [设计 §2–5](../specs/2026-12-17-diehao-performance-design.md) 的事件语义、界面尺寸、全部性能预算及回退条件适用于每个任务。原始基准 d3a228e。执行前记录实际 HEAD、工作区与工具版本，若已变化先核对函数名和调用方。
- 禁止更改账号目录、SQLite 格式、同步格式、登录流程、权限和平台路由。使用独立系统测试用户、合成数据与独立应用数据目录。日志只含匿名序号、计数、大小和时间，不含正文、凭据与账号。
- 依赖用 npm，提交范围内的版本由 package-lock.json 固定。每次迁移保留原中文和英文、70%–150% 缩放、亮暗主题及键盘路径。生产包剔除回放入口。按功能切换，单一 DOM 子树只有一个所有者。
- 依赖顺序为 P0 → P1 → P2 → P3 → P4 → P5 → P6 → P9。P7 由测量结果触发，P8 在聊天契约稳定后单独执行。两者各自跑回归，不能与界面迁移混入同一性能对照。
- 每项结束记录版本、差异、命令、失败原因、测量原始文件和回退版本。先审差异和调用方，再按 ask-review 做只读独立评审。仅文档无需独立评审。无授权不提交。

## P0　建立原版基线

**改动**　package.json、package-lock.json、src/main.ts、src-tauri/src/session_manager/mod.rs。新增 src/perf/marks.ts、src/perf/fixtures.ts、src/perf/replay.ts、src/perf/marks.test.ts、scripts/perf-report.mjs。

- [ ] 保存原版发布构建。运行 npm ci、npm run build、npm run tauri -- build --no-bundle。校验发布侧车与 .github/workflows/release.yml 的差异，统一前后两版配置。先跑无埋点版本，再核对埋点开销。
- [ ] 执行 npm install -D vitest@3，增加 test 脚本 vitest run。用固定序列 1 至 100 检查 P95 等于 95，空样本必须报缺失。运行 npm test -- src/perf/marks.test.ts，确认缺少实现时失败，加入下述算法后通过。
- [ ] 只在基准构建动态加载回放器，固定种子 17。原版与候选版复用相同事件时间线。合成账号无登录信息，禁止触发真实发信、同步或远控。历史分页另用隔离 SQLite 样本验证，不能把全量历史塞进首屏。
- [ ] 在 bootstrap、render、callCommand、manager-stream-text、manager-state-changed、chatPage 记录耗时及调用次数。Rust 单独采集 snapshot_from_locked、emit_snapshot 的耗时和抽样载荷字节。额外序列化计量放在独立采样轮，避免污染主结果。
- [ ] 输出临时目录下的 baseline.json 和 candidate.json，每条记录包含 build、device、scenario、run、metric、value、unit。运行 node scripts/perf-report.mjs "$env:TEMP/baseline.json" "$env:TEMP/candidate.json"。同文件比较差异为 0，漏样本或设备不一致返回非零，超预算列出指标和原始轮次。

~~~ts
export function p95(values: readonly number[]): number {
  if (!values.length || !values.every(Number.isFinite)) throw Error("invalid sample")
  return [...values].sort((a, b) => a - b)[Math.ceil(values.length * 0.95) - 1]
}
~~~

| 场景 | 固定负载 | 操作 |
| --- | --- | --- |
| S0 | 首次空库、已有 10 个账号各一组 | 无驻留进程启动 10 次，分别记录进程创建到首个会话可交互或空态可操作 |
| S1 | 50 账号、100 会话、活跃会话 1 万条历史。每 10 条含 1 段代码、1 条引用，另有图片占位 | 四路各 20 次/秒，持续 60 秒，每次累加 12 字后发完整正文。期间输入 100 次、切换已加载会话 50 次，分别跑开关搜索两组 |
| S2 | 500 账号、1000 会话、活跃会话 10 万条历史 | 八路各 20 次/秒，翻页 20 次、反复切换 20 轮，取消、重试、乱序和后台恢复，核对最终 ID 与正文 |
| S3 | 固定两个隔离网页账号、一个原生单聊、一个四成员群 | 在固定预热池配置下切号、拉伸侧栏、开关详情、锁屏恢复。网页模式与原生模式分组记录进程树内存 |

每设备固定电源、刷新率、缩放、窗口大小、WebView 版本与预热池。S1–S3 预热 1 轮，交替运行原版和候选版各 5 轮，各轮算 P95 后取中位数，同时保留最差轮。切换从点击到正确会话首屏，输入从事件到文本可见，使用双 requestAnimationFrame 近似并用系统轨迹抽查。合并流事件按批内最早到达时间计，另报合并数与终态校验。仅统计连续滚动区间帧间隔。Windows 采集应用及所属 WebView 子进程私有工作集，独立标注共享进程。其他平台用各自系统分析器，禁止混用口径。无可比数据不放行。

## P1　先统一群聊重发

**改动**　src/main.ts:15821、17810、18379。新增 src/modules/group-chat/resend.ts、resend.test.ts、index.ts（后两者同目录）。

- [ ] 从两个重发入口采集模拟 invoke 参数。写用例覆盖成员全部有效、部分移除、全部移除、同 UUID 不同平台、引用、附件转换失败、双击、后端拒绝。运行 npm test -- src/modules/group-chat/resend.test.ts，先确认缺失函数失败。
- [ ] 抽出纯函数，复用 AccountKey、GroupChatMessage、GroupChatRecord 和现有同账号语义。现状中空目标与全员均传 null，记录全部目标失效时的实际路由风险，改变该行为需单独决策。
- [ ] 两个绑定共用一个异步处理器，保留 groupSending、滚动、附件转换与 finally 解锁。普通发送保留 autoChannels、templateId，重发保持原请求体。局部刷新后一次点击只能发一次命令。

~~~ts
export function resendTargets(group: GroupChatRecord, msg: GroupChatMessage): AccountKey[] | null {
  const valid = (msg.targets ?? []).filter(t => group.members.some(
    m => m.providerId === t.providerId && m.uuid === t.uuid))
  return valid.length > 0 && valid.length < group.members.length ? valid : null
}
~~~

- [ ] 用缺少 targets 的历史记录验证兼容性。调用 rebuildAttachmentsFromMessageMedia 后，空白正文且无附件必须零次发送，纯附件仍能重发。重跑 npm test -- src/modules/group-chat/resend.test.ts 和 npm run build，断言每次请求体等于基准，异常后可再次点击。失败只撤回重发提取。

## P2　收拢事件和视图状态

**改动**　src/main.ts:7147、15656、17586、21205、21676、26024，src/types.ts。新增 src/app/manager-events.ts、src/app/manager-events.test.ts、src/modules/chat/session.ts。

- [ ] 枚举全部 snapshot 赋值及监听注销路径。测试 A→B→C、C 先返回、A 晚失败、期间 B 收到终态及额度变化。运行 npm test -- src/app/manager-events.test.ts，确认旧响应覆盖用例能区分错误实现。
- [ ] 将导航代次和 snapshotEventSeq 收到单一入口。以下函数只决定是否接受导航返回中的选择字段。事件已推进时保持最新意图并合并调用 get_manager_state 回读，回读也要校验代次。写请求不能因为视图切换被重新发出。
- [ ] 以会话键保存草稿、贴底和锚点。监听注册返回清理函数，卸载调用每一个 unlisten，重复挂载 20 轮后每类监听仍只有一个。测试中文组合输入、打开弹窗和切换归档。

~~~ts
type Ticket = { nav: number, event: number }
export const acceptsSelection = (sent: Ticket, current: Ticket) =>
  sent.nav === current.nav && sent.event === current.event
~~~

- [ ] npm test -- src/app/manager-events.test.ts 通过，S1 无错选、草稿串用和重复事件。无法证明快照顺序时保留回读并记录 P7 触发证据。回退整个事件入口，禁止保留双监听。

## P3　原生渲染优化与第二条基线

**改动**　src/main.ts:12434、15148、26044。新增 src/modules/chat/stream.ts、stream.test.ts、timeline.ts、timeline.test.ts（同目录）。

- [ ] npm test -- src/modules/chat，先用模拟帧时钟验证同一消息 20 个连续事件绘制一次、不同会话同 ID 互不覆盖、终态先到时待绘内容失效。
- [ ] 使用下列索引，每次事件立刻写对应数据，绘制另行调度。每帧交换队列，重新确认可见性、消息身份和 streaming 状态。终态及话题变化清除待绘项，隐藏时不积压逐条事件。先读取贴底状态，再批量写正文，最后一次性校准滚动。

~~~ts
const pending = new Map<string, Map<string, string>>()
function queueText(owner: string, id: string, text: string) {
  const batch = pending.get(owner) ?? new Map<string, string>()
  batch.set(id, text)
  pending.set(owner, batch)
}
~~~

- [ ] 复用 load_chat_history、historyStarts 和现有搜索。先测分页连续增长。若 S1 滚动超预算或 S2 DOM 持续增长，启用动态高度窗口，首版保留可视区上下各一屏，按消息 ID 和相对顶部距离恢复。图片加载、缩放后重新量高。导出和搜索走数据层，不能仅依赖可见 DOM。
- [ ] npm test -- src/modules/chat 与 npm run build 通过。S1 纯流式期间根替换 0 次，上翻后新消息不抢焦点，翻页后原锚点偏差 ≤2 CSS px。S2 最终全文和状态逐条等于输入。保存 native-optimized.json；分开回退窗口化和帧调度。

## P4　Vue 3 成本试验

**改动**　package.json、package-lock.json、vite.config.ts、tsconfig.json、index.html、src/main.ts。新增 src/app/mount.ts、src/modules/notes/NotesPanel.vue、NotesPanel.test.ts、src/modules/chat/TimelineProbe.vue。

- [ ] npm install vue@3 pinia@3，npm install -D @vitejs/plugin-vue@5 vue-tsc@2 @vue/test-utils@2 jsdom@26。核实 peer 兼容，冲突不强装。保留 Vite 的 Tauri host、1420、HMR 和忽略规则。加入 vue()，将 build 类型检查更新为 vue-tsc --noEmit，tsconfig 包含 .vue。
- [ ] 在旧 #app 外增加稳定宿主，按需加载笔记面板。旧实现关闭对应面板渲染和事件绑定，卸载时清除订阅。笔记编辑、保存、撤销与搜索沿用原命令。Pinia 只持有界面摘要。用同一 P3 数据源挂载独立消息试验视图，严禁双发命令。

~~~ts
import { createApp, type Component } from "vue"
import { createPinia } from "pinia"
export function mountPanel(host: HTMLElement, panel: Component) {
  const app = createApp(panel).use(createPinia())
  app.mount(host)
  return () => app.unmount()
}
~~~

- [ ] npm test -- src/modules/notes/NotesPanel.test.ts --environment jsdom，验证重挂载不重复保存、输入法组合、取消和撤销。npm run build 检查首包与延迟加载分块。采集 vue-probe.json，与 P0 和 P3 分别对照 S0–S2。
- [ ] 满足设计预算且笔记无回归才采用 Vue。正式迁移只保留一个应用级 Pinia。失败则撤回试验依赖和入口，保留 P3，P5–P6 中 .vue 改为同名 .ts 模块，使用 mount(host) 返回释放函数，沿用原构建。删除试验视图。

## P5　工作台外壳与多端导航

**改动**　src/main.ts:2590–2724、3003、3984、5150，src/styles.css、src/i18n.ts。新增 src/layouts/DesktopLayout.vue、MobileLayout.vue、layout.test.ts、src/modules/account/AccountList.vue、src/modules/settings/SettingsPanel.vue、src/shared/theme.css。

- [ ] 先迁移只读会话列表及账号额度，再接搜索、排序、新建、切号、上下文菜单。左侧单栏整合旧导航和列表入口，保留按平台过滤、代理池、原有自定义顺序及智能切号。设置和笔记按需加载。按设计 §3 实现右侧单聊与群聊详情。
- [ ] 复用 computeDesktopSplitLayout 与 syncDesktopLeftPaneWidthToBackend。网页模式先折叠右栏，弹窗沿用现有原生网页隐藏与恢复路径。拖动每帧至多同步一次，结束强制同步最终尺寸。先校验旧布局存储值，使用独立版本键，回退不覆盖原值。
- [ ] 依据下式测试边界。窄屏抽屉关闭后焦点回到触发器。移动端底栏、返回、软键盘和安全区分别验收。未迁移视图以稳定宿主嵌入，禁止旧 render 替换新布局根。

~~~ts
export function layout(width: number, left: number, mobile: boolean) {
  if (mobile || width < 840) return "single"
  return width >= 1200 && width - left - 304 >= 560 ? "three" : "drawer"
}
~~~

- [ ] npm test -- src/layouts/layout.test.ts 覆盖 839、840、1199、1200、1440 及最大左栏。实机检查 390、1024、1440 宽度，70%、100%、150% 缩放，明暗与中英文，截图核对选中态、审批和错误状态。S3 网页无错位、遮挡或点击穿透。失败恢复旧布局与原尺寸同步函数。

## P6　迁移真实聊天与剩余入口

**改动**　src/main.ts、src/styles.css、src/extensions/index.ts。新增 src/modules/chat/Timeline.vue、Composer.vue、chat.test.ts，src/modules/direct-chat/DirectChat.vue、src/modules/group-chat/GroupChat.vue、TaskDetails.vue。

- [ ] 先单聊再群聊，每次只切换一种会话。共用 P2 会话状态、P3 更新器、附件和输入组件。以 owner + message.id 保持行身份，正文交给组件管理，移除对应旧 DOM 写入。输入区不订阅整份消息数组。
- [ ] 单聊检查流式、停止、重试、审批、网页与轻量模式、归档、搜索、引用和导出。群聊检查 @成员、@渠道、四种模式、模板、失败任务与重发。任务摘要可折叠，审批与停止操作保持可见。沿用 P1 请求体。
- [ ] 逐项核对笔记、MCP、扩展、微信与 QQ、代理、同步和更新入口。用模拟适配器验证路由和审批，真实外发单独授权。设备重启后核对历史、草稿原有持久化范围、主题和排序。
- [ ] npm test -- src/modules/chat/chat.test.ts --environment jsdom 和 npm run build。真实客户端重跑 S0–S3。四路回复期间编辑、上翻、搜索和停止，确认无串话、漏字或重复发送。失败仅回退对应会话视图。

## P7　有证据才改变 IPC

**触发**　P2 重现无法判定的新旧覆盖，或性能超标且轨迹中快照构造、序列化和应用占交互关键路径 ≥25%。否则记录跳过原因。

**改动**　src-tauri/src/session_manager/mod.rs、src-tauri/src/lib.rs、src/types.ts、src/app/manager-events.ts、src/app/manager-events.test.ts。

- [ ] 先复测只缩小订阅与减少重复快照能否达标。若仍失败，限定首个试点为额度摘要，沿用现有流文本协议。给状态快照和变更分配同源版本，在持锁更新时生成，释放锁后发送。跨进程重启使用新 epoch。
- [ ] 仅对协商支持的新客户端发送补丁，旧路径保留全量。接受条件如下，重复消息丢弃，缺口或重启合并一次 get_manager_state，回读失败维持当前显示并提示重试。不能用额度补丁解决聊天乱序，若仅有聊天乱序，先只做快照版本化。

~~~ts
type Revision = { epoch: string, revision: number }
export function canApply(current: Revision, next: Revision) {
  return current.epoch === next.epoch && next.revision === current.revision + 1
}
~~~

- [ ] cargo test --manifest-path src-tauri/Cargo.toml 和 npm test -- src/app/manager-events.test.ts。乱序、重复、跳号、重启和回读期间新事件均须收敛。测总字节和 CPU；净收益不足关补丁，恢复旧全量路径。正确性修复独立保留并验收。

## P8　Rust 群聊与平台边界

**改动**　src-tauri/src/session_manager/group_execution.rs、group_chat.rs、direct_chat.rs、mod.rs（同目录），src-tauri/src/group_orchestrator.rs、src-tauri/src/providers.rs。新增 src-tauri/src/session_manager/group_execution/relay.rs、review.rs、commander.rs（同目录）。

- [ ] cargo test --manifest-path src-tauri/Cargo.toml group_orchestrator，记录现有解析测试。补固定成员、重名、失败和取消的离线执行记录，逐项断言目标、阶段、顺序约束、上限及终态。并行任务只比较必要偏序。
- [ ] 分三批迁出 select_a2a_relay_targets、run_group_review_pipeline、run_group_commander_pipeline 及各自私有辅助函数。在 group_execution.rs 声明 mod relay、mod review、mod commander，保留 SessionManager 方法调用与原可见范围。共享取消、持久化和传输留在原执行层。
- [ ] 核对 providers.rs 与 direct_chat.rs 的重复能力判断，以现有 uses_native_direct_stage 为起点，仅抽取已证实相同的路由条件。逐平台覆盖网页、原生、API 和 CLI 回退。避免统一登录或协议实现。
- [ ] 每批运行 cargo test --manifest-path src-tauri/Cargo.toml，要求相关测试实际命中，执行记录与基准一致。四种模式分别复跑 S1，差异按策略单独回退。

## P9　推广与清理

- [ ] 先内部 Windows 发布构建，再 macOS、Android、iOS 分别复测。使用 .github/workflows/release.yml 对应平台的构建配置，禁止触发发布。每平台记录硬件、版本、基线、候选、P95、峰值内存、截图、失败和未测项。单个平台缺证据不宣称该端通过。
- [ ] 所有目标端通过后，清理 src/main.ts、src/styles.css、index.html、vite.config.ts 中已经无调用的旧渲染、重复监听、试验开关与样式。保留上一可用安装包作为回退点。检查 src/extensions/index.ts 依赖的宿主契约。
- [ ] 在干净依赖环境依次运行 npm ci、npm test、npm run build、cargo test --manifest-path src-tauri/Cargo.toml、npm run tauri -- build --no-bundle。若涉及同步协议再运行 cargo test --manifest-path sync-server/Cargo.toml。每条退出码为 0，检查测试数量与构建产物，生产包不含回放数据。
- [ ] 清理后重新跑 S0–S3 和账号隔离、审批、同步、重启回读。先用隔离数据验证旧构建可重新打开。记录未解决风险与独立评审结论。未建立项目档案时建议运行 /project-memory init。交付报告不代替发布授权。

**第一批交付范围**　P0 和 P1。产物是可复现的基线、性能开销排序、群聊重发契约测试及去重结果。未形成可用基线前不切换框架、不替换工作台，也不改 Rust 业务协议。
