# 叠境 Strata 使用指南

[项目主页](../README.md) · [English](guide.en.md)

## 在 Agent 工作台分析项目

选择「新建任务」，输入要求或点「生成报告」，再选择项目目录和执行账号。按 ⌘/Ctrl + Enter 开始。纯文字任务可以不选目录。完成后可在回复下方选择「导出 Markdown」，或点「存为产物」保存到当前分支。

本机模式支持列目录、搜索文本和读取 UTF-8 文件。每次操作前，确认路径、发送内容和接收账号。搜索会返回匹配行，跳过隐藏目录、部分生成目录、符号链接和超过 64 KiB 的文件，结果可能截断。

需要改文件时，勾选「本次允许提议修改」，或在后续输入框旁点击「只读」切换模式。检查每次请求中的路径和增删内容后再批准。工作台支持新建文件和替换已读文件中的唯一匹配文本，文件上限为 64 KiB。修改直接写入项目，停止任务或切换分支不会撤销已完成的写入。

### 为本次任务选择工具

新建任务时直接选择功能。追问时展开输入框上方的「本次工具与协作」。以下选项只对当前一次发送生效，基础模式重试不会重新开启它们。

- **先做计划**会让主账号额外生成一份步骤清单。执行记录保留计划和实际操作。计划中的步骤并不代表操作已经完成。
- **网页搜索与读取**支持搜索和获取网页正文。需要点击、填写表单等交互时，可连接已配置的 Playwright MCP，并选择相应工具。
- **终端**需要项目目录。确认工作目录、程序和参数后，工作台才会启动进程。命令具有当前用户的系统权限，能修改项目外的文件。输出会发送给执行账号。单条命令最长 60 秒，输出超过 60,000 字节会停止。停止无法撤销已经产生的修改。
- **协作账号**按勾选顺序分配方案、风险和验收，最多三个。各账号并行处理本次任务文字，不附加旧消息或项目文件。主账号会参考其意见执行并汇总。请确认任务文字适合发给所有选中的账号。

### 使用 MCP 服务

新建任务时在「历史迁移与 MCP 设置」中选择一个已启用的 Stdio 或 HTTP 服务。展开下面的 MCP 栏，点击「连接并加载工具」，勾选需要的工具，最多 32 个。加载会启动程序或访问服务。勾选后，主账号会收到工具描述，调用前可检查服务、工具名和实际参数。外部服务使用自己的权限，操作范围可能超出项目目录。

服务绑定到会话。选择了服务但没有勾选工具时，若指定了项目目录，工作台沿用该服务的 read_text_file 读取项目文件。切换到其他服务请新建任务。

## Agent 工作台的执行账号

点击工作台左上角的齿轮，或打开「设置 → 模型与调度」，即可管理原「内置大脑」的账号、调度、电脑控制和 MCP 设置。已有账号和聊天记录沿用原配置。工作台的工具仍需按任务授权。

桌面单聊输入框旁的「Agent」会把文字草稿复制到新任务并预选当前账号。附件和聊天记录留在原会话，确认账号和工具后再启动任务。

新建会话时，在「执行账号」中直接选择已登录的 Muse、Hark、Cue、小豆、Dot 或 Gemini 账号，无需填写 API Key。指定账号的会话和子任务都使用该账号，登录过期后请重新登录并刷新工作台。已有 API 会话继续沿用原来的绑定。

选「自动调度」时，工作台按本机的优先级或轮询设置分配任务。首轮失败时，备用账号可能收到会话上下文。进入工具调用后，本轮结果只返回发起请求的账号。也可选择本地 CLI，命令行程序使用自身的系统权限，请仅使用可信配置。

## 运营中心与音视频分析

### 从内置大脑分析素材

- 转写本地录音或视频时，点聊天框旁的「转写」并选择文件。要解析抖音或微信视频号，在输入框粘贴完整分享链接，再点「转写」。语音会以带时间码的字幕放入草稿，视频还会附带最多 6 张抽样图片。可修改字幕、补充问题或删除图片，确认后点发送。较长的字幕请分段发送。
- 只需画面时，点摄像机图标，也可将视频拖到聊天输入框。图片和原有附件共用 6 个位置。请选择支持多图的模型。画面为均匀抽样，可能遗漏短镜头。
- 也可从左侧「运营中心」选择音视频或输入分享文案，预览字幕、画面及问题，再放入大脑草稿。处理时请留在当前页面。此处使用临时目录，处理完成即清理。如需保留下载记录、导出字幕或分离音轨，进入「视频分析 → 视频解析」查看历史记录。
- 链接解析会连接对应平台。转写由本机 AudioSmith 执行。点击发送后，草稿中保留的图片、字幕、问题和附件信息会交给大脑配置的模型。没有音轨或转写失败时，仍可使用提取成功的画面。

### 在叠境中管理运营工作区

点击左侧「运营中心」，在叠境主窗口内切换页面。

- 「大脑分析」支持音视频转写和作品对比。下方只读报表按来源和口径展示最近 30 条记录，可把排序后的前 20 条作品放入大脑草稿。打开不超过 32 MB 的 workspace.json 副本只影响这块预览。
- 「工作台」「账号管理」「作品管理」用于查看数据、扫码授权、同步和管理作品。「视频分析」中可切换视频解析、作者分析、赛道对比。
- 「选题素材」「发布编辑」「发布日历」共用本地作品和账号。预演后仍需核实登录身份及发布目标，正式提交会操作真实平台。「服务设置」可检查本地服务。

### 账号、授权与同步

桌面安装包内置 social-auto-upload、视频解析器、Python、Node.js、FFmpeg 和 ffprobe。Windows x64、macOS Apple 芯片及 Linux x64/arm64 还内置 Biliup。授权和公开主页分析使用本机 Chrome 或 Edge。个人浏览器资料、登录态、模型和密钥不会随安装包分发。

- Windows 工作区为 `%APPDATA%\yybox`，macOS 为 `~/Library/Application Support/yybox`，Linux 为 `$XDG_DATA_HOME/yybox`，默认 `~/.local/share/yybox`。
- 新安装把账号数据写入工作区的 `social-auto-upload` 子目录。首次启动时，若检测到配置匹配的旧版 `~/tools/social-auto-upload`，将原地沿用账号数据，由内置服务读取。请保留原目录，避免同时用旧客户端写入。
- 在「账号管理」扫码授权或关联已有账号。发布前在系统确认框核对账号、文件和排期。若平台返回结果不明，请先在创作者后台核验，避免重复发布。
- 打开一次运营中心后，已绑定并开启每日同步的视频号会在本地时间 23:50 采集，未完成时于 23:55、23:59 重试。请保持应用运行并让电脑保持唤醒。已安装 `local.yybox.daily` 的 Mac 沿用原任务。
- 在「服务设置」检查服务、查看实际连接配置或打开本机管理页。管理页仅供当前浏览器窗口使用，支持批量解析、历史和账号查询，关闭窗口即停止监听。账号授权、发布和作品操作请在桌面端执行。
- 需要兼容外部安装时，可将 `YYBOX_ROOT` 指向包含 `video-parser` 或 `social-auto-upload` 的目录并重启。仅覆盖实际存在的服务目录。移除变量可恢复内置版本。`YYBOX_PYTHON` 会覆盖内置解释器，请确保指定环境已安装对应依赖。

