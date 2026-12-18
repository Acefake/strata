# 叠境 Strata Muse MCP 使用说明

Windows 和 macOS 首次启动默认启用 Muse MCP，自动生成独立随机密钥并创建 `~/Movies/视频工坊/参考图` 和 `~/Movies/视频工坊/输出`。点击状态栏 MCP 旁的齿轮可关闭服务或复制 Muse 连接配置。关闭后重启仍保持关闭。生成会消耗账号额度，请只把配置交给可信客户端。

配置文件位于 Windows 的 `%APPDATA%\com.ldjx.accountmanager\muse-mcp.json` 或 macOS 的 `~/Library/Application Support/com.ldjx.accountmanager/muse-mcp.json`。已有密钥和自定义目录会保留。输入和输出必须使用专用目录，不能是磁盘根、用户主目录或其上级目录。旧配置使用这些路径时，请先改成具体子目录再重启。配置含明文密钥，Windows 限文件所有者和 SYSTEM 访问，Unix 权限为 0600。同一用户下的程序仍可能读取密钥。手动指定的目录应事先创建，路径不能经过符号链接或目录联接。下方示例中的 token 需替换为独立密钥。

```json
{
  "enabled": true,
  "reservePercent": 1,
  "token": "请替换",
  "inputRoot": "~/Movies/视频工坊/参考图",
  "outputRoot": "~/Movies/视频工坊/输出"
}
```

设置中的开关立即生效。手动修改配置文件后请重启。仅本机 POST `http://127.0.0.1:19732/mcp`，使用 `Authorization: Bearer <专用令牌>`。客户端须发送带实际端口的本机 Host（127.0.0.1 或 localhost），请求不能带 Origin。共享桌面 MCP 的端口，两个令牌分开，桌面 MCP 和电脑操控可以关闭。更改本机 MCP 端口后也要更改客户端端口。

Windows 和 macOS 上的 Orca 使用命令型服务 `diehao-muse`，命令为 Node.js 22 或更高版本的绝对路径，参数依次为复制到应用数据目录的 `scripts/muse-mcp-stdio.mjs` 的绝对路径和端口。该适配器逐次读取密钥，不把密钥放进命令行。若工坊是独立客户端，可直接配置上述 HTTP 地址和专用令牌。禁止将带密钥的配置提交到 Git。

## 工坊调用顺序

1. 调用 `muse_list_accounts` 并传入 `{}`。available 表示可尝试生成。鉴权通过但无法确认额度时，available 和 stale 可以同时为真，优先使用额度明确的账号。登录失效、基础额度耗尽且没有已确认的额外余额、权限被拒或明确限流的账号不可用。remainingPercent 为基础剩余百分比，topupBalance 为接口返回的额外余额（未知为 null），topupFallback 表示基础额度已到预留线且有额外余额，resetAt 为 Unix 秒，resetInSeconds 为倒计时。缺失时间返回 null。stale 为真时百分比仅供参考。先用空闲账号，同等额度按最近使用时间轮换。cached 表示复用最近 20 秒的检查结果，checkedAt 保留原时间。timingsMs 分别记录凭据、鉴权和额度查询耗时（毫秒），未执行的阶段返回 null。refreshError 是脱敏错误码，例如 needs_auth、quota_action_missing 或 quota_timeout。
2. 调用 `muse_generate`。例如 `{"prompt":"以参考图为人物设定，生成黄昏海边的横版关键帧","referenceImages":["~/Movies/视频工坊/参考图/有鱼.png"]}`。可省略参考图，最多 8 张 PNG、JPEG、WebP 或 GIF，合计不超过 32 MiB。实际生成会消耗账号额度，仅在确认任务后调用一次。
3. 将返回值中的 jobId 填入 `muse_get_result`，例如 `{"jobId":"替换为任务编号","outputDir":"ep10","waitSeconds":15}`。queued 或 running 时重复查询同一编号，每次最多等 30 秒。completed 返回文件绝对路径。首次成功导出后再次查询返回原路径。写入失败可换目录重试，不会覆盖已有文件。

## 账号池与输出目录

- 在桌面端登录多个 Muse 账号后，生成任务自动选用空闲账号。优先选择额度已确认的账号，再按无限额、预留线以上的基础额度、额外额度的顺序选择。基础剩余比例越高越优先，同优先级按最久未使用轮换。全部忙时等待任一账号释放，重新检查余额后派发。一个任务使用一个账号，各账号额度独立。
- `reservePercent` 为整数，范围 0 至 100，默认 1。基础余额不高于预留比例时，只要额外余额大于零，账号仍可接单。没有已确认的额外余额时，基础额度剩余但达到预留线的账号标记为 `reserved`，基础耗尽的账号不可用。设为 0 可用完基础额度后再以额外余额参与调度。实际扣费顺序和任务能否执行由 Muse 决定。额度未知时无法保证预留，仍需鉴权通过才允许尝试。该阈值仅在派发前检查，单次消耗可能超过预留量。
- 明确收到账号级限额且尚未产生进展时，暂停使用该账号 60 秒并尝试下一个。列表中的 `cooldownSeconds` 为剩余秒数。冷却和轮换状态只保存在内存里。
- Windows 优先复用同一账号最近一分钟的 Cookie。读取超过 8 秒时，可回退到五分钟内的缓存。无缓存时继续等同一次读取，最多再等 12 秒。鉴权失效会清理凭据缓存。
- `outputDir` 可用 `.` 表示输出根目录，或用 `ep10`、`ep10/images` 表示子目录。仍支持根目录下的绝对路径和 `~/` 路径。禁止父目录、盘符相对路径和目录联接。遇到 `path_denied` 时，改用同一 `jobId` 和有效路径重新查询。任务完成后一小时内可重试，期间不要重启应用。输入图片仍需使用原先允许的路径。

## 失败和恢复

- 同时最多 32 个在途任务、4 个执行任务。同一账号串行。queue_timeout 表示等待执行槽超时，尚未开始生成。仅在服务明确以账号级 HTTP 429 拒绝且未观察到进展时尝试下一账号。服务级限流、断线或未知结果均不重发。遇到 generation_failed_or_uncertain 或 timeout_uncertain，先检查 Muse 侧聊“叠境视频工坊”。
- needs_approval 要求人工处理。遇到审批或提交后状态不明时，为避免其他会话误批，该账号的协议自动审批会暂停到叠号重启。重启前请先处理待审批项。
- no_media 表示本轮没有可导出的图片或视频。单个远端媒体下载上限 512 MiB，任务媒体缓存总计 2 GiB。任务终态保留一小时，重启后编号失效。及时导出，已落盘文件不会因任务过期删除。
