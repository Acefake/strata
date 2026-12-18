# Debug Protocol（自动生成）

> 版本：v3 | 更新：2026-12-18T04:05:55+00:00 | 条目：2 | 预检规则：0

> 本文件由 `protocol.py` 自动渲染，事实源为同目录 `debug-protocol.json`。请勿手动改写。

## 高频故障条目（Top 20）

| 错误码 | 阶段 | 命中 | 匹配模式 | 根因 | 已验证修复 |
|---|---|---|---|---|---|
| `generation_failed_or_uncertain` | runtime | 1 | `muse_get_result.*generation_failed_or_uncertain` | Mac mini 未配置账号代理时，Muse Noise WebSocket 直连网关，TLS 握手被重置。系统代理可连通。该错误码也包含其他失败原因，排查时应先对照两条连接路径。 | 账号代理优先，否则按网关匹配系统 HTTP(S) 代理和 NO_PROXY。Mac mini 图生视频与文生视频各一次成功，两个 MP4 均通过 96 帧完整解码。 |
| `no_media` | runtime | 1 | `muse_get_result.*no_media` | Muse 工坊在成片前先返回进度文字。流结束后仅补查 3.5 秒，视频卡片可能在接单约 88 秒后才出现，任务过早缓存为失败。 | 按原会话与提交节点只读补查，未收到媒体时最长等待五分钟。长等待只保留工坊锁。用已完成历史延迟回放验证同一任务从 running 转为 completed，核对导出文件哈希。 |
