# P0 / P1 验证手册

对应[分期计划](2026-12-17-diehao-performance.md)。本页给出 Windows PowerShell 命令。只测量浏览器前端时无需登录、Rust 或启动服务。使用 Node 24，或支持 --experimental-strip-types 与 node:sqlite 的 Node 22.13+。安装本机 Chrome 或设置 $env:PERF_BROWSER = 'msedge'。Playwright Core 不自动下载浏览器。

## 2026-12-17 执行记录

前端 13 项、Cloudflare 同步服务 3 项、Rust 启用 perf-marks 的 162 项测试通过。普通前端包未发现回放与计时标识。中断后复用缓存，npm run tauri -- build --no-bundle 成功生成 Windows 0.9.0 发布版 EXE，56,093,696 字节，SHA-256 为 800EA605B271C1970D7226C63E039BB7DF426754452D07DB029810C1BBED821D。未生成安装器，未执行原生冷启动和 S3 实机验收。

Windows、Chrome 158.0.8127.108 无头模式、Node 24.24.0。使用原版 d3a228e 保留的前端构建和 P1 工作区前端产物。[原版数据](2026-12-17-s1-baseline.json)与[候选数据](2026-12-17-s1-candidate.json)均为 1 轮预热后 5 轮各 60 秒。设备、分辨率和时序一致。两批顺序运行，部分轮次与依赖获取、构建或其他测试重叠，未锁定电源和显示参数，不能把差异归因为 P1 提速。

| S1 每轮 P95 的中位数 | 原版 | P1 | 预算 |
| --- | ---: | ---: | ---: |
| 点击切换到目标群 | 286.5 ms | 230.8 ms | 100 ms |
| 连续滚动帧间隔 | 38.7 ms | 22.4 ms | 20 ms |
| 输入反馈 | 29.4 ms | 24.3 ms | 50 ms |
| 正文反馈 | 53.1 ms | 43.0 ms | 80 ms |

两项超预算，报告预期退出 2。两批每轮都记录了 50 次根部变更、100 次输入、50 次切换，未观察到前台丢样或输入丢失。切离会话时未完成的绘制单列 interrupted，不进入正文时延。两批使用相同的初版正文和同节点连续滚动判据。随后复查增强为分路唯一文本、终态检查及跨同会话重绘计帧。对增强版做新的正式对照时，需同时重采两份数据。

- 原版 S0 空库和 10 账号各 10 轮，页面就绪中位数分别为 243.05 ms 和 307.40 ms。
- 增强版 S1-search 短跑回放原版，20 批输入耗时 7175.9 ms，根部变更 32 次。搜索分支回退到整页渲染，值得在 P3 独立剖析。S2 原版短跑完成 20 次翻页、八路正文、停止、迟到数据、重试和模拟可见性恢复。均为短跑，未通过完整压力验收。
- 两个重发入口在原版和候选产物都通过拒绝后重试及双击验证。原有全部目标移除时传 null 的行为保留，存在按默认范围发送的业务风险，需另行决定是否改变。

## 操作

在原始版本留存 dist 副本，再在本分支对两份产物使用同一回放器。$original 为留存目录的绝对路径，内含 index.html。每次新建输出目录，工具拒绝覆盖已有 JSON。

~~~powershell
npm ci
npm test
npm --prefix sync-server-cf test
npm run build
$run = Join-Path $env:TEMP ([guid]::NewGuid().ToString())
New-Item -ItemType Directory $run
npm run perf -- --check-resend dist
npm run perf -- d3a228e "$run/base.json" "$original" S1 5 60
npm run perf -- candidate "$run/next.json" dist S1 5 60
node scripts/perf-report.mjs "$run/base.json" "$run/next.json"
~~~

最后两个数是统计轮数和每轮的名义输入持续秒数。额外预热一轮。设备、浏览器、负载、回放器、轮数和输入时长保持一致。固定 1440 × 900。浏览器使用独立临时上下文、拦截本地静态文件、禁用 Service Worker 并模拟 Tauri 事件。不会启动真实客户端或加载真实账号。重发验证模拟首次拒绝，确认局部刷新保留输入焦点并替换按钮，随后重试。两次都连续点击两下，检查收到恰好两个相同请求。

