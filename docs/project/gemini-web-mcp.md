# Gemini 网页账号与协议模式

在叠境点击「＋ → 新增 Gemini 账号」，分别登录需要参与的账号。内置 Gemini 账号默认打开[普通对话](https://gemini.google.com/app)。协议单聊默认使用「对话」，有权限的账号还可以切换到「任务」。叠境按账号保存协议选择，发送任务前再次检查权限。任务通过 StreamGenerate 的功能模式字段提交，和普通对话共用本地话题上下文。两者都按服务端返回的文本帧更新同一条回复；服务端只返回一帧时将一次显示全文。网页保留 Gemini 原生控件，独立 Agent 仍在网页中使用。协议选择不影响 MCP 图片和视频生成。

`gemini_list_accounts` 的 `modes` 返回 `chat`、`task`、`agent` 和 `checkedAtMs`，空值表示未知。检测使用已登录账号的 GetUserStatus 与网页功能开关，不发送消息、不创建任务。独立 Agent 可能还需 Google 的首次设置或授权。Google 调整协议后需重新核对字段。

桌面端登录后可在账号顶部切换「协议 / 网页」。协议单聊使用本地对话上下文，Agent 和需要用户授权的服务仍在网页处理。服务也兼容旧版入口为 https://gemini.google.com 的自定义站点账号。每个叠境账号使用自己的网页配置，建议每个配置只登录一个 Google 账号。

图片和视频 MCP 独立于单聊开关。它在账号隔离环境中加载 /app，通过同源协议提交和查询，不点击网页工具按钮，也不会操作当前 Agent 对话。账号限额、地区和服务端协议变化都会影响生成。

在状态栏 MCP 设置中开启 Gemini MCP，复制 Gemini 连接配置到可信客户端。默认关闭。Windows 和 macOS 桌面端复用本机 POST `http://127.0.0.1:19732/mcp`，端口随桌面设置变化。独立 Bearer 密钥和开关保存在应用数据目录的 `gemini-mcp.json`。不要分享含密钥的配置。无需开启电脑控制。

1. 调用 `gemini_list_accounts`，参数为 `{}`。核对账号、忙闲、冷却、输入及输出目录。authState 来自叠境账号记录，实际发送前再检查网页。image 和 video 是最近一次协议返回媒体的情况，null 表示未知，quota 返回账号级剩余算力，无法确认时为 null。
2. 确认额度消耗后，调用一次 `gemini_generate`，例如 `{"kind":"image","prompt":"画一片湖","referenceImages":["~/Movies/视频工坊/参考图/lake.png"]}`。视频用 `"kind":"video"`。可省略参考图，最多 8 张 PNG、JPEG、WebP 或 GIF，合计不超过 32 MiB，网页可能另有限制。
3. 使用 `gemini_get_result` 查询，例如 `{"jobId":"上一步返回的编号","outputDir":"episode1","waitSeconds":15}`。queued、running 时用原编号继续查。单次最多等 30 秒。completed 返回 files，默认在 `~/Movies/视频工坊/输出` 下。导出路径错误时可更换子目录再查询。已导出的任务返回原路径。结果保留一小时，关闭服务或退出应用会失去访问。

服务最多同时处理四个生成任务，每个账号同时只执行一个。优先选择 Gemini 剩余算力较多的空闲账号。收到限额响应后默认冷却 60 秒。网页要求登录或验证时在原账号手动处理。session_not_ready 表示网页会话未就绪，upload_failed 表示附件未就绪，protocol_changed 表示未识别到预期响应，no_generated_media 表示本轮没有取得所需媒体。

协议提交后不跨账号重试。timeout_uncertain、session_changed 或 download_failed 时先在 Gemini 历史中检查原任务，避免再次消耗额度。服务读取本轮响应提供的图片或视频资源，无法保证原始分辨率。关闭服务会关闭任务页，网页已接受的任务仍可能继续。

下载时，客户端会检查每次重定向的 HTTPS 目标，并向隔离浏览器查询该地址适用的会话信息。不会把上一跳的 Cookie 直接转给下一跳。图片可能是预览分辨率。

## 动态分配与统一知识库

Gemini MCP 启用后，查询账号、打开设置和生成前通过账号隔离会话调用 Gemini 用量协议。quota.fiveHour 与 quota.weekly 分别包含 remainingPercent 和 resetAtMs，时间采用 Unix 毫秒。quota.remainingPercent 取可用周期的较低值，用于调度。该值表示共享算力，不能换算成可生成多少张图或多少段视频。

优先选择剩余比例高的账号，任一已知周期耗尽时跳过。有效结果最多缓存两分钟，重置或提交生成时失效。协议不可用时，quota 为 null，按本地预算和用量回退，查询失败后等待 30 秒再试。仅自动查询已登录账号，忙碌时不会打断会话。

在桌面状态栏点击「MCP → 设置 → Gemini MCP → 动态额度与统一知识库」。默认自动获取算力余量，无需填写次数。可选填本机图片和视频每日上限，编辑共享资料或选择群聊，再点右下角「保存额度与知识库」。重新加载会放弃未保存的编辑并刷新用量。

也可在应用数据目录（与 `gemini-mcp.json` 同目录）的 `gemini-policy.json` 中配置。每次列出账号和新建任务时读取，已排队任务沿用受理时的配置。下列数字仅为示例，账号键需换为 `gemini_list_accounts` 返回的完整 accountId。

```json
{
  "sharedContext": "品牌插画使用深蓝与琥珀色，构图留出标题区。",
  "groupId": null,
  "dailyLimits": {
    "账号 A 的 accountId": { "image": 20, "video": 2 },
    "账号 B 的 accountId": { "image": 10, "video": 0 }
  }
}
```

- `sharedContext` 适用于所有候选 Gemini 账号。若指定 `groupId`，仅该群 Gemini 成员可以接单，自动加入群聊知识库的共享上下文和已启用技能。群聊消息、个人角色、工作备注和其他群资料不会加入。指定群不存在时停止处理。实际生成会将这些资料发给 Gemini，请仅配置允许共享的内容。参考图继续用 `referenceImages` 传入。
- 合并后的提示词上限 32000 字符，参与去重。知识内容变化后复用原显式键将返回 `idempotency_conflict`。账号查询只显示配置状态与 `knowledgeEligible`，不会返回资料正文。
- `localBudget.image` 和 `localBudget.video` 的 used、limit、remaining 是本机 MCP 提交记账。0 禁用对应类型，省略上限时 limit 和 remaining 为 null。算力余量相同或均未知时，明确设置预算且有余量的账号优先，按剩余次数降序排列，再按已用次数升序和最久未使用排序。都未设置时自动均衡使用。忙碌、退出登录、预算耗尽或对应类型冷却中的账号会被跳过。全部忙碌时等待。
- `gemini-usage.sqlite3` 按 UTC 自然日保存用量，`budgetResetAtMs` 是下一次本地重置时间。提交前预占，明确未发送或生成被限流时退回，回调丢失、结果查询限流和下载失败保留计数。手动网页操作、其他客户端、升级前用量都不计入。
- 页面回调超时后只读确认原任务是否启动，轮询及媒体地址读取最多追加三次尝试，不重放生成请求。无法确认时先检查 Gemini 历史。

## Gemini 与 Muse 的生成请求去重

`gemini_generate` 和 `muse_generate` 默认各自去重，同平台所有账号共用记录。任务排队、执行期间及结束后 1 小时内，重试会返回相同的 `jobId`、当前状态和 `deduplicated: true`。使用该编号调用对应的 `get_result` 工具导出。重复命中不会延长保护期。

- 没有传键时，提示词原文、生成类型和按顺序读取的参考图内容决定同一请求。改动空格、替换文件内容或调整参考图顺序都可能创建新任务。重试时需要保证文件仍可读取。
- 需要主动生成另一个版本时，传入新的 `idempotencyKey`，例如 `{"kind":"image","prompt":"画一片湖","idempotencyKey":"lake-v2"}`。Muse 省略 `kind`。键为非空字符串，最多 128 个字符。一个逻辑任务固定用同一个键，重试时更换、增加或移除键都会进入不同的去重范围。同键修改参数返回 `idempotency_conflict`。
- 确认未提交的失败可重试。提交后超时、取消或下载失败先核查原平台历史。防重记录保存在应用数据目录中的 `gemini-mcp-jobs.sqlite3` 和 `muse-mcp-jobs.sqlite3`，只含摘要、任务号和过期时间。无法登记时返回 `idempotency_storage_failed`，不会提交生成。
- 重启或服务重载后，内存结果可能已丢失。命中保护记录时会返回原编号和 `previous_result_unavailable`，请先查看已导出的文件或平台历史。异常中断未记录结束时间的任务从受理起保护 90 分钟。到期记录在下次登记时清理。保护范围限同一应用数据目录，清除本地记录或超过保护期后无法防重。

## 开发验证

`node --test scripts/gemini-protocol.test.mjs` 检查脱敏协议帧、错轮拒绝、限流和视频轮询，设置 GEMINI_TEST_CHANNEL 可更换 Playwright 浏览器通道。Rust 侧在 src-tauri 运行 `cargo test`。真实生成须分别验证账号权限、模式、上传、下载的媒体和重复查询。
