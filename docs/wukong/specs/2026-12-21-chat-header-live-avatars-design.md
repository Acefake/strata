# 聊天顶部居中头像与动态头像支持设计规格

## 下游消费索引

| 章节 | 消费方 | 用途 |
| --- | --- | --- |
| 1. 背景与目标 | `write-plan` / `ask-review` | 核对最终范围与用户决策 |
| 2. 核心数据结构与接口 | `write-plan` / `run-plan` | Rust/TS 字段定义与协议边界 |
| 3. 动态头像采集与本地缓存 | `write-plan` / `run-plan` | Muse `<video>` 探测、下载、缓存与清理 |
| 4. 前端渲染与响应式布局 | `write-plan` / `run-plan` | 单聊/群聊顶部居中头像、侧边栏动态播放与 CSS |
| 5. 错误处理与压力自检 | `run-plan` / `ask-review` | 降级策略、防闪烁与窄屏防碰撞 |
| 6. 验证策略 | `write-plan` / `ask-review` | 单元测试、类型检查与 Rust 测试命令 |

---

## 1. 背景与目标

- **目标**：
  1. 在桌面端聊天顶部栏水平居中位置添加圆形头像：**单聊**（协议模式、网页模式、自动调度、本地 CLI/API）显示当前对象头像；**群聊**显示成员横向叠层圆形头像串（最多 5 个，超出显示 `+N`）。
  2. 支持采集并本地缓存 **Muse 网页端原生 `<video>` 动态头像**，在**聊天顶部居中头像**与**左侧会话列表头像**两处自动静音循环播放；其他无原生视频头像的平台沿用静态头像（若本身为 GIF/动图 WebP 则原生播放）或平台 Logo/徽章。
- **非目标**：
  - 不为没有原生动态头像的平台合成假动画或 AI 生成视频。
  - 不将视频二进制通过云同步上传（`avatarMotionCacheFile` 仅本机生效，云同步继续同步 `avatarUrl` 静态图）。
  - 不改动移动端顶部栏布局（移动端已有独立紧凑头部）。

---

## 2. 核心数据结构与接口

### 2.1 Rust 与 TypeScript 数据模型

在 `AccountRecord` 新增本机动态头像缓存文件名字段（与现有 `avatarUrl` 静态图并存，互不覆盖）：

- `src-tauri/src/storage.rs` (`AccountRecord`):
  ```rust
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub avatar_motion_cache_file: Option<String>,
  ```
- `src/types.ts` (`AccountRecord`):
  ```ts
  avatarMotionCacheFile?: string | null;
  ```
- 复用现有 `media_cache` 机制：文件名格式为 `avatar_<uuid>_<hash8>.<mp4|webm>`，位于 `app_data_dir/media_cache/`，满足 `validate_media_cache_filename` 校验规则，前端直接走现有 `fetchCachedMediaPayload` / `mediaObjectUrlCache` / `hydrateCachedMediaElements()` 通道。

### 2.2 WebView 探测载荷扩展

- `src-tauri/src/session_manager/webview_lifecycle.rs` (`DesktopProbeResult`):
  新增字段 `avatar_motion_url: String`，解析自探测脚本 JSON 的 `avatarMotionUrl`。

---

## 3. 动态头像采集与本地缓存

### 3.1 WebView 内探测 (`src-tauri/src/session_manager/webview_scripts.rs`)

- `extractAvatar()` 保持原有静态帧抓取逻辑（`canvas.toDataURL('image/webp')`），确保 `avatarUrl` 始终作为 `<video poster>` 和降级图可用。
- 新增 `extractAvatarMotion()`：
  1. 查找当前可见的动态头像 `<video>`（优先 `[data-hatch-avatar-host]:not([data-hatch-avatar-host-hidden="true"]) video`、`[data-hatch-avatar-host] video`、`[data-hatch-media-owner="avatar-layer"] video`、`[class*="hatch-avatar"] video`）。
  2. 读取 `srcKey = video.currentSrc || video.src || video.querySelector('source')?.src || ''`。
  3. 若 `srcKey` 以 `https://` 或 `http://` 开头，直接返回 `srcKey`。
  4. 若 `srcKey` 以 `blob:` 开头，则在后台异步 `fetch(srcKey)` 转 `data:video/...;base64,...`（上限 6 MB）缓存在 `window.__maamAvatarMotionData`，下一次 probe 周期直接返回；不阻塞同步 probe。
  5. 若页面无动态 `<video>` 头像，返回空字符串 `""`。

### 3.2 后端下载与缓存 (`src-tauri/src/session_manager/webview_lifecycle.rs`, `media_cache.rs`)

- 当 `DesktopProbeResult.avatar_motion_url` 非空时：
  1. 用内存去重表（key 为 `(provider_id, uuid)`，value 为上次成功/尝试的 `srcKey` 摘要）避免每次 probe 重复下载。
  2. 后台异步任务执行落盘：
     - `data:video/...;base64,...`：直接解码并校验视频 magic bytes（MP4 `ftyp` / WebM `0x1A 0x45 0xDF 0xA3`）。
     - `https://` / `http://`：用账号代理 `build_protocol_http_client(proxy_url, 25)` 请求（同域/Muse 域名附带账号 Cookie），限制大小 ≤ 12 MB，校验 `Content-Type` 或 magic bytes 为 `video/mp4` / `video/webm`。
  3. 写入 `media_cache/avatar_<uuid>_<hash8>.<ext>`，并删除同一账号旧的 `avatar_<uuid>_*` 文件防止残留堆积。
  4. 更新 `account.avatar_motion_cache_file = Some(filename)`，保存 store 并 `emit_snapshot()`。