### 内置视频解析

桌面版的运营中心与大脑分析共用抖音和视频号解析脚本。历史保存在 `~/Downloads/video-parser`。进入「运营中心 → 视频分析 → 视频解析」后可执行以下操作。

- 抖音解析使用本机浏览器。下载视频号视频前，点击「登录元宝」，在官网窗口手动完成验证。登录成功后替换本机 sph 会话。关闭窗口可取消，已配置外部登录态时不覆盖。
- 「服务状态」会检查解析工具、FFmpeg、AudioSmith 和本地模型。未连接 AudioSmith 时，点击「本地音频模型」可分别下载 SenseVoice（约 163 MB）和 Spleeter（约 35 MB）。下载需要 curl 和 GitHub 连接，文件经 SHA-256 校验后保存到 `~/.config/video-parser/models`。
- SenseVoice 在本机分段生成带时间码的字幕，时间段最长 12 秒。Spleeter 分离人声与背景音。若要额外生成降噪人声，可启用已安装的 AudioSmith 服务（127.0.0.1:3901）及相应模型。仅解析视频或提取完整音轨无需模型。

<details>
<summary>开发验证</summary>

在项目根目录执行以下命令。回放使用模拟通信与隔离账号，不触发平台发布。

```sh
npm run build
npm test
sample_dir=$(mktemp -d)
ffmpeg -f lavfi -i testsrc2=size=360x640:rate=15 -t 6 -c:v libx264 "$sample_dir/video.mp4"
node --experimental-strip-types scripts/check-operations.mjs "$sample_dir/video.mp4"
node scripts/prepare-studio.mjs
node scripts/check-studio-platform.cjs
node scripts/check-bundled-sau.mjs
node scripts/check-bundled-parser.mjs
node scripts/check-studio-manager.cjs
python3 scripts/check-studio-qr.py
node scripts/check-studio.cjs
python3 scripts/check-media.py
```

可在最后一条命令后追加一段本地语音文件的路径，实测 AudioSmith 转写。

桌面打包需要 Node.js 22+、uv、curl 和 tar。Windows 请使用包含 LICENSE 的官方 Node.js 发行版。构建脚本准备运行环境、安装锁定依赖并在隔离目录验证解析、音轨、保活、发布预检、同步和历史。可给两项 check-bundled 脚本传入应用包内 operations 目录，复测打包后的资源。使用内置 Python 运行 `scripts/check-local-audio.py` 并依次传入 SenseVoice、Spleeter 压缩包路径，可离线验证字幕和分轨时长。

</details>

## 支持服务与核心特性

| 服务 | 状态 | 说明 |
| --- | --- | --- |
| **Muse · Meta** | 已启用 | 独立会话隔离、原生 Noise/Protobuf 协议通道（含富媒体回传）、邮箱识别、额度明细与额外额度同步、Space 预览 |
| **Hark** | 已启用 | 独立会话隔离、原生协议收发与系统浏览器 PKCE 免粘贴登录、邮箱识别、每日/每月双上限额度同步 |
| **Cue · Manus（`cue.im`）** | 已启用 | 原生 RPC + Socket.IO 流式协议、Google OAuth 免粘贴登录、多角色（官方 Agent 同步 + 自定义角色独立会话与群聊绑定）、每日/额外积分同步 |
| **小豆 · 豆包（原生通道）** | 已启用 | 纯原生协议流式单聊与群聊协作，支持手机号验证码、手机扫码、Cookie 三种方式免网页接入 |
| **ChatGPT · Dot** | 已启用 | OpenAI 官方 OAuth PKCE（`localhost:1455` 自动回调）、原生 `aeon` 协议直连单聊/群聊、5 小时/周限额与 Credits 额度实时同步 |
| **Instinct / Grok Bot** | 网页隔离 | 内置独立容器隔离与独立代理路由（支持 `app.instinct.com`、`x.com/i/chat` 及 Cookie 导入登录） |
| **内置大脑 / 外部 API / CLI / 自定义站点** | 单聊/群聊可用 | 内置大脑支持视觉识图、电脑操控与 MCP 工具调用；支持 OpenAI 兼容 API（自动拉取模型列表）、本地 CLI 协同及添加 ChatGPT / Claude / Gemini 等自定义隔离站点 |

- **桌面端微信风格三栏布局、自定义排序与紧凑额度展示**：
  - 顶部支持 **「导航」「列表」** 独立折叠切换，配合左侧栏可拖拽窄栏自动折叠；支持自定义拖拽/调整 **服务平台列表排序** 与 **群聊列表排序**。
  - 账号列表提供左侧 **紧凑额度进度条与简短重置倒计时**，鼠标悬浮自动弹出非遮挡 **完整额度 / 额外额度 / Credits 悬浮明细卡**。
  - 顶部工具栏内置 **「智能切号」**（一键切至同平台剩余额度最高账号）、**「额度排序」**、**「刷额度」**、**「总览」** 与 **「+ 自定义站点」**；支持自定义文件 **下载目录**。
- **内置大脑 & 本地 / 远程电脑操控（Computer Use）**：
  - 支持配置主大模型作为 **内置大脑**（内置 Magpie 本地、OpenAI、OpenRouter、Gemini 兼容、DeepSeek、Ollama 本地预设，支持 Vision 视觉识图与自动拉取模型列表），移动端可独立配置「本机内置大脑」不覆盖桌面端配置。
  - 桌面端提供 **10 项原生电脑操控工具**（UI 树识别、截屏识图、键鼠操控、剪贴板、应用启动、文件读写、Shell 命令、浏览器控制与本机文件回传），**Muse / Hark / Cue / 内置大脑均可直接调用**（无需强制配置大脑）。
  - 内置 **三级安全审批策略**（键鼠自动+高危审批 / 每步确认 / 仅黑名单拦截）、前台应用黑名单、单次最大轮次上限与急停快捷键 **`Cmd/Ctrl+Shift+Esc`**；配合自建实时同步可开启 **端到端加密跨设备远程控电脑**（手机远程指挥电脑执行任务并回传文件）。
- **双向 MCP 桥接（Local MCP Server + 外部 MCP 工具）**：
  - **本地 MCP Server（对外开放）**：桌面端可在 `127.0.0.1` 启动带 Bearer Token 鉴权的 HTTP JSON-RPC 2.0 MCP 服务（`/mcp`），一键复制配置供 **Claude Code / Codex** 等外部工具调用叠境桌面能力（遵循安全审批策略）。
  - **外部 MCP Client（对内接入）**：支持 **Stdio** 与 **HTTP（含 SSE / Bearer Token）** 两种传输协议接入外部 MCP Server（内置 Playwright 浏览器、桌面文件系统、HTTP MCP 预设），支持一键测试连接与工具发现，供内置大脑自动调用。
