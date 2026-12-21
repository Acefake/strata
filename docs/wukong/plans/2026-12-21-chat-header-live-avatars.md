# 聊天顶部居中头像与动态头像支持实现计划

> 关联规格：[2026-12-21-chat-header-live-avatars-design.md](../specs/2026-12-21-chat-header-live-avatars-design.md)
> 正在使用 `write-plan`。

## 目标与架构概览

1. **后端（Rust / Tauri）**：
   - 扩展 `AccountRecord` 增加本机动态头像缓存字段 `avatar_motion_cache_file: Option<String>`（`#[serde(default, skip_serializing_if = "Option::is_none")]`）。
   - 扩展 WebView 探测脚本 `webview_scripts.rs` 新增 `extractAvatarMotion()`，提取 Muse 等页面的 `<video>` 动态头像源（`https://` 或 `blob:` 异步转 `data:video/...`），通过 `DesktopProbeResult.avatar_motion_url` 上报。
   - 在 `media_cache.rs` 中新增 `detect_video_mime` / `cache_account_avatar_motion` 辅助函数，支持下载或解码视频并写入 `media_cache/avatar_<uuid>_<hash8>.<mp4|webm>`，同时清理同账号旧文件，并让 `prune_media_cache_dir` 跳过 `avatar_*` 文件。
   - 在 `webview_lifecycle.rs` 探测回调中按 `(provider_id, uuid, src_key)` 去重触发后台异步缓存，落盘后写回 `avatar_motion_cache_file` 并 `emit_snapshot()`；在 `cloud_sync.rs` 中保留本机 `avatar_motion_cache_file`。
2. **前端（TypeScript / CSS）**：
   - 在 `src/types.ts` 的 `AccountRecord` 增加 `avatarMotionCacheFile?: string | null`。
   - 新增可单测纯函数模块 `src/modules/chat/headerAvatar.ts` 与 `src/modules/chat/headerAvatar.test.ts`（管理群聊叠层最多 5 人 + `+N` 截断计算与视频/静态渲染数据决策）。
   - 在 `src/main.ts` 中统一 `renderAccountAvatarContent` / `renderDirectChatShell` / `wx-stage-header` / `renderGroupRightStage`，实现：
     - 单聊顶部栏居中圆形头像（协议、网页、自动调度、本地 CLI/API）
     - 群聊顶部栏居中成员横向叠层圆形头像串（最多 5 个 + `+N`）
     - 顶部居中头像与左侧会话列表同步播放缓存的动态 `<video>`（命中 `mediaObjectUrlCache` 时同步写入 `src` 防重绘闪烁，`hydrateCachedMediaElements()` 自动触发 `play()`）。
   - 在 `src/ui/chat.css` 中编写居中定位、圆形裁剪、群聊叠层分隔环、窄屏隐藏防碰撞与 `prefers-reduced-motion` 降级样式。

## 任务清单

### 任务 1：后端数据模型与本地动态视频缓存工具

**涉及文件**：
- `src-tauri/src/storage.rs`
- `src-tauri/src/session_manager/accounts_proxy.rs`
- `src-tauri/src/session_manager/auth_providers.rs`
- `src-tauri/src/session_manager/cloud_sync.rs`
- `src-tauri/src/session_manager/media_cache.rs`
- `src-tauri/src/session_manager/tests.rs`
- `src-tauri/src/singbox_sidecar.rs`
- `src-tauri/src/sync_bundle.rs`

**步骤**：
1. 在 `storage.rs` 的 `AccountRecord` 中新增 `avatar_motion_cache_file: Option<String>`，更新 `storage.rs` 手写 JSON 解析器和所有 `AccountRecord { ... }` 构造点补齐 `avatar_motion_cache_file: None`（或解析出的值）。
2. 在 `cloud_sync.rs` 合并远端账号时保留本机 `existing.avatar_motion_cache_file`。
3. 在 `media_cache.rs` 中：
   - 修改 `prune_media_cache_dir` 跳过文件名以 `avatar_` 开头的文件。
   - 新增 `detect_avatar_video_ext(content_type: Option<&str>, bytes: &[u8]) -> Option<&'static str>`（校验 MP4 `ftyp` / WebM `0x1A 0x45 0xDF 0xA3`，上限 12 MB）。
   - 新增 `save_avatar_motion_bytes(app_data_dir: &Path, uuid: &str, content_type: Option<&str>, bytes: &[u8]) -> Option<String>`，写入 `avatar_<safe_uuid>_<hash8>.<ext>` 并清理同一 `avatar_<safe_uuid>_*` 旧文件。
   - 补充 Rust 单元测试覆盖 `detect_avatar_video_ext`、`save_avatar_motion_bytes` 旧文件替换、以及 `prune_media_cache_dir` 不删 `avatar_*`。

**验证命令**：
- `cargo test --manifest-path src-tauri/Cargo.toml avatar_motion`