- **防止误清理**：`prune_media_cache_dir` 跳过以 `avatar_` 开头的文件。
- **云同步兼容**：`src-tauri/src/session_manager/cloud_sync.rs` 合并远端账号时保留本机已有的 `avatar_motion_cache_file`。

---

## 4. 前端渲染与响应式布局

### 4.1 统一动态头像渲染原语 (`src/main.ts`)

- 扩展 `AvatarAccount` 类型包含 `avatarMotionCacheFile?: string | null`。
- 新增辅助函数 `renderAccountAvatarMedia(account, provider, imgClass)`：
  - 若 `account.avatarMotionCacheFile` 非空：
    - 同步查询 `mediaObjectUrlCache.get(cacheFile)`，命中则直接写入 `src="..."`，避免 `innerHTML` 重绘白屏/闪烁；未命中则留空 `src` 交由 `hydrateCachedMediaElements()` 异步填充。
    - `poster` 使用 `account.avatarUrl`（如有）。
    - 输出 `<video class="wx-avatar-video ${imgClass}" data-cache-file="..." data-avatar-video="1" ${srcAttr} ${posterAttr} autoplay loop muted playsinline disablepictureinpicture draggable="false"></video>`。
  - 否则回退到现有静态 `<img>` 或 `renderProviderLogo`。
- `hydrateCachedMediaElements()` 在为 `[data-avatar-video="1"]` 设置 `src` 后主动调用 `el.play().catch(() => {})`，确保 WebView2/WKWebView 自动播放。
- 左侧会话列表（`renderAccountAvatarContent`）与群聊四宫格（`renderGroupAvatarGrid`）自动复用该原语，从而同时支持侧边栏动态播放。

### 4.2 聊天顶部栏居中头像 (`src/main.ts`, `src/ui/chat.css`)

- **单聊顶部栏**（桌面端 `.wx-direct-header` 与 `.wx-stage-header`）：
  - 在头部容器内新增居中节点 `<div class="wx-header-center-avatar" data-wx-drag="1" title="${displayName}">...</div>`，内部渲染 34×34px 圆形头像（账号动态/静态头像、平台 Logo、或外部 CLI/API 徽章）。
- **群聊顶部栏**（桌面端 `.wx-group-header`）：
  - 在头部容器内新增居中节点 `<div class="wx-header-center-avatar is-group" data-wx-drag="1" title="${groupName}">...</div>`。
  - 内部渲染最多 5 个成员的 28×28px 圆形头像横向叠层（`margin-left: -8px`，`box-shadow: 0 0 0 2px var(--canvas)` 分隔环），Muse 成员直接播放动态视频；超出 5 人在末尾追加 `+N` 圆形计数徽标。
- **定位与防碰撞 (`src/ui/chat.css`)**：
  - `.wx-direct-header`、`.wx-stage-header`、`.wx-group-header` 设为 `position: relative`。
  - `.wx-header-center-avatar` 使用 `position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); pointer-events: none;`（不遮挡窗口拖拽，也不盖住上方浮层）。
  - 窄屏保护：单聊 `@container stage (max-width: 520px)`、群聊 `@container chat (max-width: 600px)` 时隐藏居中头像（或群聊在中宽屏收紧到最多 3 个），避免与左侧模式切换/群名或右侧操作按钮重叠。
  - 无障碍：`@media (prefers-reduced-motion: reduce)` 下暂停/隐藏动画视频表现，回退静态视觉。

---

## 5. 错误处理与压力自检

- **缓存文件丢失或损坏**：前端 `fetchCachedMediaPayload` 失败时保持 `poster` 静态图展示，不抛出未捕获异常，不出现裂图图标。
- **频繁快照重绘导致视频重头闪动**：`mediaObjectUrlCache` 命中时同步注入 `src`，配合 `poster` 兜底；且侧边栏与顶部栏共享同一 `blob:` URL，不重复解码/占用多份内存。
- **性能与多账号压力**：Muse 动态头像通常为几百 KB 到 2 MB 的短循环 MP4/WebM；限制单文件 ≤ 12 MB，内存 blob URL 复用；若未来有大量 Muse 账号同时在左侧列表可见，浏览器会自动暂停视口外视频解码。
- **旧数据兼容**：`#[serde(default)]` 确保已有 `accounts.json` / SQLite 数据无损升级。

---

## 6. 验证策略

1. **Rust 单元测试** (`cargo test --manifest-path src-tauri/Cargo.toml`):
   - 验证视频 magic bytes 检测与 `avatar_<uuid>_<hash>.<ext>` 缓存写入、旧文件清理与 `prune_media_cache_dir` 跳过 `avatar_*`。
   - 验证 `AccountRecord` JSON 序列化/反序列化向后兼容（缺省 `avatarMotionCacheFile` 时为 `None`）。
2. **前端类型检查与单测** (`npx tsc --noEmit` + 现有 `node --test` / vitest 套件):
   - 验证新增类型与渲染辅助函数逻辑（含群聊最多 5 人 + `+N` 截断逻辑）。
3. **构建验证** (`npm run build` & `cargo check --manifest-path src-tauri/Cargo.toml`)。