- **原生级多账号隔离**：macOS 与 iOS（iOS 17+）使用独立 UUID `WKWebsiteDataStore`，Windows 使用独立 WebView2 `UserDataFolder`，Android 使用独立 WebView `MULTI_PROFILE`。
- **原生轻量单聊 & 协议直连通道（全端）**：
  - **Muse**：基于 GraphQL 网关与 `Noise_XX_25519_AESGCM_SHA256` 加密 WebSocket + Protobuf 协议直连对话与多媒体回传，受限或异常时自动回退 WebView。
  - **Hark**：基于 `/api/conversations/main`、`/api/sync/poll`、`/api/messages/send` 实现原生收发与附件抓取；支持拉起系统默认浏览器完成 PKCE + Loopback OAuth 自动授权并写入 `.hark.com` Cookie。
  - **Cue（`cue.im`）**：基于 `UserService` / `SessionService` RPC 与 Socket.IO 流式通道实现原生单聊、群聊与积分同步，支持顶部 **角色栏**（一键 **「同步 Agent」** 拉取官方云端 Agent，或点击 **「+ 角色」** 创建独立历史的本地自定义角色，避免串聊）。
  - **小豆 / ChatGPT Dot**：全协议原生直连通道（Dot 支持 `localhost:1455` 官方 OAuth 回调与 `/backend-api/wham/usage` 实时限额同步），无需驻留对应网页即可收发与参与群聊。
  - **轻量单聊卡片（Hark / Muse 一键切换）**：支持在账号行 ⚡ 图标或「账号设置」中开启原生轻量单聊（直接对话、自动审批与交互授权卡片、Markdown 链接外链跳转、导出对话与全文搜索），也支持在设置中一键将 Muse / Hark 全部切至轻量模式，释放右侧/后台 WebView 内存；遇到复杂网页操作可一键切回网页端。
- **Chrome / Edge 浏览器伴侣扩展（桌面端）**：
  - 内置 Chromium 浏览器扩展（`v0.2.7`），在浏览器侧边栏直接调用叠境多账号问答与读取当前网页内容，也可下达自动化任务自动点击/输入/翻页/保存笔记（密码框、付款、删除等高危操作前强制人工确认，并支持网页人工接管浮层）。
  - 桌面端 **设置 → 扩展与通道** 提供 **「一键准备扩展目录」** 引导拖拽安装，且扩展版本随叠境客户端在空闲时自动热更新重载，支持中英文随侧栏/浏览器切换。
- **外部消息通道（微信 iLink / QQ 机器人，桌面端）**：
  - 支持通过 **微信扫码绑定（iLink）** 或 **QQ 机器人（AppID / AppSecret）** 接入外部聊天软件，直接在微信/QQ 中向叠境指定单聊账号或群聊发消息并接收回复。
  - 支持发送者白名单防误触、一键加入白名单，以及 **智能汇总 / 全部成员回复** 两种回推模式。
- **全局笔记本与 AI 读写（全端）**：
  - 内置跨端同步的 **Markdown 全局笔记本**，支持新建、置顶、标签分类、Markdown 预览、导出 `.md`、引用插入单聊/群聊上下文，以及一键收藏 AI 回复。
  - 可在设置中开启 **「允许 AI 读写全局笔记本」**，让单聊、群聊与浏览器伴侣自动读取目录、检索或追加笔记；改写或删除整篇笔记前强制弹窗确认并支持一键 **撤销**。
- **字体与界面缩放 & 中英文切换**：
  - 支持在设置中选择 **「界面语言」**（简体中文 / English 实时生效）。
  - 支持 **「字体与界面缩放」**（`70%–150%`，常用档位 `80% / 90% / 100% / 110% / 125%`），实时预览且取消自动回滚，主界面与右侧内置网页零空隙同步缩放；桌面端同时支持 `Cmd/Ctrl + +/-/0` 快捷缩放与右侧网页 `Ctrl + 滚轮` 微调。
- **消息提醒与通知音效**：
  - 支持协议直聊与群聊 AI 回复 **弹出系统通知**、**播放提示音**、**提示音音量（10%–100%）** 与 **仅窗口后台或非当前会话时提醒**。
  - 内置 **4 套无版权原创提示音**（**清脆琉璃 / 轻快气泡 / 温暖木琴 / 柔和钢琴**），并支持上传 `MP3 / WAV / M4A / OGG`（`2MB` 以内）自定义音频与一键试听。
- **移动端微信 / QQ 风格布局（iOS / Android）**：
  - 底部提供 **「消息」「联系人」「我的」** 三栏导航，支持右上角 `+` 快捷菜单；「联系人」采用 QQ 风格可折叠分组（我的群聊 / Muse / Hark / Cue / 小豆 / Dot / API·CLI 成员 / 自定义站点）与即时搜索；单聊与群聊采用全屏沉浸布局、左右对称头像与居中 5 分钟/跨日时间分段；全局同步、设置、主题、代理池管理与检查更新统一收拢于 **「我的」** 页面。
- **多账号群聊协作 & 富媒体收发（全端）**：
  - 桌面端支持混编网页与协议成员，移动端（iOS / Android）通过原生协议直连与 OpenAI API 参与群聊；支持 **Cue 角色绑定** 及 `@成员(渠道)` 消除跨渠道同名账号歧义。
  - 支持 **并行讨论**、**评审流**、**A2A 接力** 与 **指挥官派活**（指定指挥官自动拆解任务、并行派发成员执行并汇总，支持 `1–3` 轮）四种协作模式，支持 `@成员`、`@渠道` 与 `@全体` 点名路由；按渠道自动选号时基于剩余额度智能选择并支持失败自动冷却切换。
  - **富媒体与附件体验升级**：单聊与群聊均支持拖拽/粘贴上传图片、视频与文件，协议渠道收到的图片、视频、音频、文档与代码支持直接在聊天气泡内预览（含内置 **PDF 多页在线预览**）、复制全文与一键保存到下载目录。
  - 支持 **共享上下文 & 技能（Skills）**、**成员角色设定**、**沉淀本轮结论**、**新建话题**、**站点选择器适配器自定义覆盖** 等进阶编排能力；Windows WebView2 支持文件拖拽与下载接管。
- **多端端到端加密同步（四端互通）**：
  - **支持按账号勾选同步/导出** 与独立 **「包含账号代理与代理池配置」** 开关（默认关闭，跨设备推荐关闭），可一并增量合并 **代理池与全局笔记本**。
  - **局域网直传扫码**：自动过滤代理 TUN / 虚拟网卡并识别真实物理局域网 IP，使用 `AES-256-GCM` 端到端加密，3 分钟或最多 3 次拉取后自动关闭；iOS / Android 支持原生相机扫码一键拉取合并。
  - **可选 Cloudflare 零知识加密中转通道（默认关闭）**：跨网或开启代理不便局域网直连时可手动开启（默认接入 `https://sync.ldjx7.qzz.io`，也可自建 [`relay-worker/`](../relay-worker)）；本地生成一次性 256-bit 密钥且仅含于二维码/同步串中，服务端仅暂存密文、3 分钟或拉取后立即销毁。
  - **自建实时同步服务 & WebDAV 无感同步**：支持部署自己的 **Docker 同步镜像**（`ghcr.io/ldjx7/diehao-sync-server:latest`，[`sync-server/`](../sync-server)）或 **Cloudflare Workers 一键部署**（[`sync-server-cf/`](../sync-server-cf)，[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Acefake/Strata/tree/main/sync-server-cf)），实现 WebSocket 毫秒级实时收发群聊/单聊/笔记与端到端加密媒体互通；也保留 **WebDAV**（坚果云/Nextcloud/AList/NAS）加密自动同步、3 秒变更自动推送、切回前台自动恢复及 `maam-cloud-cfg://` 配置二维码一键绑定。
  - **`.maam` 加密备份文件**：支持导出与导入账号配置、代理、时区、群聊及隔离容器 Cookie 登录态；落盘采用只增不删的增量合并，保留本地已有数据。
