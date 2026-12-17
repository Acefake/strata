# 叠号 Muse MCP 使用说明

桌面版启动时读取应用数据目录下的 `muse-mcp.json`。Windows 目录为 `%APPDATA%\com.ldjx.accountmanager`。缺少配置时不开放 Muse 工具。以下配置中的 token 必须换成独立的随机密钥，建议用 32 字节安全随机数转十六进制。先建好两个目录，并保证它们不经过目录联接或符号链接。

```json
{
  "enabled": true,
  "token": "请替换",
  "inputRoot": "C:/Users/admin/Movies/视频工坊/参考图",
  "outputRoot": "C:/Users/admin/Movies/视频工坊/输出"
}
```

配置变更和撤销令牌均需重启。仅本机 POST `http://127.0.0.1:19732/mcp`，使用 `Authorization: Bearer <专用令牌>`。共享桌面 MCP 的端口，两个令牌分开，桌面 MCP 和电脑操控可以关闭。更改本机 MCP 端口后也要更改客户端端口。

Windows Orca 使用命令型服务 `diehao-muse`，命令为 Node.js 22 或更高版本的绝对路径，参数依次为复制到应用数据目录的 `scripts/muse-mcp-stdio.mjs` 的绝对路径和端口。该适配器逐次读取密钥，不把密钥放进命令行。若工坊是独立客户端，可直接配置上述 HTTP 地址和专用令牌。禁止将带密钥的配置提交到 Git。

## 工坊调用顺序

1. 调用 `muse_list_accounts` 并传入 `{}`。仅选用本次刷新成功且可用的账号。remainingPercent 为剩余百分比，resetAt 为 Unix 秒，resetInSeconds 为倒计时。缺失时间返回 null。stale 为真时百分比仅供参考。无限额优先，同额度优先空闲账号。
2. 调用 `muse_generate`。例如 `{"prompt":"以参考图为人物设定，生成黄昏海边的横版关键帧","referenceImages":["~/Movies/视频工坊/参考图/有鱼.png"]}`。可省略参考图，最多 8 张 PNG、JPEG、WebP 或 GIF，合计不超过 32 MiB。实际生成会消耗账号额度，仅在确认任务后调用一次。
3. 将返回值中的 jobId 填入 `muse_get_result`，例如 `{"jobId":"替换为任务编号","outputDir":"~/Movies/视频工坊/输出/第一集","waitSeconds":15}`。queued 或 running 时重复查询同一编号，每次最多等 30 秒。completed 返回文件绝对路径。首次成功导出后再次查询返回原路径。写入失败可换目录重试，不会覆盖已有文件。

## 失败和恢复

- 同时最多 32 个在途任务、4 个执行任务。同一账号串行。仅在服务明确以账号级 HTTP 429 拒绝且未观察到进展时尝试下一账号。服务级限流、断线或未知结果均不重发。遇到 generation_failed_or_uncertain 或 timeout_uncertain，先检查 Muse 侧聊“叠号视频工坊”。
- needs_approval 要求人工处理。遇到审批或提交后状态不明时，为避免其他会话误批，该账号的协议自动审批会暂停到叠号重启。重启前请先处理待审批项。
- no_media 表示本轮没有可导出的图片或视频。单个远端媒体下载上限 512 MiB，任务媒体缓存总计 2 GiB。任务终态保留一小时，重启后编号失效。及时导出，已落盘文件不会因任务过期删除。