---

### 任务 2：WebView 动态头像探测与后台异步落盘

**涉及文件**：
- `src-tauri/src/session_manager/mod.rs`
- `src-tauri/src/session_manager/webview_scripts.rs`
- `src-tauri/src/session_manager/webview_lifecycle.rs`

**步骤**：
1. 在 `session_manager/mod.rs` 的 `DesktopProbeResult` 新增 `avatar_motion_url: String`，并在 `InnerState`（或 `OnceLock<Mutex<HashMap<String, String>>>`）记录已尝试/缓存的 `(provider_id, uuid) -> src_key`。
2. 在 `webview_scripts.rs` 的 `IDENTITY_PROBE_JS` 中新增 `extractAvatarMotion()`，优先读取 `[data-hatch-avatar-host]` / `[data-hatch-media-owner="avatar-layer"]` / `[class*="hatch-avatar"]` 下的 `<video>` 源：
   - `http(s)://` 直接返回；
   - `blob:` 异步 `fetch` 转 `data:video/...;base64,...`（上限 6 MB）缓存在 `window.__maamAvatarMotionData` 并在后续 tick 返回；
   - 在返回的 JSON 中增加 `avatarMotionUrl`。
3. 在 `webview_lifecycle.rs` 中：
   - 解析 `avatarMotionUrl` 到 `DesktopProbeResult.avatar_motion_url`。
   - 新增 `maybe_cache_account_avatar_motion(&self, app: &AppHandle, key: AccountKey, raw_url: String)`：按 `src_key` 去重后，后台异步解码 `data:video/` 或带账号代理/Cookie 请求 `http(s)://` 视频，调用 `save_avatar_motion_bytes`，成功后更新 `account.avatar_motion_cache_file`、落盘并 `emit_snapshot()`。
   - 在两处调用 `apply_detected_metadata` 的 probe 流程中触发 `maybe_cache_account_avatar_motion`。

**验证命令**：
- `cargo check --manifest-path src-tauri/Cargo.toml`
- `cargo test --manifest-path src-tauri/Cargo.toml --lib`

---

### 任务 3：前端类型、顶部居中头像（单聊 & 群聊）与侧边栏动态播放

**涉及文件**：
- `src/types.ts`
- `src/modules/chat/headerAvatar.ts`（新建）
- `src/modules/chat/headerAvatar.test.ts`（新建）
- `src/main.ts`
- `src/ui/chat.css`

**步骤**：
1. 在 `src/types.ts` 的 `AccountRecord` 增加 `avatarMotionCacheFile?: string | null;`。
2. 新建 `src/modules/chat/headerAvatar.ts` 与 `headerAvatar.test.ts`，封装群聊叠层成员切片逻辑（`sliceGroupHeaderMembers(members, maxVisible = 5)` 返回 `{ visible, overflowCount }`）及动态视频缓存文件校验。
3. 在 `src/main.ts` 中：
   - 扩展 `AvatarAccount` 包含 `avatarMotionCacheFile?: string | null`。
   - 更新 `renderAccountAvatarContent`：当 `account.avatarMotionCacheFile` 存在时输出 `<video class="wx-chat-logo wx-avatar-video" data-cache-file="..." data-avatar-video="1" ...>`（命中 `mediaObjectUrlCache` 时同步注入 `src`，并用 `avatarUrl` 作 `poster`）；否则回退原静态 `<img>` / Logo。
   - 更新 `hydrateCachedMediaElements()`：为 `[data-avatar-video="1"]` 写入 `src` 后触发 `el.play().catch(() => {})`。
   - 在 `renderExternalDirectStageCard` 中为自动调度使用 `/logos/brain.svg`，为外部 CLI/API 使用 `renderBrandLogo(detectCliBrand(ext), 24)` 作为 `avatarHtml`。
   - 在 `renderNativeDirectStageCard` 中为 `headerAvatar` 复用 `renderAccountAvatarContent(acc, provider)`，确保单聊顶部头像与侧边栏一致支持动态视频。
   - 在 `renderDirectChatShell`（桌面 `.wx-direct-header`）与 `wx-stage-header`（网页模式单聊）中插入居中 `<div class="wx-header-center-avatar" data-wx-drag="1" title="...">`。
   - 在 `renderGroupRightStage`（桌面 `.wx-group-header`）中插入居中 `<div class="wx-header-center-avatar is-group" data-wx-drag="1" title="...">`，渲染最多 5 个成员圆形叠层头像 + `+N` 溢徽标。
4. 在 `src/ui/chat.css` 中添加 `.wx-header-center-avatar`、`.wx-header-center-avatar.is-group`、`.wx-header-group-stack`、`.wx-avatar-video` 样式，以及窄屏隐藏与 `prefers-reduced-motion` 规则。

**验证命令**：
- `npm test`
- `npm run build`