- **同代理防限流、保活上限与检测频控（桌面端）**：
  - 支持「同代理仅保活当前账号」、自定义 **「后台保活窗口上限」（`2–24`）**、**「后台空闲自动回收」（分钟）** 与「后台静默保活 / 额度检测间隔」（`0–120` 分钟，设为 `0` 仅手动刷新）。
- **工具权限自动审批 & 登录态校验恢复（全端）**：
  - 自动识别协议直连及保活网页中的安全读写授权请求并拦截删除/注销/退出/支付等高危操作；自动检测掉线/异常受限页并提供一键 **清理重登**。
- **四端代理池进阶（含移动端内置 sing-box）、IPv6、动态轮换 IP & 全局前置二级中转**：
  - 支持每个账号独立 `HTTP / HTTPS / SOCKS5` 代理，以及 **四端通用路由器代理池**（桌面端与 iOS / Android 均内置 sing-box 引擎，支持机场订阅 Clash/Base64 与 `vmess / vless / ss / trojan / hysteria2 / tuic / anytls` 节点解析、地区过滤、按目标平台入口真实测速、**IPv6 路由开关**、**绕过系统 TUN 直连节点**、单账号固定节点、**动态轮换模式**、Resin `{account}` / `{session}` 粘性会话与 `{rand}` 每次请求换 IP、账号行一键 **「换 IP」** 以及故障自动切换）。
  - 支持 **全局前置线路代理（二级中转）**：可在代理池或单账号开启 `前置线路 → 落地 IP` 双层链式代理，本机无需开启 Clash / 小火箭系统代理即可经前置节点访问落地代理。
- **快捷切号、托盘与更新**：
  - 支持 `⌘1~9` / `Ctrl+1~9` 及 `⌘↑`/`⌘↓`/`⌘[`/`⌘]` 快捷切号，全局呼出/隐藏快捷键，关闭最小化到系统托盘，Cookie 有效期展示与一键复制，以及应用内 GitHub Releases `SHA-256` 校验覆盖更新。

---

## 核心功能使用说明

### 1. 应用设置全览（桌面端 / 移动端）

桌面端点击左下角 **「设置」**（分 **常规 / 智能与保活 / 消息提醒 / 扩展与通道 / 网络与诊断** 五个标签页，移动端前往 **「我的 → 应用设置」**）即可统一配置界面、协议、通知与保活策略：

| 设置项 | 默认值 / 选项 | 说明 |
| --- | --- | --- |
| **界面语言** | `简体中文` / `English` | 切换后实时生效，支持中英文完整界面。 |
| **字体与界面缩放** | `70%–150%`（常用 `80/90/100/110/125%`） | 实时预览主界面与内置网页字号（零空隙联动）；桌面端支持 `Cmd/Ctrl + +/-/0`，右侧网页支持 `Ctrl + 滚轮` 微调，点「取消」自动回滚。 |
| **文件下载目录**（桌面） | 系统默认下载目录 | 自定义单聊/群聊附件与网页文件的本地保存路径，支持一键恢复默认。 |
| **内置大脑 / 电脑控制 / MCP** | 设置 → 模型与调度入口 | 统一配置主大模型（含视觉识图）、本地/远程电脑操控审批策略与黑名单、本地 MCP Server 及外部 MCP 扩展工具。 |
| **关闭主窗口时最小化到系统托盘**（桌面） | 开启 | 关闭主窗口时不退出进程，保留托盘图标与后台协议消息收发；可在托盘菜单彻底退出。 |
| **自动审批权限请求** | 开启 | 自动允许协议单聊/群聊及保活网页中的安全读写授权，拦截删除、注销、退出登录、支付、改密等高危操作。 |
| **启用协议直连加速** | 开启 | 覆盖 Hark / Muse / Cue / 小豆（Dot 固定原生协议），异常或受限时自动回退右侧 WebView。 |
| **允许 AI 读写全局笔记本** | 开启 | 允许单聊、群聊与浏览器伴侣读取、新建或追加笔记；改写或删除整篇前仍需人工确认且支持撤销。 |
| **同代理仅保活当前账号**（桌面） | 关闭 | 开启后未配独立代理或共用同一代理的同平台账号仅保持当前活跃窗口，切号自动释放旧窗口防 IP 限流；已配动态轮换代理的账号不受此限制。 |
| **后台保活窗口上限 / 空闲回收**（桌面） | `10` 个（`2–24`）/ `30 分钟` | 控制同时保留在后台的网页实例数及空闲超时自动释放（切入群聊不再清空，最低保留一半热槽位；设为 `0` 不自动回收）。 |
| **Muse / Hark 一键轻量切换**（桌面） | 快捷操作 | 一键将全部 Muse / Hark 账号切为轻量模式（不占网页内存）或切回网页端。 |
| **消息提醒与提示音** | 通知 + `清脆琉璃`（音量 `85%`） | 覆盖协议直聊与群聊 AI 回复，支持「仅窗口后台或非当前会话时提醒」、4 套内置音效（清脆琉璃 / 轻快气泡 / 温暖木琴 / 柔和钢琴）、音量调节、自定义上传音频（`2MB` 以内）与「测试通知 / 试听」。 |
| **后台静默保活 / 额度检测间隔**（桌面） | `15 分钟`（`0–120`） | 快捷档位 `5 分钟 / 15 分钟 / 30 分钟 / 仅手动 (0)`；约束切回窗口与定时轮询频率。 |
| **Chrome 浏览器伴侣 & 外部消息通道**（桌面） | 扩展与通道页 | 配置本地桥接端口/配对密钥/自动步数上限并一键定位扩展目录；配置微信 iLink 扫码与 QQ 机器人转发目标。 |
| **全局呼出 / 隐藏快捷键**（桌面） | `CommandOrControl+Shift+M` | 任意应用中快速呼出/隐藏主窗口，预设支持 `Alt+Space`、`Cmd/Ctrl+Alt+A` 或禁用。 |
| **多账号独立代理池** | 快捷入口 | 直接跳转管理路由器代理池与全局前置中转线路。 |
| **协议接口抓包诊断**（桌面） | 关闭 | 调试权限弹窗与文件上传接口用，点击「导出抓包」会自动脱敏 Cookie 与密钥。 |

<p align="center">
  <img src="screenshots/desktop-v05-settings-general.png" alt="桌面端设置：语言、字体与界面缩放、保活与协议直连" width="49%" />
  <img src="screenshots/desktop-v05-settings-notify.png" alt="桌面端设置：消息提醒与内置/自定义提示音、保活间隔与快捷键" width="49%" />
</p>

### 2. ChatGPT Dot 与小豆原生协议接入

