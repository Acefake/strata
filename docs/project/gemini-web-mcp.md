# Gemini 网页账号与协议模式

在叠境点击「＋ → 新增 Gemini 账号」，分别登录需要参与的账号。内置 Gemini 账号默认打开 [Agent](https://gemini.google.com/agent)。普通对话与 Agent 共用账号登录检测。桌面端登录后可在账号顶部切换「协议 / 网页」。协议单聊使用本地对话上下文，Agent 和需要用户授权的服务仍在网页处理。服务也兼容旧版入口为 https://gemini.google.com 的自定义站点账号。每个叠境账号使用自己的网页配置，建议每个配置只登录一个 Google 账号。

图片和视频 MCP 独立于单聊开关。它在账号隔离环境中加载 /app，通过同源协议提交和查询，不点击网页工具按钮，也不会操作当前 Agent 对话。账号限额、地区和服务端协议变化都会影响生成。

在状态栏 MCP 设置中开启 Gemini MCP，复制 Gemini 连接配置到可信客户端。默认关闭。Windows 和 macOS 桌面端复用本机 POST `http://127.0.0.1:19732/mcp`，端口随桌面设置变化。独立 Bearer 密钥和开关保存在应用数据目录的 `gemini-mcp.json`。不要分享含密钥的配置。无需开启电脑控制。

1. 调用 `gemini_list_accounts`，参数为 `{}`。核对账号、忙闲、冷却、输入及输出目录。authState 来自叠境账号记录，实际发送前再检查网页。image 和 video 是最近一次协议返回媒体的情况，null 表示未知，quota 暂无可靠数值。
2. 确认额度消耗后，调用一次 `gemini_generate`，例如 `{"kind":"image","prompt":"画一片湖","referenceImages":["~/Movies/视频工坊/参考图/lake.png"]}`。视频用 `"kind":"video"`。可省略参考图，最多 8 张 PNG、JPEG、WebP 或 GIF，合计不超过 32 MiB，网页可能另有限制。
3. 使用 `gemini_get_result` 查询，例如 `{"jobId":"上一步返回的编号","outputDir":"episode1","waitSeconds":15}`。queued、running 时用原编号继续查。单次最多等 30 秒。completed 返回 files，默认在 `~/Movies/视频工坊/输出` 下。导出路径错误时可更换子目录再查询。已导出的任务返回原路径。结果保留一小时，关闭服务或退出应用会失去访问。

服务最多同时处理四个生成任务，每个账号同时只执行一个。优先选择最久未用的空闲账号。收到限额响应后默认冷却 60 秒。网页要求登录或验证时在原账号手动处理。session_not_ready 表示网页会话未就绪，upload_failed 表示附件未就绪，protocol_changed 表示未识别到预期响应，no_generated_media 表示本轮没有取得所需媒体。

协议提交后不跨账号重试。timeout_uncertain、session_changed 或 download_failed 时先在 Gemini 历史中检查原任务，避免再次消耗额度。服务读取本轮响应提供的图片或视频资源，无法保证原始分辨率。关闭服务会关闭任务页，网页已接受的任务仍可能继续。

下载时，客户端会检查每次重定向的 HTTPS 目标，并向隔离浏览器查询该地址适用的会话信息。不会把上一跳的 Cookie 直接转给下一跳。图片可能是预览分辨率。

## Gemini 与 Muse 的生成请求去重

`gemini_generate` 和 `muse_generate` 默认各自去重，同平台所有账号共用记录。任务排队、执行期间及结束后 1 小时内，重试会返回相同的 `jobId`、当前状态和 `deduplicated: true`。使用该编号调用对应的 `get_result` 工具导出。重复命中不会延长保护期。

- 没有传键时，提示词原文、生成类型和按顺序读取的参考图内容决定同一请求。改动空格、替换文件内容或调整参考图顺序都可能创建新任务。重试时需要保证文件仍可读取。
- 需要主动生成另一个版本时，传入新的 `idempotencyKey`，例如 `{"kind":"image","prompt":"画一片湖","idempotencyKey":"lake-v2"}`。Muse 省略 `kind`。键为非空字符串，最多 128 个字符。一个逻辑任务固定用同一个键，重试时更换、增加或移除键都会进入不同的去重范围。同键修改参数返回 `idempotency_conflict`。
- 确认未提交的失败可重试。提交后超时、取消或下载失败先核查原平台历史。防重记录保存在应用数据目录中的 `gemini-mcp-jobs.sqlite3` 和 `muse-mcp-jobs.sqlite3`，只含摘要、任务号和过期时间。无法登记时返回 `idempotency_storage_failed`，不会提交生成。
- 重启或服务重载后，内存结果可能已丢失。命中保护记录时会返回原编号和 `previous_result_unavailable`，请先查看已导出的文件或平台历史。异常中断未记录结束时间的任务从受理起保护 90 分钟。到期记录在下次登记时清理。保护范围限同一应用数据目录，清除本地记录或超过保护期后无法防重。

## 开发验证

`node --test scripts/gemini-protocol.test.mjs` 检查脱敏协议帧、错轮拒绝、限流和视频轮询，设置 GEMINI_TEST_CHANNEL 可更换 Playwright 浏览器通道。Rust 侧在 src-tauri 运行 `cargo test`。真实生成须分别验证账号权限、模式、上传、下载的媒体和重复查询。
