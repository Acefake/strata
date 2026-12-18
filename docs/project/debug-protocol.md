# Debug Protocol（自动生成）

> 版本：v9 | 更新：2026-12-18T05:14:18+00:00 | 条目：8 | 预检规则：0

> 本文件由 `protocol.py` 自动渲染，事实源为同目录 `debug-protocol.json`。请勿手动改写。

## 高频故障条目（Top 20）

| 错误码 | 阶段 | 命中 | 匹配模式 | 根因 | 已验证修复 |
|---|---|---|---|---|---|
| `GEMINI_MEDIA_DOWNLOAD` | runtime | 1 | `Gemini.*(download_failed\|mode_unavailable)` | 网页工具选择器未能确认生成模式。协议返回的图片需要跨域重定向，视频使用独立的 Google 下载域名。 | 改用账号隔离会话提交协议请求。下载逐跳检查目标并读取该地址适用的会话信息。使用同轮原始结果验证 JPEG 和 MP4 解码。 |
| `muse_noise_ws_tls` | runtime | 1 | `Muse Noise WS 连接失败.*TLS error.*connection closed via error` | 旧版 Muse 群聊未设置账号代理时，WebSocket 会绕过系统代理直连。在直连网关受阻的网络下，TLS 握手可能被重置。仅凭错误文字不能确定原因，先核对失败提示中的连接路径。 | 账号代理优先，否则按 HTTPS 网关匹配系统代理及排除项。用 noise_gateway_tunnels_tls_through_system_proxy_without_account_proxy 核对 CONNECT 目标和 TLS  |
| `GEMINI_LOGIN_PROBE` | runtime | 1 | `Gemini.*(待登录账号\|登录态失效)` | Gemini 未进入身份探测分支，Agent 收起侧栏时账号控件不可见。 | 为 Gemini 网页单独检测 Google 账号信号，使用原有状态同步与手动备注保护。实机确认 Agent 页面和 authenticated 状态。 |
| `generation_failed_or_uncertain` | runtime | 1 | `muse_get_result.*generation_failed_or_uncertain` | Mac mini 未配置账号代理时，Muse Noise WebSocket 直连网关，TLS 握手被重置。系统代理可连通。该错误码也包含其他失败原因，排查时应先对照两条连接路径。 | 账号代理优先，否则按网关匹配系统 HTTP(S) 代理和 NO_PROXY。Mac mini 图生视频与文生视频各一次成功，两个 MP4 均通过 96 帧完整解码。 |
| `GEMINI_PROBE_HTTP2_RESET` | runtime | 1 | `error sending request for url \(https://gemini\.google\.com/app\)` | 出口 IP 查询与站点探测独立。本机 reqwest 0.13.5 对 Gemini 的 HTTP/2 HEAD 和 GET 收到 PROTOCOL_ERROR，未返回状态码。 | 仅为 gemini.google.com 账号测速指定 HTTP/1.1，保留代理和证书校验。系统网络下两轮测速均返回 HTTP 200。 |
| `GITHUB_UPDATE_403` | runtime | 1 | `GitHub API HTTP 403` | 发布缺少 latest.json，客户端回退到 GitHub API 时收到 403。旧 Mac 更新器无法安装 PKG。 | 随安装包发布 latest.json。PKG 使用 macos-arm64 键，旧版引导手动下载，新版检查 SHA-256 后打开安装器。已核对 v1.0.1 清单和更新器测试。 |
| `cloud_sync_not_configured` | runtime | 1 | `cloud_sync_not_configured` | 云同步旧版本允许未配置部署密钥时首次写入并绑定任意令牌。旧元数据不能区分历史部署密钥和独立槽位令牌。 | 新槽位要求配置 32 至 256 字符的 CLOUD_SYNC_TOKEN。旧槽位默认校验当前部署密钥，仅原先使用独立槽位令牌的部署可开启 LEGACY_SLOT_TOKENS。使用 node --test relay-worker/clo |
| `no_media` | runtime | 1 | `muse_get_result.*no_media` | Muse 工坊在成片前先返回进度文字。流结束后仅补查 3.5 秒，视频卡片可能在接单约 88 秒后才出现，任务过早缓存为失败。 | 按原会话与提交节点只读补查，未收到媒体时最长等待五分钟。长等待只保留工坊锁。用已完成历史延迟回放验证同一任务从 running 转为 completed，核对导出文件哈希。 |