1. **ChatGPT · Dot**：点击 `ChatGPT · Dot` 右侧 `+ 新增`，选择 **官方 OAuth 登录** 拉起系统浏览器完成 OpenAI 授权后自动回调 `localhost:1455` 接入 `aeon` 原生通道；账号栏自动同步 **5 小时限额、周限额与 Credits 余额**（鼠标悬浮账号行展示完整明细），支持直接单聊或加入多 AI 群聊。
2. **小豆（豆包原生通道）**：点击 `+ 新增` 可通过 **手机号验证码（打开官方安全认证窗口）**、**抖音 / 豆包 / 小豆 App 扫码** 或 **粘贴 Cookie** 接入，纯协议直连无需加载豆包网页端。

### 3. Cue 多角色（Agent 同步 + 自定义角色）与群聊绑定

1. **官方 Agent vs 自定义角色**：进入任意 Cue 会话顶部可见 **角色栏**：
   - **「同步 Agent」**：从 Cue 云端拉取账号下配置的官方 Agent 列表（每个官方 Agent 使用各自云端独立对话）。
   - **「+ 角色」**：创建本地自定义角色（指定名称与系统设定/人设）。每个自定义角色拥有 **完全隔离的本地消息记录与 Topic**，切换角色时不会与主会话或其他角色串聊。
2. **群聊角色绑定**：在创建或编辑多 AI 群聊时，已登录的 Cue 成员可在成员角色设置中绑定指定官方 Agent 或自定义角色，让同一 Cue 账号以特定专业身份参与并行/评审/A2A 协作。

<p align="center">
  <img src="screenshots/desktop-v05-cue-roles.png" alt="Cue 多角色栏：官方 Agent 与本地自定义角色独立会话（隐私已打码）" width="84%" />
</p>

### 4. 多账号群聊协作 & 富媒体收发

1. 桌面端点击左侧栏 **「多 AI 协同群聊 +」**（移动端在 **「联系人 → 我的群聊 +」** 或顶部 `+` 菜单发起），勾选网页或协议成员（含 Cue / 小豆 / Dot / Hark / Muse）或添加 **「API/CLI」** 外部模型。
2. 在顶部工具栏可设置 **共享上下文 & 技能**、编辑成员角色与绑定 Cue 角色、**指定群聊指挥官**、**沉淀本轮结论**、开启 **新话题** 或配置 **站点适配器**。
3. 在输入框下方选择 **并行 / 评审流 / A2A 接力 / 指挥官派活（1–3 轮）** 模式，可拖拽或粘贴图片、视频、PDF 等文件（单次最多 3 个、单文件 `≤ 20MB`），并用 `@成员`、`@渠道` 或 `全体成员` 发起协作。
4. AI 回传的图片、视频、音频与文档支持直接内联预览（含多页 **PDF 在线渲染**）、复制全文与保存到下载目录。

### 5. 代理池、订阅测速与全局二级中转代理（桌面端 / 移动端）

#### 方式一：内置「路由器代理池」（推荐，支持订阅解析、测速与多对多绑定）

1. 在左侧栏切换到 **「代理池」** 或从 **设置 → 管理代理池** 打开弹窗，点击 **「+ 新建池」**，支持两种节点来源：
   - **订阅节点（桌面端 / iOS / Android 内置 sing-box）**：直接粘贴机场订阅链接（Clash YAML / Base64）或 `vmess://` / `vless://` / `ss://` / `trojan://` / `hysteria2://` / `tuic://` / `anytls://` 节点链接并点击 **「拉取解析」**；支持关键词/地区过滤（如 `美国|日本|新加坡`）、勾选启用节点、开启 **IPv6 路由**，并在内置随机本机端口隔离转发，不修改系统代理。
   - **手动节点 & 动态轮换代理**：支持每行一条 `HTTP / HTTPS / SOCKS5` 节点、端口区间展开，以及开启 **「动态轮换模式」**（适配按请求/连接自动换 IP 的住宅代理，自动免除同代理保活冲突）；支持 `{account}` / `{session}`（按账号粘性会话，编辑账号时可一键 **「换 IP」**）与 `{rand}`（每次连接随机换 IP）模板占位符：

     ```text
     http://{account}:TOKEN@127.0.0.1:2260
     socks5://user-session-{session}:pass@us.example.com:1000
     socks5://user-session-{rand}:pass@us.example.com:1000
     http://127.0.0.1:17891-17895
     ```

