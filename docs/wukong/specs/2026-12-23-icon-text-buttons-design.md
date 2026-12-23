# 图标 + 文字按钮统一（第一轮）设计规格

## 下游消费索引

| 章节 | 消费者 | 用途 |
| --- | --- | --- |
| 目标与边界 | `ask-review` | 核对第一轮范围，避免一次改全应用 |
| 搭配规则 | `write-plan` / `run-plan` | 决定每个按钮用图标+文字、纯图标还是危险色 |
| 图标词表与实现 | `write-plan` / `run-plan` | `scripts/ui-icons.ts` 新增常量与 `btnLabel` 辅助函数 |
| CSS 约定 | `run-plan` / `ask-review` | `.btn` / `.mini-btn` 的 inline-flex 与图标尺寸 |
| 验收 | `ask-review` | 构建、测试、目视核对项 |

## 目标与边界

用户偏好：用图标代替文字，或用「图标 + 文字」代替纯文字。当前 `src/main.ts` 模板里约 188 个按钮是纯文字（`.mini-btn` ≈100、`.btn` ≈88，其中 `#modal-cancel-btn` 26 处）。

- **第一轮包含**：弹窗底部按钮、设置「模型与调度」页签与 MCP 扩展页、聊天与 Bot 顶栏及输入区、Bot 工作流模式条、底部状态栏。
- **第一轮不做**：运营中心、代理池、账号弹窗、笔记本、技能中心（留给第二轮）；不改配色、圆角、文案；不新增依赖。

## 搭配规则

1. **主要操作与弹窗按钮**：图标 + 文字（保存、取消、复制、添加、重置密钥、开始单聊等）。
2. **密集区域**（列表行、顶栏工具）：纯图标，必须带 `title` 与 `aria-label`。
3. **破坏性操作**（删除、清空）：沿用 `danger` 类，红色图标 + 文字。
4. **保存中**：图标换成旋转的 `Loader2`，文字保持「保存中...」。

## 图标词表与实现

图标在构建时由 `scripts/ui-icons.ts` 用 lucide-react 渲染成 SVG 字符串，通过 `__UI_ICONS__` 注入 `src/main.ts`。新增常量：`ICON_SAVE`、`ICON_CHECK`、`ICON_KEY`、`ICON_SPINNER`、`ICON_OPEN`、`ICON_PLUG`、`ICON_MODEL`、`ICON_MONITOR_CTRL`、`ICON_NETWORK_API` 等，只加实际用到的。

`src/main.ts` 新增辅助函数 `btnLabel(iconHtml, text)`，输出 `图标 + <span class="btn-text">文字</span>`；文字仍走 `tHtml`，因此英文词表不需要新键。

## CSS 约定

- `.btn`、`.mini-btn`、`.mini-link-btn` 改为 `inline-flex`，`gap: 6px`，垂直居中。
- 图标尺寸：`.btn` 16px，`.mini-btn` 14px，`flex: none`。
- `.btn-spin` 旋转动画，`prefers-reduced-motion` 下停用。
- 不改按钮高度和移动端覆盖规则。

## 验收

- 第一轮范围内不再有纯文字按钮。
- `npm run build` 与 `npm test` 通过。
- `tauri dev` 里中文、英文，浅色、深色下逐屏目测：弹窗底部、MCP 扩展页、Bot 顶栏与模式条、状态栏。