| 场景 | 模拟负载 | 解释边界 |
| --- | --- | --- |
| S0-empty、S0 | 空库或 10 个模拟账号，各 10 轮 | pageReady 是文档加载到根节点出现后两帧，浏览器进程复用。不能当作冷启动 |
| S1 | 50 账号、100 群、活跃群 1 万条逻辑历史，首屏 60 条历史和 4 条进行中消息 | 历史仅有偏移量。每 50 ms 发送四条完整正文，每 12 批模拟输入，每 24 批切换一次。在主群和短会话之间切换 |
| S1-search | S1 叠加 sample 搜索 | 先试 1 秒短跑。若连续替换滚动节点导致无有效帧，报告拒绝视为达标。检查 elapsed、lag 和 rootMutations |
| S2 | 500 账号、1000 群、8 路回复，独立内存 SQLite 存 10 万条样本，先加载 20 页 | 每页 50 条是合成压力负载，正式 Rust 群聊窗口 120 条、历史每页 40 条。模拟停止、迟到正文、单路重试和 visibilitychange，不能验证 Rust 数据库兼容性、真实取消和重试或锁屏恢复 |
| S3 | 仅真实客户端 | 隔离系统测试用户下选两个测试网页账号、一原生单聊和四成员群。固定预热池、缩放、窗口，记录预热后与切换 20 轮再静置 60 秒后的应用和 WebView 子进程私有工作集，另测拖动、详情、锁屏恢复。无隔离账号时标记未测 |

## 读数与失败判定

每轮使用最近秩 P95，跨轮用中位数，保留最差轮和原始轮次。报告退出码 1 表示数据缺失、设备不匹配或格式错误，2 表示预算超限、丢样或相对退化超过 5%，0 表示所测项通过。SMOKE ONLY 不用于发布。与自身比较差异应为零，已有超限仍返回 2。S1 的 60 秒指 1200 批输入的计划时长，主线程积压会延长整轮。短跑的 P95 对单次尖峰敏感。

- input 为脚本写入文本并触发 input 到双帧后核对可见值。switch 为点击列表到双帧后核对目标容器。两者不含真实设备输入法与网络。
- streamBatch 为单批同步处理耗时。streamPaint 核对每条前台流的已显示前缀，包含同批其他流的工作。切换离开时单列 interrupted，仍在原群但正文未命中计 missing，输入丢失计 inputLost。最终先比对全部流正文，再注入终态复核。
- frame 仅计算同一会话连续移动的帧间隔，同会话重建滚动节点也计入。rootMutations 是根的直接子节点变更记录数，包含正常切换。lag 为计划触发与实际触发的时间差。
- 浏览器、其他构建和后台进程的资源竞争会影响读数。正式比较应在空闲机交替采样，相同条件复测，不据本机短跑判断重构加速。

## 仅用于定位的埋点构建

~~~powershell
node scripts/perf-build.mjs "$run/profile"
npm run perf -- profile "$run/profile.json" "$run/profile" S1 1 5
cargo test --manifest-path src-tauri/Cargo.toml --locked --features perf-marks
npm run tauri -- build --no-bundle --features perf-marks
~~~

专用 Vite 变换仅在上述脚本运行时给 bootstrap、render、callCommand、chatPage 和两个 manager 事件添加计时，普通构建不载入回放器。profile 与普通构建指标集合不同，应仅对共同项单独核对，不把两者混入同一报告。Rust 的 perf-marks 默认关闭，启用后标准错误输出快照构造和发送耗时。仅在另一次采样时设置 DIEHAO_PERF_BYTES=1，额外序列化测耗时和字节数。Windows 无控制台发布程序需重定向标准错误到文件。禁止将带埋点产物用于分发。

## Windows 进程树

仅在独立测试用户和数据目录下运行 S3。将 $appProcessId 设为被测应用主进程的实际 ID，预热结束开始采样，记录完成 20 轮切换的时刻，留足至少 60 秒静置时间。

~~~powershell
./scripts/perf-memory.ps1 -RootProcessId $appProcessId -OutputPath "$run/memory.json" -Samples 120 -IntervalSeconds 2
~~~

该文件为独立时间序列。以 elapsedMs 对齐操作记录，排除 measured 与 processes 不一致的样本，比较预热后和静置后的 privateBytesResident，另报有效样本最大值。采样本身耗时计入 elapsedMs。没有父子关系的共享进程不计入。不要把进程树之外的系统 WebView 全部归入叠号。脚本已通过临时 PowerShell 和 Node 子进程冒烟验证，未采集真实账号。