2. 点击 **「测速」** 按当前所选服务入口真实探测延迟并支持按延迟排序或「仅留可用」；勾选 **「绕过系统 TUN 直连节点」** 可避免与本机小火箭/Clash 形成双层死循环代理；在右侧勾选批量绑定的账号并可选 **「联动默认时区」**。
3. 账号也可在 **「账号设置 → 池内指定节点」** 中固定使用池内某个节点，或在池内开启故障自动转移切换；搭配 [Resin](https://github.com/Resinat/Resin) 的 `http://{account}:TOKEN@host:port` 模板即可实现零端口维护的粘性 IP 分配。

#### 方式二：全局前置线路代理（二级链式代理：前置线路 → 落地 IP）

1. 当需要让家宽/静态住宅落地 IP 经由高速中转线路访问，且本机不想开启系统全局代理时，在 **「路由器代理池」** 顶部勾选 **「全局前置线路代理（二级中转，免开本机系统代理）」**。
2. 选择一个中转代理池（或特定池内节点）或直接手填前置节点地址（如 `http://127.0.0.1:7890` / `socks5://...`），按需勾选 **「绕过系统 TUN 直连节点」** 后点击 **「保存前置线路」**。
3. 打开对应账号的 **「账号设置」**，勾选 **「经全局前置线路中转（二级链式代理：前置线路 → 落地 IP）」**，叠境会在本地自动建立链式隧道完成「前置线路 → 落地 IP」双层访问。

<p align="center">
  <img src="screenshots/desktop-v05-proxy-pool.png" alt="路由器代理池与全局前置线路二级中转设置（订阅与节点隐私已打码）" width="84%" />
</p>

#### 方式三：单账号绑定 Clash Verge 多端口（Windows / macOS）

1. **添加全局扩展脚本**：打开 **Clash Verge**，进入左侧 **「订阅」** 页面，找到 **「全局扩展脚本」**，右键选择 **「编辑文件」**，写入以下脚本：

   <p align="center">
     <img src="screenshots/clash-verge-script.jpg" alt="Clash Verge 全局扩展脚本右键编辑" width="76%" />
   </p>

   ```js
   function main(config) {
     const count = 5;          // 代理数量可自行更改
     const startPort = 17891;  // 起始端口号可自行更改
     const allNames = (config.proxies || []).map(p => p.name);

     const accGroups = [];
     const accListeners = [];
     for (let i = 1; i <= count; i++) {
       const name = `账号${i}出口`;
       accGroups.push({ name, type: "select", proxies: [...allNames] });
       accListeners.push({
         name: `acc${i}`,
         type: "http",
         port: startPort + i - 1,
         listen: "127.0.0.1",
         proxy: name,
       });
     }

     config["proxy-groups"] = [...accGroups, ...(config["proxy-groups"] || [])];
     config.listeners = [...(config.listeners || []), ...accListeners];
     return config;
   }
   ```

2. **为每个出口分组选择节点**：保存并启用脚本后，在 Clash Verge 左侧 **「代理」** 页面会出现 `账号1出口`、`账号2出口` 等策略组，分别为每个分组选择不同的代理节点。

   <p align="center">
     <img src="screenshots/clash-verge-groups.jpg" alt="Clash Verge 为每个账号策略组选择不同节点" width="76%" />
   </p>
3. **在叠境中绑定端口并测试**：打开叠境对应账号的 **「账号设置」**，在 **「独立代理（HTTP / HTTPS / SOCKS5）」** 中填入对应本地代理地址（如 `http://127.0.0.1:17891` ～ `http://127.0.0.1:17895`），点击 **「测速查IP」** 验证出口 IP 即可；也可在下方搭配 **「自定义时区」**。

> **移动端说明**：iOS 与 Android 均已内置原生 **sing-box 引擎**，可直接使用「订阅节点」代理池与单账号 `HTTP / HTTPS / SOCKS5` 独立代理（Android WebView 通过 `ProxyController` 按当前账号切换隔离代理，附件下载同步走账号代理）；若仅使用 Shadowrocket 等单入口系统代理，推荐直接使用叠境内置订阅代理池。

<p align="center">
  <img src="screenshots/proxy-muse1.jpg" alt="Muse1 独立代理配置" width="240" />
  <img src="screenshots/proxy-muse2.jpg" alt="Muse2 独立代理配置" width="240" />
  <img src="screenshots/proxy-muse3.jpg" alt="Muse3 独立代理配置" width="240" />
</p>

### 6. 导入 Cookie 登录（解决 Google OAuth 无法内嵌登录）

1. **两种 Cookie 导入方式的区别（Muse · Meta）**：
   - **仅导入 `muse.ai` 的 Cookie**（如复制 `Cookie:` 请求头或仅导出 `muse.ai` 单域）：可以**正常登录使用 Muse 对话、Space 与同步额度**；但由于 `muse.ai` 页面本身不返回邮箱且缺少 `.meta.com` 凭据，**无法自动识别邮箱**（Muse 设置里点「Meta 账户」也会处于未登录状态）。此时账号会显示为「已登录账号」，可在新增时填写备注名，或点击卡片下方的 **「手动改名」** 自行命名。
   - **同时导入 `muse.ai` + `meta.com` 的 Cookie（推荐）**：不仅能正常使用 Muse，应用还会**自动从 Meta 账户中心（`accountscenter.meta.com`）识别并更新真实邮箱**，点开「Meta 账户」也会保持已登录状态。
2. **多域名 Cookie 导出方法**：推荐使用 Chrome 插件 **Get cookies.txt LOCALLY**，点击 **Export All Cookies**（或在 `muse.ai` 与 `accountscenter.meta.com` 页面分别点右上角 **Copy** 后上下拼接）得到 Netscape `cookies.txt` 或 JSON 数组后直接粘贴；应用会自动过滤，只导入当前服务允许域名（`.muse.ai`、`.meta.com` 等）的 Cookie，无需担心混入其他网站。
3. **导入操作入口**：点击服务栏右上角 **「+ 新增」**，在 **「导入 Cookie（可选）」** 中粘贴后点击 **「创建并打开」** 即可直接进入已登录状态；也可在已有账号的 **「账号设置（编辑图标）」** 中粘贴并点击 **「导入 Cookie」** 覆盖更新。

### 7. 多端加密同步（桌面端 ↔ iOS / Android）

1. **同步范围控制**：同步面板顶部可展开 **「选择账号」** 按需勾选同步成员，并可按需勾选 **「同步 / 导出时包含账号代理配置」**（跨设备默认关闭）。
2. **局域网直传扫码（默认）**：
   - 发送端在桌面端 **「同步」** 或移动端 **「我的 → 多端加密同步」** 点击 **「开启共享」**，自动过滤 TUN/虚拟网卡并生成二维码（3 分钟或最多 3 次拉取后关闭）。
   - iOS / Android 端在同局域网下点击 **「扫码直接同步」** 即可完成拉取、解密与增量合并；桌面端也可直接粘贴 `maam-sync://...` 同步串拉取。
3. **官网 / Cloudflare 加密中转通道（默认关闭，按需开启）**：
   - 跨网络或代理限制局域网直连时，可在发送端勾选 **「启用官网 / Cloudflare 加密中转通道」**（内置默认通道 `https://sync.ldjx7.qzz.io`，也支持自建 `relay-worker/`）。
   - 每次同步本地随机生成一次性 256-bit 密钥做 `AES-256-GCM` 端到端加密，密钥仅含于二维码/同步串 `#` 片段中且绝不上传服务端，3 分钟或拉取上限后自动彻底销毁。
4. **自建实时同步服务 & WebDAV（端到端加密无感同步）**：
   - 切换至 **「云端自动同步」** 标签页选择 **「自建同步服务」**（推荐，支持 WebSocket 毫秒级实时推拉与图片/视频/文件密文传输）或 **「WebDAV」**，输入至少 4 位端到端加密口令即可同步；支持生成 `maam-cloud-cfg://` 配置二维码跨设备一键绑定。
   - 自建部署（零知识，服务端仅存 AES-256-GCM 密文）：
     - **Cloudflare Workers 一键部署**：[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Acefake/Strata/tree/main/sync-server-cf)（部署后可在控制台环境变量调整 `ALLOW_REGISTER` / `INVITE_CODE` 并绑定自定义域名）。
     - **Docker 一键启动**：镜像 `ghcr.io/ldjx7/diehao-sync-server:latest`，在 [`sync-server/`](../sync-server) 目录运行 `docker compose up -d`。
5. **`.maam` 加密备份文件**：
   - 切换至 **「加密备份文件」** 标签页，设置口令即可导出/导入 `.maam` 加密包，落盘按只增不删原则合并，保留接收端已有数据（支持包含代理、代理池与全局笔记本）。

### 8. Chrome / Edge 浏览器伴侣扩展（桌面端）

1. 打开桌面端 **设置 → 扩展与通道**，点击 **「应用并启用」** 生成本地配对密钥并启动 `127.0.0.1` 桥接服务。
2. 点击 **「一键准备扩展目录」**（自动定位并选中 `browser-extension` 文件夹，也可从 GitHub Release 下载 `account-manager-browser-extension.zip` 解压）。
3. 点击 **「复制 chrome://extensions」** 在 Chrome / Edge 打开扩展页并开启右上角 **开发者模式**，直接把选中的 `browser-extension` 文件夹拖入扩展页面（或点击「加载未打包的扩展程序」选择该文件夹）。
4. 点开扩展图标打开侧边栏，填入桌面端显示的 **本地端口** 与 **配对密钥** 并保存连接即可：
   - **侧栏问答**：选中任意可用叠境账号直接提问，可选附带当前网页内容/截图，并将结果存入全局笔记本。
   - **网页自动化**：输入操作目标后由选定账号自动分步操作当前标签页；涉及密码输入、付款、删除等高危操作会先弹出人工确认，扩展随叠境版本升级后在空闲时自动热更新重载。

### 9. 外部消息通道与全局笔记本

1. **外部消息通道（桌面端 设置 → 扩展与通道）**：
   - **微信 iLink**：点击 **「+ 添加微信 iLink」**，勾选绑定目标（某个单聊账号或群聊）与回复模式（智能汇总 / 全部成员回复），使用微信扫码完成绑定后即可通过微信直接向叠境发送指令。
   - **QQ 机器人**：点击 **「+ 添加 QQ 机器人」**，填入 QQ 开放平台 `AppID` 与 `AppSecret`（按需勾选沙箱模式）并配置发送者白名单后保存启用。
2. **全局笔记本（左侧栏「笔记本」）**：
   - 支持新建、置顶、标签筛选、Markdown 实时预览与导出 `.md`，聊天中的任意 AI 回复可一键 **「存到笔记本」**，也可从输入框引用笔记发给单聊或写入群聊共享上下文。
   - 默认允许 AI 读取、新建与追加笔记；整篇改写或删除会生成确认卡片，执行后仍可一键 **「撤销」**。

### 10. 内置大脑与本地 / 远程电脑操控（Computer Use）

1. **配置内置大脑（设置 → 模型与调度 / 移动端「我的 → 本机内置大脑」）**：
   - 支持 **Magpie 本地 / OpenAI / OpenRouter / Gemini 兼容 / DeepSeek / Ollama 本地** 快捷预设或任意 OpenAI 兼容接口，支持自动拉取模型列表与开启 **视觉识图（Vision）**。
   - 单聊和「内置大脑 / API」翻译仅使用已勾选且可用的账号。默认按优先级调用，可指定主账号，失败后按编号尝试备用账号。选择轮询后，单聊和翻译共用轮询顺序。仅支持单聊的账号会在翻译时跳过。
   - 新建本机自定义 API 时会自动勾选。取消勾选可停用，清空勾选保留账号和历史消息。清空地址和模型名称并保存会删除本机自定义 API，群聊仍在使用时需先解除关联。更换地址后需重新填写密钥。
   - 移动端配置仅作用于本机，不会覆盖桌面端已配置的大脑；在手机端消息列表可直接点击在线的 **`💻` 电脑 Agent** 发起远程控制。
2. **本地电脑操控（内置大脑 → 电脑控制）**：
   - 勾选 **「允许叠境中的 AI 助手控制当前电脑」** 后，不仅内置大脑可用，**Muse / Hark / Cue 等协议与网页 AI 助手也可直接调用桌面工具**（无需强制配置内置大脑）。
   - 内置 10 项桌面能力：`desktop_ui_tree`（UI 树）、`desktop_screenshot`（截屏）、`desktop_mouse`（鼠标）、`desktop_keyboard`（键盘）、`desktop_clipboard`（剪贴板）、`desktop_open`（启动应用）、`desktop_file`（文件读写）、`desktop_shell`（终端命令）、`desktop_browser`（浏览器控制）、`desktop_send_file`（回传本机文件到会话）。
   - **安全防护与审批**：支持 **「键鼠自动 · Shell/写文件审批（推荐）」**、**「每步操作前都确认」**、**「全部自动执行（仅黑名单拦截）」** 三种模式，可配置前台应用安全黑名单与单次最大轮次（`0` 为不限）；macOS 内置屏幕录制与辅助功能权限检测，执行过程中随时按 **`Cmd/Ctrl+Shift+Esc`** 一键急停。
3. **跨设备端到端加密远程控电脑**：
   - 在桌面端登录 **自建实时同步** 后，勾选 **「允许已同步设备远程控制本机」**（默认关闭），即可在手机（iOS / Android）或其他已同步电脑上远程下达操作指令、实时审批高危步骤并接收电脑回传文件，全程经端到端加密通道传输。

### 11. 双向 MCP 桥接（Local MCP Server & 外部 MCP 扩展）

在桌面端 **内置大脑 → MCP 工具** 标签页统一管理：

1. **本地 MCP Server（对外开放给 Claude Code / Codex）**：
   - 勾选 **「开启本地 HTTP MCP 服务」**（仅监听 `127.0.0.1`，协议为 MCP JSON-RPC 2.0 `2024-11-05`，支持自定义端口与 Bearer Token 鉴权及密钥重置），点击 **「复制 Claude / Codex 配置」** 即可接入外部编码代理调用叠境桌面控制工具。
   - 工具调用严格遵循桌面控制开关与安全审批策略（如「每次询问」模式仅允许只读工具，高危 Shell/写文件需开启完全自动模式）。
2. **外部 MCP Client（对内接入供内置大脑调用）**：
   - 支持 **Stdio**（本地命令行进程，如 `npx @playwright/mcp@latest`）与 **HTTP（支持 JSON / SSE 与可选 Bearer Token）** 两种接入方式，内置 **Playwright 浏览器 / 桌面文件 / HTTP MCP** 快捷预设。
   - 添加后可一键 **「测试连接」** 自动发现并展示工具列表，启用后内置大脑在对话与任务执行时自动调用对应外部 MCP 工具。

---

## 界面预览

### 桌面端实机预览（v0.5，敏感信息已脱敏）

<p align="center">
  <img src="screenshots/desktop-v05-overview.png" alt="v0.5 桌面端主界面：微信风格三栏布局、全平台列表与紧凑额度行" width="90%" />
</p>

<p align="center">
  <img src="screenshots/desktop-v05-settings-general.png" alt="桌面端设置：语言、字体与界面缩放、托盘、自动审批与协议直连" width="49%" />
  <img src="screenshots/desktop-v05-settings-notify.png" alt="桌面端设置：消息提醒与提示音、保活间隔与快捷键" width="49%" />
</p>

<p align="center">
  <img src="screenshots/desktop-v05-proxy-pool.png" alt="路由器代理池：订阅节点解析与全局前置线路二级中转" width="49%" />
  <img src="screenshots/desktop-v05-cue-roles.png" alt="Cue 多角色栏：官方 Agent 同步与自定义角色独立会话" width="49%" />
</p>

### 群聊与导入登录（桌面端）

<p align="center">
  <img src="screenshots/desktop-group-chat.png" alt="多账号群聊协作（A2A 接力与外部 Agent）" width="49%" />
  <img src="screenshots/desktop-cookie-import.png" alt="新增账号直接导入 Cookie" width="49%" />
</p>

### macOS

<p align="center">
  <img src="screenshots/macos-muse.png" alt="macOS Muse 多账号管理与额度同步" width="49%" />
  <img src="screenshots/macos-hark.png" alt="macOS Hark 账号与双上限额度" width="49%" />
</p>

### Windows

<p align="center">
  <img src="screenshots/windows-muse.png" alt="Windows Muse 多账号管理与额度同步" width="49%" />
  <img src="screenshots/windows-hark.png" alt="Windows Hark 账号与双上限额度" width="49%" />
</p>

### Android

<p align="center">
  <img src="screenshots/android-muse-accounts.png" alt="Android Muse 多账号与额度" width="210" />
  <img src="screenshots/android-hark-accounts.png" alt="Android Hark 账号与双上限额度" width="210" />
  <img src="screenshots/android-muse-chat.png" alt="Android 独立会话隔离界面" width="210" />
  <img src="screenshots/android-update-modal.png" alt="Android 应用内检查更新" width="210" />
</p>

## 下载与安装

前往 [GitHub Releases](https://github.com/Acefake/Strata/releases) 下载对应平台安装包：

| 平台 | 下载文件 | 架构 / 系统要求 |
| --- | --- | --- |
| macOS | `account-manager-macos-universal.dmg` | Apple Silicon & Intel（macOS 14.0+） |
| Windows | `account-manager-windows-x64-setup.exe` | x64（Windows 10 / 11） |
| Android | `account-manager-android-universal-release.apk` | 通用 ABI（Android 7.0+） |
| iOS | `account-manager-ios-unsigned.ipa` | arm64 未签名安装包（iOS 17.0+，需自签） |
| Chrome 浏览器伴侣扩展 | `account-manager-browser-extension.zip` | Chrome / Edge 解压安装（开发者模式） |

> `account-manager-macos-universal.app.tar.gz` 仅用于 macOS 应用内自动更新，首次安装请下载 `.dmg`。

### macOS 安装注意事项

1. **拖入应用程序目录**：打开 `account-manager-macos-universal.dmg` 后，请务必将 `叠境 Strata.app` 拖入 `/Applications`（应用程序）文件夹再启动。切勿直接在 DMG 挂载镜像中运行，否则无法写入替换，应用内自动更新将改为打开解压目录提示手动替换。
2. **提示「“叠境”已损坏，无法打开」或「无法验证开发者」**：
   - 因未购买 Apple 付费开发者证书签名与公证（Notarization），macOS Gatekeeper 会对浏览器下载的应用附加隔离属性 `com.apple.quarantine`，从而触发「已损坏」拦截提示。
   - **解决方法一（推荐，终端移除隔离属性）**：

     ```bash
     xattr -rd com.apple.quarantine '/Applications/叠境 Strata.app'
     ```

     若提示权限不足，可使用：

     ```bash
     sudo xattr -rd com.apple.quarantine '/Applications/叠境 Strata.app'
     ```

   - **解决方法二（系统设置放行）**：先点击一次「取消」，随后打开「系统设置 → 隐私与安全性」，在页面底部找到被拦截提示并点击「仍要打开」。
   - 若直接打开 `.dmg` 也提示异常，可先在终端对 `.dmg` 执行一次 `xattr -d com.apple.quarantine ~/Downloads/account-manager-macos-universal.dmg`。
3. **数据保留**：账号配置保存在 `~/Library/Application Support/com.ldjx.accountmanager/`，Web 登录态保存在系统 `WKWebsiteDataStore` 中。后续覆盖安装或应用内更新均不会丢失已登录账号。

### Windows 安装注意事项

1. **SmartScreen 安全拦截（「Windows 已保护你的电脑」）**：
   - 因安装包未使用付费 EV/OV 代码签名证书签名，首次运行 `account-manager-windows-x64-setup.exe` 时 Microsoft Defender SmartScreen 可能弹出拦截窗口。
   - 点击窗口中的 **「更多信息」**，再点击 **「仍要运行」** 即可正常安装。
2. **安全软件误报与校验**：
   - 若杀毒软件误报拦截，可在 Release 页面查看 `latest.json` 中 `platforms.windows.sha256` 的官方哈希，与本地安装包核对一致后放行：

     ```powershell
     Get-FileHash .\account-manager-windows-x64-setup.exe -Algorithm SHA256
     ```

3. **WebView2 运行时依赖**：
   - 依赖系统内置的 Microsoft Edge WebView2 Runtime。Windows 11 默认已自带；部分精简版或老旧 Windows 10 若首次打开空白或无法启动，请前往 [Microsoft Edge WebView2 官方下载页](https://developer.microsoft.com/microsoft-edge/webview2/) 安装「常青独立安装程序（x64）」。
4. **安装权限与数据保留**：
   - 如安装到受系统保护目录需通过 UAC 授权。账号配置与各账号独立 WebView2 数据目录均保存在 `%APPDATA%\com.ldjx.accountmanager\`，覆盖安装或应用内更新均不会清除已有登录状态。

### Android 安装注意事项

1. **允许安装未知来源应用**：首次安装 `.apk` 以及使用应用内更新时，系统会要求授予「允许安装未知来源应用」权限，授权后返回即可调起系统安装器覆盖更新。
2. **WebView 内核要求**：多账号隔离依赖 Android System WebView 的 `MULTI_PROFILE` 能力；如提示不支持，请在应用商店或系统更新中升级 Android System WebView（或 Chrome）。
3. **签名一致说明**：所有 Release APK 均使用固定发布密钥签名，可直接覆盖升级并完整保留多账号登录态。

### iOS 安装注意事项

1. **自签安装**：`account-manager-ios-unsigned.ipa` 为未签名构建，可使用 **Sideloadly / SideStore / AltStore** 搭配个人 Apple ID 自签安装到 iPhone（需 iOS 17.0+）。
2. **首次打开信任证书**：安装后首次打开若提示「未受信任的开发者」，请前往 **「设置 → 通用 → VPN 与设备管理」** 信任对应开发者证书（iOS 16+ 如提示开启开发者模式，前往 **「设置 → 隐私与安全性 → 开发者模式」** 打开并重启即可）。
3. **7 天续签与数据保留**：免费个人 Apple ID 签名有效期为 7 天，到期前使用同一工具和账号原位重签/续期即可保留本地账号与登录态（也可通过 SideStore 无线续签）。
4. **权限说明**：使用扫码直传同步功能时，请按系统弹窗授予「相机」与「本地网络」权限。

## 应用内更新与发版

客户端从 [Acefake/Strata Releases](https://github.com/Acefake/Strata/releases) 读取最新正式版的 `latest.json`。清单不可用时查询同仓库的 GitHub Releases API。未发布正式版时，客户端不会下载上游软件包。

Windows 正式版启动后会静默检查并下载新版，下载期间可以关闭更新页面。手动检查或上次下载失败时，选择「下载更新包」。校验通过后，点击「立即安装」才会启动安装程序。若发布版本或校验值变更，请重新检查更新。macOS 与 Android 按应用提示更新，iOS 下载后自行签名安装。

维护者发版前需同步修改 `package.json`、`package-lock.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock` 和 `src-tauri/tauri.conf.json` 中的版本。推送与版本一致的标签（如 `v1.0.0`）会触发[发布工作流](../.github/workflows/release.yml)。手动运行时，仅在选择 release 构建并启用发布时创建正式版。

发布任务依赖桌面、Android 和 iOS 构建。请在仓库 Actions 中配置 `ANDROID_KEYSTORE_BASE64`、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS` 和 `ANDROID_KEY_PASSWORD`。发布后核对四个平台的下载链接和 SHA-256，以及浏览器扩展压缩包。

## 本地开发

环境要求：Node.js 22+、Rust 1.85+；移动端内置 sing-box 编译需 Go 1.25+；Android 构建需配置 Android SDK 与 NDK 26+；iOS 构建需在 macOS 上安装 Xcode。

```bash
npm ci
npm run tauri -- dev
npm run tauri -- build
bash scripts/build-ios-ipa.sh
cd relay-worker && npx wrangler deploy
cd sync-server && docker compose up -d
cd sync-server-cf && npx wrangler deploy
```
